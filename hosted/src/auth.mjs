import { createHash, createHmac, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { isLoopback } from './config.mjs';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
export const LIFETIMES = { code: MINUTE, access: 60 * MINUTE, refresh: 30 * DAY, export: 30 * MINUTE };

const CLAUDE_CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];

/**
 * Sign-in with one owner password and signed tokens, so there is no database.
 *
 * The signing key comes from the password AND the EmailBison key: a leaked token can't be used to guess the
 * password, and changing either one signs every connection out.
 *
 * @param {ReturnType<import('./config.mjs').readConfig>} config
 * @param {() => number} [now] milliseconds
 */
export function createAuth(config, now = Date.now) {
  const signingKey = scryptSync(config.password, `emailbison-hosted:${config.apiKey}`, 32);
  /** Codes already used, on this instance. PKCE and the one-minute life cover the other instances. */
  const usedCodes = new Map();

  const mac = (/** @type {string} */ text) => createHmac('sha256', signingKey).update(text).digest();
  const same = (/** @type {string} */ a, /** @type {string} */ b) => timingSafeEqual(mac(a), mac(b));
  const seconds = () => Math.floor(now() / 1000);

  /** @param {string} type @param {Record<string, unknown>} data @param {number} [life] seconds */
  function sign(type, data, life) {
    const body = Buffer.from(
      JSON.stringify({ ...data, t: type, ...(life ? { exp: seconds() + life } : {}) }),
    ).toString('base64url');
    return `${body}.${mac(body).toString('base64url')}`;
  }

  /** @param {string} type @param {unknown} token @returns {Record<string, any> | null} */
  function open(type, token) {
    if (typeof token !== 'string' || token.length > 8000) return null;
    const [body, signature, extra] = token.split('.');
    if (!body || !signature || extra !== undefined) return null;
    const given = Buffer.from(signature, 'base64url');
    const wanted = mac(body);
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (data.t !== type) return null;
    if (data.exp !== undefined && data.exp <= seconds()) return null;
    return data;
  }

  /** Only Claude, programs on the person's own computer, and addresses the owner listed may receive a sign-in. */
  function callbackAllowed(/** @type {unknown} */ uri) {
    if (typeof uri !== 'string') return false;
    if (CLAUDE_CALLBACKS.includes(uri) || config.extraCallbacks.includes(uri)) return true;
    try {
      const url = new URL(uri);
      return url.protocol === 'http:' && isLoopback(url.hostname) && !url.username && !url.password;
    } catch {
      return false;
    }
  }

  /** The callbacks a client may use, or null when we don't know the client. */
  function clientCallbacks(/** @type {string} */ clientId) {
    // Claude's published identity (a Client ID Metadata Document). Its callbacks are fixed, so nothing is fetched.
    if (/^https:\/\/claude\.ai\/[\w./-]+$/.test(clientId)) {
      return [...CLAUDE_CALLBACKS, 'http://localhost/callback', 'http://127.0.0.1/callback'];
    }
    return open('client', clientId)?.callbacks ?? null;
  }

  return {
    /** Dynamic client registration. The client ID carries its own callbacks, so nothing is stored. */
    register(/** @type {any} */ body) {
      const callbacks = body?.redirect_uris;
      if (!Array.isArray(callbacks) || !callbacks.length || callbacks.length > 5 || !callbacks.every(callbackAllowed)) {
        return null;
      }
      return { client_id: sign('client', { callbacks }), redirect_uris: callbacks };
    },

    /** @returns {string | null} what is wrong with a sign-in request, or null */
    checkRequest(/** @type {Record<string, string>} */ q, /** @type {string} */ resource) {
      const callbacks = clientCallbacks(q.client_id ?? '');
      if (!callbacks) return 'This app is not registered here. Remove the connector and add it again.';
      if (!callbackAllowed(q.redirect_uri) || !callbacks.some((/** @type {string} */ c) => sameCallback(c, q.redirect_uri))) {
        return 'This app asked to send the sign-in to an address that is not allowed.';
      }
      if (q.response_type !== 'code') return 'Unsupported sign-in type.';
      if (q.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(q.code_challenge ?? '')) {
        return 'This app did not send the security code that a sign-in needs.';
      }
      if (q.resource && !sameResource(q.resource, resource)) return 'This sign-in is for a different server.';
      return null;
    },

    passwordOk: (/** @type {unknown} */ given) =>
      typeof given === 'string' && given.length < 1000 && same(given.trim(), config.password),

    issueCode: (/** @type {Record<string, string>} */ q, /** @type {string} */ resource) =>
      sign('code', { id: randomUUID(), client: q.client_id, uri: q.redirect_uri, challenge: q.code_challenge, aud: resource }, LIFETIMES.code),

    /** The token endpoint. Returns an OAuth error name or the tokens. */
    exchange(/** @type {Record<string, string>} */ form, /** @type {string} */ resource) {
      if (form.resource && !sameResource(form.resource, resource)) return { error: 'invalid_target' };
      if (form.grant_type === 'authorization_code') {
        const code = open('code', form.code);
        if (!code || code.aud !== resource || code.client !== form.client_id || code.uri !== form.redirect_uri) {
          return { error: 'invalid_grant' };
        }
        const challenge = createHash('sha256').update(form.code_verifier ?? '').digest('base64url');
        if (challenge !== code.challenge) return { error: 'invalid_grant' };
        for (const [id, exp] of usedCodes) if (exp <= seconds()) usedCodes.delete(id);
        if (usedCodes.has(code.id)) return { error: 'invalid_grant' };
        usedCodes.set(code.id, code.exp);
        return tokens(code.client, resource);
      }
      if (form.grant_type === 'refresh_token') {
        const refresh = open('refresh', form.refresh_token);
        if (!refresh || refresh.aud !== resource || refresh.client !== form.client_id) return { error: 'invalid_grant' };
        return tokens(refresh.client, resource);
      }
      return { error: 'unsupported_grant_type' };
    },

    /** The groups a request may use, or null when it isn't signed in. */
    groupsFor(/** @type {string | null} */ header, /** @type {string} */ resource) {
      const token = header?.match(/^Bearer\s+(\S+)$/i)?.[1];
      if (!token) return null;
      if (config.agentKey && same(token, config.agentKey)) return ['read'];
      return open('access', token)?.aud === resource ? config.allow : null;
    },

    signExport: (/** @type {number[]} */ campaigns) => sign('export', { campaigns }, LIFETIMES.export),
    openExport: (/** @type {string | null} */ header) =>
      /** @type {{campaigns: number[]} | null} */ (open('export', header?.match(/^Bearer\s+(\S+)$/i)?.[1])),
  };

  function tokens(/** @type {string} */ client, /** @type {string} */ aud) {
    return {
      access_token: sign('access', { aud }, LIFETIMES.access),
      token_type: 'Bearer',
      expires_in: LIFETIMES.access,
      refresh_token: sign('refresh', { id: randomUUID(), client, aud }, LIFETIMES.refresh),
      scope: 'emailbison',
    };
  }
}

/** Exact match, except that a program on the person's own computer may use any port (RFC 8252). */
function sameCallback(/** @type {string} */ registered, /** @type {string} */ given) {
  if (registered === given) return true;
  const a = new URL(registered);
  const b = new URL(given);
  return a.protocol === 'http:' && isLoopback(a.hostname) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

const sameResource = (/** @type {string} */ a, /** @type {string} */ b) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '');

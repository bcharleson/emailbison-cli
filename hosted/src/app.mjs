import { createAuth } from './auth.mjs';
import { createBison } from './bison.mjs';
import { isLoopback, readConfig } from './config.mjs';
import { exportChunk, readPlace, writePlace } from './export.mjs';
import { answer } from './mcp.mjs';
import { exportPage, messagePage, signInPage } from './pages.mjs';

/** Attachments go up to 25MB, but hosts such as Vercel stop at 4.5MB, so a bigger body is never useful here. */
const MAX_BODY = 5 * 1024 * 1024;

/**
 * The whole server as one function from a web Request to a Response.
 * @param {Record<string, string | undefined>} env
 * @param {{ fetch?: typeof fetch, now?: () => number, sleep?: (ms: number) => Promise<unknown> }} [deps]
 */
export function createApp(env, deps = {}) {
  const config = readConfig(env);
  if (config.problems.length) {
    // Never half open: without a full setup there is no sign-in page and no tools.
    console.error('Not set up:', config.problems.join(' '));
    return async () => messagePage('Not set up yet', config.problems, 503);
  }
  const auth = createAuth(config, deps.now);
  const bison = createBison(config, deps);
  const pause = deps.sleep ?? ((/** @type {number} */ ms) => new Promise((done) => setTimeout(done, ms)));

  return async function handle(/** @type {Request} */ request) {
    try {
      return await route(request);
    } catch (err) {
      if (err instanceof Refusal) return json(err.status, { error: err.code, error_description: err.message });
      console.error('Unexpected error:', err instanceof Error ? err.name : 'unknown');
      return json(500, { error: 'server_error' });
    }
  };

  /** @param {Request} request @returns {Promise<Response>} */
  async function route(request) {
    const url = new URL(request.url);
    const origin = originOf(request, url);
    const resource = `${origin}/mcp`;
    const at = `${request.method} ${url.pathname}`;

    switch (at) {
      case 'POST /mcp': {
        const groups = auth.groupsFor(request.headers.get('authorization'), resource);
        if (!groups) return signInNeeded(origin);
        const msg = await readJson(request);
        const ctx = { bison, auth, origin };
        // Only the oldest supported version of MCP sends several messages at once.
        const batch = Array.isArray(msg);
        if (batch && (!msg.length || msg.length > 20)) throw new Refusal(400, 'invalid_request', 'Send 1 to 20 messages.');
        const answers = [];
        for (const m of batch ? msg : [msg]) answers.push(await answer(m, groups, ctx));
        const real = answers.filter(Boolean);
        return real.length ? json(200, batch ? real : real[0]) : new Response(null, { status: 202 });
      }
      case 'GET /mcp':
      case 'DELETE /mcp':
        // 401 first: it is what tells Claude to start a sign-in. There is no event stream and no session to end.
        return auth.groupsFor(request.headers.get('authorization'), resource)
          ? json(405, { error: 'method_not_allowed' }, { allow: 'POST' })
          : signInNeeded(origin);

      case 'GET /.well-known/oauth-protected-resource':
      case 'GET /.well-known/oauth-protected-resource/mcp':
        return json(200, {
          resource,
          resource_name: 'EmailBison',
          authorization_servers: [origin],
          bearer_methods_supported: ['header'],
          scopes_supported: ['emailbison'],
        });
      case 'GET /.well-known/oauth-authorization-server':
        return json(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          client_id_metadata_document_supported: true,
          authorization_response_iss_parameter_supported: true,
          scopes_supported: ['emailbison'],
        });

      case 'POST /register': {
        const client = auth.register(await readJson(request));
        if (!client) {
          throw new Refusal(400, 'invalid_redirect_uri', 'This address may not receive a sign-in. The owner can add it to CONNECTOR_EXTRA_CALLBACKS.');
        }
        return json(201, {
          ...client,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        });
      }
      case 'GET /authorize': {
        const q = Object.fromEntries(url.searchParams);
        const problem = auth.checkRequest(q, resource);
        return problem ? messagePage('Can’t connect', [problem], 400) : signInPage(q, config.allow);
      }
      case 'POST /authorize': {
        const { password, ...q } = await readForm(request);
        const problem = auth.checkRequest(q, resource);
        if (problem) return messagePage('Can’t connect', [problem], 400);
        if (!auth.passwordOk(password)) {
          await pause(1000);
          return signInPage(q, config.allow, 'That password is not right.');
        }
        const back = new URL(q.redirect_uri);
        back.searchParams.set('code', auth.issueCode(q, resource));
        if (q.state !== undefined) back.searchParams.set('state', q.state);
        back.searchParams.set('iss', origin);
        return new Response(null, {
          status: 303,
          headers: { location: back.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
        });
      }
      case 'POST /token': {
        const result = auth.exchange(await readForm(request), resource);
        return json('error' in result ? 400 : 200, result);
      }

      case 'GET /export':
        return exportPage();
      case 'POST /export/part': {
        const pass = auth.openExport(request.headers.get('authorization'));
        if (!pass) return json(401, { error: 'This link has run out. Ask for a new one.' });
        const { continue_from } = await readJson(request);
        try {
          const part = await exportChunk(bison, pass.campaigns, readPlace(continue_from, pass.campaigns), { people: 2000 });
          return json(200, {
            people: part.people,
            done: part.done,
            campaigns: pass.campaigns.length,
            campaigns_finished: part.campaigns_finished,
            ...(part.place ? { continue_from: writePlace(part.place) } : {}),
          });
        } catch (err) {
          return json(502, { error: err instanceof Error ? err.message : 'EmailBison did not answer.' });
        }
      }

      case 'GET /health':
        return json(200, { ok: true });
      case 'GET /':
        return messagePage('EmailBison connector', ['Add this address to Claude as a custom connector:', resource], 200);
      default:
        return json(404, { error: 'not_found' });
    }
  }

  function originOf(/** @type {Request} */ request, /** @type {URL} */ url) {
    if (config.publicUrl) return config.publicUrl;
    const host = request.headers.get('x-forwarded-host') ?? url.host;
    const { hostname } = new URL(`http://${host}`);
    return `${isLoopback(hostname) ? 'http' : 'https'}://${host}`;
  }
}

class Refusal extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function signInNeeded(/** @type {string} */ origin) {
  return json(401, { error: 'unauthorized' }, {
    'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="emailbison"`,
  });
}

/** @param {number} status @param {unknown} body @param {Record<string, string>} [headers] */
function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

async function readText(/** @type {Request} */ request) {
  if (Number(request.headers.get('content-length')) > MAX_BODY) throw new Refusal(413, 'invalid_request', 'That is too large.');
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Refusal(413, 'invalid_request', 'That is too large.');
  return text;
}

async function readJson(/** @type {Request} */ request) {
  const text = await readText(request);
  try {
    const body = JSON.parse(text);
    if (body !== null && typeof body === 'object') return body;
  } catch {
    // falls through to the refusal below
  }
  throw new Refusal(400, 'invalid_request', 'The body must be JSON.');
}

/** @returns {Promise<Record<string, string>>} */
async function readForm(/** @type {Request} */ request) {
  return Object.fromEntries(new URLSearchParams(await readText(request)));
}

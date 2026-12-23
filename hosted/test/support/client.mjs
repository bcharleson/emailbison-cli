import { createHash } from 'node:crypto';
import { createApp } from '../../src/app.mjs';
import { BASE, KEY, fakeBison } from './fake-bison.mjs';

export const PASSWORD = 'a long made-up password';
export const ORIGIN = 'https://connector.example';
export const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
export const VERIFIER = 'v'.repeat(50);

export function setup(env = {}, bisonOptions = {}) {
  const bison = fakeBison(bisonOptions);
  const clock = { now: Date.parse('2026-12-23T12:00:00Z') };
  const app = createApp(
    { EMAILBISON_API_KEY: KEY, EMAILBISON_BASE_URL: BASE, CONNECTOR_PASSWORD: PASSWORD, ...env },
    { fetch: bison.fetch, now: () => clock.now, sleep: async () => {} },
  );
  const go = (/** @type {string} */ path, /** @type {RequestInit} */ init) => app(new Request(ORIGIN + path, init));
  const form = (/** @type {string} */ path, /** @type {Record<string, string>} */ fields) =>
    go(path, { method: 'POST', body: new URLSearchParams(fields) });

  const request = (/** @type {string} */ client, uri = CLAUDE) => ({
    response_type: 'code', client_id: client, redirect_uri: uri, state: 'st&te', resource: `${ORIGIN}/mcp`,
    code_challenge: createHash('sha256').update(VERIFIER).digest('base64url'), code_challenge_method: 'S256',
  });
  const register = async (uris = [CLAUDE]) =>
    go('/register', { method: 'POST', body: JSON.stringify({ redirect_uris: uris }) });

  /** The whole sign-in, as Claude does it. */
  async function signIn() {
    const { client_id } = await (await register()).json();
    const back = new URL((await form('/authorize', { ...request(client_id), password: PASSWORD })).headers.get('location') ?? '');
    const code = back.searchParams.get('code') ?? '';
    const swap = { grant_type: 'authorization_code', code, client_id, redirect_uri: CLAUDE, code_verifier: VERIFIER };
    const tokens = await (await form('/token', swap)).json();
    return { client_id, back, code, swap, tokens };
  }

  const rpc = (/** @type {string} */ token, /** @type {any} */ msg) =>
    go('/mcp', { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...msg }) });
  async function call(/** @type {string} */ token, /** @type {string} */ name, args = {}) {
    const { result, error } = await (await rpc(token, { method: 'tools/call', params: { name, arguments: args } })).json();
    if (error) throw new Error(error.message);
    const text = result.content[0].text;
    return { failed: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
  }
  return { app, bison, clock, go, form, request, register, signIn, rpc, call };
}

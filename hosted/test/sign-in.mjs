import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../src/app.mjs';
import { CLAUDE, ORIGIN, PASSWORD, VERIFIER, setup } from './support/client.mjs';
import { KEY } from './support/fake-bison.mjs';

test('stays shut, and never shows a value, until every setting is there', async () => {
  for (const env of [{}, { EMAILBISON_API_KEY: KEY, EMAILBISON_BASE_URL: 'http://bison.example', CONNECTOR_PASSWORD: PASSWORD },
    { EMAILBISON_API_KEY: KEY, EMAILBISON_BASE_URL: 'https://bison.example', CONNECTOR_PASSWORD: 'too short' },
    { EMAILBISON_API_KEY: KEY, EMAILBISON_BASE_URL: 'https://bison.example', CONNECTOR_PASSWORD: PASSWORD, CONNECTOR_ALLOW: 'read,everything' }]) {
    const res = await createApp(env)(new Request(`${ORIGIN}/mcp`, { method: 'POST' }));
    const text = await res.text();
    assert.equal(res.status, 503);
    assert.ok(!text.includes(KEY) && !text.includes('too short'));
  }
});

test('without a sign-in, nothing works and Claude is told where to sign in', async () => {
  const s = setup();
  for (const token of ['', 'nonsense', 'a.b', KEY, PASSWORD]) {
    const res = await s.rpc(token, { method: 'tools/list' });
    assert.equal(res.status, 401);
    assert.match(res.headers.get('www-authenticate') ?? '', /resource_metadata="https:\/\/connector\.example\/\.well-known\/oauth-protected-resource\/mcp"/);
  }
  assert.equal((await s.go('/mcp', {})).status, 401);
  assert.equal(s.bison.calls.length, 0);
});

test('the discovery documents hold what Claude checks', async () => {
  const s = setup();
  const resource = await (await s.go('/.well-known/oauth-protected-resource/mcp', {})).json();
  assert.equal(resource.resource, `${ORIGIN}/mcp`);
  assert.deepEqual(resource.authorization_servers, [ORIGIN]);
  const server = await (await s.go('/.well-known/oauth-authorization-server', {})).json();
  assert.equal(server.issuer, ORIGIN);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.ok(server.token_endpoint_auth_methods_supported.includes('none') && server.registration_endpoint);
});

test('a full sign-in works, and each part of it is checked', async () => {
  const s = setup();
  const { back, swap, tokens, client_id } = await s.signIn();
  assert.equal(back.origin + back.pathname, CLAUDE);
  assert.equal(back.searchParams.get('state'), 'st&te');
  assert.equal((await s.rpc(tokens.access_token, { method: 'ping' })).status, 200);

  assert.equal((await (await s.form('/token', swap)).json()).error, 'invalid_grant', 'a code works once');
  const fresh = async () => {
    const res = await s.form('/authorize', { ...s.request(client_id), password: PASSWORD });
    return new URL(res.headers.get('location') ?? '').searchParams.get('code') ?? '';
  };
  assert.equal((await (await s.form('/token', { ...swap, code: await fresh(), code_verifier: 'w'.repeat(50) })).json()).error, 'invalid_grant');
  assert.equal((await (await s.form('/token', { ...swap, code: await fresh(), client_id: 'someone-else' })).json()).error, 'invalid_grant');
  const late = await fresh();
  s.clock.now += 61_000;
  assert.equal((await (await s.form('/token', { ...swap, code: late })).json()).error, 'invalid_grant');
});

test('access runs out and is renewed, and one kind of token never passes for another', async () => {
  const s = setup();
  const { tokens, client_id } = await s.signIn();
  assert.equal((await s.rpc(tokens.refresh_token, { method: 'ping' })).status, 401);
  assert.equal((await s.rpc(client_id, { method: 'ping' })).status, 401);
  s.clock.now += 3_601_000;
  assert.equal((await s.rpc(tokens.access_token, { method: 'ping' })).status, 401);
  const renew = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id };
  const next = await (await s.form('/token', renew)).json();
  assert.equal((await s.rpc(next.access_token, { method: 'ping' })).status, 200);
  assert.notEqual(next.refresh_token, tokens.refresh_token);
  s.clock.now += 31 * 86_400_000;
  assert.equal((await (await s.form('/token', renew)).json()).error, 'invalid_grant');
});

test('changing the password or the EmailBison key signs everyone out', async () => {
  const { tokens } = await setup().signIn();
  assert.equal((await setup().rpc(tokens.access_token, { method: 'ping' })).status, 200);
  assert.equal((await setup({ CONNECTOR_PASSWORD: 'another long made-up password' }).rpc(tokens.access_token, { method: 'ping' })).status, 401);
  assert.equal((await setup({ EMAILBISON_API_KEY: 'another-key' }).rpc(tokens.access_token, { method: 'ping' })).status, 401);
  assert.equal((await setup({ CONNECTOR_URL: 'https://elsewhere.example' }).rpc(tokens.access_token, { method: 'ping' })).status, 401);
});

test('a wrong password gives nothing away', async () => {
  const s = setup();
  const { client_id } = await (await s.register()).json();
  const res = await s.form('/authorize', { ...s.request(client_id), password: 'wrong' });
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('location'), null);
  assert.ok(!(await res.text()).includes(PASSWORD));
});

test('a sign-in is only ever sent to Claude, this computer, or an address the owner listed', async () => {
  const s = setup();
  for (const uri of ['https://evil.example/cb', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'https://claude.ai/api/mcp/auth_callback?x=1',
    'http://evil.example/cb', 'javascript:alert(1)', 'http://localhost.evil.example/cb', 'http://a@localhost/cb']) {
    assert.equal((await s.register([uri])).status, 400, uri);
  }
  const { client_id } = await (await s.register()).json();
  const swapped = await s.form('/authorize', { ...s.request(client_id, 'http://localhost:9/cb'), password: PASSWORD });
  assert.equal(swapped.status, 400, 'an allowed address that this app did not register');
  assert.equal((await setup({ CONNECTOR_EXTRA_CALLBACKS: 'https://other.example/cb' }).register(['https://other.example/cb'])).status, 201);
});

test('Claude’s published identity and Claude Code’s changing port are accepted', async () => {
  const s = setup();
  const id = 'https://claude.ai/oauth/claude-code-client-metadata';
  for (const uri of [CLAUDE, 'http://localhost:3118/callback', 'http://127.0.0.1:50000/callback']) {
    const res = await s.form('/authorize', { ...s.request(id, uri), password: PASSWORD });
    assert.equal(res.status, 303, uri);
    const code = new URL(res.headers.get('location') ?? '').searchParams.get('code') ?? '';
    const swap = { grant_type: 'authorization_code', code, client_id: id, redirect_uri: uri, code_verifier: VERIFIER };
    assert.ok((await (await s.form('/token', swap)).json()).access_token);
  }
  assert.equal((await s.form('/authorize', { ...s.request('https://claude.ai.evil.example/x'), password: PASSWORD })).status, 400);
});

test('the sign-in page can’t be framed or scripted by what a request holds', async () => {
  const s = setup();
  const { client_id } = await (await s.register()).json();
  const q = new URLSearchParams({ ...s.request(client_id), state: '"><script>alert(1)</script>' });
  const res = await s.go(`/authorize?${q}`, {});
  assert.ok(!(await res.text()).includes('<script>'));
  const csp = res.headers.get('content-security-policy') ?? '';
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /form-action 'self' https:\/\/claude\.ai/);
});

test('an agent key can read and nothing else, whatever is switched on', async () => {
  const agent = 'made-up-agent-key-made-up-agent-key';
  const s = setup({ CONNECTOR_AGENT_KEY: agent, CONNECTOR_ALLOW: 'change,send,delete,admin' });
  assert.equal((await s.call(agent, 'campaigns_list')).failed, false);
  assert.equal((await s.call(agent, 'replies_new', { sender_email_id: 1 })).failed, true);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalog } from '../src/catalog.mjs';
import { tools } from '../src/tools.mjs';
import { setup } from './support/client.mjs';
import { KEY } from './support/fake-bison.mjs';

const ALL = 'change,send,delete,admin';
const names = async (/** @type {ReturnType<typeof setup>} */ s) => {
  const { tokens } = await s.signIn();
  const { result } = await (await s.rpc(tokens.access_token, { method: 'tools/list' })).json();
  return { token: tokens.access_token, list: result.tools };
};

test('covers all 185 endpoints, once each, with names every MCP app accepts', () => {
  assert.equal(catalog.length, 185);
  assert.equal(new Set(catalog.map((e) => `${e.method} ${e.path.replace(/\{[^}]*\}/g, '{}')}`)).size, 185);
  assert.equal(new Set(catalog.map((e) => e.name)).size, 185);
  assert.equal(catalog.filter((e) => e.added).length, 22);
  for (const e of catalog) assert.match(e.name, /^[a-zA-Z0-9_-]{1,64}$/);
});

test('the read group holds nothing that writes or hands out access', () => {
  for (const e of catalog.filter((c) => c.group === 'read')) {
    // Campaign stats is the one read that EmailBison made a POST.
    assert.ok(e.method === 'GET' || e.path === '/api/campaigns/{campaign_id}/stats', e.name);
    assert.ok(!/token|oauth|password/.test(e.path), e.name);
  }
  for (const e of catalog.filter((c) => c.method === 'DELETE')) assert.ok(e.group !== 'read' && e.group !== 'send', e.name);
});

test('starts with reading only, and other groups appear when the owner names them', async () => {
  const start = setup();
  const { token, list } = await names(start);
  assert.ok(list.every((/** @type {any} */ t) => t.annotations.readOnlyHint));
  assert.equal(list.length, 64 + 2);
  const refused = await start.call(token, 'campaigns_delete', { campaign_id: 1 });
  assert.ok(refused.failed);
  assert.equal(start.bison.calls.length, 0, 'a refused tool never reaches EmailBison');
  assert.equal((await names(setup({ CONNECTOR_ALLOW: 'change' }))).list.length, 64 + 2 + 60);
  assert.equal((await names(setup({ CONNECTOR_ALLOW: ALL }))).list.length, 185 + 2);
});

/** Made-up input that fits a schema. @param {any} s @returns {any} */
function sample(s) {
  const type = [s.type].flat()[0];
  if (s.enum) return s.enum[0];
  if (type === 'array') return [sample(s.items)];
  if (type === 'object') return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, sample(v)]));
  return type === 'integer' ? 7 : type === 'boolean' ? true : 'aGk=';
}

test('every tool calls the endpoint in EmailBison’s reference and sends every field', async () => {
  const s = setup({ CONNECTOR_ALLOW: ALL });
  const { tokens } = await s.signIn();
  for (const t of tools) {
    const e = t.endpoint;
    const args = sample(t.definition.inputSchema);
    const res = await s.call(tokens.access_token, e.name, args);
    assert.equal(res.failed, false, `${e.name}: ${res.text}`);
    const sent = s.bison.calls.at(-1);
    assert.ok(sent);
    assert.equal(sent.method, e.method, e.name);
    const path = e.path.replace(/\{([^}]*)\}/g, (_, name) => encodeURIComponent(args[name]));
    assert.equal(sent.url.pathname, path, e.name);
    const asked = [...sent.url.searchParams.keys()].map((k) => k.replace(/\[(\w+)\]/g, '.$1').replace(/(\.\d+)+$/, ''));
    for (const q of e.query ?? []) assert.ok(asked.includes(q.name), `${e.name} query ${q.name}`);
    const fields = sent.body instanceof FormData ? [...sent.body.keys()].map((k) => k.split('[')[0]) : Object.keys(JSON.parse(sent.body ?? '{}'));
    for (const b of e.body ?? []) assert.ok(fields.includes(b.name), `${e.name} body ${b.name}`);
    if (e.method === 'GET') assert.equal(sent.body, undefined, e.name);
  }
});

test('sends lists as lists and nested filters the way EmailBison’s docs show', async () => {
  const s = setup({ CONNECTOR_ALLOW: ALL });
  const { tokens } = await s.signIn();
  await s.call(tokens.access_token, 'campaigns_attach-leads', { campaign_id: '9', lead_ids: [1, '2'] });
  assert.deepEqual(JSON.parse(s.bison.calls.at(-1)?.body), { lead_ids: [1, 2] });
  await s.call(tokens.access_token, 'leads_list', { 'filters.replies.criteria': '=', 'filters.replies.value': 0, 'filters.tag_ids': [11, 12], 'filters.without_tags': false });
  assert.equal(decodeURIComponent(s.bison.calls.at(-1)?.url.search ?? ''),
    '?filters[replies][criteria]==&filters[replies][value]=0&filters[tag_ids][0]=11&filters[tag_ids][1]=12&filters[without_tags]=0');
});

test('uploads go as files', async () => {
  const s = setup({ CONNECTOR_ALLOW: ALL });
  const { tokens } = await s.signIn();
  await s.call(tokens.access_token, 'leads_bulk-csv', { name: 'List', csv: 'Email\na@b.example', columnsToMap: [{ first_name: 'First', email: 'Email' }] });
  const form = s.bison.calls.at(-1)?.body;
  assert.ok(form instanceof FormData);
  const csv = form.get('csv');
  assert.ok(csv instanceof File);
  assert.equal(await csv.text(), 'Email\na@b.example');
  assert.equal(form.get('columnsToMap[0][email]'), 'Email');
});

test('bad input is explained and never sent', async () => {
  const s = setup({ CONNECTOR_ALLOW: ALL });
  const { tokens } = await s.signIn();
  const before = s.bison.calls.length;
  for (const [name, args, says] of /** @type {[string, any, RegExp][]} */ ([
    ['replies_mark-read-unread', { reply_id: 1, is_read: true }, /has no "is_read"\. It takes: reply_id, read/],
    ['campaigns_stats', { campaign_id: 1 }, /needs "start_date"/],
    ['campaigns_get', { id: 'abc' }, /must be integer/],
    ['leads_get', { lead_id: '..' }, /not valid/],
    ['leads_delete', { lead_id: '.' }, /not valid/],
    ['webhooks_create', { name: 'n', url: 'https://x.example', events: ['nope'] }, /must be one of/],
  ])) {
    const res = await s.call(tokens.access_token, name, args);
    assert.ok(res.failed, name);
    assert.match(res.text, says);
  }
  assert.equal(s.bison.calls.length, before);
});

test('an id can’t point a call somewhere else', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  await s.call(tokens.access_token, 'leads_get', { lead_id: '../users?x=1#y' });
  assert.equal(s.bison.calls.at(-1)?.url.pathname, '/api/leads/..%2Fusers%3Fx%3D1%23y');
});

test('reads are tried again, writes only after a rate limit, so an email is never sent twice', async () => {
  const s = setup({ CONNECTOR_ALLOW: ALL });
  const { tokens } = await s.signIn();
  const count = async (/** @type {string} */ name, /** @type {any} */ args, /** @type {any} */ fault, times = 1) => {
    let left = times;
    s.bison.trouble[0] = () => (left-- > 0 ? fault() : undefined);
    const before = s.bison.calls.length;
    const res = await s.call(tokens.access_token, name, args);
    return { res, tries: s.bison.calls.length - before };
  };
  const mail = { sender_email_id: 1, message: 'hi' };
  const error = () => new Response('oops', { status: 500 });
  const busy = () => Response.json({ error: 'rate_limited', retry_after: 8 }, { status: 429 });
  assert.equal((await count('campaigns_list', {}, error, 2)).tries, 3);
  assert.equal((await count('campaigns_list', {}, () => 'drop')).tries, 2);
  assert.equal((await count('replies_new', mail, busy)).tries, 2);
  assert.equal((await count('replies_new', mail, error)).tries, 1);
  const dropped = await count('replies_new', mail, () => 'drop');
  assert.equal(dropped.tries, 1);
  assert.match(dropped.res.text, /check before you try again/);
});

test('the EmailBison key never comes back, even if EmailBison repeats it', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  s.bison.trouble[0] = () => Response.json({ message: `bad key ${KEY}` }, { status: 401 });
  assert.ok(!(await s.call(tokens.access_token, 'campaigns_list')).text.includes(KEY));
  s.bison.trouble[0] = () => Response.json({ data: KEY });
  assert.ok(!(await s.call(tokens.access_token, 'campaigns_list')).text.includes(KEY));
});

test('speaks MCP: versions, notifications, batches and unknown methods', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  const t = tokens.access_token;
  const start = async (/** @type {string} */ v) => (await (await s.rpc(t, { method: 'initialize', params: { protocolVersion: v } })).json()).result.protocolVersion;
  assert.equal(await start('2025-06-18'), '2025-06-18');
  assert.equal(await start('1999-01-01'), '2025-11-25');
  assert.equal((await s.rpc(t, { id: undefined, method: 'notifications/initialized' })).status, 202);
  assert.equal((await (await s.rpc(t, { method: 'nope' })).json()).error.code, -32601);
  const batch = await s.go('/mcp', { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'x' }]) });
  assert.equal((await batch.json()).length, 1);
  assert.equal((await s.go('/mcp', { method: 'POST', headers: { authorization: `Bearer ${t}` }, body: '{' })).status, 400);
});

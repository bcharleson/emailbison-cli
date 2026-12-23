import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup } from './support/client.mjs';

/** Walks an export to the end the way an agent does. */
async function walk(/** @type {ReturnType<typeof setup>} */ s, /** @type {string} */ token, /** @type {any} */ args) {
  const rows = new Map();
  let part = await s.call(token, 'export_emailed_people', args);
  let parts = 1;
  for (;;) {
    assert.equal(part.failed, false, part.text);
    for (const line of part.data.csv.split('\n').slice(1)) if (line) rows.set(line.split(',')[0], line);
    if (part.data.done) return { rows, parts, data: part.data };
    const next = { campaign_ids: part.data.campaign_ids, continue_from: part.data.continue_from, people: args.people };
    part = await s.call(token, 'export_emailed_people', next);
    // A part that fails outright is simply asked for again.
    if (part.failed) part = await s.call(token, 'export_emailed_people', next);
    parts++;
  }
}

test('finds the campaigns by name and returns email, company and dates, once per person', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  const { data } = await s.call(tokens.access_token, 'export_emailed_people', { campaign_name_contains: 'ACME' });
  assert.deepEqual(data.campaign_ids, [1, 3]);
  assert.equal(data.done, true);
  assert.equal(data.people_in_this_part, 79, '40 in each campaign, one of them in both');
  const lines = data.csv.split('\n');
  assert.equal(lines[0], 'email,company,first_emailed,last_emailed,emails_sent,campaign_ids');
  assert.ok(lines.includes('shared@example.com,Company 0,2026-10-01,2026-10-08,4,1 3'));
  assert.ok(lines.includes(`person1@campaign1.example,"'=Cmd, ""Inc""",2026-10-01,2026-10-08,2,1`), 'a formula is defused');
  assert.ok(!data.csv.includes('person1000000'), 'someone only scheduled was not emailed');
});

test('30,000 people arrive complete in parts, through rate limits, errors and dropped connections', async () => {
  const s = setup({}, { perCampaign: 15_000, campaigns: ['Acme A', 'Acme B'] });
  const { tokens } = await s.signIn();
  s.bison.trouble[0] = (n) =>
    n % 97 === 0 ? 'drop' : n % 101 === 0 ? new Response('', { status: 502 }) : n % 103 === 0 ? new Response('{}', { status: 429 }) : undefined;
  // A long outage in the middle, longer than all the tries of one call.
  s.bison.trouble[1] = (n) => (n > 1500 && n < 1508 ? new Response('', { status: 503 }) : undefined);
  const { rows, parts } = await walk(s, tokens.access_token, { campaign_name_contains: 'acme', people: 2000 });
  assert.equal(rows.size, 29_999);
  assert.ok(parts > 10);
});

test('a part stops on time and goes on from the same place', async () => {
  const s = setup({}, { perCampaign: 300, campaigns: ['Acme'] });
  const { exportChunk } = await import('../src/export.mjs');
  const { createBison } = await import('../src/bison.mjs');
  const { BASE, KEY } = await import('./support/fake-bison.mjs');
  let t = 0;
  const bison = createBison({ apiKey: KEY, baseUrl: BASE }, { fetch: s.bison.fetch });
  const slow = async (/** @type {any} */ req) => ((t += 15_000), bison(req));
  const part = await exportChunk(slow, [1], { i: 0 }, { now: () => t });
  assert.equal(part.done, false);
  assert.equal(part.people.length, 45, 'three slow pages fit in the time');
  assert.deepEqual(part.place, { i: 0, cursor: 'c45' });
});

test('the download page’s pass opens only its own campaigns, and only for 30 minutes', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  const { data } = await s.call(tokens.access_token, 'export_download_page', { campaign_ids: [1] });
  const link = new URL(data.page);
  assert.equal(link.search, '');
  const pass = link.hash.slice(1);
  const part = (/** @type {string} */ p, body = {}) =>
    s.go('/export/part', { method: 'POST', headers: { authorization: `Bearer ${p}` }, body: JSON.stringify(body) });
  const got = await (await part(pass)).json();
  assert.equal(got.people.length, 40);
  assert.ok(s.bison.calls.every((c) => c.url.pathname === '/api/campaigns/1/scheduled-emails'));
  assert.equal((await part(pass, { continue_from: Buffer.from('{"i":5}').toString('base64url') })).status, 502);
  assert.equal((await s.rpc(pass, { method: 'tools/list' })).status, 401, 'the pass is no sign-in');
  assert.equal((await part(tokens.access_token)).status, 401);
  s.clock.now += 31 * 60_000;
  assert.equal((await part(pass)).status, 401);
});

test('says so when nothing matches', async () => {
  const s = setup();
  const { tokens } = await s.signIn();
  assert.match((await s.call(tokens.access_token, 'export_emailed_people', { campaign_name_contains: 'zzz' })).text, /No campaign/);
  assert.match((await s.call(tokens.access_token, 'export_emailed_people', {})).text, /Name the campaigns/);
});

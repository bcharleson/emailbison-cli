import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import vm from 'node:vm';
import { ORIGIN, setup } from './support/client.mjs';

/** Runs the page's own script against a small stand-in for a browser. */
async function openPage(/** @type {ReturnType<typeof setup>} */ s, /** @type {string} */ address, /** @type {(n: number) => boolean} */ dropped = () => false) {
  const url = new URL(address);
  const res = await s.go(url.pathname, {});
  const html = await res.text();
  const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1] ?? '';
  const hash = `'sha256-${createHash('sha256').update(script).digest('base64')}'`;
  assert.ok(res.headers.get('content-security-policy')?.includes(`script-src ${hash}`), 'the browser would refuse the script');

  const parts = /** @type {Record<string, any>} */ ({ say: { textContent: '' }, go: { textContent: 'Start', disabled: false } });
  /** @type {Blob[]} */
  const saved = [];
  let shown = '';
  let requests = 0;
  vm.runInNewContext(script, {
    location: { hash: url.hash, pathname: url.pathname },
    history: { replaceState: (/** @type {any} */ _a, /** @type {any} */ _b, /** @type {string} */ to) => (shown = to) },
    document: { getElementById: (/** @type {string} */ id) => parts[id], createElement: () => ({ click() {} }) },
    URL: { createObjectURL: (/** @type {Blob} */ blob) => (saved.push(blob), 'blob:x') },
    Blob,
    setTimeout: (/** @type {() => void} */ f) => setTimeout(f, 0),
    fetch: async (/** @type {string} */ path, /** @type {RequestInit} */ init) => {
      if (dropped(++requests)) throw new TypeError('Failed to fetch');
      return s.go(path, init);
    },
  });
  return { ...parts, saved, shown };
}

const link = async (/** @type {ReturnType<typeof setup>} */ s) => {
  const { tokens } = await s.signIn();
  return (await s.call(tokens.access_token, 'export_download_page', { campaign_name_contains: 'acme' })).data.page;
};

test('the page gathers every part, carries on after dropped connections, and saves one merged file', async () => {
  const s = setup({}, { perCampaign: 6000 });
  const page = await openPage(s, await link(s), (n) => n % 3 === 0);
  assert.equal(page.shown, '/export', 'the pass leaves the address bar');
  await page.go.onclick();
  assert.match(page.say.textContent, /^Done: 11,999 people/);
  const lines = (await page.saved[0].text()).split('\n');
  assert.equal(lines.length, 12_000);
  assert.ok(lines.includes('shared@example.com,Company 0,2026-10-01,2026-10-08,4,1 3'));
  assert.ok(lines.includes(`person1@campaign1.example,"'=Cmd, ""Inc""",2026-10-01,2026-10-08,2,1`));
});

test('after a long outage, Carry on picks up where it stopped', async () => {
  const s = setup({}, { perCampaign: 6000 });
  let down = false;
  const page = await openPage(s, await link(s), (n) => n > 2 && down);
  down = true;
  await page.go.onclick();
  assert.match(page.say.textContent, /What was gathered is kept/);
  assert.equal(page.saved.length, 0);
  down = false;
  await page.go.onclick();
  assert.match(page.say.textContent, /^Done: 11,999 people/);
});

test('a page without a pass, or with an old one, says so', async () => {
  const s = setup();
  assert.equal((await openPage(s, `${ORIGIN}/export`)).go.disabled, true);
  const address = await link(s);
  s.clock.now += 31 * 60_000;
  const page = await openPage(s, address);
  await page.go.onclick();
  assert.match(page.say.textContent, /Ask for a new one/);
});

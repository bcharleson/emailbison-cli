import { createHash } from 'node:crypto';

const STYLE = `
  :root { color-scheme: light dark; }
  body { font: 17px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 12vh auto; padding: 0 1.25rem; }
  h1 { font-size: 1.4rem; margin: 0 0 .75rem; }
  label { display: block; margin: 1.25rem 0 .35rem; font-weight: 600; }
  input, button { font: inherit; width: 100%; box-sizing: border-box; padding: .7rem .8rem; border-radius: .5rem; border: 1px solid #8888; }
  button { margin-top: 1rem; border: 0; background: #1a56db; color: #fff; font-weight: 600; }
  button:disabled { opacity: .5; }
  .problem { color: #c81e1e; } .quiet { opacity: .75; font-size: .92rem; }
  @media (prefers-color-scheme: dark) { .problem { color: #f98080; } }
`;

const CAN = {
  read: 'Read campaigns, leads, replies and accounts, and export who was emailed',
  change: 'Change campaigns, leads, tags and settings',
  send: 'Send email and start campaigns',
  delete: 'Delete things for good',
  admin: 'Change accounts, access and webhooks',
};

/**
 * @param {string} title @param {string} main @param {{ status?: number, script?: string, formTo?: string }} [opts]
 */
function page(title, main, opts = {}) {
  const hash = (/** @type {string} */ text) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  const csp = [
    "default-src 'none'",
    `style-src ${hash(STYLE)}`,
    ...(opts.script ? [`script-src ${hash(opts.script)}`, "connect-src 'self'"] : []),
    // Browsers also apply this to where the form's answer sends them, so the app's own address has to be on it.
    `form-action ${opts.formTo ? `'self' ${opts.formTo}` : "'none'"}`,
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${STYLE}</style><main>${main}</main>${opts.script ? `<script>${opts.script}</script>` : ''}</html>`;
  return new Response(html, {
    status: opts.status ?? 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': csp,
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** @param {Record<string, string>} q the sign-in request, carried through the form @param {string[]} allow @param {string} [problem] */
export function signInPage(q, allow, problem) {
  const to = new URL(q.redirect_uri);
  const fields = ['response_type', 'client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource']
    .filter((name) => q[name] !== undefined)
    .map((name) => `<input type="hidden" name="${name}" value="${esc(q[name])}">`)
    .join('');
  const local = to.protocol === 'http:';
  return page(
    'Connect EmailBison',
    `<h1>Connect EmailBison</h1>
<p><strong>${esc(to.host)}</strong> will be able to:</p>
<ul>${allow.map((g) => `<li>${CAN[/** @type {keyof typeof CAN} */ (g)]}</li>`).join('')}</ul>
${local ? '<p class="problem">This is a program on this computer. Go on only if you just started it yourself.</p>' : ''}
${problem ? `<p class="problem" role="alert">${esc(problem)}</p>` : ''}
<form method="post" action="/authorize">${fields}
<label for="password">Connector password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button>Connect</button></form>
<p class="quiet">This is the password you saved in the host's settings, not your EmailBison one. Close this page if you didn't start this.</p>`,
    { status: problem ? 401 : 200, formTo: to.origin },
  );
}

/** @param {string} title @param {string[]} lines @param {number} status */
export function messagePage(title, lines, status) {
  return page(title, `<h1>${esc(title)}</h1>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}`, { status });
}

/** Runs in the owner's browser: asks for one part at a time, merges people across parts, and saves one file. */
const EXPORT_SCRIPT = `
const pass = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
const say = document.getElementById('say'), go = document.getElementById('go');
const people = new Map();
let place, finished = false;
function merge(p) {
  const old = people.get(p.email);
  if (!old) return void people.set(p.email, p);
  if (p.first < old.first) old.first = p.first;
  if (p.last > old.last) old.last = p.last;
  old.company = old.company || p.company;
  old.emails += p.emails;
  for (const c of p.campaigns) if (!old.campaigns.includes(c)) old.campaigns.push(c);
}
function cell(v) {
  let t = String(v);
  if (/^[=+\\-@\\t\\r]/.test(t)) t = "'" + t;
  return /[",\\n\\r]/.test(t) ? '"' + t.replaceAll('"', '""') + '"' : t;
}
function save() {
  const rows = [['email','company','first_emailed','last_emailed','emails_sent','campaign_ids']];
  for (const p of people.values()) rows.push([p.email, p.company, p.first.slice(0,10), p.last.slice(0,10), p.emails, p.campaigns.join(' ')]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(cell).join(',')).join('\\n')], { type: 'text/csv' }));
  a.download = 'emailed-people.csv';
  a.click();
}
async function part() {
  const res = await fetch('/export/part', { method: 'POST', headers: { authorization: 'Bearer ' + pass, 'content-type': 'application/json' }, body: JSON.stringify({ continue_from: place }) });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error), { final: res.status === 401 });
  return body;
}
go.onclick = async () => {
  if (finished) return save();
  go.disabled = true;
  for (let misses = 0; ;) {
    try {
      const body = await part();
      misses = 0;
      body.people.forEach(merge);
      place = body.continue_from;
      say.textContent = people.size.toLocaleString() + ' people so far, ' + body.campaigns_finished + ' of ' + body.campaigns + ' campaigns finished. Keep this page open.';
      if (body.done) break;
    } catch (err) {
      if (err.final || ++misses > 5) {
        say.textContent = (err.final ? err.message : 'It stopped: ' + err.message + ' What was gathered is kept.');
        go.disabled = err.final;
        go.textContent = 'Carry on';
        return;
      }
      await new Promise(r => setTimeout(r, 2000 * misses));
    }
  }
  finished = true;
  say.textContent = 'Done: ' + people.size.toLocaleString() + ' people.';
  go.disabled = false;
  go.textContent = 'Save the file';
  save();
};
if (!pass) { say.textContent = 'This page needs a fresh link. Ask for a new one.'; go.disabled = true; }
`;

export const exportPage = () =>
  page(
    'Export',
    `<h1>Everyone these campaigns have emailed</h1><p id="say">Gathers the list and saves it as one CSV file.</p><button id="go">Start</button>`,
    { script: EXPORT_SCRIPT },
  );

const ESCAPES = /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' });
const esc = (/** @type {string} */ text) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

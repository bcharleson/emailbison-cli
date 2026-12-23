// A made-up EmailBison: 15 items a page, cursor paging, and failures on demand. No real data or address.
export const KEY = 'made-up-emailbison-key-123';
export const BASE = 'https://bison.example';

export function fakeBison({ perCampaign = 40, campaigns = ['Acme agencies', 'Something else', 'acme founders'] } = {}) {
  /** @type {{ method: string, url: URL, headers: Record<string, string>, body: any }[]} */
  const calls = [];
  /** @type {((n: number, url: URL) => Response | 'drop' | undefined)[]} */
  const trouble = [];

  const mails = (/** @type {number} */ c) => [
    ...Array.from({ length: perCampaign }, (_, i) => mail(c, i, '2026-10-01', 'sent')),
    ...Array.from({ length: Math.ceil(perCampaign / 2) }, (_, i) => mail(c, i, '2026-10-08', 'sent')),
    mail(c, 1_000_000, null, 'scheduled'),
  ];

  /** @type {typeof fetch} */
  const fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = /** @type {Record<string, string>} */ (init?.headers);
    calls.push({ method: init?.method ?? 'GET', url, headers, body: init?.body });
    for (const t of trouble) {
      const r = t(calls.length, url);
      if (r === 'drop') throw new TypeError('fetch failed');
      if (r) return r;
    }
    if (headers.authorization !== `Bearer ${KEY}`) return Response.json({ error: 'invalid_token' }, { status: 401 });
    if (url.pathname === '/api/campaigns') {
      return paged(url, campaigns.map((name, i) => ({ id: i + 1, name, status: 'Paused', total_leads_contacted: perCampaign })));
    }
    const id = url.pathname.match(/^\/api\/campaigns\/(\d+)\/scheduled-emails$/)?.[1];
    if (id) return paged(url, mails(Number(id)));
    return Response.json({ data: { success: true } });
  };
  return { fetch, calls, trouble };
}

/** Person 0 of every campaign is the same person, so merging across campaigns can be checked. */
function mail(/** @type {number} */ c, /** @type {number} */ i, /** @type {string | null} */ day, /** @type {string} */ status) {
  const email = i === 0 ? 'Shared@Example.com' : `person${i}@campaign${c}.example`;
  return { id: c * 1e7 + i, status, sent_at: day && `${day}T15:00:00.000000Z`, lead: { email, company: i === 1 ? '=Cmd, "Inc"' : `Company ${i}` } };
}

function paged(/** @type {URL} */ url, /** @type {any[]} */ items) {
  const from = Number(url.searchParams.get('cursor')?.slice(1) ?? 0);
  const to = from + 15;
  return Response.json({
    data: items.slice(from, to),
    links: { first: null, last: null },
    meta: { per_page: 15, next_cursor: to < items.length ? `c${to}` : null, prev_cursor: null },
  });
}

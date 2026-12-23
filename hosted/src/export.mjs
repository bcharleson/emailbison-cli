import { annotationsFor } from './tools.mjs';

/** A chunk stops here and hands back where it was, well inside the time a host or an app allows for one call. */
const BUDGET_MS = 40_000;
const DEFAULT_PEOPLE = 500;
const MAX_PEOPLE = 2000;

/** @typedef {{ email: string, company: string, first: string, last: string, emails: number, campaigns: number[] }} Person */
/** @typedef {{ i: number, cursor?: string }} Place where the export is: which campaign, and the page inside it */

/**
 * Reads the next part of "everyone these campaigns have emailed". Each call is short and ends with the place to go on
 * from, so tens of thousands of people are many small calls and a failure costs one page, not the whole export.
 *
 * It reads each campaign's emails and keeps the ones with a sent date, because a campaign's list of people has no date
 * and also holds people who were never emailed.
 *
 * @param {(req: any) => Promise<any>} bison
 * @param {number[]} campaigns
 * @param {Place} place
 * @param {{ people?: number, now?: () => number }} [opts]
 */
export async function exportChunk(bison, campaigns, place, opts = {}) {
  const now = opts.now ?? Date.now;
  const stopAt = now() + BUDGET_MS;
  const limit = Math.min(opts.people ?? DEFAULT_PEOPLE, MAX_PEOPLE);
  /** @type {Map<string, Person>} */
  const people = new Map();
  let { i, cursor } = place;
  let warning;

  while (i < campaigns.length && people.size < limit && now() < stopAt) {
    let page;
    try {
      page = await bison({
        method: 'GET',
        path: `/api/campaigns/${campaigns[i]}/scheduled-emails`,
        query: { pagination_type: 'cursor', cursor },
      });
    } catch (err) {
      // Keep what we have. The next call starts at the page that failed.
      if (!people.size) throw err;
      warning = `Stopped early: ${err instanceof Error ? err.message : err}`;
      break;
    }
    for (const mail of page.data ?? []) add(people, mail, campaigns[i]);
    const next = page.meta?.next_cursor;
    if (next && next === cursor) throw new Error('EmailBison returned the same page twice, so the export stopped.');
    cursor = next || undefined;
    if (!cursor) i++;
  }
  const done = i >= campaigns.length;
  return { people: [...people.values()], done, place: done ? null : { i, cursor }, campaigns_finished: i, ...(warning ? { warning } : {}) };
}

function add(/** @type {Map<string, Person>} */ people, /** @type {any} */ mail, /** @type {number} */ campaign) {
  const email = String(mail.lead?.email ?? '').trim().toLowerCase();
  const sent = mail.sent_at;
  if (!email || !sent) return;
  const p = people.get(email);
  if (!p) {
    people.set(email, { email, company: mail.lead.company ?? '', first: sent, last: sent, emails: 1, campaigns: [campaign] });
    return;
  }
  if (sent < p.first) p.first = sent;
  if (sent > p.last) p.last = sent;
  p.company ||= mail.lead.company ?? '';
  p.emails++;
  if (!p.campaigns.includes(campaign)) p.campaigns.push(campaign);
}

/** Matches names here rather than with EmailBison's own search, so a miss can't silently drop a campaign. */
async function findCampaigns(/** @type {(req: any) => Promise<any>} */ bison, /** @type {string} */ words) {
  const found = [];
  let cursor;
  do {
    const page = /** @type {any} */ (await bison({ method: 'GET', path: '/api/campaigns', query: { pagination_type: 'cursor', cursor } }));
    for (const c of page.data ?? []) {
      if (String(c.name).toLowerCase().includes(words.toLowerCase())) {
        found.push({ id: c.id, name: c.name, status: c.status, people_contacted: c.total_leads_contacted });
      }
    }
    const next = page.meta?.next_cursor || undefined;
    if (next && next === cursor) throw new Error('EmailBison returned the same page of campaigns twice.');
    cursor = next;
  } while (cursor);
  return found;
}

const LIMITS =
  'Leaves out people removed from a campaign and campaigns that were deleted, because EmailBison no longer lists them.';

const which = {
  campaign_ids: { type: 'array', items: { type: 'integer' }, description: 'The campaigns to export.' },
  campaign_name_contains: { type: 'string', description: 'Or: every campaign whose name holds these words, for example Acme.' },
};

export const exportTools = [
  {
    group: 'read',
    definition: {
      name: 'export_emailed_people',
      title: 'Export everyone emailed',
      description:
        `Everyone that chosen campaigns have emailed, with email, company, first and last email date. Returns CSV in parts: call again with continue_from until done is true, then merge rows with the same email. For more than about 2,000 people use export_download_page instead. ${LIMITS}`,
      inputSchema: {
        type: 'object',
        properties: {
          ...which,
          people: { type: 'integer', description: `People per part. ${DEFAULT_PEOPLE} unless set, ${MAX_PEOPLE} at most.` },
          continue_from: { type: 'string', description: 'The continue_from of the previous part. Pass the same campaign_ids with it.' },
        },
        additionalProperties: false,
      },
      annotations: { title: 'Export everyone emailed', ...annotationsFor('read') },
    },
    /** @param {any} input @param {Context} ctx */
    async run(input, { bison }) {
      const { ids, campaigns } = await resolve(bison, input);
      const part = await exportChunk(bison, ids, readPlace(input.continue_from, ids), { people: input.people });
      return {
        ...(campaigns ? { campaigns } : {}),
        campaign_ids: ids,
        done: part.done,
        ...(part.place ? { continue_from: writePlace(part.place) } : {}),
        ...(part.warning ? { warning: part.warning } : {}),
        people_in_this_part: part.people.length,
        csv: toCsv(part.people),
      };
    },
  },
  {
    group: 'read',
    definition: {
      name: 'export_download_page',
      title: 'Make a download page for an export',
      description:
        `Makes a private page, good for 30 minutes, that gathers everyone chosen campaigns have emailed and saves one CSV file. Works for tens of thousands of people and carries on after a dropped connection. Give the address only to the owner: whoever opens it can download the list. ${LIMITS}`,
      inputSchema: { type: 'object', properties: which, additionalProperties: false },
      annotations: { title: 'Make a download page for an export', ...annotationsFor('read') },
    },
    /** @param {any} input @param {Context} ctx */
    async run(input, { bison, auth, origin }) {
      const { ids, campaigns } = await resolve(bison, input);
      // The pass sits after the #, which browsers never send, so it stays out of every server's logs.
      return { page: `${origin}/export#${auth.signExport(ids)}`, good_for_minutes: 30, campaign_ids: ids, ...(campaigns ? { campaigns } : {}) };
    },
  },
];

/** @typedef {{ bison: (req: any) => Promise<any>, auth: ReturnType<import('./auth.mjs').createAuth>, origin: string }} Context */

async function resolve(/** @type {(req: any) => Promise<any>} */ bison, /** @type {any} */ input) {
  if (input.campaign_ids?.length) return { ids: /** @type {number[]} */ (input.campaign_ids) };
  if (!input.campaign_name_contains?.trim()) throw new Error('Name the campaigns with campaign_ids or campaign_name_contains.');
  if (input.continue_from) throw new Error('Pass the campaign_ids from the first part together with continue_from.');
  const campaigns = await findCampaigns(bison, input.campaign_name_contains.trim());
  if (!campaigns.length) throw new Error('No campaign has those words in its name.');
  return { ids: campaigns.map((c) => c.id), campaigns };
}

export const writePlace = (/** @type {Place} */ place) => Buffer.from(JSON.stringify(place)).toString('base64url');

/** @param {unknown} text @param {number[]} campaigns @returns {Place} */
export function readPlace(text, campaigns) {
  if (!text) return { i: 0 };
  try {
    const { i, cursor } = JSON.parse(Buffer.from(String(text), 'base64url').toString('utf8'));
    if (Number.isInteger(i) && i >= 0 && i < campaigns.length && (cursor === undefined || typeof cursor === 'string')) return { i, cursor };
  } catch {
    // falls through to the message below
  }
  throw new Error('continue_from is not valid. Copy it exactly from the previous part.');
}

export function toCsv(/** @type {Person[]} */ people) {
  const rows = people.map((p) => [p.email, p.company, p.first.slice(0, 10), p.last.slice(0, 10), p.emails, p.campaigns.join(' ')]);
  return [['email', 'company', 'first_emailed', 'last_emailed', 'emails_sent', 'campaign_ids'], ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

/** Quotes a cell, and stops a company name that starts like a formula from running in a spreadsheet. */
function cell(/** @type {unknown} */ value) {
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

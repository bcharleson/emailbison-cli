const TIMEOUT_MS = 30_000;
const TRIES = 5;
/** No new try after this long, so one call always ends well before the host cuts it off. */
const GIVE_UP_MS = 45_000;

export class BisonError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * Calls EmailBison. A GET is tried again after a rate limit, a server error or a dropped connection. Anything that
 * writes is only tried again after a rate limit, because EmailBison may already have done it, and a second try could
 * send the same email twice.
 *
 * @param {{ apiKey: string, baseUrl: string }} config
 * @param {{ fetch?: typeof fetch, sleep?: (ms: number) => Promise<unknown> }} [deps]
 */
export function createBison(config, deps = {}) {
  const send = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  /** EmailBison's answers should never hold the key. If one does, it stops here. */
  const hideKey = (/** @type {string} */ text) => text.split(config.apiKey).join('[hidden]');

  /** @param {{ method: string, path: string, query?: Record<string, unknown>, body?: Record<string, unknown>, multipart?: boolean }} req */
  return async function call({ method, path, query, body, multipart }) {
    const url = new URL(path, config.baseUrl);
    if (query) url.search = encodeQuery(query).toString();

    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
      const last = attempt >= TRIES || Date.now() - started > GIVE_UP_MS;
      /** @type {Record<string, string>} */
      const headers = { accept: 'application/json', authorization: `Bearer ${config.apiKey}` };
      /** @type {string | FormData | undefined} */
      let payload;
      if (body && multipart) payload = encodeForm(body);
      else if (body) {
        payload = JSON.stringify(body);
        headers['content-type'] = 'application/json';
      }

      let res;
      let text;
      try {
        res = await send(url, { method, headers, body: payload, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
        text = hideKey(await res.text());
      } catch {
        if (method === 'GET' && !last) {
          await sleep(500 * 2 ** attempt);
          continue;
        }
        throw new BisonError(
          method === 'GET'
            ? 'EmailBison did not answer.'
            : 'EmailBison did not answer. It may still have done this, so check before you try again.',
        );
      }

      if (res.ok) {
        if (!text) return { success: true };
        try {
          return JSON.parse(text);
        } catch {
          return { data: text };
        }
      }

      if (!last && (res.status === 429 || (method === 'GET' && res.status >= 500))) {
        await sleep(waitFor(res, text) ?? 500 * 2 ** attempt);
        continue;
      }
      throw new BisonError(explain(res.status, text), res.status);
    }
  };
}

function waitFor(/** @type {Response} */ res, /** @type {string} */ text) {
  const seconds = Number(res.headers.get('retry-after') ?? parse(text)?.retry_after);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 20) * 1000 : undefined;
}

function explain(/** @type {number} */ status, /** @type {string} */ text) {
  const body = parse(text);
  const detail = body?.data?.message ?? body?.message ?? body?.error ?? '';
  const fields = body?.errors ?? body?.fields;
  const said = [detail, fields && JSON.stringify(fields)].filter(Boolean).join(' ').slice(0, 2000);
  const lead =
    status === 401 ? 'EmailBison refused the API key saved on the server.'
    : status === 403 ? 'The API key saved on the server is not allowed to do this.'
    : status === 404 ? 'EmailBison could not find that.'
    : status === 429 ? 'EmailBison is limiting requests. Try again in a minute.'
    : `EmailBison answered with an error (${status}).`;
  return said ? `${lead} It said: ${said}` : lead;
}

function parse(/** @type {string} */ text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** `filters.opens.value` becomes `filters[opens][value]`, lists become `tag_ids[0]`, as EmailBison's docs show. */
export function encodeQuery(/** @type {Record<string, unknown>} */ query) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    const [first, ...rest] = name.split('.');
    flatten(first + rest.map((part) => `[${part}]`).join(''), value, (k, v) => params.append(k, v));
  }
  return params;
}

export function encodeForm(/** @type {Record<string, unknown>} */ body) {
  const form = new FormData();
  for (const [name, value] of Object.entries(body)) {
    flatten(name, value, (k, v) => form.append(k, v), (k, file) =>
      form.append(k, new Blob([file.bytes], { type: file.type }), file.filename));
  }
  return form;
}

/**
 * @param {string} name @param {any} value
 * @param {(k: string, v: string) => void} add
 * @param {(k: string, f: { bytes: Uint8Array<ArrayBuffer>, filename: string, type: string }) => void} [addFile]
 */
function flatten(name, value, add, addFile) {
  if (value === undefined || value === null) return;
  if (value.bytes instanceof Uint8Array) addFile?.(name, value);
  else if (Array.isArray(value)) value.forEach((v, i) => flatten(`${name}[${i}]`, v, add, addFile));
  else if (typeof value === 'object') for (const [k, v] of Object.entries(value)) flatten(`${name}[${k}]`, v, add, addFile);
  else add(name, typeof value === 'boolean' ? (value ? '1' : '0') : String(value));
}

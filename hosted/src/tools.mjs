import { Buffer } from 'node:buffer';
import { catalog } from './catalog.mjs';

/** @typedef {{ name: string, type: string, required?: boolean, enum?: any[], desc?: string, items?: Param[] }} Param */
/** @typedef {{ name: string, group: string, method: string, path: string, summary: string, notes?: string, deprecated?: boolean,
 *   ability?: string, path_params?: Param[], query?: Param[], body?: Param[], paged?: string, multipart?: boolean, added?: boolean }} Endpoint */

const WARNING = {
  change: 'Changes data in EmailBison.',
  send: 'Sends email, or starts or adds to sending.',
  delete: 'Deletes data in EmailBison. This cannot be undone.',
  admin: 'Changes accounts, access or where data goes.',
};

/** @type {Param[]} */
const PAGE = [{ name: 'page', type: 'integer', desc: 'Page number. Pages hold 15 items, and EmailBison stops at page 1000.' }];
/** @type {Param[]} */
const CURSOR = [{ name: 'cursor', type: 'string', desc: 'The next_cursor from the previous answer.' }];

const FILE = {
  type: 'object',
  properties: { filename: { type: 'string' }, content_base64: { type: 'string' }, content_type: { type: 'string' } },
  required: ['filename', 'content_base64'],
  additionalProperties: false,
};

/** @param {Endpoint} e @returns {Param[]} */
function queryOf(e) {
  return [
    ...(e.query ?? []),
    ...(e.paged === 'page' || e.paged === 'both' ? PAGE : []),
    ...(e.paged === 'cursor' || e.paged === 'both' ? CURSOR : []),
  ];
}

/** @param {Param} p @returns {Record<string, any>} */
function schemaOf(p) {
  const desc = p.desc ? { description: p.desc } : {};
  if (p.name === 'csv') return { type: 'string', description: `${p.desc ?? ''} Pass the CSV text, header line included.`.trim() };
  if (p.type === 'file') return { ...FILE, ...desc };
  if (p.type === 'array<file>') return { type: 'array', items: FILE, ...desc };
  const list = p.type.match(/^array<(\w+)>$/)?.[1];
  if (list) {
    const items = list === 'object' ? objectSchema(p.items ?? []) : { type: list, ...(p.enum ? { enum: p.enum } : {}) };
    return { type: 'array', items, ...desc };
  }
  if (p.type === 'object') return { ...objectSchema(p.items ?? []), ...desc };
  return { type: p.type.includes('|') ? p.type.split('|') : p.type, ...(p.enum ? { enum: p.enum } : {}), ...desc };
}

/** @param {Param[]} params */
function objectSchema(params) {
  const required = params.filter((p) => p.required).map((p) => p.name);
  return {
    type: 'object',
    properties: Object.fromEntries(params.map((p) => [p.name, schemaOf(p)])),
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}

/** @param {string} group */
export function annotationsFor(group) {
  return {
    readOnlyHint: group === 'read',
    destructiveHint: group === 'delete' || group === 'send' || group === 'admin',
    openWorldHint: group === 'send' || group === 'admin',
  };
}

export const tools = /** @type {Endpoint[]} */ (catalog).map((e) => {
  const params = [...(e.path_params ?? []), ...queryOf(e), ...(e.body ?? [])];
  const warning = WARNING[/** @type {keyof typeof WARNING} */ (e.group)];
  return {
    endpoint: e,
    group: e.group,
    definition: {
      name: e.name,
      title: e.summary,
      description: [e.deprecated && 'Deprecated by EmailBison, use the v1_1 tool.', `${e.summary}.`, warning, e.notes].filter(Boolean).join(' '),
      inputSchema: objectSchema(params),
      annotations: { title: e.summary, ...annotationsFor(e.group) },
    },
  };
});

/**
 * Checks a value against the small part of JSON Schema used above, and turns "12" into 12 and "true" into true, which
 * models often send. Throws a message that says what to fix.
 * @param {Record<string, any>} schema @param {any} value @param {string} at @returns {any}
 */
export function check(schema, value, at) {
  const types = [schema.type].flat();
  if (types.includes('integer') && typeof value === 'string' && /^\d{1,15}$/.test(value)) value = Number(value);
  if (types.includes('boolean') && (value === 'true' || value === 'false')) value = value === 'true';

  const ok = types.some((t) =>
    t === 'integer' ? Number.isInteger(value)
    : t === 'array' ? Array.isArray(value)
    : t === 'object' ? value !== null && typeof value === 'object' && !Array.isArray(value)
    : typeof value === t);
  if (!ok) throw new Error(`${at} must be ${types.join(' or ')}.`);
  if (schema.enum && !schema.enum.includes(value)) throw new Error(`${at} must be one of: ${schema.enum.join(', ')}.`);
  if (Array.isArray(value)) return value.map((v, i) => check(schema.items, v, `${at}[${i}]`));
  if (typeof value !== 'object') return value;

  /** @type {Record<string, any>} */
  const out = {};
  const names = Object.keys(schema.properties);
  for (const [name, v] of Object.entries(value)) {
    if (!Object.hasOwn(schema.properties, name)) throw new Error(`${at} has no "${name}". It takes: ${names.join(', ') || 'nothing'}.`);
    if (v !== null && v !== undefined) out[name] = check(schema.properties[name], v, name);
  }
  for (const name of schema.required ?? []) if (!(name in out)) throw new Error(`${at} needs "${name}".`);
  return out;
}

/** @param {(typeof tools)[number]} tool @param {any} args */
export function buildRequest(tool, args) {
  const e = tool.endpoint;
  const input = check(tool.definition.inputSchema, args ?? {}, tool.definition.name);
  const pick = (/** @type {Param[]} */ params) => {
    const found = params.filter((p) => p.name in input).map((p) => [p.name, toFile(p, input[p.name])]);
    return found.length ? Object.fromEntries(found) : undefined;
  };

  let path = e.path;
  for (const p of e.path_params ?? []) {
    const value = String(input[p.name]);
    // "." and ".." would point the call at a different endpoint.
    if (/^\.*$/.test(value)) throw new Error(`${p.name} is not valid.`);
    path = path.replace(`{${p.name}}`, encodeURIComponent(value));
  }
  const body = pick(e.body ?? []);
  return {
    method: e.method,
    path,
    query: pick(queryOf(e)),
    body,
    multipart: e.multipart || Boolean(body?.attachments?.length),
  };
}

/** @param {Param} p @param {any} value */
function toFile(p, value) {
  if (p.name === 'csv') return { bytes: new Uint8Array(Buffer.from(value, 'utf8')), filename: 'upload.csv', type: 'text/csv' };
  const file = (/** @type {any} */ f) => ({
    bytes: new Uint8Array(Buffer.from(f.content_base64, 'base64')),
    filename: f.filename,
    type: f.content_type ?? 'application/octet-stream',
  });
  if (p.type === 'file') return file(value);
  if (p.type === 'array<file>') return value.map(file);
  return value;
}

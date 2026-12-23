// Compares the tools with a newer copy of EmailBison's reference:
//   1. open https://dedi.emailbison.com/api/reference and press "Download OpenAPI Document" (yaml)
//   2. node scripts/check-coverage.mjs path/to/openapi.yaml
import { readFileSync } from 'node:fs';
import { catalog } from '../src/catalog.mjs';

const same = (/** @type {string} */ path) => path.replace(/\{[^}]*\}/g, '{}');
const docs = new Set();
let path = '';
for (const line of readFileSync(process.argv[2], 'utf8').split('\n')) {
  path = line.match(/^ {2}'?(\/api[^':]*)'?:\s*$/)?.[1] ?? path;
  const method = line.match(/^ {4}(get|post|put|patch|delete):\s*$/)?.[1];
  if (path && method) docs.add(`${method.toUpperCase()} ${same(path)}`);
}
const ours = new Set(catalog.map((e) => `${e.method} ${same(e.path)}`));
const missing = [...docs].filter((d) => !ours.has(d));
const gone = [...ours].filter((o) => !docs.has(o));
console.log(`${docs.size} endpoints in the reference, ${ours.size} tools.`);
if (missing.length) console.log('Missing here:', missing);
if (gone.length) console.log('No longer in the reference:', gone);
process.exitCode = !docs.size || missing.length || gone.length ? 1 : 0;

/**
 * FR-I18N-01 CI check: every shipped language has exactly the keys English has,
 * no empty strings, and placeholders match.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

type Tree = { [k: string]: string | Tree };
const load = (l: string): Tree => JSON.parse(readFileSync(path.resolve(__dirname, `../messages/${l}.json`), 'utf8')) as Tree;

function flatten(tree: Tree, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(key, v);
    else for (const [kk, vv] of flatten(v, key)) out.set(kk, vv);
  }
  return out;
}
const placeholders = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort().join(',');

const base = flatten(load('en'));
const problems: string[] = [];
const languages = (JSON.parse(readFileSync(path.resolve(__dirname, '../messages/languages.json'), 'utf8')) as Array<{ code: string }>).map((l) => l.code);
for (const locale of languages.filter((l) => l !== 'en')) {
  const other = flatten(load(locale));
  for (const [k, v] of base) {
    const o = other.get(k);
    if (o === undefined) problems.push(`[${locale}] missing key ${k}`);
    else if (!o.trim()) problems.push(`[${locale}] empty value ${k}`);
    else if (placeholders(o) !== placeholders(v)) problems.push(`[${locale}] placeholder mismatch ${k}`);
  }
  for (const k of other.keys()) if (!base.has(k)) problems.push(`[${locale}] extra key ${k}`);
}
for (const [k, v] of base) if (!v.trim()) problems.push(`[en] empty value ${k}`);

if (problems.length) {
  console.error(problems.join('\n'));
  console.error(`\ni18n check failed: ${problems.length} problem(s)`);
  process.exit(1);
}
console.log(`i18n check passed: ${base.size} keys in en, hi`);

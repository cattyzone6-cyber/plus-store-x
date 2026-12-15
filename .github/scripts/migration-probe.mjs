// Compares each migration with a schema dump and reports whether what it creates is already there.
// Used by the client sync's "check" mode, for databases whose migrations were run by hand and so are
// not recorded in the migration history.
//
//   node .github/scripts/migration-probe.mjs <schema.sql> [migrations dir]
//
// It reads only names (tables, columns, functions, indexes) — data-only migrations show as "no marker".
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [dumpPath, dir = 'supabase/migrations'] = process.argv.slice(2);
const dump = readFileSync(dumpPath, 'utf8');
const lower = dump.toLowerCase();

const id = '"?(\\w+)"?';
const qual = `(?:"?public"?\\.)?${id}`;

// columns of each table as dumped: CREATE TABLE ... "public"."t" ( "col" type, ... );
const columns = new Map();
for (const m of dump.matchAll(/create table (?:if not exists )?"?public"?\."?(\w+)"?\s*\(([\s\S]*?)\n\);/gi)) {
  const cols = new Set([...m[2].matchAll(/^\s*"?(\w+)"?\s/gm)].map((c) => c[1].toLowerCase()));
  columns.set(m[1].toLowerCase(), cols);
}

function markers(sql) {
  const out = [];
  const clean = sql.replace(/--.*$/gm, '');
  for (const m of clean.matchAll(new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${qual}`, 'gi')))
    out.push({ what: `table ${m[1]}`, ok: columns.has(m[1].toLowerCase()) });
  for (const m of clean.matchAll(new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+${qual}`, 'gi')))
    out.push({ what: `function ${m[1]}`, ok: lower.includes(`function "public"."${m[1].toLowerCase()}"`) });
  for (const m of clean.matchAll(new RegExp(`create\\s+(?:unique\\s+)?index\\s+(?:concurrently\\s+)?(?:if\\s+not\\s+exists\\s+)?${id}`, 'gi')))
    out.push({ what: `index ${m[1]}`, ok: lower.includes(`index "${m[1].toLowerCase()}"`) || lower.includes(`index ${m[1].toLowerCase()} `) });
  // add column: tie each to the nearest "alter table X" before it
  for (const stmt of clean.split(';')) {
    const t = stmt.match(new RegExp(`alter\\s+table\\s+(?:only\\s+)?(?:if\\s+exists\\s+)?${qual}`, 'i'));
    if (!t) continue;
    for (const c of stmt.matchAll(new RegExp(`add\\s+column\\s+(?:if\\s+not\\s+exists\\s+)?${id}`, 'gi')))
      out.push({ what: `column ${t[1]}.${c[1]}`, ok: !!columns.get(t[1].toLowerCase())?.has(c[1].toLowerCase()) });
  }
  return out;
}

const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
console.log('Migration                                   In the database?');
for (const f of files) {
  const ms = markers(readFileSync(join(dir, f), 'utf8'));
  const found = ms.filter((m) => m.ok).length;
  let verdict;
  if (!ms.length) verdict = 'no marker (data/constraint changes only — check by hand)';
  else if (found === ms.length) verdict = `yes (${found}/${ms.length})`;
  else if (!found) verdict = `NO (0/${ms.length})`;
  else verdict = `PARTLY (${found}/${ms.length}) missing: ${ms.filter((m) => !m.ok).map((m) => m.what).slice(0, 4).join(', ')}`;
  console.log(`${f.replace(/\.sql$/, '').padEnd(44)}${verdict}`);
}

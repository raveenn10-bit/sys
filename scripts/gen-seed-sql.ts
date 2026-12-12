// Builds seed/seed.sql from the same seed code the app uses, so production D1
// can be seeded in one `wrangler d1 execute --file` call (avoids the per-request
// query limit of Workers Free).
import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { createSqlJsD1Adapter } from '../worker/db';
import { seedDatabase } from '../worker/seed';

const lit = (v: unknown) =>
  v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`;

async function main() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('PRAGMA foreign_keys = ON;');
  for (const f of fs.readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(fs.readFileSync(path.join('migrations', f), 'utf-8'));
  }
  await seedDatabase(createSqlJsD1Adapter(db));

  const out: string[] = ['PRAGMA defer_foreign_keys = true;'];
  const tables = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`)[0].values.map((r) => String(r[0]));
  // Only ever applied to an unseeded DB: clear any half-finished seed first.
  for (const t of [...tables].reverse()) out.push(`DELETE FROM "${t}";`);
  for (const t of tables) {
    const res = db.exec(`SELECT * FROM "${t}"`)[0];
    if (!res) continue;
    const cols = res.columns.map((c) => `"${c}"`).join(', ');
    for (const row of res.values) out.push(`INSERT OR IGNORE INTO "${t}" (${cols}) VALUES (${row.map(lit).join(', ')});`);
  }
  fs.mkdirSync('seed', { recursive: true });
  fs.writeFileSync('seed/seed.sql', out.join('\n') + '\n');
  console.log(`seed/seed.sql: ${out.length - 1 - tables.length} rows from ${tables.length} tables`);
}
main();

import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { serve } from '@hono/node-server';
import { createApp } from './index';
import { createSqlJsD1Adapter } from './db';
import { seedDatabase } from './seed';

const SQL = await initSqlJs();
const dbPath = path.resolve(process.cwd(), 'local-dev.db');
const sqlite = fs.existsSync(dbPath) ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
sqlite.run('PRAGMA foreign_keys = ON;');

for (const f of fs.readdirSync(path.resolve(process.cwd(), 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
  const sql = fs.readFileSync(path.resolve(process.cwd(), 'migrations', f), 'utf-8');
  if (f.startsWith('0001')) sqlite.exec(sql);
  else for (const stmt of sql.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean)) {
    try { sqlite.exec(stmt); } catch { /* already applied */ }
  }
}

const db = createSqlJsD1Adapter(sqlite);
await seedDatabase(db);

function persistDb() {
  fs.writeFileSync(dbPath, Buffer.from(sqlite.export()));
}
persistDb();

const app = createApp();
const port = Number(process.env.PORT || 8787);

console.log(`Sureshan Paint Center ERP API listening on http://127.0.0.1:${port}`);

serve({
  fetch: async (req) => {
    const res = await app.fetch(req, {
      DB: db,
      APP_ENV: 'development',
      TIMEZONE: 'Asia/Colombo',
      CURRENCY: 'LKR',
      ENABLE_DEMO_RESET: 'true',
      PHASE_2_PUBLIC_CATALOG: 'false',
    });
    if (req.method !== 'GET') persistDb();
    return res;
  },
  port,
});

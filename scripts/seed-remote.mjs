// Runs seed/seed.sql against the production D1 only when it has never been seeded.
import { execSync } from 'node:child_process';
const DB = 'sureshan-paint-erp-db';
const run = (cmd) => execSync(cmd, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'inherit'] });
const out = run(`npx wrangler d1 execute ${DB} --remote --json --command "SELECT COUNT(*) AS n FROM products"`);
const n = Number(JSON.parse(out)[0]?.results?.[0]?.n ?? 0);
if (n > 0) {
  console.log(`D1 already has ${n} products — skipping seed.`);
} else {
  console.log('Seeding production D1…');
  execSync(`npx wrangler d1 execute ${DB} --remote --file seed/seed.sql --yes`, { stdio: 'inherit' });
}

import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import { requireAuth, requirePermission } from '../middleware/auth';
import { findOrCreateLoyaltyAccount, getLoyaltyConfig, processLoyaltyExpiry } from '../services/loyalty';
import { generateId } from '../services/money';

export const loyaltyRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
loyaltyRoutes.use('*', requireAuth);

loyaltyRoutes.get('/', requirePermission('loyalty', 'view'), async (c) => {
  const user = c.get('user');
  const [config, accounts, txns] = await Promise.all([
    getLoyaltyConfig(c.env.DB, user.business_id),
    c.env.DB.prepare(
      `SELECT la.*, c.name AS customer_name
       FROM loyalty_accounts la
       LEFT JOIN customers c ON c.id = la.customer_id
       WHERE la.business_id = ?
       ORDER BY la.points_balance DESC LIMIT 100`
    )
      .bind(user.business_id)
      .all(),
    c.env.DB.prepare(
      `SELECT lt.*, la.phone, la.membership_number, b.name AS branch_name
       FROM loyalty_transactions lt
       JOIN loyalty_accounts la ON la.id = lt.loyalty_account_id
       LEFT JOIN branches b ON b.id = lt.branch_id
       ORDER BY lt.created_at DESC LIMIT 100`
    ).all(),
  ]);
  return c.json({ config, accounts: accounts.results, transactions: txns.results });
});

loyaltyRoutes.get('/lookup/:phone', requirePermission('loyalty', 'view'), async (c) => {
  const phone = (c.req.param('phone') || '').replace(/\s+/g, '');
  const acct = await c.env.DB.prepare(`SELECT * FROM loyalty_accounts WHERE phone = ?`).bind(phone).first();
  const config = await getLoyaltyConfig(c.env.DB, c.get('user').business_id);
  return c.json({ account: acct, config });
});

loyaltyRoutes.post('/adjust', requirePermission('loyalty', 'approve'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      phone: z.string().min(7),
      points_delta: z.number().int().refine((v) => v !== 0, 'Delta cannot be zero'),
      notes: z.string().min(3),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid loyalty adjustment' }, 400);

  const d = parsed.data;
  const acct = await findOrCreateLoyaltyAccount(c.env.DB, user.business_id, d.phone);
  if (d.points_delta < 0 && acct.points_balance + d.points_delta < 0) {
    return c.json({ error: 'Adjustment would result in negative loyalty balance' }, 400);
  }

  await c.env.DB.prepare(
    `UPDATE loyalty_accounts SET points_balance = points_balance + ?, updated_at = datetime('now') WHERE id = ?`
  )
    .bind(d.points_delta, acct.id)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO loyalty_transactions (id, loyalty_account_id, txn_type, points_delta, remaining_points, notes, approved_by, created_by)
     VALUES (?, ?, 'MANUAL_ADJUST', ?, ?, ?, ?, ?)`
  )
    .bind(generateId('ltx'), acct.id, d.points_delta, Math.max(0, d.points_delta), d.notes, user.id, user.id)
    .run();

  return c.json({ success: true, account_id: acct.id });
});

loyaltyRoutes.post('/run-expiry', requirePermission('loyalty', 'approve'), async (c) => {
  const res = await processLoyaltyExpiry(c.env.DB);
  return c.json(res);
});

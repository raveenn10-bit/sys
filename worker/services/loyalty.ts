import type { D1DatabaseLike, D1PreparedStatementLike } from '../types';
import { addMonthsIso, generateId, nowIso } from './money';

export interface LoyaltyConfig {
  enabled: boolean;
  earnCentsPerPoint: number;
  redeemCentsPerPoint: number;
  expiryMonths: number;
}

export async function getLoyaltyConfig(db: D1DatabaseLike, businessId: string): Promise<LoyaltyConfig> {
  const biz = await db
    .prepare(
      `SELECT loyalty_enabled, loyalty_earn_cents_per_point, loyalty_redeem_cents_per_point, loyalty_expiry_months
       FROM businesses WHERE id = ?`
    )
    .bind(businessId)
    .first<{
      loyalty_enabled: number;
      loyalty_earn_cents_per_point: number;
      loyalty_redeem_cents_per_point: number;
      loyalty_expiry_months: number;
    }>();

  return {
    enabled: Number(biz?.loyalty_enabled ?? 1) === 1,
    earnCentsPerPoint: biz?.loyalty_earn_cents_per_point ?? 10000,
    redeemCentsPerPoint: biz?.loyalty_redeem_cents_per_point ?? 100,
    expiryMonths: biz?.loyalty_expiry_months ?? 12,
  };
}

export async function findOrCreateLoyaltyAccount(
  db: D1DatabaseLike,
  businessId: string,
  phone: string,
  customerId?: string | null
): Promise<{ id: string; phone: string; points_balance: number; membership_number: string }> {
  const normalizedPhone = phone.replace(/\s+/g, '');
  const existing = await db
    .prepare(`SELECT id, phone, points_balance, membership_number FROM loyalty_accounts WHERE phone = ?`)
    .bind(normalizedPhone)
    .first<{ id: string; phone: string; points_balance: number; membership_number: string }>();

  if (existing) return existing;

  const id = generateId('loy');
  const membershipNumber = `SPC-${normalizedPhone.slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
  await db
    .prepare(
      `INSERT INTO loyalty_accounts (id, business_id, customer_id, phone, membership_number, points_balance)
       VALUES (?, ?, ?, ?, ?, 0)`
    )
    .bind(id, businessId, customerId ?? null, normalizedPhone, membershipNumber)
    .run();

  return { id, phone: normalizedPhone, points_balance: 0, membership_number: membershipNumber };
}

/**
 * Expires any EARN transactions whose expires_at < now, adjusting points_balance cleanly.
 */
export async function processLoyaltyExpiry(
  db: D1DatabaseLike,
  loyaltyAccountId?: string
): Promise<{ expiredCount: number; expiredPoints: number }> {
  const now = nowIso();
  const whereAcct = loyaltyAccountId ? 'AND loyalty_account_id = ?' : '';
  const query = `
    SELECT id, loyalty_account_id, remaining_points
    FROM loyalty_transactions
    WHERE txn_type = 'EARN' AND remaining_points > 0 AND expires_at IS NOT NULL AND expires_at < ?
    ${whereAcct}
  `;
  const stmt = loyaltyAccountId
    ? db.prepare(query).bind(now, loyaltyAccountId)
    : db.prepare(query).bind(now);
  const rows = await stmt.all<{ id: string; loyalty_account_id: string; remaining_points: number }>();

  let expiredPoints = 0;
  for (const row of rows.results) {
    const pts = row.remaining_points;
    await db.prepare(`UPDATE loyalty_transactions SET remaining_points = 0 WHERE id = ?`).bind(row.id).run();
    await db
      .prepare(
        `UPDATE loyalty_accounts
         SET points_balance = MAX(0, points_balance - ?),
             lifetime_expired = lifetime_expired + ?,
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(pts, pts, row.loyalty_account_id)
      .run();
    await db
      .prepare(
        `INSERT INTO loyalty_transactions (id, loyalty_account_id, txn_type, points_delta, remaining_points, lkr_value_cents, notes)
         VALUES (?, ?, 'EXPIRE', ?, 0, 0, ?)`
      )
      .bind(generateId('ltx'), row.loyalty_account_id, -pts, `12-month expiry of batch ${row.id}`)
      .run();
    expiredPoints += pts;
  }

  return { expiredCount: rows.results.length, expiredPoints };
}

const JX = (k: string) => `json_extract(j.value,'$.${k}')`;

/** Statements that credit earned points; commit in the same batch as the invoice. */
export async function planEarn(
  db: D1DatabaseLike,
  cfg: LoyaltyConfig,
  params: { businessId: string; branchId: string; phone: string; customerId?: string | null; invoiceId: string; eligibleAmountCents: number; userId: string }
): Promise<{ points: number; statements: D1PreparedStatementLike[] }> {
  if (!cfg.enabled || params.eligibleAmountCents <= 0 || cfg.earnCentsPerPoint <= 0) return { points: 0, statements: [] };
  const points = Math.floor(params.eligibleAmountCents / cfg.earnCentsPerPoint);
  if (points <= 0) return { points: 0, statements: [] };
  const acct = await findOrCreateLoyaltyAccount(db, params.businessId, params.phone, params.customerId);
  return {
    points,
    statements: [
      db
        .prepare(`UPDATE loyalty_accounts SET points_balance = points_balance + ?1, lifetime_earned = lifetime_earned + ?1, updated_at = datetime('now') WHERE id = ?2`)
        .bind(points, acct.id),
      db
        .prepare(
          `INSERT INTO loyalty_transactions (id, loyalty_account_id, branch_id, invoice_id, txn_type, points_delta, remaining_points, lkr_value_cents, expires_at, idempotency_key, notes, created_by)
           VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          generateId('ltx'), acct.id, params.branchId, params.invoiceId, points, points, points * cfg.redeemCentsPerPoint, addMonthsIso(cfg.expiryMonths),
          `earn_${params.invoiceId}`, `Points earned on invoice ${params.invoiceId}`, params.userId
        ),
    ],
  };
}

/** Statements that spend points. CHECK (points_balance >= 0) aborts the whole bill if the points were spent elsewhere. */
export async function planRedeem(
  db: D1DatabaseLike,
  cfg: LoyaltyConfig,
  params: { branchId: string; phone: string; invoiceId: string; pointsToRedeem: number; maxDiscountCents: number; userId: string }
): Promise<{ points: number; discountCents: number; statements: D1PreparedStatementLike[] }> {
  if (!cfg.enabled) throw new Error('LOYALTY_DISABLED: Loyalty module is currently disabled');
  const acct = await db
    .prepare(`SELECT id, points_balance FROM loyalty_accounts WHERE phone = ? AND is_active = 1`)
    .bind(params.phone.replace(/\s+/g, ''))
    .first<{ id: string; points_balance: number }>();
  if (!acct) throw new Error('LOYALTY_NOT_FOUND: Loyalty account not found for phone number');
  const expired = await processLoyaltyExpiry(db, acct.id);
  if (acct.points_balance - expired.expiredPoints < params.pointsToRedeem) {
    throw new Error('INSUFFICIENT_LOYALTY_POINTS: Customer does not have enough active loyalty points');
  }
  // Never burn more points than the bill is worth
  const points = Math.min(params.pointsToRedeem, Math.ceil(params.maxDiscountCents / cfg.redeemCentsPerPoint));
  const discountCents = Math.min(params.maxDiscountCents, points * cfg.redeemCentsPerPoint);
  if (points <= 0) return { points: 0, discountCents: 0, statements: [] };

  const earn = await db
    .prepare(
      `SELECT id, remaining_points FROM loyalty_transactions WHERE loyalty_account_id = ? AND txn_type = 'EARN' AND remaining_points > 0
       ORDER BY expires_at ASC, created_at ASC`
    )
    .bind(acct.id)
    .all<{ id: string; remaining_points: number }>();
  let left = points;
  const takes: Array<{ id: string; q: number }> = [];
  for (const r of earn.results) {
    if (left <= 0) break;
    const q = Math.min(left, r.remaining_points);
    takes.push({ id: r.id, q });
    left -= q;
  }
  return {
    points,
    discountCents,
    statements: [
      db
        .prepare(`UPDATE loyalty_accounts SET points_balance = points_balance - ?1, lifetime_redeemed = lifetime_redeemed + ?1, updated_at = datetime('now') WHERE id = ?2`)
        .bind(points, acct.id),
      db
        .prepare(
          `UPDATE loyalty_transactions SET remaining_points = MAX(0, remaining_points - (SELECT ${JX('q')} FROM json_each(?1) j WHERE ${JX('id')} = loyalty_transactions.id))
           WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`
        )
        .bind(JSON.stringify(takes)),
      db
        .prepare(
          `INSERT INTO loyalty_transactions (id, loyalty_account_id, branch_id, invoice_id, txn_type, points_delta, remaining_points, lkr_value_cents, idempotency_key, notes, created_by)
           VALUES (?, ?, ?, ?, 'REDEEM', ?, 0, ?, ?, ?, ?)`
        )
        .bind(
          generateId('ltx'), acct.id, params.branchId, params.invoiceId, -points, discountCents, `redeem_${params.invoiceId}`,
          `Points redeemed on invoice ${params.invoiceId}`, params.userId
        ),
    ],
  };
}

/** Takes back the points a returned sale had earned. */
export async function planReturnReversal(
  db: D1DatabaseLike,
  params: { branchId: string; invoiceId: string; returnId: string; refundRatio: number; userId: string }
): Promise<{ points: number; statements: D1PreparedStatementLike[] }> {
  const earn = await db
    .prepare(`SELECT id, loyalty_account_id, points_delta FROM loyalty_transactions WHERE invoice_id = ? AND txn_type = 'EARN' LIMIT 1`)
    .bind(params.invoiceId)
    .first<{ id: string; loyalty_account_id: string; points_delta: number }>();
  if (!earn) return { points: 0, statements: [] };
  const points = Math.min(earn.points_delta, Math.round(earn.points_delta * params.refundRatio));
  if (points <= 0) return { points: 0, statements: [] };
  return {
    points,
    statements: [
      db.prepare(`UPDATE loyalty_accounts SET points_balance = MAX(0, points_balance - ?), updated_at = datetime('now') WHERE id = ?`).bind(points, earn.loyalty_account_id),
      db.prepare(`UPDATE loyalty_transactions SET remaining_points = MAX(0, remaining_points - ?) WHERE id = ?`).bind(points, earn.id),
      db
        .prepare(
          `INSERT INTO loyalty_transactions (id, loyalty_account_id, branch_id, invoice_id, txn_type, points_delta, remaining_points, lkr_value_cents, idempotency_key, notes, created_by)
           VALUES (?, ?, ?, ?, 'RETURN_REVERSAL', ?, 0, 0, ?, ?, ?)`
        )
        .bind(
          generateId('ltx'), earn.loyalty_account_id, params.branchId, params.invoiceId, -points, `return_rev_${params.returnId}`,
          `Loyalty point reversal for sales return ${params.returnId}`, params.userId
        ),
    ],
  };
}

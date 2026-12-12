import type { D1DatabaseLike } from '../types';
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

export async function earnLoyaltyPoints(
  db: D1DatabaseLike,
  params: {
    businessId: string;
    branchId: string;
    phone: string;
    customerId?: string | null;
    invoiceId: string;
    eligibleAmountCents: number;
    userId: string;
  }
): Promise<number> {
  const cfg = await getLoyaltyConfig(db, params.businessId);
  if (!cfg.enabled || params.eligibleAmountCents <= 0 || cfg.earnCentsPerPoint <= 0) return 0;

  const points = Math.floor(params.eligibleAmountCents / cfg.earnCentsPerPoint);
  if (points <= 0) return 0;

  const acct = await findOrCreateLoyaltyAccount(db, params.businessId, params.phone, params.customerId);
  const expiresAt = addMonthsIso(cfg.expiryMonths);

  await db
    .prepare(
      `UPDATE loyalty_accounts
       SET points_balance = points_balance + ?,
           lifetime_earned = lifetime_earned + ?,
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(points, points, acct.id)
    .run();

  await db
    .prepare(
      `INSERT INTO loyalty_transactions (
        id, loyalty_account_id, branch_id, invoice_id, txn_type,
        points_delta, remaining_points, lkr_value_cents, expires_at, idempotency_key, notes, created_by
      ) VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('ltx'),
      acct.id,
      params.branchId,
      params.invoiceId,
      points,
      points,
      points * cfg.redeemCentsPerPoint,
      expiresAt,
      `earn_${params.invoiceId}`,
      `Points earned on invoice ${params.invoiceId}`,
      params.userId
    )
    .run();

  return points;
}

/**
 * Redeems loyalty points atomically with conditional balance guard & idempotency key to prevent double redemption.
 */
export async function redeemLoyaltyPoints(
  db: D1DatabaseLike,
  params: {
    businessId: string;
    branchId: string;
    phone: string;
    invoiceId: string;
    pointsToRedeem: number;
    userId: string;
  }
): Promise<{ redeemedPoints: number; discountCents: number }> {
  const cfg = await getLoyaltyConfig(db, params.businessId);
  if (!cfg.enabled) throw new Error('LOYALTY_DISABLED: Loyalty module is currently disabled');
  if (params.pointsToRedeem <= 0) return { redeemedPoints: 0, discountCents: 0 };

  const normalizedPhone = params.phone.replace(/\s+/g, '');
  const acct = await db
    .prepare(`SELECT id, points_balance FROM loyalty_accounts WHERE phone = ? AND is_active = 1`)
    .bind(normalizedPhone)
    .first<{ id: string; points_balance: number }>();
  if (!acct) throw new Error('LOYALTY_NOT_FOUND: Loyalty account not found for phone number');

  // Expire stale points first
  await processLoyaltyExpiry(db, acct.id);

  // Atomic balance deduction guard
  const upd = await db
    .prepare(
      `UPDATE loyalty_accounts
       SET points_balance = points_balance - ?,
           lifetime_redeemed = lifetime_redeemed + ?,
           updated_at = datetime('now')
       WHERE id = ? AND points_balance >= ?`
    )
    .bind(params.pointsToRedeem, params.pointsToRedeem, acct.id, params.pointsToRedeem)
    .run();

  if (upd.meta.changes === 0) {
    throw new Error('INSUFFICIENT_LOYALTY_POINTS: Customer does not have enough active loyalty points');
  }

  // Consume FIFO remaining_points on EARN rows
  let toConsume = params.pointsToRedeem;
  const earnRows = await db
    .prepare(
      `SELECT id, remaining_points FROM loyalty_transactions
       WHERE loyalty_account_id = ? AND txn_type = 'EARN' AND remaining_points > 0
       ORDER BY expires_at ASC, created_at ASC`
    )
    .bind(acct.id)
    .all<{ id: string; remaining_points: number }>();

  for (const row of earnRows.results) {
    if (toConsume <= 0) break;
    const take = Math.min(toConsume, row.remaining_points);
    await db
      .prepare(`UPDATE loyalty_transactions SET remaining_points = remaining_points - ? WHERE id = ?`)
      .bind(take, row.id)
      .run();
    toConsume -= take;
  }

  const discountCents = params.pointsToRedeem * cfg.redeemCentsPerPoint;
  await db
    .prepare(
      `INSERT INTO loyalty_transactions (
        id, loyalty_account_id, branch_id, invoice_id, txn_type,
        points_delta, remaining_points, lkr_value_cents, idempotency_key, notes, created_by
      ) VALUES (?, ?, ?, ?, 'REDEEM', ?, 0, ?, ?, ?, ?)`
    )
    .bind(
      generateId('ltx'),
      acct.id,
      params.branchId,
      params.invoiceId,
      -params.pointsToRedeem,
      discountCents,
      `redeem_${params.invoiceId}`,
      `Points redeemed on invoice ${params.invoiceId}`,
      params.userId
    )
    .run();

  return { redeemedPoints: params.pointsToRedeem, discountCents };
}

export async function reverseLoyaltyPointsForReturn(
  db: D1DatabaseLike,
  params: {
    businessId: string;
    branchId: string;
    invoiceId: string;
    returnId: string;
    refundRatio: number; // 0..1
    userId: string;
  }
): Promise<number> {
  const earnRow = await db
    .prepare(
      `SELECT id, loyalty_account_id, points_delta FROM loyalty_transactions
       WHERE invoice_id = ? AND txn_type = 'EARN' LIMIT 1`
    )
    .bind(params.invoiceId)
    .first<{ id: string; loyalty_account_id: string; points_delta: number }>();

  if (!earnRow || earnRow.points_delta <= 0) return 0;
  const pointsToReverse = Math.min(earnRow.points_delta, Math.round(earnRow.points_delta * params.refundRatio));
  if (pointsToReverse <= 0) return 0;

  await db
    .prepare(
      `UPDATE loyalty_accounts
       SET points_balance = MAX(0, points_balance - ?),
           updated_at = datetime('now')
       WHERE id = ?`
    )
    .bind(pointsToReverse, earnRow.loyalty_account_id)
    .run();

  await db
    .prepare(
      `INSERT INTO loyalty_transactions (
        id, loyalty_account_id, branch_id, invoice_id, txn_type,
        points_delta, remaining_points, lkr_value_cents, idempotency_key, notes, created_by
      ) VALUES (?, ?, ?, ?, 'RETURN_REVERSAL', ?, 0, 0, ?, ?, ?)`
    )
    .bind(
      generateId('ltx'),
      earnRow.loyalty_account_id,
      params.branchId,
      params.invoiceId,
      -pointsToReverse,
      `return_rev_${params.returnId}`,
      `Loyalty point reversal for sales return ${params.returnId}`,
      params.userId
    )
    .run();

  return pointsToReverse;
}

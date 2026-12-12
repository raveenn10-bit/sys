import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { addStockBatch, deductStockWithFifo } from '../services/inventory';
import { getDefaultBranchCashAccount, postFinancialTransaction } from '../services/accounting';
import {
  earnLoyaltyPoints,
  redeemLoyaltyPoints,
  reverseLoyaltyPointsForReturn,
} from '../services/loyalty';
import { addDaysIso, applyBps, generateId, mulQtyPriceCents } from '../services/money';

export const posRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
posRoutes.use('*', requireAuth);

const createInvoiceSchema = z.object({
  branch_id: z.string().min(1),
  customer_id: z.string().nullable().optional(),
  price_tier: z.enum(['RETAIL', 'WHOLESALE', 'MRP']).default('RETAIL'),
  items: z
    .array(
      z.object({
        product_id: z.string().min(1),
        variant_id: z.string().nullable().optional(),
        selling_unit_id: z.string().nullable().optional(),
        qty_milli: z.number().int().positive(), // e.g., 1000 = 1 unit, 350000 = 350ml if custom base unit
        custom_base_qty_milli: z.number().int().positive().optional(), // for custom fractional qty like 350ml, 1.25L, 2.75kg, 3.5m
        unit_price_cents: z.number().int().min(0).optional(),
        discount_type: z.enum(['FIXED', 'PERCENT']).default('FIXED'),
        discount_value: z.number().int().min(0).default(0), // cents if FIXED, bps if PERCENT
      })
    )
    .min(1),
  invoice_discount_type: z.enum(['FIXED', 'PERCENT']).default('FIXED'),
  invoice_discount_value: z.number().int().min(0).default(0),
  loyalty_phone: z.string().optional().nullable(),
  loyalty_points_to_redeem: z.number().int().min(0).default(0),
  payments: z
    .array(
      z.object({
        method: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'CHEQUE', 'CREDIT']),
        amount_cents: z.number().int().min(0),
        reference_number: z.string().optional().nullable(),
        cheque_number: z.string().optional().nullable(),
        cheque_bank: z.string().optional().nullable(),
        cheque_date: z.string().optional().nullable(),
      })
    )
    .min(1),
  idempotency_key: z.string().min(6).optional(),
  notes: z.string().optional().nullable(),
});

/**
 * Canonical Invoice Creation Endpoint
 * - Enforces branch isolation & idempotency (prevents duplicate invoices & double stock deduction)
 * - Calculates exact integer-cent totals & fractional base-unit deductions
 * - Validates customer credit limit & auto-computes due date
 * - Deducts stock atomically with FIFO batch cost allocation (prevents negative stock)
 * - Handles split payments, loyalty redemption & earning, shift cash drawer, and financial ledger
 */
posRoutes.post('/invoices', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = createInvoiceSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: 'Invalid invoice payload', details: parsed.error.flatten() }, 400);
  }
  const d = parsed.data;

  const branchCheck = assertBranchAccess(user, d.branch_id);
  if (!branchCheck.ok) return c.json({ error: branchCheck.message }, 403);

  // Idempotency guard: if this transaction was already committed, return the existing canonical invoice
  if (d.idempotency_key) {
    const existing = await c.env.DB.prepare(`SELECT * FROM sales_invoices WHERE idempotency_key = ?`)
      .bind(d.idempotency_key)
      .first<Record<string, unknown>>();
    if (existing) {
      const items = await c.env.DB.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ?`)
        .bind(existing.id)
        .all();
      return c.json({ invoice: existing, items: items.results, idempotent_replay: true }, 200);
    }
  }

  // Load branch & increment sequence
  const branch = await c.env.DB.prepare(`SELECT * FROM branches WHERE id = ? AND is_active = 1`)
    .bind(d.branch_id)
    .first<{ id: string; invoice_prefix: string; invoice_seq: number }>();
  if (!branch) return c.json({ error: 'Active branch not found' }, 404);

  const biz = await c.env.DB.prepare(`SELECT tax_enabled, tax_rate_bps FROM businesses WHERE id = ?`)
    .bind(user.business_id)
    .first<{ tax_enabled: number; tax_rate_bps: number }>();

  // Resolve items, prices, base quantities
  let subtotalCents = 0;
  let itemDiscountTotalCents = 0;

  interface ResolvedLine {
    product_id: string;
    variant_id: string | null;
    selling_unit_id: string | null;
    product_name_snapshot: string;
    unit_label_snapshot: string;
    qty_milli: number;
    base_qty_milli: number;
    unit_price_cents: number;
    discount_type: 'FIXED' | 'PERCENT';
    discount_value: number;
    discount_cents: number;
    line_total_cents: number;
  }

  const resolvedLines: ResolvedLine[] = [];

  for (const line of d.items) {
    const prod = await c.env.DB.prepare(
      `SELECT p.*, u.code AS base_unit_code FROM products p JOIN units u ON u.id = p.base_unit_id WHERE p.id = ? AND p.is_active = 1`
    )
      .bind(line.product_id)
      .first<Record<string, unknown>>();
    if (!prod) return c.json({ error: `Product not found: ${line.product_id}` }, 404);

    let unitPriceCents = 0;
    let baseQtyMilli = 0;
    let unitLabel = String(prod.base_unit_code);
    let qtyMilliForPrice = line.qty_milli;

    if (line.selling_unit_id) {
      const su = await c.env.DB.prepare(
        `SELECT * FROM product_selling_units WHERE id = ? AND product_id = ?`
      )
        .bind(line.selling_unit_id, line.product_id)
        .first<Record<string, unknown>>();
      if (!su) return c.json({ error: `Selling unit not found: ${line.selling_unit_id}` }, 404);

      unitLabel = String(su.label);
      const factor = Number(su.conversion_factor_milli);
      // baseQtyMilli = (line.qty_milli * factor) / 1000
      baseQtyMilli = Math.round((line.qty_milli * factor) / 1000);
      unitPriceCents =
        line.unit_price_cents !== undefined
          ? line.unit_price_cents
          : d.price_tier === 'WHOLESALE'
            ? Number(su.wholesale_cents)
            : d.price_tier === 'MRP'
              ? Number(su.mrp_cents)
              : Number(su.retail_cents);
    } else {
      // Direct base-unit or custom fractional quantity (e.g. 350ml, 1.25L, 2.75kg, 3.5m)
      baseQtyMilli = line.custom_base_qty_milli ?? line.qty_milli;
      qtyMilliForPrice = baseQtyMilli;
      unitPriceCents =
        line.unit_price_cents !== undefined
          ? line.unit_price_cents
          : d.price_tier === 'WHOLESALE'
            ? Number(prod.default_wholesale_cents)
            : d.price_tier === 'MRP'
              ? Number(prod.default_mrp_cents)
              : Number(prod.default_retail_cents);
    }

    const grossLineCents = mulQtyPriceCents(qtyMilliForPrice, unitPriceCents);
    const lineDiscCents =
      line.discount_type === 'PERCENT'
        ? applyBps(grossLineCents, line.discount_value)
        : Math.min(grossLineCents, line.discount_value);
    const lineTotalCents = Math.max(0, grossLineCents - lineDiscCents);

    subtotalCents += grossLineCents;
    itemDiscountTotalCents += lineDiscCents;

    resolvedLines.push({
      product_id: line.product_id,
      variant_id: line.variant_id ?? null,
      selling_unit_id: line.selling_unit_id ?? null,
      product_name_snapshot: String(prod.name),
      unit_label_snapshot: unitLabel,
      qty_milli: qtyMilliForPrice,
      base_qty_milli: baseQtyMilli,
      unit_price_cents: unitPriceCents,
      discount_type: line.discount_type,
      discount_value: line.discount_value,
      discount_cents: lineDiscCents,
      line_total_cents: lineTotalCents,
    });
  }

  const afterItemDisc = subtotalCents - itemDiscountTotalCents;
  const invoiceDiscountCents =
    d.invoice_discount_type === 'PERCENT'
      ? applyBps(afterItemDisc, d.invoice_discount_value)
      : Math.min(afterItemDisc, d.invoice_discount_value);

  const taxableBase = Math.max(0, afterItemDisc - invoiceDiscountCents);
  const taxCents = biz && Number(biz.tax_enabled) === 1 ? applyBps(taxableBase, Number(biz.tax_rate_bps)) : 0;

  const invoiceId = generateId('inv');

  // Optional Loyalty Redemption
  let loyaltyDiscountCents = 0;
  let loyaltyPointsRedeemed = 0;
  if (d.loyalty_points_to_redeem > 0) {
    if (!d.loyalty_phone) return c.json({ error: 'Loyalty phone number required to redeem points' }, 400);
    try {
      const red = await redeemLoyaltyPoints(c.env.DB, {
        businessId: user.business_id,
        branchId: d.branch_id,
        phone: d.loyalty_phone,
        invoiceId,
        pointsToRedeem: d.loyalty_points_to_redeem,
        userId: user.id,
      });
      loyaltyPointsRedeemed = red.redeemedPoints;
      loyaltyDiscountCents = Math.min(taxableBase + taxCents, red.discountCents);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : 'Loyalty redemption failed' }, 400);
    }
  }

  const totalCents = Math.max(0, taxableBase + taxCents - loyaltyDiscountCents);

  // Payment totals & Credit validation
  let nonCreditPaidCents = 0;
  let cashTenderedCents = 0;
  for (const p of d.payments) {
    if (p.method !== 'CREDIT') {
      nonCreditPaidCents += p.amount_cents;
    }
    if (p.method === 'CASH') {
      cashTenderedCents += p.amount_cents;
    }
  }

  const appliedPaidCents = Math.min(totalCents, nonCreditPaidCents);
  const changeCents = Math.max(0, nonCreditPaidCents - totalCents);
  const balanceDueCents = Math.max(0, totalCents - appliedPaidCents);

  // Validate customer credit limit & compute due date if balance_due > 0
  let dueDate: string | null = null;
  let customerPhoneForLoyalty = d.loyalty_phone ?? null;

  if (d.customer_id) {
    const cust = await c.env.DB.prepare(`SELECT * FROM customers WHERE id = ?`)
      .bind(d.customer_id)
      .first<Record<string, unknown>>();
    if (!cust) return c.json({ error: 'Customer not found' }, 404);
    if (!customerPhoneForLoyalty && cust.phone && String(cust.phone) !== '0770000000') {
      customerPhoneForLoyalty = String(cust.phone);
    }
    if (balanceDueCents > 0) {
      const limit = Number(cust.credit_limit_cents || 0);
      const currentBal = Number(cust.outstanding_balance_cents || 0);
      if (limit <= 0 || currentBal + balanceDueCents > limit) {
        return c.json(
          {
            error: `CREDIT_LIMIT_EXCEEDED: Customer credit limit is Rs. ${(limit / 100).toFixed(2)}, current balance Rs. ${(currentBal / 100).toFixed(2)}, requested credit Rs. ${(balanceDueCents / 100).toFixed(2)}`,
          },
          400
        );
      }
      const periodDays = Number(cust.credit_period_days || 30);
      dueDate = addDaysIso(periodDays);
    }
  } else if (balanceDueCents > 0) {
    return c.json({ error: 'A registered customer is required for credit or partial-payment sales' }, 400);
  }

  // Pre-verify stock availability & deduct atomically via FIFO
  const deductedForRollback: Array<{ productId: string; variantId: string | null; qtyBaseMilli: number; unitCostCents: number }> = [];
  let totalCogsCents = 0;
  const lineCogs: number[] = [];

  try {
    for (const line of resolvedLines) {
      const fifo = await deductStockWithFifo(c.env.DB, {
        branchId: d.branch_id,
        productId: line.product_id,
        variantId: line.variant_id,
        qtyBaseMilli: line.base_qty_milli,
        movementType: 'SALE',
        referenceType: 'INVOICE',
        referenceId: invoiceId,
        userId: user.id,
      });
      totalCogsCents += fifo.totalCogsCents;
      lineCogs.push(fifo.totalCogsCents);
      deductedForRollback.push({
        productId: line.product_id,
        variantId: line.variant_id,
        qtyBaseMilli: line.base_qty_milli,
        unitCostCents: fifo.avgUnitCostCents,
      });
    }
  } catch (err) {
    // Compensate any previously deducted lines in this invoice
    for (const r of deductedForRollback) {
      await addStockBatch(c.env.DB, {
        branchId: d.branch_id,
        productId: r.productId,
        variantId: r.variantId,
        qtyBaseMilli: r.qtyBaseMilli,
        unitCostCents: r.unitCostCents,
        batchNumber: `ROLLBACK-${invoiceId.slice(-6)}`,
        movementType: 'ADJUSTMENT_IN',
        referenceType: 'INVOICE_ROLLBACK',
        referenceId: invoiceId,
        notes: 'Automatic rollback after insufficient stock on sibling line item',
        userId: user.id,
      });
    }
    return c.json({ error: err instanceof Error ? err.message : 'Stock deduction failed' }, 409);
  }

  // Generate canonical sequential invoice number
  const nextSeq = Number(branch.invoice_seq) + 1;
  await c.env.DB.prepare(`UPDATE branches SET invoice_seq = ? WHERE id = ?`).bind(nextSeq, d.branch_id).run();
  const invoiceNumber = `${branch.invoice_prefix}-${nextSeq}`;

  const openShift = await c.env.DB.prepare(
    `SELECT id FROM cashier_shifts WHERE user_id = ? AND branch_id = ? AND status = 'OPEN' LIMIT 1`
  )
    .bind(user.id, d.branch_id)
    .first<{ id: string }>();

  const grossProfitCents = totalCents - totalCogsCents;
  const paymentStatus = balanceDueCents === 0 ? 'PAID' : appliedPaidCents > 0 ? 'PARTIAL' : 'UNPAID';

  // Earn loyalty points on paid non-loyalty net amount
  let loyaltyPointsEarned = 0;
  if (customerPhoneForLoyalty && totalCents > 0) {
    loyaltyPointsEarned = await earnLoyaltyPoints(c.env.DB, {
      businessId: user.business_id,
      branchId: d.branch_id,
      phone: customerPhoneForLoyalty,
      customerId: d.customer_id ?? null,
      invoiceId,
      eligibleAmountCents: totalCents,
      userId: user.id,
    });
  }

  // Insert canonical invoice record
  await c.env.DB.prepare(
    `INSERT INTO sales_invoices (
      id, business_id, branch_id, invoice_number, shift_id, customer_id, cashier_id, price_tier,
      subtotal_cents, item_discount_cents, invoice_discount_cents, tax_cents, loyalty_discount_cents,
      total_cents, paid_cents, balance_due_cents, change_cents, cogs_cents, gross_profit_cents,
      payment_status, status, due_date, loyalty_points_earned, loyalty_points_redeemed, idempotency_key, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?, ?)`
  )
    .bind(
      invoiceId,
      user.business_id,
      d.branch_id,
      invoiceNumber,
      openShift?.id ?? null,
      d.customer_id ?? null,
      user.id,
      d.price_tier,
      subtotalCents,
      itemDiscountTotalCents,
      invoiceDiscountCents,
      taxCents,
      loyaltyDiscountCents,
      totalCents,
      appliedPaidCents,
      balanceDueCents,
      changeCents,
      totalCogsCents,
      grossProfitCents,
      paymentStatus,
      dueDate,
      loyaltyPointsEarned,
      loyaltyPointsRedeemed,
      d.idempotency_key ?? null,
      d.notes ?? null
    )
    .run();

  // Insert invoice line items
  for (const [idx, line] of resolvedLines.entries()) {
    await c.env.DB.prepare(
      `INSERT INTO invoice_items (
        id, invoice_id, product_id, variant_id, selling_unit_id, product_name_snapshot, unit_label_snapshot,
        qty_milli, base_qty_milli, unit_price_cents, discount_type, discount_value, discount_cents, line_total_cents, cogs_cents
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        generateId('ii'),
        invoiceId,
        line.product_id,
        line.variant_id,
        line.selling_unit_id,
        line.product_name_snapshot,
        line.unit_label_snapshot,
        line.qty_milli,
        line.base_qty_milli,
        line.unit_price_cents,
        line.discount_type,
        line.discount_value,
        line.discount_cents,
        line.line_total_cents,
        lineCogs[idx]
      )
      .run();
  }

  // Record payments & update financial accounts / cashier shift drawer
  const cashAccId = await getDefaultBranchCashAccount(c.env.DB, d.branch_id, 'CASH');
  const bankAccId = await getDefaultBranchCashAccount(c.env.DB, d.branch_id, 'BANK');

  let remainingToApply = totalCents;
  for (const p of d.payments) {
    if (p.method === 'CREDIT') continue;
    const netAmount = Math.min(remainingToApply, p.amount_cents);
    remainingToApply -= netAmount;
    const accId = p.method === 'CASH' ? cashAccId : bankAccId ?? cashAccId;

    await c.env.DB.prepare(
      `INSERT INTO invoice_payments (
        id, invoice_id, branch_id, customer_id, payment_method, amount_cents,
        reference_number, cheque_number, cheque_bank, cheque_date, cheque_status, financial_account_id, received_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        generateId('ip'),
        invoiceId,
        d.branch_id,
        d.customer_id ?? null,
        p.method,
        netAmount,
        p.reference_number ?? null,
        p.cheque_number ?? null,
        p.cheque_bank ?? null,
        p.cheque_date ?? null,
        p.method === 'CHEQUE' ? 'RECEIVED' : null,
        accId,
        user.id
      )
      .run();

    if (accId && netAmount > 0 && p.method !== 'CHEQUE') {
      await c.env.DB.prepare(`UPDATE financial_accounts SET current_balance_cents = current_balance_cents + ? WHERE id = ?`)
        .bind(netAmount, accId)
        .run();
    }
    if (openShift && p.method === 'CASH' && netAmount > 0) {
      await c.env.DB.prepare(`UPDATE cashier_shifts SET expected_cash_cents = expected_cash_cents + ? WHERE id = ?`)
        .bind(netAmount, openShift.id)
        .run();
    }
  }

  // Update customer outstanding balance for credit portion
  if (d.customer_id && balanceDueCents > 0) {
    await c.env.DB.prepare(
      `UPDATE customers SET outstanding_balance_cents = outstanding_balance_cents + ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(balanceDueCents, d.customer_id)
      .run();
  }

  // Post auditable financial ledger entries (Revenue + COGS)
  await postFinancialTransaction(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    txnType: 'SALE_REVENUE',
    direction: 'MEMO',
    amountCents: totalCents,
    referenceType: 'INVOICE',
    referenceId: invoiceId,
    description: `POS Invoice ${invoiceNumber}`,
    userId: user.id,
  });

  if (totalCogsCents > 0) {
    await postFinancialTransaction(c.env.DB, {
      businessId: user.business_id,
      branchId: d.branch_id,
      txnType: 'COGS',
      direction: 'MEMO',
      amountCents: totalCogsCents,
      referenceType: 'INVOICE',
      referenceId: invoiceId,
      description: `FIFO COGS for Invoice ${invoiceNumber}`,
      userId: user.id,
    });
  }

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: d.branch_id,
    userId: user.id,
    action: 'CREATE_INVOICE',
    entityType: 'INVOICE',
    entityId: invoiceId,
    details: { invoice_number: invoiceNumber, total_cents: totalCents, payment_status: paymentStatus },
  });

  const created = await c.env.DB.prepare(`SELECT * FROM sales_invoices WHERE id = ?`).bind(invoiceId).first<Record<string, unknown>>();
  const createdItems = await c.env.DB.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ?`).bind(invoiceId).all();

  if (created && !user.can_view_cost_and_profit) {
    delete created.cogs_cents;
    delete created.gross_profit_cents;
  }

  return c.json({ invoice: created, items: createdItems.results }, 201);
});

posRoutes.get('/invoices', async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);
  const ph = scoped.branchIds.map(() => '?').join(',');

  const rows = await c.env.DB.prepare(
    `SELECT si.*, b.name AS branch_name, c.name AS customer_name, c.phone AS customer_phone, u.full_name AS cashier_name
     FROM sales_invoices si
     JOIN branches b ON b.id = si.branch_id
     LEFT JOIN customers c ON c.id = si.customer_id
     LEFT JOIN users u ON u.id = si.cashier_id
     WHERE si.branch_id IN (${ph})
     ORDER BY si.created_at DESC LIMIT 100`
  )
    .bind(...scoped.branchIds)
    .all<Record<string, unknown>>();

  const invoices = rows.results.map((r) => {
    if (!user.can_view_cost_and_profit) {
      const copy = { ...r };
      delete copy.cogs_cents;
      delete copy.gross_profit_cents;
      return copy;
    }
    return r;
  });
  return c.json({ invoices });
});

posRoutes.get('/invoices/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const inv = await c.env.DB.prepare(
    `SELECT si.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone,
            c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address,
            u.full_name AS cashier_name
     FROM sales_invoices si
     JOIN branches b ON b.id = si.branch_id
     LEFT JOIN customers c ON c.id = si.customer_id
     LEFT JOIN users u ON u.id = si.cashier_id
     WHERE si.id = ?`
  )
    .bind(id)
    .first<Record<string, unknown>>();
  if (!inv) return c.json({ error: 'Invoice not found' }, 404);

  const check = assertBranchAccess(user, String(inv.branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);

  const [items, payments] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ?`).bind(id).all(),
    c.env.DB.prepare(`SELECT * FROM invoice_payments WHERE invoice_id = ?`).bind(id).all(),
  ]);

  if (!user.can_view_cost_and_profit) {
    delete inv.cogs_cents;
    delete inv.gross_profit_cents;
  }

  return c.json({ invoice: inv, items: items.results, payments: payments.results });
});

// Sales Returns & Partial Refunds (with stock restock/damage, COGS reversal, & loyalty reversal)
posRoutes.post('/returns', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      invoice_id: z.string().min(1),
      refund_method: z.enum(['CASH', 'CREDIT_NOTE', 'BANK_TRANSFER', 'EXCHANGE']),
      reason: z.string().min(2),
      items: z
        .array(
          z.object({
            invoice_item_id: z.string().min(1),
            return_base_qty_milli: z.number().int().positive(),
            restock_condition: z.enum(['GOOD', 'DAMAGED', 'WASTAGE']).default('GOOD'),
          })
        )
        .min(1),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid sales return payload' }, 400);

  const d = parsed.data;
  const inv = await c.env.DB.prepare(`SELECT * FROM sales_invoices WHERE id = ?`)
    .bind(d.invoice_id)
    .first<Record<string, unknown>>();
  if (!inv) return c.json({ error: 'Invoice not found' }, 404);

  const branchId = String(inv.branch_id);
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const returnId = generateId('ret');
  const returnNumber = `RET-${Date.now().toString().slice(-6)}`;
  let totalRefundCents = 0;
  let totalCogsReversed = 0;

  const lineWork: Array<{
    item: Record<string, unknown>;
    returnBaseQty: number;
    refundCents: number;
    cogsReversed: number;
    condition: 'GOOD' | 'DAMAGED' | 'WASTAGE';
  }> = [];

  for (const r of d.items) {
    const item = await c.env.DB.prepare(`SELECT * FROM invoice_items WHERE id = ? AND invoice_id = ?`)
      .bind(r.invoice_item_id, d.invoice_id)
      .first<Record<string, unknown>>();
    if (!item) return c.json({ error: `Invoice item not found: ${r.invoice_item_id}` }, 404);

    const soldBase = Number(item.base_qty_milli);
    const alreadyReturned = Number(item.returned_base_qty_milli);
    if (alreadyReturned + r.return_base_qty_milli > soldBase) {
      return c.json({ error: 'Return quantity exceeds original sold quantity' }, 400);
    }

    const ratio = r.return_base_qty_milli / soldBase;
    const refundCents = Math.round(Number(item.line_total_cents) * ratio);
    const cogsReversed = Math.round(Number(item.cogs_cents) * ratio);

    totalRefundCents += refundCents;
    totalCogsReversed += cogsReversed;
    lineWork.push({ item, returnBaseQty: r.return_base_qty_milli, refundCents, cogsReversed, condition: r.restock_condition });
  }

  const loyaltyReversed = await reverseLoyaltyPointsForReturn(c.env.DB, {
    businessId: user.business_id,
    branchId,
    invoiceId: d.invoice_id,
    returnId,
    refundRatio: Number(inv.total_cents) > 0 ? totalRefundCents / Number(inv.total_cents) : 0,
    userId: user.id,
  });

  await c.env.DB.prepare(
    `INSERT INTO sales_returns (
      id, branch_id, invoice_id, return_number, customer_id, refund_method,
      total_refund_cents, cogs_reversed_cents, loyalty_points_reversed, reason, processed_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      returnId,
      branchId,
      d.invoice_id,
      returnNumber,
      inv.customer_id ?? null,
      d.refund_method,
      totalRefundCents,
      totalCogsReversed,
      loyaltyReversed,
      d.reason,
      user.id
    )
    .run();

  for (const lw of lineWork) {
    await c.env.DB.prepare(
      `INSERT INTO sales_return_items (id, sales_return_id, invoice_item_id, product_id, return_base_qty_milli, restock_condition, refund_cents, cogs_reversed_cents)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        generateId('sri'),
        returnId,
        lw.item.id,
        lw.item.product_id,
        lw.returnBaseQty,
        lw.condition,
        lw.refundCents,
        lw.cogsReversed
      )
      .run();

    await c.env.DB.prepare(
      `UPDATE invoice_items SET returned_base_qty_milli = returned_base_qty_milli + ? WHERE id = ?`
    )
      .bind(lw.returnBaseQty, lw.item.id)
      .run();

    if (lw.condition === 'GOOD') {
      const unitCost = lw.returnBaseQty > 0 ? Math.round((lw.cogsReversed * 1000) / lw.returnBaseQty) : 0;
      await addStockBatch(c.env.DB, {
        branchId,
        productId: String(lw.item.product_id),
        qtyBaseMilli: lw.returnBaseQty,
        unitCostCents: unitCost,
        batchNumber: `RET-${returnNumber}`,
        movementType: 'SALE_RETURN',
        referenceType: 'SALES_RETURN',
        referenceId: returnId,
        notes: `Restocked from ${returnNumber}`,
        userId: user.id,
      });
    }
  }

  // Update invoice status & customer balance if credit note
  const newStatus = totalRefundCents >= Number(inv.total_cents) ? 'RETURNED' : 'PARTIALLY_RETURNED';
  await c.env.DB.prepare(`UPDATE sales_invoices SET status = ? WHERE id = ?`).bind(newStatus, d.invoice_id).run();

  if (d.refund_method === 'CREDIT_NOTE' && inv.customer_id) {
    await c.env.DB.prepare(
      `UPDATE customers SET outstanding_balance_cents = MAX(0, outstanding_balance_cents - ?) WHERE id = ?`
    )
      .bind(totalRefundCents, inv.customer_id)
      .run();
  }

  const cashAcc = d.refund_method === 'CASH' ? await getDefaultBranchCashAccount(c.env.DB, branchId, 'CASH') : null;
  await postFinancialTransaction(c.env.DB, {
    businessId: user.business_id,
    branchId,
    financialAccountId: cashAcc,
    txnType: 'SALE_RETURN_REVERSAL',
    direction: cashAcc ? 'OUTFLOW' : 'MEMO',
    amountCents: totalRefundCents,
    referenceType: 'SALES_RETURN',
    referenceId: returnId,
    description: `Sales Return ${returnNumber} (${d.reason})`,
    userId: user.id,
  });

  if (totalCogsReversed > 0) {
    await postFinancialTransaction(c.env.DB, {
      businessId: user.business_id,
      branchId,
      txnType: 'COGS_REVERSAL',
      direction: 'MEMO',
      amountCents: totalCogsReversed,
      referenceType: 'SALES_RETURN',
      referenceId: returnId,
      description: `COGS Reversal for ${returnNumber}`,
      userId: user.id,
    });
  }

  return c.json(
    {
      return_id: returnId,
      return_number: returnNumber,
      total_refund_cents: totalRefundCents,
      cogs_reversed_cents: totalCogsReversed,
      loyalty_points_reversed: loyaltyReversed,
    },
    201
  );
});

// Held Bills CRUD
posRoutes.get('/held-bills', async (c) => {
  const user = c.get('user');
  const branchId = c.req.query('branch_id') || user.default_branch_id || '';
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) return c.json({ error: check.message }, 403);
  const rows = await c.env.DB.prepare(
    `SELECT * FROM held_bills WHERE branch_id = ? ORDER BY created_at DESC`
  )
    .bind(branchId)
    .all();
  return c.json({ held_bills: rows.results });
});

posRoutes.post('/held-bills', requirePermission('pos', 'create'), async (c) => {
  const user = c.get('user');
  const body = z
    .object({
      branch_id: z.string().min(1),
      customer_id: z.string().nullable().optional(),
      label: z.string().min(1),
      payload: z.unknown(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid held bill' }, 400);

  const check = assertBranchAccess(user, body.data.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const id = generateId('hld');
  await c.env.DB.prepare(
    `INSERT INTO held_bills (id, branch_id, user_id, customer_id, label, payload_json) VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, body.data.branch_id, user.id, body.data.customer_id ?? null, body.data.label, JSON.stringify(body.data.payload))
    .run();
  return c.json({ id }, 201);
});

posRoutes.delete('/held-bills/:id', requirePermission('pos', 'create'), async (c) => {
  await c.env.DB.prepare(`DELETE FROM held_bills WHERE id = ?`).bind(c.req.param('id')).run();
  return c.json({ success: true });
});

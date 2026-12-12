import type { D1DatabaseLike } from '../types';
import { generateId } from './money';

export type FinancialTxnType =
  | 'SALE_REVENUE'
  | 'SALE_RETURN_REVERSAL'
  | 'COGS'
  | 'COGS_REVERSAL'
  | 'CUSTOMER_PAYMENT'
  | 'SUPPLIER_PAYMENT'
  | 'OPERATING_EXPENSE'
  | 'OTHER_INCOME'
  | 'OPENING_BALANCE'
  | 'ACCOUNT_TRANSFER'
  | 'CASH_ADJUSTMENT';

/**
 * Posts an auditable financial ledger entry and updates the linked cash/bank account balance
 * when direction is INFLOW or OUTFLOW.
 *
 * Accounting Rules Enforced:
 * - Gross Profit = Net Sales (SALE_REVENUE - SALE_RETURN_REVERSAL) - Net COGS (COGS - COGS_REVERSAL)
 * - Net Operating Profit = Gross Profit + OTHER_INCOME - OPERATING_EXPENSE
 * - CUSTOMER_PAYMENT increases cash/bank without creating new SALE_REVENUE (no double counting).
 * - SUPPLIER_PAYMENT decreases cash/bank without creating OPERATING_EXPENSE (inventory cost hits COGS when sold).
 * - Stock transfers NEVER post SALE_REVENUE or OPERATING_EXPENSE.
 */
export async function postFinancialTransaction(
  db: D1DatabaseLike,
  params: {
    businessId: string;
    branchId: string;
    financialAccountId?: string | null;
    txnType: FinancialTxnType;
    direction: 'INFLOW' | 'OUTFLOW' | 'MEMO';
    amountCents: number;
    referenceType?: string | null;
    referenceId?: string | null;
    description: string;
    userId?: string | null;
    txnDate?: string;
  }
): Promise<string> {
  if (params.amountCents === 0) return '';
  const id = generateId('ftx');

  await db
    .prepare(
      `INSERT INTO financial_transactions (
        id, business_id, branch_id, financial_account_id, txn_type, direction,
        amount_cents, reference_type, reference_id, description, txn_date, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`
    )
    .bind(
      id,
      params.businessId,
      params.branchId,
      params.financialAccountId ?? null,
      params.txnType,
      params.direction,
      params.amountCents,
      params.referenceType ?? null,
      params.referenceId ?? null,
      params.description,
      params.txnDate ?? null,
      params.userId ?? null
    )
    .run();

  if (params.financialAccountId && params.direction !== 'MEMO') {
    const delta = params.direction === 'INFLOW' ? params.amountCents : -params.amountCents;
    await db
      .prepare(`UPDATE financial_accounts SET current_balance_cents = current_balance_cents + ? WHERE id = ?`)
      .bind(delta, params.financialAccountId)
      .run();
  }

  return id;
}

export async function getDefaultBranchCashAccount(
  db: D1DatabaseLike,
  branchId: string,
  accountType: 'CASH' | 'BANK' = 'CASH'
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT id FROM financial_accounts
       WHERE branch_id = ? AND account_type = ? AND is_active = 1
       ORDER BY created_at ASC LIMIT 1`
    )
    .bind(branchId, accountType)
    .first<{ id: string }>();
  if (row) return row.id;

  const fallback = await db
    .prepare(
      `SELECT id FROM financial_accounts
       WHERE branch_id IS NULL AND account_type = ? AND is_active = 1
       ORDER BY created_at ASC LIMIT 1`
    )
    .bind(accountType)
    .first<{ id: string }>();
  return fallback?.id ?? null;
}

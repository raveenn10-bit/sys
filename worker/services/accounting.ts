import type { D1DatabaseLike, D1PreparedStatementLike } from '../types';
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
export interface FinancialTxnInput {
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

export function financialTxnStatements(db: D1DatabaseLike, params: FinancialTxnInput): D1PreparedStatementLike[] {
  if (params.amountCents === 0) return [];
  const out = [
    db
      .prepare(
        `INSERT INTO financial_transactions (
          id, business_id, branch_id, financial_account_id, txn_type, direction,
          amount_cents, reference_type, reference_id, description, txn_date, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`
      )
      .bind(
        generateId('ftx'), params.businessId, params.branchId, params.financialAccountId ?? null, params.txnType, params.direction,
        params.amountCents, params.referenceType ?? null, params.referenceId ?? null, params.description, params.txnDate ?? null, params.userId ?? null
      ),
  ];
  if (params.financialAccountId && params.direction !== 'MEMO') {
    out.push(accountDeltaStatement(db, params.financialAccountId, params.direction === 'INFLOW' ? params.amountCents : -params.amountCents));
  }
  return out;
}

export function accountDeltaStatement(db: D1DatabaseLike, accountId: string, delta: number): D1PreparedStatementLike {
  return db.prepare(`UPDATE financial_accounts SET current_balance_cents = current_balance_cents + ? WHERE id = ?`).bind(delta, accountId);
}

/** Cash that enters/leaves the drawer while this user has a shift open changes the expected closing cash. */
export function shiftCashStatement(db: D1DatabaseLike, userId: string, branchId: string, delta: number): D1PreparedStatementLike {
  return db
    .prepare(`UPDATE cashier_shifts SET expected_cash_cents = expected_cash_cents + ? WHERE user_id = ? AND branch_id = ? AND status = 'OPEN'`)
    .bind(delta, userId, branchId);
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

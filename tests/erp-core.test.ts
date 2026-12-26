import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../worker/index';
import { createSqlJsD1Adapter } from '../worker/db';
import { seedDatabase } from '../worker/seed';
import type { AppEnv, D1DatabaseLike } from '../worker/types';

let app: ReturnType<typeof createApp>;
let env: AppEnv;
let sqlite: SqlJsDatabase;
let db: D1DatabaseLike;
let adminToken = '';
let cashierWkToken = '';

async function api(method: string, urlPath: string, body?: unknown, token?: string) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request(`http://localhost${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await app.fetch(req, env);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, data: json };
}

beforeAll(async () => {
  const SQL = await initSqlJs();
  sqlite = new SQL.Database();
  sqlite.run('PRAGMA foreign_keys = ON;');
  for (const f of fs.readdirSync(path.resolve(process.cwd(), 'migrations')).filter((f) => f.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'migrations', f), 'utf-8');
    if (f.startsWith('0001')) sqlite.exec(sql);
    else for (const stmt of sql.split(';').map((x) => x.replace(/--.*$/gm, '').trim()).filter(Boolean)) {
      try { sqlite.exec(stmt); } catch { /* already applied */ }
    }
  }

  db = createSqlJsD1Adapter(sqlite);
  await seedDatabase(db);

  env = {
    DB: db,
    APP_ENV: 'test',
    TIMEZONE: 'Asia/Colombo',
    CURRENCY: 'LKR',
    ENABLE_DEMO_RESET: 'true',
    PHASE_2_PUBLIC_CATALOG: 'false',
  };
  app = createApp();
});

describe('1. Authentication, 4-Digit PIN & Rate Limiting', () => {
  it('logs in Super Admin with email & password and Cashier with 4-digit PIN', async () => {
    const adminRes = await api('POST', '/api/auth/login', {
      username: 'Admin',
      password: 'Admin2026',
    });
    expect(adminRes.status).toBe(200);
    expect(adminRes.data.token).toBeTruthy();
    adminToken = String(adminRes.data.token);

    const pinRes = await api('POST', '/api/auth/pin-login', {
      email: 'dilshan.wk@sureshanpaints.lk',
      pin: '2222',
    });
    expect(pinRes.status).toBe(200);
    expect(pinRes.data.token).toBeTruthy();
    cashierWkToken = String(pinRes.data.token);
  });

  it('rejects unauthenticated requests and wrong PINs', async () => {
    const unauth = await api('GET', '/api/dashboard/executive');
    expect(unauth.status).toBe(401);

    const badPin = await api('POST', '/api/auth/pin-login', {
      email: 'dilshan.wk@sureshanpaints.lk',
      pin: '9999',
    });
    expect(badPin.status).toBe(401);
  });
});

describe('2. Server-Side RBAC & Strict Multi-Branch Isolation', () => {
  it('blocks Cashier from accessing another branch via query param or payload manipulation', async () => {
    const forbiddenDash = await api('GET', '/api/dashboard/executive?branch_id=br_maradagahamula', undefined, cashierWkToken);
    expect(forbiddenDash.status).toBe(403);

    const forbiddenAccounting = await api('GET', '/api/accounting/summary?branch_id=br_waikkala', undefined, cashierWkToken);
    expect(forbiddenAccounting.status).toBe(403);

    const forbiddenBatches = await api('GET', '/api/products/batches?branch_id=br_waikkala', undefined, cashierWkToken);
    expect(forbiddenBatches.status).toBe(403);
  });

  it('hides purchase costs and profit fields from Cashiers in product listings', async () => {
    const res = await api('GET', '/api/products?branch_id=br_waikkala', undefined, cashierWkToken);
    expect(res.status).toBe(200);
    const products = res.data.products as Record<string, unknown>[];
    expect(products.length).toBeGreaterThan(0);
    expect(products[0].default_cost_cents).toBeUndefined();
  });

  it('allows Super Admin to dynamically create unlimited new branches without code changes', async () => {
    const createRes = await api(
      'POST',
      '/api/branches',
      {
        code: 'SPC-CHW',
        name: 'Sureshan Paint Center — Chilaw',
        branch_type: 'SHOWROOM',
        address: 'Colombo Road, Chilaw',
        phone: '0771343799',
        invoice_prefix: 'CW',
      },
      adminToken
    );
    expect(createRes.status).toBe(201);
    const branch = createRes.data.branch as Record<string, unknown>;
    expect(branch.code).toBe('SPC-CHW');

    const deact = await api('PATCH', `/api/branches/${branch.id}`, { is_active: false }, adminToken);
    expect(deact.status).toBe(200);
    expect((deact.data.branch as Record<string, unknown>).is_active).toBe(0);
  });
});

describe('3. Fractional Inventory, Case/Pack/Single & FIFO Costing', () => {
  it('deducts exact fractional base units (250ml Quarter + 350ml Custom) and prevents duplicate deduction on idempotent retry', async () => {
    const before = await db
      .prepare(`SELECT on_hand_milli FROM branch_inventory WHERE branch_id = 'br_waikkala' AND product_id = 'prod_thinner_nc'`)
      .first<{ on_hand_milli: number }>();

    const invRes = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_walkin',
        price_tier: 'RETAIL',
        items: [
          { product_id: 'prod_thinner_nc', selling_unit_id: 'su_thn_250', qty_milli: 1000 },
          { product_id: 'prod_thinner_nc', qty_milli: 350_000, custom_base_qty_milli: 350_000 },
        ],
        payments: [{ method: 'CASH', amount_cents: 100000 }],
        idempotency_key: 'idem_frac_test_001',
      },
      adminToken
    );
    expect(invRes.status).toBe(201);

    const after = await db
      .prepare(`SELECT on_hand_milli FROM branch_inventory WHERE branch_id = 'br_waikkala' AND product_id = 'prod_thinner_nc'`)
      .first<{ on_hand_milli: number }>();

    expect((before?.on_hand_milli ?? 0) - (after?.on_hand_milli ?? 0)).toBe(600_000);

    const retryRes = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_walkin',
        price_tier: 'RETAIL',
        items: [{ product_id: 'prod_thinner_nc', selling_unit_id: 'su_thn_250', qty_milli: 1000 }],
        payments: [{ method: 'CASH', amount_cents: 100000 }],
        idempotency_key: 'idem_frac_test_001',
      },
      adminToken
    );
    expect(retryRes.status).toBe(200);
    expect(retryRes.data.idempotent_replay).toBe(true);

    const afterRetry = await db
      .prepare(`SELECT on_hand_milli FROM branch_inventory WHERE branch_id = 'br_waikkala' AND product_id = 'prod_thinner_nc'`)
      .first<{ on_hand_milli: number }>();
    expect(afterRetry?.on_hand_milli).toBe(after?.on_hand_milli);
  });

  it('allocates FIFO batch costs accurately across two differently-priced batches', async () => {
    const invRes = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_nimal',
        price_tier: 'RETAIL',
        items: [{ product_id: 'prod_dulux_ws_4l', qty_milli: 20_000 }],
        payments: [{ method: 'BANK_TRANSFER', amount_cents: 21900000 }],
        idempotency_key: 'idem_fifo_test_002',
      },
      adminToken
    );
    expect(invRes.status).toBe(201);
    const invoice = invRes.data.invoice as Record<string, number>;
    expect(invoice.cogs_cents).toBe(16_480_000);
    expect(invoice.gross_profit_cents).toBe(invoice.total_cents - 16_480_000);
  });

  it('prevents negative stock atomically when requested quantity exceeds available stock', async () => {
    const failRes = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_walkin',
        price_tier: 'RETAIL',
        items: [{ product_id: 'prod_dulux_ws_4l', qty_milli: 50_000 }],
        payments: [{ method: 'CASH', amount_cents: 60000000 }],
      },
      adminToken
    );
    expect(failRes.status).toBe(409);
    expect(String(failRes.data.error)).toContain('INSUFFICIENT_STOCK');
  });

  it('unpacks Case into opened loose stock without double-counting total on_hand stock', async () => {
    const before = await db
      .prepare(`SELECT on_hand_milli, opened_bulk_milli FROM branch_inventory WHERE branch_id = 'br_waikkala' AND product_id = 'prod_brush_2in'`)
      .first<{ on_hand_milli: number; opened_bulk_milli: number }>();

    const unpackRes = await api(
      'POST',
      '/api/products/unpack',
      {
        branch_id: 'br_waikkala',
        product_id: 'prod_brush_2in',
        selling_unit_id: 'su_brs_case',
        containers_to_open: 1,
        notes: 'Opened 1 master case for counter display',
      },
      adminToken
    );
    expect(unpackRes.status).toBe(200);

    const after = await db
      .prepare(`SELECT on_hand_milli, opened_bulk_milli FROM branch_inventory WHERE branch_id = 'br_waikkala' AND product_id = 'prod_brush_2in'`)
      .first<{ on_hand_milli: number; opened_bulk_milli: number }>();

    expect(after?.on_hand_milli).toBe(before?.on_hand_milli);
    expect((after?.opened_bulk_milli ?? 0) - (before?.opened_bulk_milli ?? 0)).toBe(120_000);
  });
});

describe('4. Inter-Branch Stock Transfers, Partial Receiving & Cost Preservation', () => {
  it('tracks in-transit inventory on dispatch, preserves batch cost on partial/full receive, and never posts revenue', async () => {
    const revBefore = await db
      .prepare(`SELECT COALESCE(SUM(amount_cents),0) AS rev FROM financial_transactions WHERE txn_type = 'SALE_REVENUE'`)
      .first<{ rev: number }>();

    const createRes = await api(
      'POST',
      '/api/transfers',
      {
        source_branch_id: 'br_negombo_wh',
        destination_branch_id: 'br_maradagahamula',
        notes: 'Urgent showroom refill',
        items: [{ product_id: 'prod_dulux_ws_4l', requested_qty_milli: 10_000 }],
      },
      adminToken
    );
    expect(createRes.status).toBe(201);
    const trfId = String((createRes.data.transfer as Record<string, unknown>).id);

    expect((await api('POST', `/api/transfers/${trfId}/approve`, {}, adminToken)).status).toBe(200);
    expect((await api('POST', `/api/transfers/${trfId}/dispatch`, {}, adminToken)).status).toBe(200);

    const inTransitRow = await db
      .prepare(`SELECT in_transit_milli FROM branch_inventory WHERE branch_id = 'br_maradagahamula' AND product_id = 'prod_dulux_ws_4l'`)
      .first<{ in_transit_milli: number }>();
    expect(inTransitRow?.in_transit_milli).toBe(10_000);

    const itemRow = await db
      .prepare(`SELECT id, preserved_unit_cost_cents FROM stock_transfer_items WHERE transfer_id = ?`)
      .bind(trfId)
      .first<{ id: string; preserved_unit_cost_cents: number }>();
    expect(itemRow?.preserved_unit_cost_cents).toBe(810_000);

    const partialRes = await api(
      'POST',
      `/api/transfers/${trfId}/receive`,
      {
        items: [{ transfer_item_id: itemRow!.id, received_qty_milli: 8_000, damaged_qty_milli: 1_000, discrepancy_notes: '1 tin dented' }],
      },
      adminToken
    );
    expect(partialRes.status).toBe(200);
    expect(partialRes.data.status).toBe('PARTIALLY_RECEIVED');

    const finalRes = await api(
      'POST',
      `/api/transfers/${trfId}/receive`,
      { items: [{ transfer_item_id: itemRow!.id, received_qty_milli: 1_000, damaged_qty_milli: 0 }] },
      adminToken
    );
    expect(finalRes.status).toBe(200);
    expect(finalRes.data.status).toBe('RECEIVED');

    const dupRes = await api(
      'POST',
      `/api/transfers/${trfId}/receive`,
      { items: [{ transfer_item_id: itemRow!.id, received_qty_milli: 1_000 }] },
      adminToken
    );
    expect(dupRes.status).toBe(409);

    const revAfter = await db
      .prepare(`SELECT COALESCE(SUM(amount_cents),0) AS rev FROM financial_transactions WHERE txn_type = 'SALE_REVENUE'`)
      .first<{ rev: number }>();
    expect(revAfter?.rev).toBe(revBefore?.rev);
  });
});

describe('5. Credit Limits, Repayments, Accounting P&L, Configurable Branding & Phase 02 Gate', () => {
  it('enforces customer credit limit and never double-counts credit repayments as new sales revenue', async () => {
    const creditSale = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_nimal',
        price_tier: 'RETAIL',
        items: [{ product_id: 'prod_dulux_ws_10l', qty_milli: 10_000 }],
        payments: [{ method: 'CREDIT', amount_cents: 25500000 }],
      },
      adminToken
    );
    expect(creditSale.status).toBe(201);

    // Next credit sale exceeding Nimal's 350k limit must fail
    const exceedRes = await api(
      'POST',
      '/api/pos/invoices',
      {
        branch_id: 'br_waikkala',
        customer_id: 'cust_nimal',
        price_tier: 'RETAIL',
        items: [{ product_id: 'prod_dulux_ws_10l', qty_milli: 5_000 }],
        payments: [{ method: 'CREDIT', amount_cents: 12750000 }],
      },
      adminToken
    );
    expect(exceedRes.status).toBe(400);
    expect(String(exceedRes.data.error)).toContain('CREDIT_LIMIT_EXCEEDED');

    const revBeforePay = await db
      .prepare(`SELECT COALESCE(SUM(amount_cents),0) AS rev FROM financial_transactions WHERE txn_type = 'SALE_REVENUE'`)
      .first<{ rev: number }>();

    const payRes = await api(
      'POST',
      '/api/customers/cust_nimal/payments',
      { branch_id: 'br_waikkala', payment_method: 'CASH', amount_cents: 10_000_000 },
      adminToken
    );
    expect(payRes.status).toBe(201);

    const revAfterPay = await db
      .prepare(`SELECT COALESCE(SUM(amount_cents),0) AS rev FROM financial_transactions WHERE txn_type = 'SALE_REVENUE'`)
      .first<{ rev: number }>();
    expect(revAfterPay?.rev).toBe(revBeforePay?.rev);
  });

  it('calculates consistent P&L (Gross Profit = Net Sales - Net COGS, Net Operating Profit = GP + Other - OpEx)', async () => {
    const res = await api('GET', '/api/accounting/summary?branch_id=ALL', undefined, adminToken);
    expect(res.status).toBe(200);
    const pnl = res.data.pnl as Record<string, number>;
    expect(pnl.gross_profit_cents).toBe(pnl.net_sales_cents - pnl.net_cogs_cents);
    expect(pnl.net_operating_profit_cents).toBe(
      pnl.gross_profit_cents + pnl.other_income_cents - pnl.operating_expenses_cents
    );
  });

  it('supports switching business branding dynamically to Abhineth Paint Center via Settings', async () => {
    const upd = await api(
      'PATCH',
      '/api/settings',
      { name: 'Abhineth Paint Center', logo_url: '/assets/abhineth-logo.webp' },
      adminToken
    );
    expect(upd.status).toBe(200);
    expect((upd.data.settings as Record<string, unknown>).name).toBe('Abhineth Paint Center');

    await api('PATCH', '/api/settings', { name: 'Sureshan Paint Center', logo_url: null }, adminToken);
  });

  it('keeps Phase 02 Public Catalog API disabled in Phase 01', async () => {
    const res = await api('GET', '/api/public/catalog');
    expect(res.status).toBe(404);
  });
});

describe('12. Paint & Hardware Catalogue (62 products, photos, no prices)', () => {
  it('loads every catalogue product with a photo, selling sizes and zero prices', async () => {
    const res = await api('GET', '/api/products?branch_id=ALL', undefined, adminToken);
    expect(res.status).toBe(200);
    const products = (res.data.products as Record<string, unknown>[]).filter((p) => String(p.id).startsWith('prod_cat_'));
    expect(products.length).toBe(62);
    for (const p of products) {
      expect(String(p.image_url)).toMatch(/^\/assets\/products\/.+\.webp$/);
      expect(fs.existsSync(path.resolve(process.cwd(), 'public' + String(p.image_url)))).toBe(true);
      expect(Number(p.default_retail_cents)).toBe(0);
      const sus = p.selling_units as Record<string, unknown>[];
      expect(sus.length).toBeGreaterThan(0);
      expect(sus.every((u) => Number(u.retail_cents) === 0)).toBe(true);
    }
  });

  it('is idempotent and never overwrites prices on re-seed', async () => {
    const upd = await api(
      'PUT',
      '/api/products/prod_cat_dulux_pentalite/prices',
      {
        default_retail_cents: 285000,
        default_wholesale_cents: 270000,
        default_mrp_cents: 290000,
        selling_units: [{ id: 'su_cat_dulux_pentalite_1', retail_cents: 285000, wholesale_cents: 270000, mrp_cents: 290000 }],
      },
      adminToken
    );
    expect(upd.status).toBe(200);
    await seedDatabase(db);
    const count = await db.prepare(`SELECT COUNT(*) AS n FROM products WHERE id LIKE 'prod_cat_%'`).first<{ n: number }>();
    expect(Number(count?.n)).toBe(62);
    const p = await db.prepare(`SELECT default_retail_cents FROM products WHERE id = 'prod_cat_dulux_pentalite'`).first<{ default_retail_cents: number }>();
    expect(Number(p?.default_retail_cents)).toBe(285000);
    const su = await db.prepare(`SELECT retail_cents FROM product_selling_units WHERE id = 'su_cat_dulux_pentalite_1'`).first<{ retail_cents: number }>();
    expect(Number(su?.retail_cents)).toBe(285000);
  });

  it('blocks price edits for users without inventory edit permission and rejects bad payloads', async () => {
    const bad = await api('PUT', '/api/products/prod_cat_dulux_pentalite/prices', { default_retail_cents: -5 }, adminToken);
    expect(bad.status).toBe(400);
    const missing = await api(
      'PUT',
      '/api/products/does_not_exist/prices',
      { default_retail_cents: 1, default_wholesale_cents: 1, default_mrp_cents: 1 },
      adminToken
    );
    expect(missing.status).toBe(404);
    const cashier = await api(
      'PUT',
      '/api/products/prod_cat_dulux_pentalite/prices',
      { default_retail_cents: 1, default_wholesale_cents: 1, default_mrp_cents: 1 },
      cashierWkToken
    );
    expect(cashier.status).toBe(403);
  });
});

describe('13. Full admin CRUD — edit & remove everything', () => {
  it('edits and removes a product (hidden from lists, SKU freed)', async () => {
    const e = await api('PATCH', '/api/products/prod_cat_dulux_pentalite', { name: 'Dulux Pentalite Interior', size_label: '1L / 4L' }, adminToken);
    expect(e.status).toBe(200);
    const row = await db.prepare(`SELECT name FROM products WHERE id = 'prod_cat_dulux_pentalite'`).first<{ name: string }>();
    expect(row?.name).toBe('Dulux Pentalite Interior');
    const r = await api('DELETE', '/api/products/prod_cat_dulux_pentalite', undefined, adminToken);
    expect(r.status).toBe(200);
    const list = await api('GET', '/api/products?branch_id=ALL', undefined, adminToken);
    expect((list.data.products as Record<string, unknown>[]).some((p) => p.id === 'prod_cat_dulux_pentalite')).toBe(false);
    const again = await api('DELETE', '/api/products/prod_cat_dulux_pentalite', undefined, adminToken);
    expect(again.status).toBe(404);
  });

  it('edits and removes customers and suppliers', async () => {
    const cust = await api('GET', '/api/customers', undefined, adminToken);
    const c0 = (cust.data.customers as Record<string, unknown>[]).find((c) => Number(c.outstanding_balance_cents) === 0 && c.id !== 'cust_walkin') ?? (await api('POST', '/api/customers', { name: 'Temp Customer', phone: '0700000001' }, adminToken)).data.customer as Record<string, unknown>;
    expect((await api('PATCH', `/api/customers/${c0.id}`, { name: 'Renamed Customer', credit_limit_cents: 500000 }, adminToken)).status).toBe(200);
    expect((await api('DELETE', `/api/customers/${c0.id}`, undefined, adminToken)).status).toBe(200);
    const cust2 = await api('GET', '/api/customers', undefined, adminToken);
    expect((cust2.data.customers as Record<string, unknown>[]).some((c) => c.id === c0.id)).toBe(false);

    const sup = await api('GET', '/api/suppliers', undefined, adminToken);
    const s0 = (sup.data.suppliers as Record<string, unknown>[])[0];
    expect((await api('PATCH', `/api/suppliers/${s0.id}`, { contact_person: 'New Rep' }, adminToken)).status).toBe(200);
    expect((await api('DELETE', `/api/suppliers/${s0.id}`, undefined, adminToken)).status).toBe(200);
  });

  it('manages team: edit password, remove employee, protect self & last admin', async () => {
    expect((await api('PATCH', '/api/team/users/usr_mgr_wk', { new_password: 'NewPass@1', full_name: 'Kasun P' }, adminToken)).status).toBe(200);
    const login = await api('POST', '/api/auth/login', { email: 'kasun.wk@sureshanpaints.lk', password: 'NewPass@1' });
    expect(login.status).toBe(200);
    expect((await api('DELETE', '/api/team/users/usr_mgr_wk', undefined, adminToken)).status).toBe(200);
    const users = await api('GET', '/api/team/users', undefined, adminToken);
    expect((users.data.users as Record<string, unknown>[]).some((u) => u.id === 'usr_mgr_wk')).toBe(false);
    const relog = await api('POST', '/api/auth/login', { email: 'kasun.wk@sureshanpaints.lk', password: 'NewPass@1' });
    expect(relog.status).not.toBe(200);
    expect((await api('DELETE', '/api/team/users/usr_owner', undefined, adminToken)).status).toBe(400);
    expect((await api('DELETE', '/api/team/users/usr_accountant', undefined, cashierWkToken)).status).toBe(403);
  });

  it('creates, edits and removes a custom role; super admin role is protected', async () => {
    const cr = await api('POST', '/api/team/roles', { name: 'Store Keeper', permissions: { inventory: ['view'] } }, adminToken);
    expect(cr.status).toBeLessThan(300);
    const roles = await api('GET', '/api/team/roles', undefined, adminToken);
    const sk = (roles.data.roles as Record<string, unknown>[]).find((r) => r.name === 'Store Keeper')!;
    expect((await api('PATCH', `/api/team/roles/${sk.id}`, { permissions: { inventory: ['view', 'edit'] } }, adminToken)).status).toBe(200);
    expect((await api('DELETE', `/api/team/roles/${sk.id}`, undefined, adminToken)).status).toBe(200);
    expect((await api('PATCH', '/api/team/roles/role_super_admin', { name: 'x' }, adminToken)).status).toBe(400);
    expect((await api('DELETE', '/api/team/roles/role_cashier', undefined, adminToken)).status).toBe(409);
  });

  it('removes a branch but always keeps at least one', async () => {
    const res = await api('GET', '/api/branches', undefined, adminToken);
    const list = res.data.branches as Record<string, unknown>[];
    expect((await api('PATCH', `/api/branches/${list[0].id}`, { opening_hours: '8 AM – 7 PM' }, adminToken)).status).toBe(200);
    expect((await api('DELETE', `/api/branches/${list[list.length - 1].id}`, undefined, adminToken)).status).toBe(200);
    const after = await api('GET', '/api/branches', undefined, adminToken);
    expect((after.data.branches as unknown[]).length).toBe(list.length - 1);
  });
});

describe('14. Sales & profit reports', () => {
  it('returns invoices, sales, returns and net profit that match the ledger rules', async () => {
    const res = await api('GET', '/api/reports/sales?branch_id=ALL&range=all', undefined, adminToken);
    expect(res.status).toBe(200);
    const s = res.data.summary as Record<string, number>;
    expect(s.invoice_count).toBeGreaterThan(0);
    expect(s.net_sales_cents).toBe(s.sales_cents - s.refund_cents);
    expect(s.net_profit_cents).toBe(s.gross_profit_cents - s.expense_cents);
    const inv = res.data.invoices as { total: number; rows: Record<string, unknown>[] };
    expect(inv.rows.length).toBeGreaterThan(0);
    const num = String(inv.rows[0].invoice_number);
    const search = await api('GET', `/api/reports/sales?branch_id=ALL&range=all&q=${encodeURIComponent(num)}`, undefined, adminToken);
    expect((search.data.invoices as { total: number }).total).toBe(1);
    const custom = await api('GET', '/api/reports/sales?branch_id=ALL&range=custom&from=2000-01-01&to=2000-01-02', undefined, adminToken);
    expect((custom.data.summary as Record<string, number>).invoice_count).toBe(0);
  });

  it('hides cost and profit from roles without profit clearance', async () => {
    const res = await api('GET', '/api/reports/sales?range=all', undefined, cashierWkToken);
    if (res.status === 200) {
      expect(res.data.summary).not.toHaveProperty('net_profit_cents');
      expect(res.data.can_view_profit).toBe(false);
    } else {
      expect(res.status).toBe(403);
    }
  });
});

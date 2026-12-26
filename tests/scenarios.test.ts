import { webcrypto } from 'node:crypto';
if (!globalThis.crypto) (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
import fs from 'node:fs';
import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../worker/index';
import { createSqlJsD1Adapter } from '../worker/db';
import { seedDatabase } from '../worker/seed';
import type { AppEnv, D1DatabaseLike } from '../worker/types';

/* Business scenarios A–J from the audit brief, plus one regression test per defect found. Fresh database per test. */
type J = Record<string, any>;
let app: ReturnType<typeof createApp>;
let env: AppEnv;
let db: D1DatabaseLike;
let admin = '';
let cashier = '';
let manager = '';
const WK = 'br_waikkala';
const MG = 'br_maradagahamula';

async function api(method: string, url: string, body?: unknown, token = admin): Promise<{ status: number; data: J }> {
  const res = await app.fetch(
    new Request(`http://localhost${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    env
  );
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return { status: res.status, data: { raw: text } };
  }
}
const one = async (sql: string, ...p: unknown[]) => (await db.prepare(sql).bind(...p).first<J>()) as J;
const stock = async (product: string, branch = WK) => Number((await one(`SELECT COALESCE(SUM(on_hand_milli),0) AS n FROM branch_inventory WHERE product_id = ? AND branch_id = ?`, product, branch)).n);
const batchStock = async (product: string, branch = WK) => Number((await one(`SELECT COALESCE(SUM(remaining_qty_milli),0) AS n FROM inventory_batches WHERE product_id = ? AND branch_id = ?`, product, branch)).n);
const cash = async (branch = 'acc_cash_wk') => Number((await one(`SELECT current_balance_cents AS n FROM financial_accounts WHERE id = ?`, branch)).n);
const owed = async (id: string) => Number((await one(`SELECT outstanding_balance_cents AS n FROM customers WHERE id = ?`, id)).n);
const login = async (u: string, p: string) => (await api('POST', '/api/auth/login', { username: u, password: p }, '')).data.token as string;

let n = 0;
async function product(o: J = {}): Promise<string> {
  n++;
  const r = await api('POST', '/api/products', {
    sku: `TST-${n}`, name: `Test Paint ${n}`, base_unit_id: 'u_l', allow_fractional: true, allow_custom_qty: true,
    default_cost_cents: 100000, default_retail_cents: 160000, default_wholesale_cents: 140000, default_mrp_cents: 170000, opening_branch_id: WK, opening_qty_milli: 20000, ...o,
  });
  expect(r.status).toBe(201);
  return r.data.id;
}
const sale = (items: J[], extra: J = {}, token = admin) =>
  api('POST', '/api/pos/invoices', { branch_id: WK, customer_id: 'cust_walkin', items, payments: [{ method: 'CASH', amount_cents: 99_999_999 }], ...extra }, token);

beforeEach(async () => {
  const SQL = await initSqlJs();
  const sqlite = new SQL.Database();
  sqlite.run('PRAGMA foreign_keys = ON;');
  for (const f of fs.readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(fs.readFileSync(`migrations/${f}`, 'utf-8'));
  db = createSqlJsD1Adapter(sqlite);
  await seedDatabase(db);
  env = { DB: db, APP_ENV: 'test' };
  app = createApp();
  admin = await login('Admin', 'Admin2026');
  cashier = await login('dilshan.wk@sureshanpaints.lk', 'Cashier@2026');
  manager = await login('kasun.wk@sureshanpaints.lk', 'Manager@2026');
});

describe('Scenario A: cash sale', () => {
  it('updates stock, cash, profit and returns a complete printable invoice', async () => {
    const p = await product();
    const before = await cash();
    const r = await sale([{ product_id: p, qty_milli: 2000 }], { payments: [{ method: 'CASH', amount_cents: 500000 }] });
    expect(r.status).toBe(201);
    expect(r.data.invoice).toMatchObject({ total_cents: 320000, paid_cents: 320000, change_cents: 180000, cogs_cents: 200000, gross_profit_cents: 120000, payment_status: 'PAID', branch_name: 'New Sureshan Paint Center', branch_address: 'Rangammulla, Waikkala', cashier_name: 'Nishan Hansana' });
    expect(r.data.items[0].sku).toMatch(/^TST-/);
    expect(await stock(p)).toBe(18000);
    expect((await cash()) - before).toBe(320000);
  });
});

describe('Scenario B: fractional paint', () => {
  it('20 L minus 250ml, 500ml and 750ml leaves exactly 18.5 L with matching batches and cost', async () => {
    const p = await product();
    let cogs = 0;
    for (const q of [250, 500, 750]) {
      const r = await sale([{ product_id: p, qty_milli: q, custom_base_qty_milli: q }]);
      expect(r.status).toBe(201);
      cogs += r.data.invoice.cogs_cents;
    }
    expect(await stock(p)).toBe(18500);
    expect(await batchStock(p)).toBe(18500);
    expect(cogs).toBe(150000);
  });
  it('sells preset sizes at their own price, and custom sizes can be managed later', async () => {
    const p = await product();
    const r = await api('PUT', `/api/products/${p}/selling-units`, {
      allow_fractional: true,
      selling_units: [250, 500, 750, 1000, 4000, 5000, 10000, 20000].map((f) => ({ unit_id: 'u_ml', label: `${f}ml`, conversion_factor_milli: f, retail_cents: f * 180, wholesale_cents: 0, mrp_cents: 0 })),
    });
    expect(r.status).toBe(200);
    const list = (await api('GET', `/api/products?branch_id=${WK}`)).data.products.find((x: J) => x.id === p);
    expect(list.selling_units.length).toBe(8);
    const s = await sale([{ product_id: p, selling_unit_id: list.selling_units[0].id, qty_milli: 3000 }]);
    expect(s.data.invoice.total_cents).toBe(135000);
    expect(await stock(p)).toBe(19250);
    const del = await api('PUT', `/api/products/${p}/selling-units`, { allow_fractional: true, selling_units: [] });
    expect(del.status).toBe(409);
  });
  it('does not sell half of a sealed tin', async () => {
    const r = await sale([{ product_id: 'prod_dulux_ws_4l', qty_milli: 500 }]);
    expect(r.status).toBe(400);
  });
});

describe('Scenario C: credit', () => {
  it('credit sale, part payment, final settlement; repeats and overpayments are refused', async () => {
    const p = await product();
    const c = (await api('POST', '/api/customers', { name: 'Credit Test', phone: '0711111111', credit_limit_cents: 1000000, credit_period_days: 30 })).data.customer.id;
    const inv = (await sale([{ product_id: p, qty_milli: 5000 }], { customer_id: c, payments: [{ method: 'CREDIT', amount_cents: 0 }] })).data.invoice;
    expect(inv).toMatchObject({ balance_due_cents: 800000, payment_status: 'UNPAID' });
    const pay = (amount: number, key: string, extra = {}) => api('POST', `/api/customers/${c}/payments`, { branch_id: WK, payment_method: 'CASH', amount_cents: amount, idempotency_key: key, ...extra });
    expect((await pay(300000, 'pay_key_1')).status).toBe(201);
    expect((await pay(300000, 'pay_key_1')).data.idempotent_replay).toBe(true);
    expect(await owed(c)).toBe(500000);
    expect((await one(`SELECT payment_status FROM sales_invoices WHERE id = ?`, inv.id)).payment_status).toBe('PARTIAL');
    expect((await pay(500001, 'pay_key_2')).status).toBe(400);
    expect((await pay(500000, 'pay_key_3')).status).toBe(201);
    expect(await one(`SELECT payment_status, balance_due_cents FROM sales_invoices WHERE id = ?`, inv.id)).toEqual({ payment_status: 'PAID', balance_due_cents: 0 });
    expect(await owed(c)).toBe(0);
  });
  it('cannot pay one customer’s invoice from another customer', async () => {
    const r = await api('POST', '/api/customers/cust_lakshan/payments', { branch_id: WK, payment_method: 'CASH', amount_cents: 1000, invoice_id: 'inv_seed_4' });
    expect(r.status).toBe(400);
  });
});

describe('Scenario D: branch transfer', () => {
  const request = async (items: J[], token = admin) => (await api('POST', '/api/transfers', { source_branch_id: WK, destination_branch_id: MG, items }, token)).data.transfer?.id as string;
  it('moves stock exactly once and keeps both inventories right', async () => {
    const p = await product();
    const id = await request([{ product_id: p, requested_qty_milli: 5000 }]);
    await api('POST', `/api/transfers/${id}/approve`, {});
    const both = await Promise.all([api('POST', `/api/transfers/${id}/dispatch`, {}), api('POST', `/api/transfers/${id}/dispatch`, {})]);
    expect(both.map((b) => b.status).sort()).toEqual([200, 409]);
    expect(await stock(p)).toBe(15000);
    const item = (await one(`SELECT id FROM stock_transfer_items WHERE transfer_id = ?`, id)).id;
    const body = { items: [{ transfer_item_id: item, received_qty_milli: 5000 }] };
    const rec = await Promise.all([api('POST', `/api/transfers/${id}/receive`, body), api('POST', `/api/transfers/${id}/receive`, body)]);
    expect(rec.map((b) => b.status).sort()).toEqual([200, 409]);
    expect(await stock(p, MG)).toBe(5000);
    expect((await one(`SELECT in_transit_milli AS n FROM branch_inventory WHERE product_id = ? AND branch_id = ?`, p, MG)).n).toBe(0);
  });
  it('dispatch with one short item changes nothing at all', async () => {
    const a = await product();
    const b = await product({ opening_qty_milli: 1000 });
    const id = await request([{ product_id: a, requested_qty_milli: 5000 }, { product_id: b, requested_qty_milli: 5000 }]);
    await api('POST', `/api/transfers/${id}/approve`, {});
    const r = await api('POST', `/api/transfers/${id}/dispatch`, {});
    expect(r.status).toBe(409);
    expect(r.data.error).toContain('INSUFFICIENT_STOCK');
    expect(await stock(a)).toBe(20000);
    expect((await api('POST', `/api/transfers/${id}/cancel`, {})).data.status).toBe('CANCELLED');
  });
  it('a manager cannot approve stock leaving another branch', async () => {
    const id = (await api('POST', '/api/transfers', { source_branch_id: MG, destination_branch_id: WK, items: [{ product_id: 'prod_dulux_ws_4l', requested_qty_milli: 1000 }] }, manager)).data.transfer.id;
    expect((await api('POST', `/api/transfers/${id}/approve`, {}, manager)).status).toBe(403);
  });
});

describe('Scenario E: returns', () => {
  const ret = (inv: J, item: J, qty: number, extra: J = {}) =>
    api('POST', '/api/pos/returns', { invoice_id: inv.id, refund_method: 'CASH', reason: 'Wrong colour', items: [{ invoice_item_id: item.id, return_base_qty_milli: qty }], ...extra });
  it('refunds what was really paid after a bill discount, in parts that add up exactly', async () => {
    const p = await product();
    const s = await sale([{ product_id: p, qty_milli: 3000 }], { invoice_discount_type: 'FIXED', invoice_discount_value: 100001 });
    const total = s.data.invoice.total_cents;
    let sum = 0;
    for (let i = 0; i < 3; i++) {
      const r = await ret(s.data.invoice, s.data.items[0], 1000);
      expect(r.status).toBe(201);
      sum += r.data.total_refund_cents;
    }
    expect(sum).toBe(total);
    expect(await stock(p)).toBe(20000);
    expect((await one(`SELECT status FROM sales_invoices WHERE id = ?`, s.data.invoice.id)).status).toBe('RETURNED');
    expect((await ret(s.data.invoice, s.data.items[0], 1000)).status).toBe(400);
    expect((await one(`SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'SALES_RETURN'`)).n).toBe(3);
  });
  it('an unpaid credit sale gives back no cash, it cancels the debt', async () => {
    const p = await product();
    const before = await owed('cust_nimal');
    const s = await sale([{ product_id: p, qty_milli: 1000 }], { customer_id: 'cust_nimal', payments: [{ method: 'CREDIT', amount_cents: 0 }] });
    const c0 = await cash();
    const r = await ret(s.data.invoice, s.data.items[0], 1000);
    expect(r.data).toMatchObject({ total_refund_cents: 160000, paid_out_cents: 0, credit_cancelled_cents: 160000 });
    expect(await cash()).toBe(c0);
    expect(await owed('cust_nimal')).toBe(before);
    expect((await one(`SELECT balance_due_cents AS n FROM sales_invoices WHERE id = ?`, s.data.invoice.id)).n).toBe(0);
  });
  it('damaged goods stay a cost and do not go back into stock', async () => {
    const p = await product();
    const s = await sale([{ product_id: p, qty_milli: 1000 }]);
    const r = await api('POST', '/api/pos/returns', { invoice_id: s.data.invoice.id, refund_method: 'CASH', reason: 'Leaking tin', items: [{ invoice_item_id: s.data.items[0].id, return_base_qty_milli: 1000, restock_condition: 'DAMAGED' }] });
    expect(r.data.cogs_reversed_cents).toBe(0);
    expect(await stock(p)).toBe(19000);
  });
  it('a double click returns the goods once', async () => {
    const p = await product();
    const s = await sale([{ product_id: p, qty_milli: 2000 }]);
    await Promise.all([1, 2].map(() => ret(s.data.invoice, s.data.items[0], 2000, { idempotency_key: 'ret_same_key' })));
    expect(await stock(p)).toBe(20000);
    expect((await one(`SELECT COUNT(*) AS n FROM sales_returns`)).n).toBe(1);
  });
  it('reports, P&L and dashboard agree after a return', async () => {
    const p = await product();
    const s = await sale([{ product_id: p, qty_milli: 4000 }]);
    await ret(s.data.invoice, s.data.items[0], 1000);
    const rep = (await api('GET', `/api/reports/sales?range=today&branch_id=${WK}`)).data;
    const day = rep.range.from;
    const pnl = (await api('GET', `/api/accounting/summary?branch_id=${WK}&from=${day}&to=${day}`)).data.pnl;
    const dash = (await api('GET', `/api/dashboard/executive?range=today&branch_id=${WK}`)).data.kpis;
    expect(rep.summary.net_sales_cents).toBe(480000);
    expect(pnl.net_sales_cents).toBe(480000);
    expect(dash.total_revenue_cents).toBe(480000);
    expect(dash.today_sales_cents).toBe(480000);
    expect(rep.summary.gross_profit_cents).toBe(180000);
    expect(pnl.gross_profit_cents).toBe(180000);
    expect(dash.gross_profit_cents).toBe(180000);
  });
});

describe('Scenario F: product import', () => {
  const rows = [
    { sku: 'IMP-1', name: 'Import One', brand: 'New Brand', category: 'New Category', unit: 'L', cost: '1,000.00', retail: 'Rs. 1,500', wholesale: '1400', mrp: '1600', opening_stock: '12.5', barcode: '555001' },
    { sku: 'IMP-1', name: 'Same code again', unit: 'L', retail: '10' },
    { sku: 'IMP-2' },
    { sku: '', name: 'No code' },
    { sku: 'IMP-3', name: 'Bad price', unit: 'pcs', retail: 'abc' },
    { sku: 'IMP-4', name: 'Negative', unit: 'pcs', retail: '5', opening_stock: '-3' },
    { sku: 'IMP-5', name: 'Bad unit', unit: 'zzz', retail: '5' },
    { sku: 'SPC-DLX-004', name: 'Existing', retail: '12000' },
  ];
  it('previews every problem, saves only good rows and never invents data', async () => {
    const pre = await api('POST', '/api/products/imports/preview', { branch_id: WK, rows });
    expect(pre.data.summary).toEqual({ total: 8, create: 2, update: 0, skip: 1, error: 5, incomplete: 1 });
    expect(await one(`SELECT COUNT(*) AS n FROM products WHERE sku LIKE 'IMP-%'`)).toEqual({ n: 0 });
    const r = await api('POST', '/api/products/imports', { branch_id: WK, rows, file_name: 'list.csv' });
    expect(r.status).toBe(201);
    const a = await one(`SELECT * FROM products WHERE sku = 'IMP-1'`);
    expect(a).toMatchObject({ default_retail_cents: 150000, default_cost_cents: 100000, needs_verification: 0, allow_fractional: 1, barcode: '555001' });
    expect(await stock(a.id)).toBe(12500);
    const b = await one(`SELECT * FROM products WHERE sku = 'IMP-2'`);
    expect(b).toMatchObject({ needs_verification: 1, default_retail_cents: 0, default_cost_cents: 0 });
    expect((await sale([{ product_id: b.id, qty_milli: 1000 }])).status).toBe(400);
    expect((await one(`SELECT default_retail_cents AS n FROM products WHERE sku = 'SPC-DLX-004'`)).n).toBe(1095000);
  });
  it('updates existing products on request and undoes the import safely', async () => {
    const r = await api('POST', '/api/products/imports', { branch_id: WK, mode: 'UPDATE', rows: [rows[0], rows[7], { sku: 'IMP-9', name: 'Will be sold', unit: 'pcs', retail: '100', opening_stock: '5' }] });
    expect(r.data.summary).toMatchObject({ create: 2, update: 1 });
    expect(await one(`SELECT default_retail_cents AS r, default_cost_cents AS c, name FROM products WHERE sku = 'SPC-DLX-004'`)).toEqual({ r: 1200000, c: 840000, name: 'Existing' });
    const sold = (await one(`SELECT id FROM products WHERE sku = 'IMP-9'`)).id;
    await sale([{ product_id: sold, qty_milli: 1000 }]);
    const undo = await api('POST', `/api/products/imports/${r.data.id}/rollback`, {});
    expect(undo.data).toEqual({ removed: 1, restored: 1, kept: ['IMP-9'] });
    expect((await one(`SELECT default_retail_cents AS n FROM products WHERE sku = 'SPC-DLX-004'`)).n).toBe(1095000);
    expect(await one(`SELECT COUNT(*) AS n FROM products WHERE sku = 'IMP-1'`)).toEqual({ n: 0 });
    expect((await api('POST', `/api/products/imports/${r.data.id}/rollback`, {})).status).toBe(409);
  });
  it('handles 1000 rows', async () => {
    const big = Array.from({ length: 1000 }, (_, i) => ({ sku: `BIG-${i}`, name: `Big ${i}`, unit: 'pcs', retail: '10', opening_stock: '1' }));
    const r = await api('POST', '/api/products/imports', { branch_id: WK, rows: big });
    expect(r.data.summary.create).toBe(1000);
    expect((await api('GET', '/api/products?branch_id=ALL')).data.products.length).toBeGreaterThan(1000);
  });
});

describe('Scenario G: permissions are enforced on the server', () => {
  it('cashier is refused admin and other-branch work', async () => {
    const p = await product();
    const tries: Array<[string, string, unknown?]> = [
      ['GET', '/api/accounting/summary'], ['GET', '/api/team/users'], ['GET', '/api/suppliers'], ['GET', '/api/settings/backup'], ['GET', '/api/dashboard/executive'], ['GET', '/api/reports/sales'],
      ['POST', '/api/products', { sku: 'HACK' }], ['POST', '/api/products/imports', { branch_id: WK, rows: [{ sku: 'HACK' }] }], ['PATCH', `/api/products/${p}`, { name: 'Hacked' }],
      ['DELETE', `/api/products/${p}`], ['POST', '/api/products/stock-count', {}], ['PATCH', '/api/settings', { name: 'Hacked' }], ['POST', '/api/branches', {}],
      ['GET', `/api/pos/invoices?branch_id=${MG}`], ['GET', '/api/pos/invoices/inv_seed_4'], ['GET', `/api/auth/shifts?branch_id=${MG}`], ['GET', `/api/pos/held-bills?branch_id=${MG}`],
    ];
    for (const [m, u, b] of tries) expect([m, u, (await api(m, u, b, cashier)).status]).toEqual([m, u, 403]);
    expect((await sale([{ product_id: 'prod_dulux_ws_4l', qty_milli: 1000 }], { branch_id: MG }, cashier)).status).toBe(403);
    expect((await api('GET', '/api/products', undefined, 'bad-token')).status).toBe(401);
  });
  it('cashier cannot change a price, give credit limits, or see cost anywhere', async () => {
    const p = await product();
    expect((await sale([{ product_id: p, qty_milli: 1000, unit_price_cents: 1 }], {}, cashier)).status).toBe(403);
    expect((await sale([{ product_id: p, qty_milli: 1000, unit_price_cents: 150000 }], {}, manager)).status).toBe(201);
    expect((await api('POST', '/api/customers', { name: 'Friend', phone: '0799999999', credit_limit_cents: 5000000 }, cashier)).status).toBe(403);
    const s = await sale([{ product_id: p, qty_milli: 1000 }], { idempotency_key: 'cost_leak_1' }, cashier);
    const again = await sale([{ product_id: p, qty_milli: 1000 }], { idempotency_key: 'cost_leak_1' }, cashier);
    const get = await api('GET', `/api/pos/invoices/${s.data.invoice.id}`, undefined, cashier);
    const list = await api('GET', `/api/products?branch_id=${WK}`, undefined, cashier);
    for (const r of [s, again, get, list]) expect(JSON.stringify(r.data)).not.toMatch(/cogs_cents|gross_profit_cents|default_cost_cents|packaging_cost_cents/);
  });
  it('a branch admin cannot become or control the Super Admin', async () => {
    await db.prepare(`UPDATE users SET role_id = 'role_branch_admin' WHERE id = 'usr_mgr_wk'`).bind().run();
    const mk = (role_id: string, branch_ids: string[]) => api('POST', '/api/team/users', { full_name: 'New Person', email: `x${Math.random()}@x.lk`, password: 'secret12', role_id, branch_ids }, manager);
    expect((await mk('role_super_admin', [WK])).status).toBe(403);
    expect((await mk('role_cashier', [MG])).status).toBe(403);
    expect((await mk('role_cashier', [WK])).status).toBe(201);
    expect((await api('PATCH', '/api/team/users/usr_owner', { new_password: 'stolen123' }, manager)).status).toBe(403);
    expect((await api('PATCH', '/api/team/roles/role_branch_admin', { can_access_all_branches: true }, manager)).status).toBe(403);
  });
  it('search boxes are safe from SQL injection', async () => {
    const r = await api('GET', `/api/products?q=${encodeURIComponent(`' OR 1=1; DROP TABLE products; --`)}`);
    expect(r.data.products).toEqual([]);
    expect((await one(`SELECT COUNT(*) AS n FROM products`)).n).toBeGreaterThan(50);
  });
});

describe('Scenario H: two tills, last stock', () => {
  it('sells the last tin once and numbers simultaneous bills without gaps or clashes', async () => {
    const p = await product({ opening_qty_milli: 1000 });
    const r = await Promise.all([sale([{ product_id: p, qty_milli: 1000 }]), sale([{ product_id: p, qty_milli: 1000 }], {}, cashier)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 409]);
    expect(await stock(p)).toBe(0);
    expect(await batchStock(p)).toBe(0);
    const q = await product();
    const many = await Promise.all(Array.from({ length: 10 }, () => sale([{ product_id: q, qty_milli: 1000 }])));
    expect(many.every((x) => x.status === 201)).toBe(true);
    expect(new Set(many.map((x) => x.data.invoice.invoice_number)).size).toBe(10);
    expect(await stock(q)).toBe(10000);
  });
  it('a bill with one short line leaves no trace', async () => {
    const p = await product();
    const moves = (await one(`SELECT COUNT(*) AS n FROM stock_movements`)).n;
    const seq = (await one(`SELECT invoice_seq AS n FROM branches WHERE id = ?`, WK)).n;
    const pts = (await one(`SELECT points_balance AS n FROM loyalty_accounts WHERE id = 'loy_lakshan'`)).n;
    const r = await sale([{ product_id: p, qty_milli: 1000 }, { product_id: 'prod_dulux_ws_4l', qty_milli: 50000 }], { loyalty_phone: '0774561234', loyalty_points_to_redeem: 100 });
    expect(r.status).toBe(409);
    expect(await stock(p)).toBe(20000);
    expect((await one(`SELECT COUNT(*) AS n FROM stock_movements`)).n).toBe(moves);
    expect((await one(`SELECT invoice_seq AS n FROM branches WHERE id = ?`, WK)).n).toBe(seq);
    expect((await one(`SELECT points_balance AS n FROM loyalty_accounts WHERE id = 'loy_lakshan'`)).n).toBe(pts);
  });
});

describe('Scenario I: lost connection', () => {
  it('sending the same bill again, even at the same moment, creates one invoice', async () => {
    const p = await product();
    const same = () => sale([{ product_id: p, qty_milli: 1000 }], { idempotency_key: 'retry_key_1' });
    const r = await Promise.all([same(), same(), same()]);
    r.push(await same());
    expect(new Set(r.map((x) => x.data.invoice.id)).size).toBe(1);
    expect(await stock(p)).toBe(19000);
  });
  it('a database failure half-way saves nothing', async () => {
    const p = await product();
    const real = db.batch.bind(db);
    env.DB = { ...db, prepare: db.prepare.bind(db), exec: db.exec.bind(db), batch: async (s) => real([...s, db.prepare(`INSERT INTO invoice_items (id) VALUES (NULL)`)] as never) } as D1DatabaseLike;
    const r = await sale([{ product_id: p, qty_milli: 1000 }]);
    env.DB = db;
    expect(r.status).toBeGreaterThanOrEqual(500);
    expect(r.data.error).toContain('Nothing was saved');
    expect(await stock(p)).toBe(20000);
    expect((await one(`SELECT COUNT(*) AS n FROM sales_invoices WHERE is_demo = 0`)).n).toBe(0);
  });
  it('uses few enough database queries for a 60-line bill on the free plan (limit 50)', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) ids.push(await product());
    let count = 0;
    const wrap = (st: any): any => ({ _s: st, bind: (...a: unknown[]) => wrap(st.bind(...a)), first: (c?: string) => (count++, st.first(c)), all: () => (count++, st.all()), run: () => (count++, st.run()) });
    env.DB = { prepare: (q: string) => wrap(db.prepare(q)), exec: db.exec.bind(db), batch: (s: any[]) => ((count += s.length), db.batch(s.map((x) => x._s))) } as unknown as D1DatabaseLike;
    const r = await sale(ids.map((id) => ({ product_id: id, qty_milli: 1000 })), { customer_id: 'cust_lakshan', loyalty_phone: '0774561234', loyalty_points_to_redeem: 10 });
    env.DB = db;
    expect(r.status).toBe(201);
    expect(count).toBeLessThanOrEqual(50);
  });
});

describe('Scenario J: owner sees each branch and the total', () => {
  it('branch figures add up to the combined figure', async () => {
    const p = await product();
    await sale([{ product_id: p, qty_milli: 1000 }]);
    await sale([{ product_id: 'prod_roller_9in', qty_milli: 2000 }], { branch_id: MG });
    const get = async (b: string) => (await api('GET', `/api/reports/sales?range=today&branch_id=${b}`)).data.summary.sales_cents as number;
    const branches = (await api('GET', '/api/branches')).data.branches as J[];
    let sum = 0;
    for (const b of branches) sum += await get(b.id);
    expect(await get('ALL')).toBe(sum);
    expect(await get(WK)).toBe(160000);
    // The branch offered first for new bills must be a real shop, never the demo warehouse
    expect(branches[0].id).toBe(WK);
  });
});

describe('Money rules', () => {
  it('discounts above 100% and price-less products are refused', async () => {
    const p = await product();
    expect((await sale([{ product_id: p, qty_milli: 1000, discount_type: 'PERCENT', discount_value: 20000 }])).status).toBe(400);
    expect((await sale([{ product_id: p, qty_milli: 1000 }], { invoice_discount_type: 'PERCENT', invoice_discount_value: 10001 })).status).toBe(400);
    expect((await sale([{ product_id: 'prod_cat_dulux_pentalite', qty_milli: 1000 }])).status).toBe(400);
  });
  it('a card cannot be charged more than the bill; split payments post to the right accounts', async () => {
    const p = await product();
    expect((await sale([{ product_id: p, qty_milli: 1000 }], { payments: [{ method: 'CARD', amount_cents: 200000 }] })).status).toBe(400);
    const c0 = await cash();
    const b0 = await cash('acc_bank_wk');
    const r = await sale([{ product_id: p, qty_milli: 1000 }], { payments: [{ method: 'CASH', amount_cents: 100000 }, { method: 'CARD', amount_cents: 100000 }] });
    expect(r.data.invoice).toMatchObject({ paid_cents: 160000, change_cents: 40000 });
    expect([(await cash()) - c0, (await cash('acc_bank_wk')) - b0]).toEqual([60000, 100000]);
  });
  it('loyalty points beyond the bill value are not burned', async () => {
    const p = await product({ default_retail_cents: 10000, default_wholesale_cents: 10000 });
    const r = await sale([{ product_id: p, qty_milli: 1000 }], { loyalty_phone: '0774561234', loyalty_points_to_redeem: 1000 });
    expect(r.data.invoice).toMatchObject({ total_cents: 0, loyalty_points_redeemed: 100, payment_status: 'PAID' });
    expect((await one(`SELECT points_balance AS n FROM loyalty_accounts WHERE id = 'loy_lakshan'`)).n).toBe(1150);
  });
  it('drawer closing counts sales, refunds and credit collections', async () => {
    const p = await product();
    const shift = (await api('POST', '/api/auth/shifts/open', { branch_id: WK, opening_float_cents: 500000 })).data.shift.id;
    const s = await sale([{ product_id: p, qty_milli: 2000 }]);
    await api('POST', '/api/pos/returns', { invoice_id: s.data.invoice.id, refund_method: 'CASH', reason: 'Extra tin', items: [{ invoice_item_id: s.data.items[0].id, return_base_qty_milli: 1000 }] });
    await api('POST', '/api/customers/cust_lakshan/payments', { branch_id: WK, payment_method: 'CASH', amount_cents: 45000 });
    expect((await api('POST', `/api/auth/shifts/${shift}/close`, { counted_cash_cents: 1 }, cashier)).status).toBe(403);
    const c = await api('POST', `/api/auth/shifts/${shift}/close`, { counted_cash_cents: 700000 });
    expect(c.data.shift).toMatchObject({ expected_cash_cents: 705000, variance_cents: -5000, status: 'CLOSED' });
  });
  it('purchases: duplicate supplier invoices refused, paid part leaves the drawer', async () => {
    const p = await product();
    const c0 = await cash();
    const grn = (no: string, paid: number) =>
      api('POST', '/api/suppliers/purchases', { branch_id: WK, supplier_id: 'sup_akzo', supplier_invoice_number: no, paid_cents: paid, items: [{ product_id: p, batch_number: 'B1', qty_base_milli: 10000, unit_cost_cents: 110000 }] });
    expect((await grn('INV-77', 400000)).data).toMatchObject({ total_cents: 1100000, balance_due_cents: 700000 });
    expect((await grn('inv-77', 0)).status).toBe(409);
    expect((await grn('INV-78', 99_999_999)).status).toBe(400);
    expect((await cash()) - c0).toBe(-400000);
    expect(await stock(p)).toBe(30000);
  });
  it('supplier cheques: bank moves on clearing, debt comes back when returned', async () => {
    const pay = async () => (await api('POST', '/api/suppliers/sup_akzo/payments', { branch_id: WK, payment_method: 'CHEQUE', amount_cents: 100000, cheque_number: '1' })).data.id;
    const debt = async () => (await one(`SELECT outstanding_balance_cents AS n FROM suppliers WHERE id = 'sup_akzo'`)).n;
    const d0 = await debt();
    const b0 = await cash('acc_bank_wk');
    const set = (id: string, s: string) => api('PATCH', `/api/suppliers/payments/${id}/cheque`, { cheque_status: s });
    const a = await pay();
    expect((await set(a, 'CLEARED')).status).toBe(200);
    expect((await set(a, 'CLEARED')).status).toBe(409);
    expect((await cash('acc_bank_wk')) - b0).toBe(-100000);
    await set(await pay(), 'RETURNED');
    expect(d0 - (await debt())).toBe(100000);
  });
  it('a back-dated expense lands on its own day and leaves the drawer', async () => {
    const c0 = await cash();
    await api('POST', '/api/accounting/expenses', { branch_id: WK, category_id: 'expcat_misc', title: 'Old bill', amount_cents: 12300, expense_date: '2026-01-15' });
    const pnl = (await api('GET', `/api/accounting/summary?branch_id=${WK}&from=2026-01-15&to=2026-01-15`)).data.pnl;
    expect(pnl.operating_expenses_cents).toBe(12300);
    expect((await cash()) - c0).toBe(-12300);
  });
});

describe('Stock count, codes and backup', () => {
  it('posts differences and refuses a stale count', async () => {
    const p = await product();
    const count = (sys: number, c: number) => api('POST', '/api/products/stock-count', { branch_id: WK, items: [{ product_id: p, system_qty_milli: sys, counted_qty_milli: c }] });
    expect((await count(20000, 18750)).data).toMatchObject({ short: 1, over: 0 });
    expect(await stock(p)).toBe(18750);
    expect(await batchStock(p)).toBe(18750);
    expect((await count(20000, 1)).status).toBe(409);
    expect((await count(18750, 21000)).status).toBe(201);
    expect(await stock(p)).toBe(21000);
  });
  it('duplicate SKU gives a clear message', async () => {
    const r = await api('POST', '/api/products', { sku: 'spc-dlx-004', name: 'Copy', base_unit_id: 'u_l', default_cost_cents: 0, default_retail_cents: 1, default_wholesale_cents: 1 });
    expect(r.status).toBe(409);
    expect(r.data.error).toContain('SKU');
  });
  it('two branches cannot share an invoice prefix', async () => {
    expect((await api('PATCH', `/api/branches/${MG}`, { invoice_prefix: 'wk' })).status).toBe(409);
  });
  it('backup holds every sales table and no password data', async () => {
    const r = await api('GET', '/api/settings/backup');
    for (const t of ['invoice_items', 'invoice_payments', 'stock_movements', 'customer_payments', 'sales_returns', 'financial_transactions']) expect(r.data.data[t]).toBeInstanceOf(Array);
    expect(JSON.stringify(r.data)).not.toMatch(/pbkdf2|password_hash|pin_hash|token_hash/);
  });
});

import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  auditStatement,
  recordAuditLog,
  requireAuth,
  requirePermission,
  resolveScopedBranchIds,
} from '../middleware/auth';
import { StockError, isConstraintError, planStockIn, planStockOut, withStockRetry } from '../services/inventory';
import { docNumber, generateId } from '../services/money';
import { importRoutes } from './imports';
import { updateColumns, removedTag } from '../services/crud';


export const productRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
productRoutes.use('*', requireAuth);
productRoutes.route('/imports', importRoutes);

productRoutes.get('/meta', async (c) => {
  const user = c.get('user');
  const [units, brands, categories] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM units ORDER BY unit_type, name`).all(),
    c.env.DB.prepare(`SELECT * FROM brands WHERE business_id = ? ORDER BY name`).bind(user.business_id).all(),
    c.env.DB.prepare(`SELECT * FROM categories WHERE business_id = ? ORDER BY name`).bind(user.business_id).all(),
  ]);
  return c.json({
    units: units.results,
    brands: brands.results,
    categories: categories.results,
  });
});

productRoutes.get('/', async (c) => {
  const user = c.get('user');
  const branchParam = c.req.query('branch_id');
  const q = (c.req.query('q') || '').trim();
  const categoryId = c.req.query('category_id');
  const brandId = c.req.query('brand_id');

  const scoped = await resolveScopedBranchIds(c.env.DB, user, branchParam);
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);

  let sql = `
    SELECT p.*,
      u.code AS base_unit_code, u.name AS base_unit_name,
      b.name AS brand_name,
      cat.name AS category_name,
      COALESCE(st.on_hand, 0) AS on_hand_milli,
      COALESCE(st.in_transit, 0) AS in_transit_milli
    FROM products p
    JOIN units u ON u.id = p.base_unit_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN categories cat ON cat.id = p.category_id
    LEFT JOIN (
      SELECT product_id, SUM(on_hand_milli) AS on_hand, SUM(in_transit_milli) AS in_transit
      FROM branch_inventory WHERE branch_id IN (SELECT value FROM json_each(?)) GROUP BY product_id
    ) st ON st.product_id = p.id
    WHERE p.business_id = ? AND p.is_active = 1
  `;
  const params: unknown[] = [JSON.stringify(scoped.branchIds), user.business_id];

  if (q) {
    sql += ` AND (LOWER(p.name) LIKE LOWER(?) OR LOWER(p.sku) LIKE LOWER(?) OR p.barcode = ? OR LOWER(COALESCE(p.colour_code,'')) LIKE LOWER(?))`;
    params.push(`%${q}%`, `%${q}%`, q, `%${q}%`);
  }
  if (categoryId) {
    sql += ` AND p.category_id = ?`;
    params.push(categoryId);
  }
  if (brandId) {
    sql += ` AND p.brand_id = ?`;
    params.push(brandId);
  }
  sql += ` ORDER BY p.name ASC LIMIT 5000`;

  const productsRes = await c.env.DB.prepare(sql).bind(...params).all<Record<string, unknown>>();
  const sellingUnitsRes = await c.env.DB.prepare(
    `SELECT su.*, u.code AS unit_code FROM product_selling_units su JOIN units u ON u.id = su.unit_id
     JOIN products p ON p.id = su.product_id AND p.is_active = 1 ORDER BY su.conversion_factor_milli ASC`
  ).all<Record<string, unknown>>();

  const suByProd = new Map<string, Record<string, unknown>[]>();
  for (const su of sellingUnitsRes.results) {
    const pid = String(su.product_id);
    if (!user.can_view_cost_and_profit) delete su.packaging_cost_cents;
    const list = suByProd.get(pid) ?? [];
    list.push(su);
    suByProd.set(pid, list);
  }

  // Strip sensitive cost fields for roles without cost/profit visibility (e.g. Cashiers)
  const products = productsRes.results.map((p) => {
    const item: Record<string, unknown> = {
      ...p,
      selling_units: suByProd.get(String(p.id)) ?? [],
    };
    if (!user.can_view_cost_and_profit) {
      delete item.default_cost_cents;
    }
    return item;
  });

  return c.json({ products });
});

const createProductSchema = z.object({
  sku: z.string().trim().min(2),
  barcode: z.string().optional().nullable(),
  name: z.string().min(2),
  brand_id: z.string().optional().nullable(),
  category_id: z.string().optional().nullable(),
  base_unit_id: z.string().min(1),
  allow_fractional: z.boolean().default(false),
  allow_custom_qty: z.boolean().default(false),
  is_case_pack_managed: z.boolean().default(false),
  colour_code: z.string().optional().nullable(),
  colour_name: z.string().optional().nullable(),
  colour_hex: z.string().optional().nullable(),
  size_label: z.string().optional().nullable(),
  default_cost_cents: z.number().int().min(0),
  default_retail_cents: z.number().int().min(0),
  default_wholesale_cents: z.number().int().min(0),
  default_mrp_cents: z.number().int().min(0).default(0),
  min_stock_milli: z.number().int().min(0).default(0),
  reorder_level_milli: z.number().int().min(0).default(0),
  opening_branch_id: z.string().optional(),
  opening_qty_milli: z.number().int().min(0).optional(),
  selling_units: z
    .array(
      z.object({
        unit_id: z.string(),
        label: z.string(),
        conversion_factor_milli: z.number().int().positive(),
        retail_cents: z.number().int().min(0),
        wholesale_cents: z.number().int().min(0),
        mrp_cents: z.number().int().min(0).default(0),
        packaging_cost_cents: z.number().int().min(0).default(0),
        barcode: z.string().optional().nullable(),
      })
    )
    .optional(),
});

productRoutes.post('/', requirePermission('inventory', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = createProductSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid product payload', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const id = generateId('prod');
  const sku = d.sku.toUpperCase();
  const barcode = d.barcode?.trim() || null;
  const db = c.env.DB;
  if (!user.can_view_cost_and_profit && d.default_cost_cents > 0) return c.json({ error: 'You are not allowed to set purchase prices' }, 403);
  if (d.opening_branch_id) {
    const check = assertBranchAccess(user, d.opening_branch_id);
    if (!check.ok) return c.json({ error: check.message }, 403);
  }

  const statements = [
    db
      .prepare(
        `INSERT INTO products (
          id, business_id, sku, barcode, name, brand_id, category_id, base_unit_id,
          allow_fractional, allow_custom_qty, is_case_pack_managed, colour_code, colour_name, colour_hex, size_label,
          image_url, default_cost_cents, default_retail_cents, default_wholesale_cents, default_mrp_cents,
          min_stock_milli, reorder_level_milli
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/assets/cat-paints.webp', ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        id, user.business_id, sku, barcode, d.name, d.brand_id || null, d.category_id || null, d.base_unit_id,
        d.allow_fractional ? 1 : 0, d.allow_custom_qty ? 1 : 0, d.is_case_pack_managed ? 1 : 0, d.colour_code || null, d.colour_name || null, d.colour_hex || null, d.size_label || null,
        d.default_cost_cents, d.default_retail_cents, d.default_wholesale_cents || d.default_retail_cents, d.default_mrp_cents || d.default_retail_cents,
        d.min_stock_milli, d.reorder_level_milli
      ),
    ...(d.selling_units ?? []).map((su, i) =>
      db
        .prepare(
          `INSERT INTO product_selling_units (id, product_id, unit_id, label, conversion_factor_milli, retail_cents, wholesale_cents, mrp_cents, packaging_cost_cents, barcode, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(generateId('su'), id, su.unit_id, su.label, su.conversion_factor_milli, su.retail_cents, su.wholesale_cents, su.mrp_cents || su.retail_cents, su.packaging_cost_cents, su.barcode || null, i === 0 ? 1 : 0)
    ),
    ...(d.opening_branch_id && d.opening_qty_milli
      ? planStockIn(db, d.opening_branch_id, [{ productId: id, qtyBaseMilli: d.opening_qty_milli, unitCostCents: d.default_cost_cents, batchNumber: `OPEN-${sku}` }], {
          movementType: 'OPENING', referenceType: 'PRODUCT_CREATE', referenceId: id, notes: 'Opening stock on product registration', userId: user.id,
        })
      : []),
    auditStatement(db, { businessId: user.business_id, branchId: d.opening_branch_id ?? null, userId: user.id, action: 'CREATE_PRODUCT', entityType: 'PRODUCT', entityId: id, details: { sku, name: d.name } }),
  ];
  try {
    await db.batch(statements);
  } catch (err) {
    if (isConstraintError(err, 'UNIQUE')) return c.json({ error: 'This SKU or barcode is already used by another product' }, 409);
    if (isConstraintError(err, 'FOREIGN KEY')) return c.json({ error: 'Unknown brand, category or unit' }, 400);
    throw err;
  }

  return c.json({ id, barcode }, 201);
});

// Add a brand or category
for (const [path, table, prefix, label] of [['/brands', 'brands', 'brd', 'Brand'], ['/categories', 'categories', 'cat', 'Category']] as const) {
  productRoutes.post(path, requirePermission('inventory', 'create'), async (c) => {
    const user = c.get('user');
    const body = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(await c.req.json().catch(() => ({})));
    if (!body.success) return c.json({ error: `${label} name is required` }, 400);
    const dup = await c.env.DB.prepare(`SELECT id FROM ${table} WHERE LOWER(name) = LOWER(?)`).bind(body.data.name).first();
    if (dup) return c.json({ error: `${label} already exists` }, 409);
    const id = generateId(prefix);
    await c.env.DB.prepare(`INSERT INTO ${table} (id, business_id, name) VALUES (?, ?, ?)`).bind(id, user.business_id, body.data.name).run();
    return c.json({ id, name: body.data.name }, 201);
  });
}

/** Replace the selling sizes of a product (250ml, 1L, box …). Sizes already used on invoices can be edited but not deleted. */
productRoutes.put('/:id/selling-units', requirePermission('inventory', 'edit'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const productId = c.req.param('id') ?? '';
  const parsed = z
    .object({
      allow_fractional: z.boolean(),
      selling_units: z
        .array(
          z.object({
            id: z.string().optional(),
            unit_id: z.string().min(1),
            label: z.string().trim().min(1).max(60),
            conversion_factor_milli: z.number().int().positive().max(1e10),
            retail_cents: z.number().int().min(0),
            wholesale_cents: z.number().int().min(0),
            mrp_cents: z.number().int().min(0),
            barcode: z.string().trim().nullable().optional(),
          })
        )
        .max(30),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Each selling size needs a name and a quantity above zero' }, 400);
  const d = parsed.data;
  const prod = await db.prepare(`SELECT id FROM products WHERE id = ? AND business_id = ? AND is_active = 1`).bind(productId, user.business_id).first();
  if (!prod) return c.json({ error: 'Product not found' }, 404);
  const current = await db
    .prepare(
      `SELECT su.id, su.label, su.conversion_factor_milli, EXISTS (SELECT 1 FROM invoice_items ii WHERE ii.selling_unit_id = su.id) AS used FROM product_selling_units su WHERE su.product_id = ?`
    )
    .bind(productId)
    .all<{ id: string; label: string; conversion_factor_milli: number; used: number }>();
  const byId = new Map(current.results.map((s) => [s.id, s]));
  if (d.selling_units.some((s) => s.id && !byId.has(s.id))) return c.json({ error: 'Selling size not found' }, 404);
  const keep = new Set(d.selling_units.map((s) => s.id).filter(Boolean));
  const gone = current.results.filter((s) => !keep.has(s.id));
  const blocked = gone.find((s) => s.used);
  if (blocked) return c.json({ error: `"${blocked.label}" is on past invoices and cannot be deleted` }, 409);
  const resized = d.selling_units.find((s) => s.id && byId.get(s.id)!.used && byId.get(s.id)!.conversion_factor_milli !== s.conversion_factor_milli);
  if (resized) return c.json({ error: `"${resized.label}" is on past invoices, so its quantity cannot change. Add a new size instead.` }, 409);
  try {
    await db.batch([
      db.prepare(`UPDATE products SET allow_fractional = ?1, allow_custom_qty = ?1, updated_at = datetime('now') WHERE id = ?2`).bind(d.allow_fractional ? 1 : 0, productId),
      db.prepare(`DELETE FROM product_selling_units WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(gone.map((g) => g.id))),
      ...d.selling_units.map((s, i) =>
        s.id
          ? db
              .prepare(`UPDATE product_selling_units SET unit_id = ?, label = ?, conversion_factor_milli = ?, retail_cents = ?, wholesale_cents = ?, mrp_cents = ?, barcode = ?, is_default = ? WHERE id = ?`)
              .bind(s.unit_id, s.label, s.conversion_factor_milli, s.retail_cents, s.wholesale_cents || s.retail_cents, s.mrp_cents || s.retail_cents, s.barcode || null, i === 0 ? 1 : 0, s.id)
          : db
              .prepare(
                `INSERT INTO product_selling_units (id, product_id, unit_id, label, conversion_factor_milli, retail_cents, wholesale_cents, mrp_cents, barcode, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(generateId('su'), productId, s.unit_id, s.label, s.conversion_factor_milli, s.retail_cents, s.wholesale_cents || s.retail_cents, s.mrp_cents || s.retail_cents, s.barcode || null, i === 0 ? 1 : 0)
      ),
      auditStatement(db, { businessId: user.business_id, userId: user.id, action: 'UPDATE_SELLING_UNITS', entityType: 'PRODUCT', entityId: productId, details: { sizes: d.selling_units.map((s) => s.label), fractional: d.allow_fractional } }),
    ]);
  } catch (err) {
    if (isConstraintError(err, 'UNIQUE')) return c.json({ error: 'A barcode is already used by another size' }, 409);
    if (isConstraintError(err, 'FOREIGN KEY')) return c.json({ error: 'Unknown unit' }, 400);
    throw err;
  }
  return c.json({ success: true });
});

/** Physical stock count: compares counted quantities with the system and posts the differences. */
productRoutes.post('/stock-count', requirePermission('inventory', 'approve'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      notes: z.string().max(300).optional(),
      items: z.array(z.object({ product_id: z.string().min(1), system_qty_milli: z.number().int().min(0), counted_qty_milli: z.number().int().min(0).max(1e12) })).min(1).max(500),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid stock count' }, 400);
  const d = parsed.data;
  if (new Set(d.items.map((i) => i.product_id)).size !== d.items.length) return c.json({ error: 'Each product may be counted once' }, 400);
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const rows = await db
    .prepare(
      `SELECT p.id, p.name, p.default_cost_cents, COALESCE((SELECT on_hand_milli FROM branch_inventory bi WHERE bi.branch_id = ?2 AND bi.product_id = p.id AND bi.variant_id IS NULL), 0) AS on_hand
       FROM products p WHERE p.business_id = ?3 AND p.is_active = 1 AND p.id IN (SELECT value FROM json_each(?1))`
    )
    .bind(JSON.stringify(d.items.map((i) => i.product_id)), d.branch_id, user.business_id)
    .all<{ id: string; name: string; default_cost_cents: number; on_hand: number }>();
  const byId = new Map(rows.results.map((r) => [r.id, r]));
  for (const i of d.items) {
    const p = byId.get(i.product_id);
    if (!p) return c.json({ error: 'Product not found' }, 404);
    // Something was sold or received while counting: the count is out of date for this product
    if (Number(p.on_hand) !== i.system_qty_milli) return c.json({ error: `Stock of ${p.name} changed while you were counting. Refresh and count it again.` }, 409);
  }
  const id = generateId('cnt');
  const number = docNumber('CNT');
  const meta = { movementType: 'STOCK_COUNT' as const, referenceType: 'STOCK_COUNT', referenceId: id, notes: `Stock count ${number}`, userId: user.id };
  const minus = d.items.filter((i) => i.counted_qty_milli < i.system_qty_milli).map((i) => ({ productId: i.product_id, qtyBaseMilli: i.system_qty_milli - i.counted_qty_milli }));
  const plus = d.items
    .filter((i) => i.counted_qty_milli > i.system_qty_milli)
    .map((i) => ({ productId: i.product_id, qtyBaseMilli: i.counted_qty_milli - i.system_qty_milli, unitCostCents: Number(byId.get(i.product_id)!.default_cost_cents), batchNumber: number }));
  try {
    const out = minus.length ? (await planStockOut(db, d.branch_id, minus, meta)).statements : [];
    await db.batch([
      ...out,
      ...(plus.length ? planStockIn(db, d.branch_id, plus, meta) : []),
      db
        .prepare(`INSERT INTO stock_counts (id, branch_id, count_number, status, notes, counted_by, approved_by, completed_at) VALUES (?, ?, ?, 'RECONCILED', ?, ?, ?, datetime('now'))`)
        .bind(id, d.branch_id, number, d.notes ?? null, user.id, user.id),
      db
        .prepare(
          `INSERT INTO stock_count_items (id, stock_count_id, product_id, system_qty_milli, counted_qty_milli, variance_milli)
           SELECT json_extract(j.value,'$.id'), ?2, json_extract(j.value,'$.p'), json_extract(j.value,'$.s'), json_extract(j.value,'$.c'), json_extract(j.value,'$.c') - json_extract(j.value,'$.s') FROM json_each(?1) j`
        )
        .bind(JSON.stringify(d.items.map((i) => ({ id: generateId('cti'), p: i.product_id, s: i.system_qty_milli, c: i.counted_qty_milli }))), id),
      auditStatement(db, { businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'STOCK_COUNT', entityType: 'STOCK_COUNT', entityId: id, details: { number, counted: d.items.length, short: minus.length, over: plus.length } }),
    ]);
  } catch (err) {
    if (err instanceof StockError || isConstraintError(err, 'CHECK')) return c.json({ error: 'Stock changed while saving. Refresh and try again.' }, 409);
    throw err;
  }
  return c.json({ id, count_number: number, short: minus.length, over: plus.length }, 201);
});

// Stock Adjustment / Damage / Wastage / Unpack Conversion
// Set / update product prices (base unit + each selling unit). Keeps price history.
productRoutes.put('/:id/prices', requirePermission('inventory', 'edit'), async (c) => {
  const user = c.get('user');
  const productId = c.req.param('id');
  const parsed = z
    .object({
      default_cost_cents: z.number().int().min(0).optional(),
      default_retail_cents: z.number().int().min(0),
      default_wholesale_cents: z.number().int().min(0),
      default_mrp_cents: z.number().int().min(0),
      selling_units: z
        .array(
          z.object({
            id: z.string().min(1),
            retail_cents: z.number().int().min(0),
            wholesale_cents: z.number().int().min(0),
            mrp_cents: z.number().int().min(0),
          })
        )
        .default([]),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid price payload' }, 400);
  const d = parsed.data;

  const prod = await c.env.DB.prepare(
    `SELECT id, default_retail_cents, default_cost_cents FROM products WHERE id = ? AND business_id = ?`
  )
    .bind(productId, user.business_id)
    .first<{ id: string; default_retail_cents: number; default_cost_cents: number }>();
  if (!prod) return c.json({ error: 'Product not found' }, 404);

  // Cashiers without cost visibility can never change cost
  const newCost = user.can_view_cost_and_profit && d.default_cost_cents !== undefined ? d.default_cost_cents : Number(prod.default_cost_cents);

  await c.env.DB.prepare(
    `UPDATE products SET default_cost_cents = ?, default_retail_cents = ?, default_wholesale_cents = ?, default_mrp_cents = ?,
       updated_at = datetime('now') WHERE id = ?`
  )
    .bind(newCost, d.default_retail_cents, d.default_wholesale_cents, d.default_mrp_cents, productId)
    .run();

  for (const su of d.selling_units) {
    await c.env.DB.prepare(
      `UPDATE product_selling_units SET retail_cents = ?, wholesale_cents = ?, mrp_cents = ? WHERE id = ? AND product_id = ?`
    )
      .bind(su.retail_cents, su.wholesale_cents, su.mrp_cents, su.id, productId)
      .run();
  }

  await c.env.DB.prepare(
    `INSERT INTO price_history (id, product_id, old_retail_cents, new_retail_cents, old_cost_cents, new_cost_cents, changed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(generateId('ph'), productId, Number(prod.default_retail_cents), d.default_retail_cents, Number(prod.default_cost_cents), newCost, user.id)
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    userId: user.id,
    action: 'UPDATE_PRICES',
    entityType: 'PRODUCT',
    entityId: productId,
    details: { retail_cents: d.default_retail_cents, selling_units: d.selling_units.length },
  });

  return c.json({ success: true });
});

productRoutes.post('/adjust', requirePermission('inventory', 'edit'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      product_id: z.string().min(1),
      adjustment_type: z.enum(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'DAMAGE', 'WASTAGE']),
      qty_base_milli: z.number().int().positive(),
      unit_cost_cents: z.number().int().min(0).optional(),
      notes: z.string().min(2),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid stock adjustment payload' }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const db = c.env.DB;
  const prod = await db.prepare(`SELECT name, default_cost_cents FROM products WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(d.product_id, user.business_id)
    .first<{ name: string; default_cost_cents: number }>();
  if (!prod) return c.json({ error: 'Product not found' }, 404);
  const refId = generateId('adj');
  const meta = { referenceType: 'ADJUSTMENT', referenceId: refId, notes: d.notes, userId: user.id };
  const audit = auditStatement(db, {
    businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'STOCK_ADJUSTMENT', entityType: 'PRODUCT', entityId: d.product_id,
    details: { type: d.adjustment_type, qty: d.qty_base_milli / 1000, product: prod.name, notes: d.notes },
  });
  const { adjustment_type: type } = d;
  try {
    await withStockRetry(async () => {
      const line = { productId: d.product_id, qtyBaseMilli: d.qty_base_milli };
      const stmts =
        type === 'ADJUSTMENT_IN'
          ? planStockIn(db, d.branch_id, [{ ...line, unitCostCents: (user.can_view_cost_and_profit ? d.unit_cost_cents : undefined) ?? prod.default_cost_cents, batchNumber: docNumber('ADJ') }], { ...meta, movementType: type })
          : (await planStockOut(db, d.branch_id, [line], { ...meta, movementType: type })).statements;
      await db.batch([...stmts, audit]);
    });
    return c.json({ success: true });
  } catch (err) {
    if (err instanceof StockError) return c.json({ error: err.message }, 400);
    throw err;
  }
});

// Case / Pack Unpack Conversion (Tracks opened bulk/loose stock without double-counting total on_hand_milli)
productRoutes.post('/unpack', requirePermission('inventory', 'edit'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      branch_id: z.string().min(1),
      product_id: z.string().min(1),
      selling_unit_id: z.string().min(1),
      containers_to_open: z.number().int().positive(),
      notes: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid unpack payload' }, 400);

  const d = parsed.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const su = await c.env.DB.prepare(`SELECT * FROM product_selling_units WHERE id = ? AND product_id = ?`)
    .bind(d.selling_unit_id, d.product_id)
    .first<{ conversion_factor_milli: number; label: string }>();
  if (!su) return c.json({ error: 'Selling unit not found' }, 404);

  const baseMilliToOpen = su.conversion_factor_milli * d.containers_to_open;
  const inv = await c.env.DB.prepare(
    `SELECT on_hand_milli, opened_bulk_milli FROM branch_inventory WHERE branch_id = ? AND product_id = ? AND variant_id IS NULL`
  )
    .bind(d.branch_id, d.product_id)
    .first<{ on_hand_milli: number; opened_bulk_milli: number }>();

  const sealedAvailable = (inv?.on_hand_milli ?? 0) - (inv?.opened_bulk_milli ?? 0);
  if (sealedAvailable < baseMilliToOpen) {
    return c.json({ error: 'Not enough sealed container stock to unpack' }, 400);
  }

  // Notice: on_hand_milli stays unchanged (never double-counted!), only opened_bulk_milli increases.
  await c.env.DB.prepare(
    `UPDATE branch_inventory SET opened_bulk_milli = opened_bulk_milli + ?, updated_at = datetime('now')
     WHERE branch_id = ? AND product_id = ?`
  )
    .bind(baseMilliToOpen, d.branch_id, d.product_id)
    .run();

  await c.env.DB.prepare(
    `INSERT INTO stock_movements (id, branch_id, product_id, movement_type, qty_delta_milli, notes, created_by)
     VALUES (?, ?, ?, 'UNPACK_CONVERSION', 0, ?, ?)`
  )
    .bind(
      generateId('smv'),
      d.branch_id,
      d.product_id,
      `Unpacked ${d.containers_to_open} x ${su.label} (${baseMilliToOpen / 1000} base units opened; zero stock double-count). ${d.notes ?? ''}`,
      user.id
    )
    .run();

  return c.json({ success: true, unpacked_base_milli: baseMilliToOpen });
});

productRoutes.get('/batches', requirePermission('inventory', 'view'), async (c) => {
  const user = c.get('user');
  if (!user.can_view_cost_and_profit) {
    return c.json({ error: 'Forbidden: cost batch inspection requires cost/profit permission' }, 403);
  }
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);

  const ph = scoped.branchIds.map(() => '?').join(',');
  const rows = await c.env.DB.prepare(
    `SELECT ib.*, p.name AS product_name, p.sku, b.name AS branch_name
     FROM inventory_batches ib
     JOIN products p ON p.id = ib.product_id
     JOIN branches b ON b.id = ib.branch_id
     WHERE ib.branch_id IN (${ph}) AND ib.remaining_qty_milli > 0
     ORDER BY ib.received_at ASC`
  )
    .bind(...scoped.branchIds)
    .all();
  return c.json({ batches: rows.results });
});

productRoutes.get('/movements', requirePermission('inventory', 'view'), async (c) => {
  const user = c.get('user');
  const scoped = await resolveScopedBranchIds(c.env.DB, user, c.req.query('branch_id'));
  if (!scoped.ok) return c.json({ error: scoped.message }, scoped.status);

  const ph = scoped.branchIds.map(() => '?').join(',');
  const rows = await c.env.DB.prepare(
    `SELECT sm.*, p.name AS product_name, p.sku, b.name AS branch_name, u.full_name AS actor_name
     FROM stock_movements sm
     JOIN products p ON p.id = sm.product_id
     JOIN branches b ON b.id = sm.branch_id
     LEFT JOIN users u ON u.id = sm.created_by
     WHERE sm.branch_id IN (${ph})
     ORDER BY sm.created_at DESC LIMIT 100`
  )
    .bind(...scoped.branchIds)
    .all<Record<string, unknown>>();

  return c.json({
    movements: rows.results.map((r) =>
      user.can_view_cost_and_profit ? r : { ...r, unit_cost_cents: undefined, total_cost_cents: undefined }
    ),
  });
});

// CSV Export
productRoutes.get('/export/csv', requirePermission('inventory', 'export'), async (c) => {
  const user = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT p.sku, p.barcode, p.name, u.code AS base_unit, p.default_retail_cents, p.default_wholesale_cents, p.default_cost_cents
     FROM products p JOIN units u ON u.id = p.base_unit_id WHERE p.business_id = ? AND p.is_active = 1 ORDER BY p.sku`
  )
    .bind(user.business_id)
    .all<Record<string, unknown>>();

  const headers = user.can_view_cost_and_profit
    ? ['SKU', 'Barcode', 'Name', 'BaseUnit', 'Retail_LKR', 'Wholesale_LKR', 'Cost_LKR']
    : ['SKU', 'Barcode', 'Name', 'BaseUnit', 'Retail_LKR', 'Wholesale_LKR'];

  // Quote every text cell; a leading = + - @ would run as a formula in Excel
  const text = (v: unknown) => `"${String(v ?? '').replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""')}"`;
  const lines = [
    headers.join(','),
    ...rows.results.map((r) => {
      const cols = [
        text(r.sku),
        text(r.barcode),
        text(r.name),
        r.base_unit,
        (Number(r.default_retail_cents) / 100).toFixed(2),
        (Number(r.default_wholesale_cents) / 100).toFixed(2),
      ];
      if (user.can_view_cost_and_profit) cols.push((Number(r.default_cost_cents) / 100).toFixed(2));
      return cols.join(',');
    }),
  ];

  return new Response('\uFEFF' + lines.join('\r\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="sureshan-products.csv"',
    },
  });
});

// Edit product details (prices are edited via PUT /:id/prices)
productRoutes.patch('/:id', requirePermission('inventory', 'edit'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const parsed = z
    .object({
      sku: z.string().min(2).optional(),
      barcode: z.string().nullable().optional(),
      name: z.string().min(2).optional(),
      brand_id: z.string().nullable().optional(),
      category_id: z.string().nullable().optional(),
      size_label: z.string().nullable().optional(),
      description: z.string().nullable().optional(),
      image_url: z.string().nullable().optional(),
      colour_code: z.string().nullable().optional(),
      colour_name: z.string().nullable().optional(),
      colour_hex: z.string().nullable().optional(),
      reorder_level_milli: z.number().int().min(0).optional(),
      needs_verification: z.boolean().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid product details' }, 400);
  const d = { ...parsed.data, sku: parsed.data.sku?.trim().toUpperCase(), barcode: parsed.data.barcode === '' ? null : parsed.data.barcode };
  try {
    await updateColumns(c.env.DB, 'products', id, user.business_id, d);
  } catch (err) {
    if (isConstraintError(err, 'UNIQUE')) return c.json({ error: 'SKU or barcode already used by another product' }, 409);
    throw err;
  }
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'UPDATE_PRODUCT', entityType: 'PRODUCT', entityId: id, details: d });
  return c.json({ success: true });
});

// Remove product: hidden everywhere, history (sales, stock ledger) is kept for accounting
productRoutes.delete('/:id', requirePermission('inventory', 'delete'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const p = await c.env.DB.prepare(`SELECT sku FROM products WHERE id = ? AND business_id = ? AND is_active = 1`)
    .bind(id, user.business_id)
    .first<{ sku: string }>();
  if (!p) return c.json({ error: 'Product not found' }, 404);
  const tag = removedTag();
  await c.env.DB.prepare(
    `UPDATE products SET is_active = 0, sku = ?, barcode = NULL, updated_at = datetime('now') WHERE id = ? AND business_id = ?`
  )
    .bind(`${p.sku}~del-${tag}`, id, user.business_id)
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_PRODUCT', entityType: 'PRODUCT', entityId: id, details: { sku: p.sku } });
  return c.json({ success: true });
});

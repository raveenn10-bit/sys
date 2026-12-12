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
import { generateId } from '../services/money';
import { updateColumns, removedTag } from '../services/crud';


export const productRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
productRoutes.use('*', requireAuth);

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

  const branchIds = scoped.branchIds;
  const branchPlaceholders = branchIds.length ? branchIds.map(() => '?').join(',') : `'__none__'`;

  let sql = `
    SELECT p.*,
      u.code AS base_unit_code, u.name AS base_unit_name,
      b.name AS brand_name,
      cat.name AS category_name,
      COALESCE((SELECT SUM(bi.on_hand_milli) FROM branch_inventory bi WHERE bi.product_id = p.id AND bi.branch_id IN (${branchPlaceholders})), 0) AS on_hand_milli,
      COALESCE((SELECT SUM(bi.in_transit_milli) FROM branch_inventory bi WHERE bi.product_id = p.id AND bi.branch_id IN (${branchPlaceholders})), 0) AS in_transit_milli
    FROM products p
    JOIN units u ON u.id = p.base_unit_id
    LEFT JOIN brands b ON b.id = p.brand_id
    LEFT JOIN categories cat ON cat.id = p.category_id
    WHERE p.business_id = ? AND p.is_active = 1
  `;
  const params: unknown[] = [...branchIds, ...branchIds, user.business_id];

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
  sql += ` ORDER BY p.name ASC LIMIT 200`;

  const productsRes = await c.env.DB.prepare(sql).bind(...params).all<Record<string, unknown>>();
  const sellingUnitsRes = await c.env.DB.prepare(
    `SELECT su.*, u.code AS unit_code FROM product_selling_units su JOIN units u ON u.id = su.unit_id ORDER BY su.conversion_factor_milli ASC`
  ).all<Record<string, unknown>>();

  const suByProd = new Map<string, Record<string, unknown>[]>();
  for (const su of sellingUnitsRes.results) {
    const pid = String(su.product_id);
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
  sku: z.string().min(2),
  barcode: z.string().optional().nullable(),
  name: z.string().min(2),
  brand_id: z.string().optional().nullable(),
  category_id: z.string().optional().nullable(),
  base_unit_id: z.string().min(1),
  allow_fractional: z.boolean().default(false),
  allow_custom_qty: z.boolean().default(false),
  is_case_pack_managed: z.boolean().default(false),
  colour_code: z.string().optional().nullable(),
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
  const barcode = d.barcode || `479${Date.now().toString().slice(-10)}`;

  await c.env.DB.prepare(
    `INSERT INTO products (
      id, business_id, sku, barcode, name, brand_id, category_id, base_unit_id,
      allow_fractional, allow_custom_qty, is_case_pack_managed, colour_code, colour_hex, size_label,
      image_url, default_cost_cents, default_retail_cents, default_wholesale_cents, default_mrp_cents,
      min_stock_milli, reorder_level_milli
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '/assets/cat-paints.webp', ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      user.business_id,
      d.sku.toUpperCase(),
      barcode,
      d.name,
      d.brand_id ?? null,
      d.category_id ?? null,
      d.base_unit_id,
      d.allow_fractional ? 1 : 0,
      d.allow_custom_qty ? 1 : 0,
      d.is_case_pack_managed ? 1 : 0,
      d.colour_code ?? null,
      d.colour_hex ?? null,
      d.size_label ?? null,
      d.default_cost_cents,
      d.default_retail_cents,
      d.default_wholesale_cents,
      d.default_mrp_cents || d.default_retail_cents,
      d.min_stock_milli,
      d.reorder_level_milli
    )
    .run();

  if (d.selling_units?.length) {
    for (const [i, su] of d.selling_units.entries()) {
      await c.env.DB.prepare(
        `INSERT INTO product_selling_units (
          id, product_id, unit_id, label, conversion_factor_milli, retail_cents, wholesale_cents, mrp_cents, packaging_cost_cents, barcode, is_default
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          generateId('su'),
          id,
          su.unit_id,
          su.label,
          su.conversion_factor_milli,
          su.retail_cents,
          su.wholesale_cents,
          su.mrp_cents || su.retail_cents,
          su.packaging_cost_cents,
          su.barcode ?? null,
          i === 0 ? 1 : 0
        )
        .run();
    }
  }

  if (d.opening_branch_id && d.opening_qty_milli && d.opening_qty_milli > 0) {
    const check = assertBranchAccess(user, d.opening_branch_id);
    if (!check.ok) return c.json({ error: check.message }, 403);
    await addStockBatch(c.env.DB, {
      branchId: d.opening_branch_id,
      productId: id,
      qtyBaseMilli: d.opening_qty_milli,
      unitCostCents: d.default_cost_cents,
      batchNumber: `OPEN-${d.sku.toUpperCase()}`,
      movementType: 'OPENING',
      referenceType: 'PRODUCT_CREATE',
      referenceId: id,
      notes: 'Opening stock on product registration',
      userId: user.id,
    });
  }

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: d.opening_branch_id ?? null,
    userId: user.id,
    action: 'CREATE_PRODUCT',
    entityType: 'PRODUCT',
    entityId: id,
    details: { sku: d.sku, name: d.name },
  });

  return c.json({ id, barcode }, 201);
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

  try {
    if (d.adjustment_type === 'ADJUSTMENT_IN') {
      const prod = await c.env.DB.prepare(`SELECT default_cost_cents FROM products WHERE id = ?`)
        .bind(d.product_id)
        .first<{ default_cost_cents: number }>();
      await addStockBatch(c.env.DB, {
        branchId: d.branch_id,
        productId: d.product_id,
        qtyBaseMilli: d.qty_base_milli,
        unitCostCents: d.unit_cost_cents ?? prod?.default_cost_cents ?? 0,
        batchNumber: `ADJ-${Date.now().toString().slice(-6)}`,
        movementType: 'ADJUSTMENT_IN',
        referenceType: 'ADJUSTMENT',
        referenceId: generateId('adj'),
        notes: d.notes,
        userId: user.id,
      });
    } else {
      await deductStockWithFifo(c.env.DB, {
        branchId: d.branch_id,
        productId: d.product_id,
        qtyBaseMilli: d.qty_base_milli,
        movementType: d.adjustment_type,
        referenceType: 'ADJUSTMENT',
        referenceId: generateId('adj'),
        notes: d.notes,
        userId: user.id,
      });
    }
    return c.json({ success: true });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : 'Adjustment failed' }, 400);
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
    `SELECT on_hand_milli, opened_bulk_milli FROM branch_inventory WHERE branch_id = ? AND product_id = ?`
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
     FROM products p JOIN units u ON u.id = p.base_unit_id WHERE p.business_id = ? ORDER BY p.sku`
  )
    .bind(user.business_id)
    .all<Record<string, unknown>>();

  const headers = user.can_view_cost_and_profit
    ? ['SKU', 'Barcode', 'Name', 'BaseUnit', 'Retail_LKR', 'Wholesale_LKR', 'Cost_LKR']
    : ['SKU', 'Barcode', 'Name', 'BaseUnit', 'Retail_LKR', 'Wholesale_LKR'];

  const lines = [
    headers.join(','),
    ...rows.results.map((r) => {
      const cols = [
        r.sku,
        r.barcode ?? '',
        `"${String(r.name).replace(/"/g, '""')}"`,
        r.base_unit,
        (Number(r.default_retail_cents) / 100).toFixed(2),
        (Number(r.default_wholesale_cents) / 100).toFixed(2),
      ];
      if (user.can_view_cost_and_profit) cols.push((Number(r.default_cost_cents) / 100).toFixed(2));
      return cols.join(',');
    }),
  ];

  return new Response(lines.join('\n'), {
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
      colour_hex: z.string().nullable().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid product details' }, 400);
  const d = { ...parsed.data, barcode: parsed.data.barcode === '' ? null : parsed.data.barcode };
  try {
    await updateColumns(c.env.DB, 'products', id, user.business_id, d);
  } catch (err) {
    const msg = String(err);
    if (msg.includes('UNIQUE')) return c.json({ error: 'SKU or barcode already used by another product' }, 409);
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

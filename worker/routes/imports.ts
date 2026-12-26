import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, AuthUser, D1DatabaseLike, HonoVariables } from '../types';
import { assertBranchAccess, auditStatement, requireAuth, requirePermission } from '../middleware/auth';
import { StockError, planStockIn, planStockOut } from '../services/inventory';
import { generateId } from '../services/money';

/** Bulk product import: preview → commit → (optional) rollback. Nothing is ever guessed: blanks stay blank or 0. */
export const importRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
importRoutes.use('*', requireAuth);

const MAX_ROWS = 1000;
const cell = z.union([z.string(), z.number()]).nullable().optional().transform((v) => String(v ?? '').trim());
const rowSchema = z.object({
  sku: cell, barcode: cell, name: cell, brand: cell, category: cell, colour_name: cell, colour_code: cell, size: cell, unit: cell,
  cost: cell, retail: cell, wholesale: cell, mrp: cell, opening_stock: cell, reorder_level: cell,
});
const importSchema = z.object({
  branch_id: z.string().min(1),
  file_name: z.string().max(200).default('import'),
  mode: z.enum(['SKIP', 'UPDATE']).default('SKIP'), // what to do with products that already exist
  rows: z.array(rowSchema).min(1).max(MAX_ROWS),
});
type Row = z.infer<typeof rowSchema>;

interface Existing {
  id: string; sku: string; barcode: string | null; name: string; brand_id: string | null; category_id: string | null; size_label: string | null;
  colour_code: string | null; colour_name: string | null; default_cost_cents: number; default_retail_cents: number; default_wholesale_cents: number;
  default_mrp_cents: number; reorder_level_milli: number; needs_verification: number;
}
export interface PlannedRow {
  line: number;
  action: 'CREATE' | 'UPDATE' | 'SKIP' | 'ERROR';
  incomplete: boolean;
  messages: string[];
  sku: string;
  name: string;
  existing?: Existing;
  values: { barcode: string | null; brand: string; category: string; colour_name: string | null; colour_code: string | null; size: string | null; unit_id: string;
    cost: number | null; retail: number | null; wholesale: number | null; mrp: number | null; opening: number; reorder: number | null };
}

const NUM = /^\d+(\.\d+)?$/;
function num(raw: string, scale: number, label: string, errors: string[]): number | null {
  if (!raw) return null;
  // Accept "Rs. 1,250.00" and "1,250"; reject anything else (negative, text, Excel errors)
  const v = raw.replace(/^(rs\.?|lkr)\s*/i, '').replace(/,(?=\d{3}(\D|$))/g, '');
  if (!NUM.test(v) || Number(v) * scale > 1e12) {
    errors.push(`${label} "${raw}" is not a valid number`);
    return null;
  }
  return Math.round(Number(v) * scale);
}

async function plan(db: D1DatabaseLike, user: AuthUser, rows: Row[], mode: 'SKIP' | 'UPDATE'): Promise<PlannedRow[]> {
  const [prods, units, suCodes] = await Promise.all([
    db
      .prepare(
        `SELECT id, sku, barcode, name, brand_id, category_id, size_label, colour_code, colour_name, default_cost_cents, default_retail_cents,
           default_wholesale_cents, default_mrp_cents, reorder_level_milli, needs_verification FROM products WHERE business_id = ? AND is_active = 1`
      )
      .bind(user.business_id)
      .all<Existing>(),
    db.prepare(`SELECT id, code, name FROM units`).all<{ id: string; code: string; name: string }>(),
    db.prepare(`SELECT barcode FROM product_selling_units WHERE barcode IS NOT NULL`).all<{ barcode: string }>(),
  ]);
  const bySku = new Map(prods.results.map((p) => [p.sku.toUpperCase(), p]));
  const byBarcode = new Map(prods.results.filter((p) => p.barcode).map((p) => [String(p.barcode), p]));
  const unitBy = new Map<string, string>();
  for (const u of units.results) for (const k of [u.id, u.code, u.name, `${u.name}s`]) unitBy.set(k.toLowerCase(), u.id);
  const usedBarcodes = new Set(suCodes.results.map((s) => s.barcode));
  const seenSku = new Map<string, number>();
  const seenBarcode = new Map<string, number>();

  return rows.map((r, i) => {
    const line = i + 2; // row 1 of the file is the heading row
    const errors: string[] = [];
    const notes: string[] = [];
    const sku = (r.sku || r.barcode).toUpperCase();
    const barcode = r.barcode || null;
    if (!sku) errors.push('Product code is missing');
    else if (sku.length < 2) errors.push('Product code is too short');
    if (/^\d(\.\d+)?E\+\d+$/i.test(r.barcode) || /^\d(\.\d+)?E\+\d+$/i.test(r.sku)) errors.push('Excel shortened this long number. Format the column as Text and export again');

    const dupSku = sku ? seenSku.get(sku) : undefined;
    if (dupSku) errors.push(`Same product code as row ${dupSku}`);
    else if (sku) seenSku.set(sku, line);
    const dupBar = barcode ? seenBarcode.get(barcode) : undefined;
    if (dupBar && !dupSku) errors.push(`Same barcode as row ${dupBar}`);
    else if (barcode && !dupBar) seenBarcode.set(barcode, line);

    let unitId = '';
    if (r.unit) {
      unitId = unitBy.get(r.unit.toLowerCase()) ?? '';
      if (!unitId) errors.push(`Unknown unit "${r.unit}"`);
    }
    const values = {
      barcode, brand: r.brand, category: r.category, colour_name: r.colour_name || null, colour_code: r.colour_code || null, size: r.size || null,
      unit_id: unitId || 'u_pcs',
      cost: num(r.cost, 100, 'Purchase price', errors), retail: num(r.retail, 100, 'Retail price', errors),
      wholesale: num(r.wholesale, 100, 'Wholesale price', errors), mrp: num(r.mrp, 100, 'MRP', errors),
      opening: num(r.opening_stock, 1000, 'Opening stock', errors) ?? 0, reorder: num(r.reorder_level, 1000, 'Reorder level', errors),
    };
    if (!user.can_view_cost_and_profit && values.cost !== null) errors.push('You are not allowed to set purchase prices');
    if (values.cost !== null && values.retail !== null && values.retail > 0 && values.retail < values.cost) notes.push('Retail price is below the purchase price');
    if (values.mrp !== null && values.retail !== null && values.mrp > 0 && values.retail > values.mrp) notes.push('Retail price is above MRP');

    const skuHit = bySku.get(sku);
    const barHit = barcode ? byBarcode.get(barcode) : undefined;
    if (skuHit && barHit && skuHit.id !== barHit.id) errors.push(`Barcode already belongs to ${barHit.name}`);
    if (barcode && usedBarcodes.has(barcode)) errors.push('Barcode is already used by a selling size of another product');
    const existing = skuHit ?? barHit;

    let action: PlannedRow['action'] = 'CREATE';
    let incomplete = false;
    if (errors.length) action = 'ERROR';
    else if (existing) {
      action = mode;
      notes.push(mode === 'UPDATE' ? `Matches ${existing.name}; only filled-in columns change` : `Already in the system as ${existing.name}`);
      if (mode === 'UPDATE' && values.opening > 0) notes.push('Opening stock is ignored for existing products; use Adjust or Stock Count');
    } else {
      const missing = [!r.name && 'name', !r.unit && 'unit', !values.retail && 'retail price'].filter(Boolean);
      incomplete = missing.length > 0;
      if (incomplete) notes.push(`Needs checking: ${missing.join(', ')} missing`);
    }
    return { line, action, incomplete, messages: [...errors, ...notes], sku, name: r.name || existing?.name || `${sku} (needs checking)`, existing, values };
  });
}

const summarise = (rows: PlannedRow[]) => ({
  total: rows.length,
  create: rows.filter((r) => r.action === 'CREATE').length,
  update: rows.filter((r) => r.action === 'UPDATE').length,
  skip: rows.filter((r) => r.action === 'SKIP').length,
  error: rows.filter((r) => r.action === 'ERROR').length,
  incomplete: rows.filter((r) => r.incomplete).length,
});

importRoutes.post('/preview', requirePermission('inventory', 'create'), async (c) => {
  const user = c.get('user');
  const p = importSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: `The file must have 1 to ${MAX_ROWS} product rows` }, 400);
  const check = assertBranchAccess(user, p.data.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);
  const rows = await plan(c.env.DB, user, p.data.rows, p.data.mode);
  return c.json({ summary: summarise(rows), rows: rows.map(({ line, action, incomplete, messages, sku, name }) => ({ line, action, incomplete, messages, sku, name })) });
});

const nameId = (prefix: string) => generateId(prefix);

importRoutes.post('/', requirePermission('inventory', 'create'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const p = importSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!p.success) return c.json({ error: `The file must have 1 to ${MAX_ROWS} product rows` }, 400);
  const d = p.data;
  const check = assertBranchAccess(user, d.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);
  if (d.mode === 'UPDATE' && user.role_slug !== 'super_admin' && !user.permissions.inventory?.includes('edit')) {
    return c.json({ error: "Forbidden: missing 'edit' permission on 'inventory'" }, 403);
  }

  const planned = await plan(db, user, d.rows, d.mode);
  const work = planned.filter((r) => r.action === 'CREATE' || r.action === 'UPDATE');
  const summary = summarise(planned);
  const problems = planned.filter((r) => r.action === 'ERROR' || r.incomplete).map((r) => ({ line: r.line, sku: r.sku, action: r.action, messages: r.messages }));
  if (!work.length) return c.json({ error: 'No rows to import', summary, problems }, 400);

  // Brands and categories are matched by name; unknown names are created exactly as written
  const [brands, cats] = await Promise.all([
    db.prepare(`SELECT id, name FROM brands`).all<{ id: string; name: string }>(),
    db.prepare(`SELECT id, name FROM categories WHERE business_id = ?`).bind(user.business_id).all<{ id: string; name: string }>(),
  ]);
  const resolver = (rows: Array<{ id: string; name: string }>, prefix: string) => {
    const map = new Map(rows.map((r) => [r.name.toLowerCase(), r.id]));
    const added: Array<{ id: string; name: string }> = [];
    return {
      added,
      get(name: string): string | null {
        if (!name) return null;
        const hit = map.get(name.toLowerCase());
        if (hit) return hit;
        const id = nameId(prefix);
        map.set(name.toLowerCase(), id);
        added.push({ id, name });
        return id;
      },
    };
  };
  const brand = resolver(brands.results, 'brd');
  const cat = resolver(cats.results, 'cat');

  const importId = generateId('imp');
  const creates: Record<string, unknown>[] = [];
  const updates: Record<string, unknown>[] = [];
  const items: Record<string, unknown>[] = [];
  const opening: Array<{ productId: string; qtyBaseMilli: number; unitCostCents: number; batchNumber: string }> = [];
  for (const r of work) {
    const v = r.values;
    if (r.action === 'CREATE') {
      const id = generateId('prod');
      const retail = v.retail ?? 0;
      creates.push({
        id, sku: r.sku, barcode: v.barcode, name: r.name, brand_id: brand.get(v.brand), category_id: cat.get(v.category), unit_id: v.unit_id,
        size: v.size, colour_code: v.colour_code, colour_name: v.colour_name, cost: v.cost ?? 0, retail, wholesale: v.wholesale ?? retail, mrp: v.mrp ?? retail,
        reorder: v.reorder ?? 0, needs: r.incomplete ? 1 : 0,
      });
      if (v.opening > 0) opening.push({ productId: id, qtyBaseMilli: v.opening, unitCostCents: v.cost ?? 0, batchNumber: `OPEN-${r.sku}` });
      items.push({ p: id, a: 'CREATED', q: v.opening, b: null, n: null });
    } else {
      const e = r.existing!;
      const { id, sku: _s, needs_verification: _n, ...before } = e;
      const named = d.rows[r.line - 2].name;
      const after = {
        ...before,
        name: named || e.name, barcode: v.barcode ?? e.barcode, brand_id: brand.get(v.brand) ?? e.brand_id, category_id: cat.get(v.category) ?? e.category_id,
        size_label: v.size ?? e.size_label, colour_code: v.colour_code ?? e.colour_code, colour_name: v.colour_name ?? e.colour_name,
        default_cost_cents: v.cost ?? e.default_cost_cents, default_retail_cents: v.retail ?? e.default_retail_cents,
        default_wholesale_cents: v.wholesale ?? e.default_wholesale_cents, default_mrp_cents: v.mrp ?? e.default_mrp_cents, reorder_level_milli: v.reorder ?? e.reorder_level_milli,
      };
      updates.push({ id, ...after });
      items.push({ p: id, a: 'UPDATED', q: 0, b: JSON.stringify(before), n: JSON.stringify(after) });
    }
  }

  const x = (k: string) => `json_extract(j.value,'$.${k}')`;
  await db.batch([
    db.prepare(`INSERT INTO brands (id, business_id, name) SELECT ${x('id')}, ?2, ${x('name')} FROM json_each(?1) j`).bind(JSON.stringify(brand.added), user.business_id),
    db.prepare(`INSERT INTO categories (id, business_id, name) SELECT ${x('id')}, ?2, ${x('name')} FROM json_each(?1) j`).bind(JSON.stringify(cat.added), user.business_id),
    db
      .prepare(
        `INSERT INTO products (id, business_id, sku, barcode, name, brand_id, category_id, base_unit_id, allow_fractional, allow_custom_qty, size_label, colour_code, colour_name,
           image_url, default_cost_cents, default_retail_cents, default_wholesale_cents, default_mrp_cents, reorder_level_milli, needs_verification)
         SELECT ${x('id')}, ?2, ${x('sku')}, ${x('barcode')}, ${x('name')}, ${x('brand_id')}, ${x('category_id')}, u.id, u.is_fractional, u.is_fractional, ${x('size')},
           ${x('colour_code')}, ${x('colour_name')}, '/assets/cat-paints.webp', ${x('cost')}, ${x('retail')}, ${x('wholesale')}, ${x('mrp')}, ${x('reorder')}, ${x('needs')}
         FROM json_each(?1) j JOIN units u ON u.id = ${x('unit_id')}`
      )
      .bind(JSON.stringify(creates), user.business_id),
    updateProductsStmt(db, updates),
    db
      .prepare(
        `INSERT INTO product_imports (id, business_id, branch_id, file_name, mode, created_count, updated_count, skipped_count, errors_json, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(importId, user.business_id, d.branch_id, d.file_name, d.mode, summary.create, summary.update, summary.skip + summary.error, JSON.stringify(problems), user.id),
    db
      .prepare(
        `INSERT INTO product_import_items (import_id, product_id, action, opening_qty_milli, before_json, after_json)
         SELECT ?2, ${x('p')}, ${x('a')}, ${x('q')}, ${x('b')}, ${x('n')} FROM json_each(?1) j`
      )
      .bind(JSON.stringify(items), importId),
    ...(opening.length
      ? planStockIn(db, d.branch_id, opening, { movementType: 'OPENING', referenceType: 'PRODUCT_IMPORT', referenceId: importId, notes: `Import ${d.file_name}`, userId: user.id })
      : []),
    auditStatement(db, { businessId: user.business_id, branchId: d.branch_id, userId: user.id, action: 'IMPORT_PRODUCTS', entityType: 'PRODUCT_IMPORT', entityId: importId, details: { file: d.file_name, ...summary } }),
  ]);
  return c.json({ id: importId, summary, problems }, 201);
});

const UPDATABLE = [
  'name', 'barcode', 'brand_id', 'category_id', 'size_label', 'colour_code', 'colour_name', 'default_cost_cents', 'default_retail_cents',
  'default_wholesale_cents', 'default_mrp_cents', 'reorder_level_milli',
];
function updateProductsStmt(db: D1DatabaseLike, rows: Record<string, unknown>[]) {
  return db
    .prepare(
      `UPDATE products SET (${UPDATABLE.join(', ')}) = (SELECT ${UPDATABLE.map((k) => `json_extract(j.value,'$.${k}')`).join(', ')} FROM json_each(?1) j WHERE json_extract(j.value,'$.id') = products.id),
         updated_at = datetime('now') WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`
    )
    .bind(JSON.stringify(rows));
}

importRoutes.get('/', requirePermission('inventory', 'view'), async (c) => {
  const user = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT i.*, u.full_name AS created_by_name, b.name AS branch_name FROM product_imports i LEFT JOIN users u ON u.id = i.created_by LEFT JOIN branches b ON b.id = i.branch_id
     WHERE i.business_id = ? ORDER BY i.created_at DESC, i.rowid DESC LIMIT 30`
  )
    .bind(user.business_id)
    .all<Record<string, unknown>>();
  return c.json({ imports: rows.results.map(({ errors_json, ...r }) => ({ ...r, problems: JSON.parse(String(errors_json || '[]')) })) });
});

/** Undo an import. Products that were sold, moved or edited since are kept and reported. */
importRoutes.post('/:id/rollback', requirePermission('inventory', 'delete'), async (c) => {
  const user = c.get('user');
  const db = c.env.DB;
  const id = c.req.param('id') ?? '';
  const imp = await db.prepare(`SELECT * FROM product_imports WHERE id = ? AND business_id = ?`).bind(id, user.business_id).first<Record<string, unknown>>();
  if (!imp) return c.json({ error: 'Import not found' }, 404);
  if (imp.rolled_back_at) return c.json({ error: 'This import was already undone' }, 409);
  const check = assertBranchAccess(user, String(imp.branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);

  const items = await db
    .prepare(
      `SELECT it.*, p.sku, p.is_active, ${UPDATABLE.map((k) => `p.${k}`).join(', ')},
         (SELECT COUNT(*) FROM stock_movements m WHERE m.product_id = it.product_id AND COALESCE(m.reference_id, '') <> it.import_id) AS other_moves,
         (SELECT COUNT(*) FROM product_selling_units s WHERE s.product_id = it.product_id) AS sizes
       FROM product_import_items it JOIN products p ON p.id = it.product_id WHERE it.import_id = ?`
    )
    .bind(id)
    .all<Record<string, unknown>>();

  const remove: Array<{ id: string; sku: string }> = [];
  const stockOut: Array<{ productId: string; qtyBaseMilli: number }> = [];
  const restore: Record<string, unknown>[] = [];
  const kept: string[] = [];
  for (const it of items.results) {
    if (Number(it.is_active) !== 1) continue;
    if (it.action === 'CREATED') {
      if (Number(it.other_moves) > 0) kept.push(String(it.sku));
      else {
        remove.push({ id: String(it.product_id), sku: `${it.sku}~del-${id.slice(-6)}` });
        if (Number(it.opening_qty_milli) > 0) stockOut.push({ productId: String(it.product_id), qtyBaseMilli: Number(it.opening_qty_milli) });
      }
    } else {
      const after = JSON.parse(String(it.after_json)) as Record<string, unknown>;
      if (UPDATABLE.some((k) => (after[k] ?? null) !== (it[k] ?? null))) kept.push(String(it.sku));
      else restore.push({ id: it.product_id, ...JSON.parse(String(it.before_json)) });
    }
  }
  try {
    const out = stockOut.length
      ? (await planStockOut(db, String(imp.branch_id), stockOut, { movementType: 'ADJUSTMENT_OUT', referenceType: 'IMPORT_ROLLBACK', referenceId: id, notes: `Undo import ${imp.file_name}`, userId: user.id })).statements
      : [];
    await db.batch([
      ...out,
      db
        .prepare(
          `UPDATE products SET is_active = 0, barcode = NULL, sku = (SELECT json_extract(j.value,'$.sku') FROM json_each(?1) j WHERE json_extract(j.value,'$.id') = products.id),
             updated_at = datetime('now') WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?1))`
        )
        .bind(JSON.stringify(remove)),
      updateProductsStmt(db, restore),
      db.prepare(`UPDATE product_imports SET rolled_back_at = datetime('now') WHERE id = ?`).bind(id),
      auditStatement(db, {
        businessId: user.business_id, branchId: String(imp.branch_id), userId: user.id, action: 'ROLLBACK_IMPORT', entityType: 'PRODUCT_IMPORT', entityId: id,
        details: { removed: remove.length, restored: restore.length, kept },
      }),
    ]);
  } catch (err) {
    if (err instanceof StockError) return c.json({ error: err.message }, 409);
    throw err;
  }
  return c.json({ removed: remove.length, restored: restore.length, kept });
});

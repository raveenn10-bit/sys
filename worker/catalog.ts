import type { D1DatabaseLike } from './types';
import { CATALOG_PRODUCTS } from './catalog-data';

const EXTRA_CATEGORIES: Array<[string, string, string]> = [
  ['cat_weather', 'Weather Shield Paints', '/assets/cat-paints.webp'],
  ['cat_enamel', 'Enamel Paints', '/assets/cat-paints.webp'],
  ['cat_waterproof', 'Waterproofing Paints', '/assets/cat-paints.webp'],
  ['cat_roofing', 'Roofing Paints', '/assets/cat-paints.webp'],
  ['cat_primers', 'Primers & Sealers', '/assets/cat-paints.webp'],
];

/**
 * Idempotently loads the full paint & hardware catalogue (no prices, no stock).
 * Safe to run on every boot: existing rows are never overwritten, so prices the
 * owner sets later are kept.
 */
export async function seedCatalog(db: D1DatabaseLike, businessId = 'biz_sureshan'): Promise<void> {
  const done = await db.prepare(`SELECT id FROM products WHERE id = ?`).bind(CATALOG_PRODUCTS[CATALOG_PRODUCTS.length - 1].id).first();
  if (done) return;

  for (const [id, name, img] of EXTRA_CATEGORIES) {
    await db
      .prepare(`INSERT OR IGNORE INTO categories (id, business_id, name, image_url) VALUES (?, ?, ?, ?)`)
      .bind(id, businessId, name, img)
      .run();
  }

  const brandIds = new Map<string, string>();
  for (const name of new Set(CATALOG_PRODUCTS.map((p) => p.brand))) {
    let row = await db.prepare(`SELECT id FROM brands WHERE name = ?`).bind(name).first<{ id: string }>();
    if (!row) {
      const id = `brd_cat_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      await db.prepare(`INSERT OR IGNORE INTO brands (id, business_id, name) VALUES (?, ?, ?)`).bind(id, businessId, name).run();
      row = { id };
    }
    brandIds.set(name, row.id);
  }

  for (const p of CATALOG_PRODUCTS) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO products (
          id, business_id, sku, name, brand_id, category_id, base_unit_id,
          allow_fractional, allow_custom_qty, is_case_pack_managed, size_label, description, image_url,
          default_cost_cents, default_retail_cents, default_wholesale_cents, default_mrp_cents,
          is_active, is_demo
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 0, 0, 0, 0, 1, 0)`
      )
      .bind(p.id, businessId, p.sku, p.name, brandIds.get(p.brand) ?? null, p.category, p.base, p.size, p.desc, p.image)
      .run();

    for (const [idx, u] of p.units.entries()) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO product_selling_units (
            id, product_id, unit_id, label, conversion_factor_milli,
            retail_cents, wholesale_cents, mrp_cents, is_default, is_sealed_container
          ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, 1)`
        )
        .bind(`su_${p.id.slice(5)}_${idx + 1}`, p.id, u.unit, u.label, u.factor, idx === 0 ? 1 : 0)
        .run();
    }
  }
}

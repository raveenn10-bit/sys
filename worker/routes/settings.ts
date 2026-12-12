import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import { recordAuditLog, requireAuth, requirePermission } from '../middleware/auth';
import { seedDatabase } from '../seed';

export const settingsRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();

// Public branding read (for Login page logo & business name — exposes zero private data)
settingsRoutes.get('/public-branding', async (c) => {
  const biz = await c.env.DB.prepare(
    `SELECT name, tagline, logo_url, phone, business_hours, currency_code, currency_symbol, timezone, date_format
     FROM businesses LIMIT 1`
  ).first();
  return c.json({ branding: biz });
});

settingsRoutes.use('*', requireAuth);

settingsRoutes.get('/', async (c) => {
  const user = c.get('user');
  const biz = await c.env.DB.prepare(`SELECT * FROM businesses WHERE id = ?`).bind(user.business_id).first();
  return c.json({ settings: biz, demo_reset_enabled: c.env.ENABLE_DEMO_RESET === 'true' });
});

settingsRoutes.patch('/', requirePermission('settings', 'edit'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      name: z.string().min(2).optional(),
      legal_name: z.string().optional(),
      tagline: z.string().optional(),
      logo_url: z.string().nullable().optional(),
      owner_name: z.string().optional(),
      phone: z.string().optional(),
      email: z.string().email().optional(),
      business_hours: z.string().optional(),
      currency_code: z.string().optional(),
      currency_symbol: z.string().optional(),
      tax_enabled: z.boolean().optional(),
      tax_rate_bps: z.number().int().min(0).max(5000).optional(),
      loyalty_enabled: z.boolean().optional(),
      loyalty_earn_cents_per_point: z.number().int().positive().optional(),
      loyalty_redeem_cents_per_point: z.number().int().positive().optional(),
      loyalty_expiry_months: z.number().int().min(1).max(60).optional(),
      sms_enabled: z.boolean().optional(),
      whatsapp_enabled: z.boolean().optional(),
      invoice_footer: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid settings update', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE businesses SET
      name = COALESCE(?, name),
      legal_name = COALESCE(?, legal_name),
      tagline = COALESCE(?, tagline),
      logo_url = CASE WHEN ? = 1 THEN ? ELSE logo_url END,
      owner_name = COALESCE(?, owner_name),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      business_hours = COALESCE(?, business_hours),
      currency_code = COALESCE(?, currency_code),
      currency_symbol = COALESCE(?, currency_symbol),
      tax_enabled = COALESCE(?, tax_enabled),
      tax_rate_bps = COALESCE(?, tax_rate_bps),
      loyalty_enabled = COALESCE(?, loyalty_enabled),
      loyalty_earn_cents_per_point = COALESCE(?, loyalty_earn_cents_per_point),
      loyalty_redeem_cents_per_point = COALESCE(?, loyalty_redeem_cents_per_point),
      loyalty_expiry_months = COALESCE(?, loyalty_expiry_months),
      sms_enabled = COALESCE(?, sms_enabled),
      whatsapp_enabled = COALESCE(?, whatsapp_enabled),
      invoice_footer = COALESCE(?, invoice_footer),
      updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      d.name ?? null,
      d.legal_name ?? null,
      d.tagline ?? null,
      d.logo_url !== undefined ? 1 : 0,
      d.logo_url ?? null,
      d.owner_name ?? null,
      d.phone ?? null,
      d.email ?? null,
      d.business_hours ?? null,
      d.currency_code ?? null,
      d.currency_symbol ?? null,
      d.tax_enabled !== undefined ? (d.tax_enabled ? 1 : 0) : null,
      d.tax_rate_bps ?? null,
      d.loyalty_enabled !== undefined ? (d.loyalty_enabled ? 1 : 0) : null,
      d.loyalty_earn_cents_per_point ?? null,
      d.loyalty_redeem_cents_per_point ?? null,
      d.loyalty_expiry_months ?? null,
      d.sms_enabled !== undefined ? (d.sms_enabled ? 1 : 0) : null,
      d.whatsapp_enabled !== undefined ? (d.whatsapp_enabled ? 1 : 0) : null,
      d.invoice_footer ?? null,
      user.business_id
    )
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    userId: user.id,
    action: 'UPDATE_SETTINGS',
    entityType: 'BUSINESS',
    entityId: user.business_id,
    details: d,
  });

  const updated = await c.env.DB.prepare(`SELECT * FROM businesses WHERE id = ?`).bind(user.business_id).first();
  return c.json({ settings: updated });
});

// Cloud Backup Export (JSON snapshot of all business tables — excludes password hashes & session tokens)
settingsRoutes.get('/backup', requirePermission('settings', 'export'), async (c) => {
  const user = c.get('user');
  const [business, branches, products, sellingUnits, inventory, batches, customers, suppliers, invoices, expenses, accounts, loyalty] =
    await Promise.all([
      c.env.DB.prepare(`SELECT * FROM businesses WHERE id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM branches WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM products WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM product_selling_units`).all(),
      c.env.DB.prepare(`SELECT * FROM branch_inventory`).all(),
      c.env.DB.prepare(`SELECT * FROM inventory_batches`).all(),
      c.env.DB.prepare(`SELECT * FROM customers WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM suppliers WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM sales_invoices WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM expenses`).all(),
      c.env.DB.prepare(`SELECT * FROM financial_accounts WHERE business_id = ?`).bind(user.business_id).all(),
      c.env.DB.prepare(`SELECT * FROM loyalty_accounts WHERE business_id = ?`).bind(user.business_id).all(),
    ]);

  return c.json({
    exported_at: new Date().toISOString(),
    schema_version: '0001',
    data: {
      business: business.results,
      branches: branches.results,
      products: products.results,
      selling_units: sellingUnits.results,
      branch_inventory: inventory.results,
      inventory_batches: batches.results,
      customers: customers.results,
      suppliers: suppliers.results,
      sales_invoices: invoices.results,
      expenses: expenses.results,
      financial_accounts: accounts.results,
      loyalty_accounts: loyalty.results,
    },
  });
});

// Isolated Demo Reset (strictly guarded by ENABLE_DEMO_RESET === 'true' and Super Admin role)
settingsRoutes.post('/demo-reset', requirePermission('settings', 'delete'), async (c) => {
  if (c.env.ENABLE_DEMO_RESET !== 'true') {
    return c.json({ error: 'Demo reset is disabled in production environments' }, 403);
  }
  const user = c.get('user');
  if (user.role_slug !== 'super_admin') {
    return c.json({ error: 'Only Super Admin can reset the demo environment' }, 403);
  }

  // Only reset demo-tagged records, never wipe real production databases
  await c.env.DB.prepare(`DELETE FROM sales_invoices WHERE is_demo = 1`).run();
  await seedDatabase(c.env.DB);
  return c.json({ success: true, message: 'Demo environment refreshed safely' });
});

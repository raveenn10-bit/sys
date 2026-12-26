import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, D1DatabaseLike, HonoVariables } from '../types';
import { assertBranchAccess, recordAuditLog, requireAuth, requirePermission } from '../middleware/auth';
import { generateId } from '../services/money';
import { updateColumns, removedTag } from '../services/crud';


export const branchRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();

branchRoutes.use('*', requireAuth);

const createBranchSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2).max(120),
  branch_type: z.enum(['SHOWROOM', 'SHOP', 'WAREHOUSE', 'HQ']).default('SHOWROOM'),
  address: z.string().min(3),
  phone: z.string().min(7),
  opening_hours: z.string().default('8.30 AM – 6.00 PM'),
  invoice_prefix: z.string().min(2).max(10),
  manager_user_id: z.string().nullable().optional(),
  logo_url: z.string().nullable().optional(),
});

/** Invoice numbers are PREFIX-number and must be unique, so two branches (even a removed one) can never share a prefix. */
async function prefixTaken(db: D1DatabaseLike, prefix: string | undefined, exceptId = ''): Promise<boolean> {
  if (!prefix) return false;
  return Boolean(await db.prepare(`SELECT id FROM branches WHERE UPPER(invoice_prefix) = UPPER(?) AND id <> ?`).bind(prefix, exceptId).first());
}

branchRoutes.get('/', async (c) => {
  const user = c.get('user');
  let query = `
    SELECT b.*,
      (SELECT COUNT(*) FROM user_branches ub WHERE ub.branch_id = b.id) AS employee_count,
      (SELECT COALESCE(SUM(total_cents), 0) FROM sales_invoices si WHERE si.branch_id = b.id AND si.status <> 'VOIDED') AS lifetime_sales_cents,
      (SELECT COALESCE(SUM(bi.on_hand_milli * p.default_cost_cents / 1000), 0)
       FROM branch_inventory bi JOIN products p ON p.id = bi.product_id WHERE bi.branch_id = b.id) AS stock_value_cents
    FROM branches b
    WHERE b.business_id = ? AND b.code NOT LIKE '%~del-%'
  `;
  const params: unknown[] = [user.business_id];
  if (!user.can_access_all_branches && user.role_slug !== 'super_admin') {
    if (user.assigned_branch_ids.length === 0) return c.json({ branches: [] });
    query += ` AND b.id IN (${user.assigned_branch_ids.map(() => '?').join(',')})`;
    params.push(...user.assigned_branch_ids);
  }
  query += ` ORDER BY b.is_active DESC, b.is_demo ASC, b.created_at ASC, b.rowid ASC`;
  const res = await c.env.DB.prepare(query).bind(...params).all<Record<string, unknown>>();

  const sanitized = res.results.map((row) =>
    user.can_view_cost_and_profit ? row : { ...row, stock_value_cents: undefined, lifetime_sales_cents: undefined }
  );
  return c.json({ branches: sanitized });
});

branchRoutes.post('/', requirePermission('branches', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = createBranchSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid branch details', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  if (await prefixTaken(c.env.DB, d.invoice_prefix)) return c.json({ error: 'Another branch already uses this invoice prefix' }, 409);
  const id = generateId('br');
  await c.env.DB.prepare(
    `INSERT INTO branches (
      id, business_id, code, name, branch_type, address, phone, opening_hours, logo_url, invoice_prefix, manager_user_id, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(
      id,
      user.business_id,
      d.code.toUpperCase(),
      d.name,
      d.branch_type,
      d.address,
      d.phone,
      d.opening_hours,
      d.logo_url ?? null,
      d.invoice_prefix.toUpperCase(),
      d.manager_user_id ?? null
    )
    .run();

  // Auto-create default Cash Drawer account for the new branch
  await c.env.DB.prepare(
    `INSERT INTO financial_accounts (id, business_id, branch_id, name, account_type, opening_balance_cents, current_balance_cents)
     VALUES (?, ?, ?, ?, 'CASH', 0, 0)`
  )
    .bind(generateId('acc'), user.business_id, id, `${d.name} Cash Drawer`)
    .run();

  // Assign creator to branch
  await c.env.DB.prepare(`INSERT OR IGNORE INTO user_branches (user_id, branch_id) VALUES (?, ?)`)
    .bind(user.id, id)
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId: id,
    userId: user.id,
    action: 'CREATE_BRANCH',
    entityType: 'BRANCH',
    entityId: id,
    details: { code: d.code, name: d.name },
  });

  const created = await c.env.DB.prepare(`SELECT * FROM branches WHERE id = ?`).bind(id).first();
  return c.json({ branch: created }, 201);
});

branchRoutes.patch('/:id', requirePermission('branches', 'edit'), async (c) => {
  const user = c.get('user');
  const branchId = c.req.param('id') || '';
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const parsed = createBranchSchema
    .partial()
    .extend({ is_active: z.boolean().optional() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid update payload' }, 400);

  const d = parsed.data;
  if (await prefixTaken(c.env.DB, d.invoice_prefix, branchId)) return c.json({ error: 'Another branch already uses this invoice prefix' }, 409);
  // Never delete historical transactions when deactivating branches — soft toggle only
  await c.env.DB.prepare(
    `UPDATE branches SET
      name = COALESCE(?, name),
      branch_type = COALESCE(?, branch_type),
      address = COALESCE(?, address),
      phone = COALESCE(?, phone),
      opening_hours = COALESCE(?, opening_hours),
      invoice_prefix = COALESCE(?, invoice_prefix),
      is_active = COALESCE(?, is_active),
      updated_at = datetime('now')
     WHERE id = ?`
  )
    .bind(
      d.name ?? null,
      d.branch_type ?? null,
      d.address ?? null,
      d.phone ?? null,
      d.opening_hours ?? null,
      d.invoice_prefix ? d.invoice_prefix.toUpperCase() : null,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      branchId
    )
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    branchId,
    userId: user.id,
    action: d.is_active === false ? 'DEACTIVATE_BRANCH' : 'UPDATE_BRANCH',
    entityType: 'BRANCH',
    entityId: branchId,
    details: d,
  });

  const updated = await c.env.DB.prepare(`SELECT * FROM branches WHERE id = ?`).bind(branchId).first();
  return c.json({ branch: updated });
});

branchRoutes.delete('/:id', requirePermission('branches', 'delete'), async (c) => {
  const user = c.get('user');
  const id = c.req.param('id') ?? '';
  const br = await c.env.DB.prepare(`SELECT code, name FROM branches WHERE id = ? AND business_id = ? AND code NOT LIKE '%~del-%'`)
    .bind(id, user.business_id)
    .first<{ code: string; name: string }>();
  if (!br) return c.json({ error: 'Branch not found' }, 404);
  const remaining = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM branches WHERE business_id = ? AND is_active = 1 AND id <> ? AND code NOT LIKE '%~del-%'`
  )
    .bind(user.business_id, id)
    .first<{ n: number }>();
  if (Number(remaining?.n ?? 0) === 0) return c.json({ error: 'At least one active branch is required' }, 400);
  await c.env.DB.prepare(`UPDATE branches SET is_active = 0, code = ?, updated_at = datetime('now') WHERE id = ? AND business_id = ?`)
    .bind(`${br.code}~del-${removedTag()}`, id, user.business_id)
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_BRANCH', entityType: 'BRANCH', entityId: id, details: { name: br.name } });
  return c.json({ success: true });
});

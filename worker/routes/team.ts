import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import { hashSecret, recordAuditLog, requireAuth, requirePermission } from '../middleware/auth';
import { generateId } from '../services/money';

export const teamRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
teamRoutes.use('*', requireAuth);

teamRoutes.get('/roles', requirePermission('team', 'view'), async (c) => {
  const user = c.get('user');
  const res = await c.env.DB.prepare(`SELECT * FROM roles WHERE business_id = ? ORDER BY is_system DESC, name ASC`)
    .bind(user.business_id)
    .all<Record<string, unknown>>();
  return c.json({
    roles: res.results.map((r) => ({
      ...r,
      permissions: JSON.parse(String(r.permissions_json || '{}')),
    })),
  });
});

teamRoutes.post('/roles', requirePermission('team', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      name: z.string().min(2).max(60),
      description: z.string().optional(),
      can_access_all_branches: z.boolean().default(false),
      can_view_cost_and_profit: z.boolean().default(false),
      permissions: z.record(z.array(z.enum(['view', 'create', 'edit', 'approve', 'delete', 'export']))),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid role definition', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const id = generateId('role');
  const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + id.slice(-4);

  await c.env.DB.prepare(
    `INSERT INTO roles (id, business_id, name, slug, description, is_system, can_access_all_branches, can_view_cost_and_profit, permissions_json)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
  )
    .bind(
      id,
      user.business_id,
      d.name,
      slug,
      d.description ?? '',
      d.can_access_all_branches ? 1 : 0,
      d.can_view_cost_and_profit ? 1 : 0,
      JSON.stringify(d.permissions)
    )
    .run();

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    userId: user.id,
    action: 'CREATE_ROLE',
    entityType: 'ROLE',
    entityId: id,
    details: { name: d.name },
  });

  return c.json({ role: { id, slug, ...d } }, 201);
});

teamRoutes.get('/users', requirePermission('team', 'view'), async (c) => {
  const user = c.get('user');
  const usersRes = await c.env.DB.prepare(
    `SELECT u.id, u.full_name, u.email, u.phone, u.role_id, u.default_branch_id, u.is_active, u.last_login_at, u.created_at,
            (CASE WHEN u.pin_hash IS NOT NULL THEN 1 ELSE 0 END) AS has_pin,
            r.name AS role_name, r.slug AS role_slug,
            (SELECT COALESCE(SUM(total_cents), 0) FROM sales_invoices si WHERE si.cashier_id = u.id AND si.status <> 'VOIDED') AS total_sales_cents,
            (SELECT COUNT(*) FROM sales_invoices si WHERE si.cashier_id = u.id AND si.status <> 'VOIDED') AS invoice_count
     FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE u.business_id = ?
     ORDER BY u.created_at ASC`
  )
    .bind(user.business_id)
    .all<Record<string, unknown>>();

  const memberships = await c.env.DB.prepare(`SELECT user_id, branch_id FROM user_branches`).all<{
    user_id: string;
    branch_id: string;
  }>();
  const byUser = new Map<string, string[]>();
  for (const m of memberships.results) {
    const arr = byUser.get(m.user_id) ?? [];
    arr.push(m.branch_id);
    byUser.set(m.user_id, arr);
  }

  return c.json({
    users: usersRes.results.map((u) => ({
      ...u,
      branch_ids: byUser.get(String(u.id)) ?? [],
    })),
  });
});

teamRoutes.post('/users', requirePermission('team', 'create'), async (c) => {
  const user = c.get('user');
  const parsed = z
    .object({
      full_name: z.string().min(2),
      email: z.string().email(),
      phone: z.string().optional(),
      password: z.string().min(6),
      pin: z.string().regex(/^\d{4}$/).optional().nullable(),
      role_id: z.string().min(1),
      branch_ids: z.array(z.string()).min(1),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid employee payload', details: parsed.error.flatten() }, 400);

  const d = parsed.data;
  const id = generateId('usr');
  const passwordHash = await hashSecret(d.password, 10_000);
  const pinHash = d.pin ? await hashSecret(d.pin, 10_000) : null;

  await c.env.DB.prepare(
    `INSERT INTO users (id, business_id, role_id, full_name, email, phone, password_hash, pin_hash, default_branch_id, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  )
    .bind(id, user.business_id, d.role_id, d.full_name, d.email.toLowerCase(), d.phone ?? null, passwordHash, pinHash, d.branch_ids[0])
    .run();

  for (const bid of d.branch_ids) {
    await c.env.DB.prepare(`INSERT OR IGNORE INTO user_branches (user_id, branch_id) VALUES (?, ?)`).bind(id, bid).run();
  }

  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    userId: user.id,
    action: 'CREATE_USER',
    entityType: 'USER',
    entityId: id,
    details: { email: d.email, role_id: d.role_id, branch_ids: d.branch_ids },
  });

  return c.json({ id, full_name: d.full_name, email: d.email, branch_ids: d.branch_ids }, 201);
});

teamRoutes.patch('/users/:id', requirePermission('team', 'edit'), async (c) => {
  const user = c.get('user');
  const targetId = c.req.param('id');
  const parsed = z
    .object({
      full_name: z.string().min(2).optional(),
      phone: z.string().optional(),
      role_id: z.string().optional(),
      is_active: z.boolean().optional(),
      branch_ids: z.array(z.string()).optional(),
      new_pin: z.string().regex(/^\d{4}$/).optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid user update' }, 400);

  const d = parsed.data;
  const pinHash = d.new_pin ? await hashSecret(d.new_pin, 10_000) : null;

  await c.env.DB.prepare(
    `UPDATE users SET
      full_name = COALESCE(?, full_name),
      phone = COALESCE(?, phone),
      role_id = COALESCE(?, role_id),
      is_active = COALESCE(?, is_active),
      pin_hash = COALESCE(?, pin_hash),
      updated_at = datetime('now')
     WHERE id = ? AND business_id = ?`
  )
    .bind(
      d.full_name ?? null,
      d.phone ?? null,
      d.role_id ?? null,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      pinHash,
      targetId,
      user.business_id
    )
    .run();

  if (d.branch_ids) {
    await c.env.DB.prepare(`DELETE FROM user_branches WHERE user_id = ?`).bind(targetId).run();
    for (const bid of d.branch_ids) {
      await c.env.DB.prepare(`INSERT OR IGNORE INTO user_branches (user_id, branch_id) VALUES (?, ?)`).bind(targetId, bid).run();
    }
  }

  return c.json({ success: true });
});

teamRoutes.get('/audit-logs', requirePermission('team', 'view'), async (c) => {
  const user = c.get('user');
  const rows = await c.env.DB.prepare(
    `SELECT a.*, u.full_name AS user_name, b.name AS branch_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     LEFT JOIN branches b ON b.id = a.branch_id
     WHERE a.business_id = ?
     ORDER BY a.created_at DESC LIMIT 100`
  )
    .bind(user.business_id)
    .all();
  return c.json({ logs: rows.results });
});

import { Hono, type Context, type Next } from 'hono';
import { z } from 'zod';
import type { AppEnv, AuthUser, D1DatabaseLike, HonoVariables } from '../types';
import { assertBranchAccess, hashSecret, recordAuditLog, requireAuth, requirePermission } from '../middleware/auth';
import { generateId } from '../services/money';
import { removedTag } from '../services/crud';

export const teamRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();
teamRoutes.use('*', requireAuth);

/**
 * Staff with team permissions may only manage people below the owner level and inside their own branches.
 * Without this a branch admin could create a Super Admin, or reset the owner's password.
 */
async function teamGuard(db: D1DatabaseLike, actor: AuthUser, t: { userId?: string; roleId?: string; branchIds?: string[] }): Promise<string | null> {
  if (t.roleId) {
    const role = await db.prepare(`SELECT can_access_all_branches, slug FROM roles WHERE id = ? AND business_id = ?`).bind(t.roleId, actor.business_id).first<{ can_access_all_branches: number; slug: string }>();
    if (!role) return 'Role not found';
    if (actor.role_slug !== 'super_admin' && (role.slug === 'super_admin' || Number(role.can_access_all_branches) === 1)) return 'Only the Super Admin can give this role';
  }
  if (actor.role_slug === 'super_admin') return null;
  for (const b of t.branchIds ?? []) if (!assertBranchAccess(actor, b).ok) return 'You can only assign your own branches';
  if (t.userId && t.userId !== actor.id) {
    const target = await db.prepare(`SELECT r.slug, r.can_access_all_branches AS all_b FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.business_id = ?`).bind(t.userId, actor.business_id).first<{ slug: string; all_b: number }>();
    if (!target) return 'Employee not found';
    if (target.slug === 'super_admin' || Number(target.all_b) === 1) return 'Only the Super Admin can change this employee';
    const theirs = await db.prepare(`SELECT branch_id FROM user_branches WHERE user_id = ?`).bind(t.userId).all<{ branch_id: string }>();
    if (theirs.results.some((b) => !assertBranchAccess(actor, b.branch_id).ok)) return 'This employee belongs to another branch';
  }
  return null;
}
const superAdminOnly = async (c: Context<{ Bindings: AppEnv; Variables: HonoVariables }>, next: Next) => {
  if (c.get('user').role_slug !== 'super_admin') return c.json({ error: 'Only the Super Admin can change roles' }, 403);
  await next();
};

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

teamRoutes.post('/roles', superAdminOnly, requirePermission('team', 'create'), async (c) => {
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
     WHERE u.business_id = ? AND u.email NOT LIKE '%@removed.local'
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
  const denied = await teamGuard(c.env.DB, user, { roleId: d.role_id, branchIds: d.branch_ids });
  if (denied) return c.json({ error: denied }, 403);
  const dupEmail = await c.env.DB.prepare(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`).bind(d.email).first();
  if (dupEmail) return c.json({ error: 'Email already used by another employee' }, 409);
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
      email: z.string().email().optional(),
      new_password: z.string().min(6).optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid user update' }, 400);

  const d = parsed.data;
  const denied = await teamGuard(c.env.DB, user, { userId: targetId, roleId: d.role_id, branchIds: d.branch_ids });
  if (denied) return c.json({ error: denied }, 403);
  if (targetId === user.id && (d.is_active === false || (d.role_id && d.role_id !== user.role_id))) {
    return c.json({ error: 'You cannot deactivate yourself or change your own role' }, 400);
  }
  if (d.email) {
    const dup = await c.env.DB.prepare(`SELECT id FROM users WHERE email = ? AND id <> ?`).bind(d.email.toLowerCase(), targetId).first();
    if (dup) return c.json({ error: 'Email already used by another employee' }, 409);
  }
  const pinHash = d.new_pin ? await hashSecret(d.new_pin, 10_000) : null;
  const pwHash = d.new_password ? await hashSecret(d.new_password, 10_000) : null;

  await c.env.DB.prepare(
    `UPDATE users SET
      full_name = COALESCE(?, full_name),
      phone = COALESCE(?, phone),
      role_id = COALESCE(?, role_id),
      is_active = COALESCE(?, is_active),
      pin_hash = COALESCE(?, pin_hash),
      email = COALESCE(?, email),
      password_hash = COALESCE(?, password_hash),
      updated_at = datetime('now')
     WHERE id = ? AND business_id = ?`
  )
    .bind(
      d.full_name ?? null,
      d.phone ?? null,
      d.role_id ?? null,
      d.is_active !== undefined ? (d.is_active ? 1 : 0) : null,
      pinHash,
      d.email ? d.email.toLowerCase() : null,
      pwHash,
      targetId,
      user.business_id
    )
    .run();
  if (pwHash || d.is_active === false) {
    await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND user_id <> ?`).bind(targetId, user.id).run();
  }

  if (d.branch_ids) {
    await c.env.DB.prepare(`DELETE FROM user_branches WHERE user_id = ?`).bind(targetId).run();
    for (const bid of d.branch_ids) {
      await c.env.DB.prepare(`INSERT OR IGNORE INTO user_branches (user_id, branch_id) VALUES (?, ?)`).bind(targetId, bid).run();
    }
  }

  if (d.branch_ids?.length) {
    await c.env.DB.prepare(`UPDATE users SET default_branch_id = ? WHERE id = ? AND default_branch_id NOT IN (SELECT value FROM json_each(?))`).bind(d.branch_ids[0], targetId, JSON.stringify(d.branch_ids)).run();
  }
  await recordAuditLog(c.env.DB, {
    businessId: user.business_id, userId: user.id, action: 'UPDATE_USER', entityType: 'USER', entityId: targetId,
    details: { fields: Object.keys(d) },
  });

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

// Remove employee (history such as invoices keeps their name; login is disabled for good)
teamRoutes.delete('/users/:id', requirePermission('team', 'delete'), async (c) => {
  const user = c.get('user');
  const targetId = c.req.param('id') ?? '';
  if (targetId === user.id) return c.json({ error: 'You cannot remove your own account' }, 400);
  const denied = await teamGuard(c.env.DB, user, { userId: targetId });
  if (denied) return c.json({ error: denied }, denied === 'Employee not found' ? 404 : 403);
  const target = await c.env.DB.prepare(
    `SELECT u.full_name, r.slug FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND u.business_id = ? AND u.email NOT LIKE '%@removed.local'`
  )
    .bind(targetId, user.business_id)
    .first<{ full_name: string; slug: string }>();
  if (!target) return c.json({ error: 'Employee not found' }, 404);
  if (target.slug === 'super_admin') {
    const admins = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.business_id = ? AND r.slug = 'super_admin' AND u.is_active = 1 AND u.email NOT LIKE '%@removed.local'`
    )
      .bind(user.business_id)
      .first<{ n: number }>();
    if (Number(admins?.n ?? 0) <= 1) return c.json({ error: 'The last Super Admin cannot be removed' }, 400);
  }
  await c.env.DB.prepare(
    `UPDATE users SET is_active = 0, email = ?, pin_hash = NULL, updated_at = datetime('now') WHERE id = ? AND business_id = ?`
  )
    .bind(`deleted-${targetId}-${removedTag()}@removed.local`, targetId, user.business_id)
    .run();
  await c.env.DB.prepare(`DELETE FROM sessions WHERE user_id = ?`).bind(targetId).run();
  await c.env.DB.prepare(`DELETE FROM user_branches WHERE user_id = ?`).bind(targetId).run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_USER', entityType: 'USER', entityId: targetId, details: { name: target.full_name } });
  return c.json({ success: true });
});

teamRoutes.patch('/roles/:id', superAdminOnly, requirePermission('team', 'edit'), async (c) => {
  const user = c.get('user');
  const roleId = c.req.param('id') ?? '';
  const parsed = z
    .object({
      name: z.string().min(2).max(60).optional(),
      description: z.string().nullable().optional(),
      can_access_all_branches: z.boolean().optional(),
      can_view_cost_and_profit: z.boolean().optional(),
      permissions: z.record(z.array(z.enum(['view', 'create', 'edit', 'approve', 'delete', 'export']))).optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) return c.json({ error: 'Invalid role definition' }, 400);
  const role = await c.env.DB.prepare(`SELECT slug FROM roles WHERE id = ? AND business_id = ?`).bind(roleId, user.business_id).first<{ slug: string }>();
  if (!role) return c.json({ error: 'Role not found' }, 404);
  if (role.slug === 'super_admin') return c.json({ error: 'Super Admin always has full access and cannot be edited' }, 400);
  const d = parsed.data;
  await c.env.DB.prepare(
    `UPDATE roles SET name = COALESCE(?, name), description = COALESCE(?, description),
       can_access_all_branches = COALESCE(?, can_access_all_branches), can_view_cost_and_profit = COALESCE(?, can_view_cost_and_profit),
       permissions_json = COALESCE(?, permissions_json), updated_at = datetime('now')
     WHERE id = ? AND business_id = ?`
  )
    .bind(
      d.name ?? null,
      d.description ?? null,
      d.can_access_all_branches === undefined ? null : d.can_access_all_branches ? 1 : 0,
      d.can_view_cost_and_profit === undefined ? null : d.can_view_cost_and_profit ? 1 : 0,
      d.permissions ? JSON.stringify(d.permissions) : null,
      roleId,
      user.business_id
    )
    .run();
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'UPDATE_ROLE', entityType: 'ROLE', entityId: roleId, details: d });
  return c.json({ success: true });
});

teamRoutes.delete('/roles/:id', superAdminOnly, requirePermission('team', 'delete'), async (c) => {
  const user = c.get('user');
  const roleId = c.req.param('id') ?? '';
  const role = await c.env.DB.prepare(`SELECT slug, name FROM roles WHERE id = ? AND business_id = ?`).bind(roleId, user.business_id).first<{ slug: string; name: string }>();
  if (!role) return c.json({ error: 'Role not found' }, 404);
  if (role.slug === 'super_admin') return c.json({ error: 'Super Admin role cannot be removed' }, 400);
  const inUse = await c.env.DB.prepare(`SELECT COUNT(*) AS n FROM users WHERE role_id = ? AND email NOT LIKE '%@removed.local'`).bind(roleId).first<{ n: number }>();
  if (Number(inUse?.n ?? 0) > 0) return c.json({ error: 'Move employees to another role before removing this role' }, 409);
  try {
    await c.env.DB.prepare(`DELETE FROM roles WHERE id = ? AND business_id = ?`).bind(roleId, user.business_id).run();
  } catch {
    return c.json({ error: 'Role is still referenced by old records and cannot be removed' }, 409);
  }
  await recordAuditLog(c.env.DB, { businessId: user.business_id, userId: user.id, action: 'DELETE_ROLE', entityType: 'ROLE', entityId: roleId, details: { name: role.name } });
  return c.json({ success: true });
});


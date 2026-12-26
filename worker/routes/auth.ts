import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv, HonoVariables } from '../types';
import {
  assertBranchAccess,
  createSession,
  hasPermission,
  recordAuditLog,
  requireAuth,
  verifySecret,
} from '../middleware/auth';
import { generateId, nowIso } from '../services/money';

export const authRoutes = new Hono<{ Bindings: AppEnv; Variables: HonoVariables }>();

// "username" may be a username (e.g. Admin) or an email; "email" kept for older clients
const loginSchema = z.object({
  username: z.string().min(1).optional(),
  email: z.string().min(1).optional(),
  password: z.string().min(4),
});

const pinLoginSchema = z.object({
  username: z.string().min(1).optional(),
  email: z.string().min(1).optional(),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
  branch_id: z.string().optional(),
});

authRoutes.post('/login', async (c) => {
  const parsed = loginSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: 'Invalid username or password format', details: parsed.error.flatten() }, 400);
  }
  const { password } = parsed.data;
  const email = (parsed.data.username || parsed.data.email || '').trim();
  if (!email) return c.json({ error: 'Username is required' }, 400);
  const user = await c.env.DB.prepare(
    `SELECT u.*, r.slug AS role_slug, r.name AS role_name,
            r.can_access_all_branches, r.can_view_cost_and_profit, r.permissions_json
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.username) = LOWER(?)`
  )
    .bind(email, email)
    .first<Record<string, unknown>>();

  if (!user || Number(user.is_active) !== 1) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  // Rate-limiting / lockout check
  if (user.login_locked_until && String(user.login_locked_until) > nowIso()) {
    return c.json({ error: 'Account temporarily locked due to failed attempts. Try again later.' }, 429);
  }

  const valid = await verifySecret(password, String(user.password_hash));
  if (!valid) {
    const attempts = Number(user.login_failed_attempts || 0) + 1;
    const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString().replace('T', ' ').slice(0, 19) : null;
    await c.env.DB.prepare(
      `UPDATE users SET login_failed_attempts = ?, login_locked_until = ? WHERE id = ?`
    )
      .bind(attempts, lockUntil, user.id)
      .run();
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  await c.env.DB.prepare(
    `UPDATE users SET login_failed_attempts = 0, login_locked_until = NULL, last_login_at = datetime('now') WHERE id = ?`
  )
    .bind(user.id)
    .run();

  const session = await createSession(
    c.env.DB,
    String(user.id),
    user.default_branch_id ? String(user.default_branch_id) : null,
    c.req.header('CF-Connecting-IP') ?? 'local',
    c.req.header('User-Agent') ?? 'unknown'
  );

  const branchRows = await c.env.DB.prepare(`SELECT branch_id FROM user_branches WHERE user_id = ?`)
    .bind(user.id)
    .all<{ branch_id: string }>();

  await recordAuditLog(c.env.DB, {
    businessId: String(user.business_id),
    branchId: user.default_branch_id ? String(user.default_branch_id) : null,
    userId: String(user.id),
    action: 'LOGIN_PASSWORD',
    entityType: 'USER',
    entityId: String(user.id),
  });

  return c.json({
    token: session.token,
    expires_at: session.expiresAt,
    user: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      username: user.username,
      role_slug: user.role_slug,
      role_name: user.role_name,
      can_access_all_branches: Number(user.can_access_all_branches) === 1,
      can_view_cost_and_profit: Number(user.can_view_cost_and_profit) === 1,
      permissions: JSON.parse(String(user.permissions_json || '{}')),
      assigned_branch_ids: branchRows.results.map((b) => b.branch_id),
      default_branch_id: user.default_branch_id,
    },
  });
});

authRoutes.post('/pin-login', async (c) => {
  const parsed = pinLoginSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    return c.json({ error: 'Valid username and 4-digit PIN are required' }, 400);
  }
  const { pin, branch_id } = parsed.data;
  const email = (parsed.data.username || parsed.data.email || '').trim();
  if (!email) return c.json({ error: 'Username is required' }, 400);
  const user = await c.env.DB.prepare(
    `SELECT u.*, r.slug AS role_slug, r.name AS role_name,
            r.can_access_all_branches, r.can_view_cost_and_profit, r.permissions_json
     FROM users u JOIN roles r ON r.id = u.role_id
     WHERE LOWER(u.email) = LOWER(?) OR LOWER(u.username) = LOWER(?)`
  )
    .bind(email, email)
    .first<Record<string, unknown>>();

  if (!user || Number(user.is_active) !== 1 || !user.pin_hash) {
    return c.json({ error: 'Invalid PIN login credentials' }, 401);
  }

  if (user.pin_locked_until && String(user.pin_locked_until) > nowIso()) {
    return c.json({ error: 'PIN locked after repeated failed attempts. Try again in 15 minutes.' }, 429);
  }

  const valid = await verifySecret(pin, String(user.pin_hash));
  if (!valid) {
    const attempts = Number(user.pin_failed_attempts || 0) + 1;
    const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString().replace('T', ' ').slice(0, 19) : null;
    await c.env.DB.prepare(`UPDATE users SET pin_failed_attempts = ?, pin_locked_until = ? WHERE id = ?`)
      .bind(attempts, lockUntil, user.id)
      .run();
    return c.json({ error: 'Incorrect 4-digit PIN', remaining_attempts: Math.max(0, 5 - attempts) }, 401);
  }

  await c.env.DB.prepare(
    `UPDATE users SET pin_failed_attempts = 0, pin_locked_until = NULL, last_login_at = datetime('now') WHERE id = ?`
  )
    .bind(user.id)
    .run();

  const branchRows = await c.env.DB.prepare(`SELECT branch_id FROM user_branches WHERE user_id = ?`)
    .bind(user.id)
    .all<{ branch_id: string }>();

  const session = await createSession(
    c.env.DB,
    String(user.id),
    branch_id ?? (user.default_branch_id ? String(user.default_branch_id) : null),
    c.req.header('CF-Connecting-IP') ?? 'local',
    c.req.header('User-Agent') ?? 'unknown'
  );

  await recordAuditLog(c.env.DB, {
    businessId: String(user.business_id),
    branchId: branch_id ?? (user.default_branch_id ? String(user.default_branch_id) : null),
    userId: String(user.id),
    action: 'LOGIN_PIN',
    entityType: 'USER',
    entityId: String(user.id),
  });

  return c.json({
    token: session.token,
    expires_at: session.expiresAt,
    user: {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      username: user.username,
      role_slug: user.role_slug,
      role_name: user.role_name,
      can_access_all_branches: Number(user.can_access_all_branches) === 1,
      can_view_cost_and_profit: Number(user.can_view_cost_and_profit) === 1,
      permissions: JSON.parse(String(user.permissions_json || '{}')),
      assigned_branch_ids: branchRows.results.map((b) => b.branch_id),
      default_branch_id: user.default_branch_id,
    },
  });
});

authRoutes.get('/me', requireAuth, async (c) => {
  const user = c.get('user');
  const openShift = await c.env.DB.prepare(
    `SELECT * FROM cashier_shifts WHERE user_id = ? AND status = 'OPEN' ORDER BY opened_at DESC LIMIT 1`
  )
    .bind(user.id)
    .first();
  return c.json({ user, open_shift: openShift });
});

authRoutes.post('/logout', requireAuth, async (c) => {
  const user = c.get('user');
  await c.env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE id = ?`)
    .bind(user.session_id)
    .run();
  await recordAuditLog(c.env.DB, {
    businessId: user.business_id,
    userId: user.id,
    action: 'LOGOUT',
    entityType: 'SESSION',
    entityId: user.session_id,
  });
  return c.json({ success: true });
});

// Cashier Shift Management
authRoutes.post('/shifts/open', requireAuth, async (c) => {
  const user = c.get('user');
  const body = z
    .object({
      branch_id: z.string().min(1),
      opening_float_cents: z.number().int().min(0),
      notes: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid shift payload' }, 400);

  const check = assertBranchAccess(user, body.data.branch_id);
  if (!check.ok) return c.json({ error: check.message }, 403);

  const existing = await c.env.DB.prepare(
    `SELECT id FROM cashier_shifts WHERE user_id = ? AND branch_id = ? AND status = 'OPEN'`
  )
    .bind(user.id, body.data.branch_id)
    .first();
  if (existing) return c.json({ error: 'An open shift already exists for this cashier at this branch' }, 409);

  const id = generateId('shf');
  await c.env.DB.prepare(
    `INSERT INTO cashier_shifts (id, branch_id, user_id, opening_float_cents, expected_cash_cents, notes)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, body.data.branch_id, user.id, body.data.opening_float_cents, body.data.opening_float_cents, body.data.notes ?? null)
    .run();

  const shift = await c.env.DB.prepare(`SELECT * FROM cashier_shifts WHERE id = ?`).bind(id).first();
  return c.json({ shift }, 201);
});

// The signed-in user's open shift at a branch, and recent closings
authRoutes.get('/shifts', requireAuth, async (c) => {
  const user = c.get('user');
  const branchId = c.req.query('branch_id') || '';
  const check = assertBranchAccess(user, branchId);
  if (!check.ok) return c.json({ error: check.message }, 403);
  const seeAll = hasPermission(user, 'pos', 'approve');
  const [open, recent] = await Promise.all([
    c.env.DB.prepare(`SELECT * FROM cashier_shifts WHERE user_id = ? AND branch_id = ? AND status = 'OPEN' LIMIT 1`).bind(user.id, branchId).first(),
    c.env.DB.prepare(
      `SELECT s.*, u.full_name AS cashier_name,
         (SELECT COUNT(*) FROM sales_invoices i WHERE i.shift_id = s.id) AS invoice_count,
         (SELECT COALESCE(SUM(total_cents), 0) FROM sales_invoices i WHERE i.shift_id = s.id) AS sales_cents
       FROM cashier_shifts s JOIN users u ON u.id = s.user_id WHERE s.branch_id = ? AND s.status = 'CLOSED' AND (? = 1 OR s.user_id = ?) ORDER BY s.closed_at DESC LIMIT 15`
    )
      .bind(branchId, seeAll ? 1 : 0, user.id)
      .all(),
  ]);
  return c.json({ open_shift: open, recent: recent.results });
});

authRoutes.post('/shifts/:id/close', requireAuth, async (c) => {
  const user = c.get('user');
  const shiftId = c.req.param('id');
  const body = z
    .object({
      counted_cash_cents: z.number().int().min(0),
      notes: z.string().optional(),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!body.success) return c.json({ error: 'Invalid close payload' }, 400);

  const shift = await c.env.DB.prepare(`SELECT * FROM cashier_shifts WHERE id = ? AND status = 'OPEN'`)
    .bind(shiftId)
    .first<Record<string, unknown>>();
  if (!shift) return c.json({ error: 'Open shift not found' }, 404);

  const check = assertBranchAccess(user, String(shift.branch_id));
  if (!check.ok) return c.json({ error: check.message }, 403);

  if (shift.user_id !== user.id && !hasPermission(user, 'pos', 'approve')) return c.json({ error: 'Only the cashier or a manager can close this shift' }, 403);

  const expectedCash = Number(shift.expected_cash_cents || 0);
  const variance = body.data.counted_cash_cents - expectedCash;

  const upd = await c.env.DB.prepare(
    `UPDATE cashier_shifts
     SET status = 'CLOSED', closed_at = datetime('now'), counted_cash_cents = ?, variance_cents = ?, notes = COALESCE(?, notes)
     WHERE id = ? AND status = 'OPEN' AND expected_cash_cents = ?`
  )
    .bind(body.data.counted_cash_cents, variance, body.data.notes ?? null, shiftId, expectedCash)
    .run();
  if (upd.meta.changes === 0) return c.json({ error: 'A sale was added while closing. Please check and close again.' }, 409);
  await recordAuditLog(c.env.DB, {
    businessId: user.business_id, branchId: String(shift.branch_id), userId: user.id, action: 'CLOSE_SHIFT', entityType: 'SHIFT', entityId: shiftId,
    details: { expected_cents: expectedCash, counted_cents: body.data.counted_cash_cents, variance_cents: variance },
  });

  const closed = await c.env.DB.prepare(`SELECT * FROM cashier_shifts WHERE id = ?`).bind(shiftId).first();
  return c.json({ shift: closed });
});

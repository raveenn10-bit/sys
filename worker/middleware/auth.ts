import type { Context, Next } from 'hono';
import type { AppEnv, AuthUser, D1DatabaseLike, D1PreparedStatementLike, HonoVariables, PermissionAction, PermissionsMap } from '../types';
import { generateId, nowIso } from '../services/money';

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer | Uint8Array): string {
  const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * PBKDF2-SHA256 password & PIN hashing (Web Crypto API — Cloudflare Workers & Node compatible).
 * Format: pbkdf2$<iterations>$<saltHex>$<hashHex>
 */
export async function hashSecret(secret: string, iterations = 100_000): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(derived)}`;
}

export async function verifySecret(secret: string, storedHash: string | null): Promise<boolean> {
  if (!storedHash || !storedHash.startsWith('pbkdf2$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  const salt = fromHex(parts[2]);
  const expectedHex = parts[3];
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const actualHex = toHex(derived);
  // Constant-time comparison
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return toHex(digest);
}

export async function createSession(
  db: D1DatabaseLike,
  userId: string,
  activeBranchId: string | null,
  ipAddress?: string,
  userAgent?: string
): Promise<{ token: string; sessionId: string; expiresAt: string }> {
  const rawBytes = new Uint8Array(32);
  crypto.getRandomValues(rawBytes);
  const token = `spc_${toHex(rawBytes)}`;
  const tokenHash = await sha256Hex(token);
  const sessionId = generateId('ses');
  const expiresAt = new Date(Date.now() + 24 * 3600_000).toISOString().replace('T', ' ').slice(0, 19);

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, active_branch_id, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(sessionId, userId, tokenHash, activeBranchId, ipAddress ?? null, userAgent ?? null, expiresAt)
    .run();

  return { token, sessionId, expiresAt };
}

export async function resolveAuthUser(db: D1DatabaseLike, token: string): Promise<AuthUser | null> {
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.id AS session_id, s.expires_at, s.revoked_at,
              u.id, u.business_id, u.role_id, u.full_name, u.email, u.default_branch_id, u.is_active,
              r.slug AS role_slug, r.name AS role_name,
              r.can_access_all_branches, r.can_view_cost_and_profit, r.permissions_json
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
       WHERE s.token_hash = ?`
    )
    .bind(tokenHash)
    .first<Record<string, unknown>>();

  if (!row) return null;
  if (row.revoked_at || Number(row.is_active) !== 1) return null;
  if (String(row.expires_at) < nowIso()) return null;

  const branchRows = await db
    .prepare(`SELECT branch_id FROM user_branches WHERE user_id = ?`)
    .bind(row.id)
    .all<{ branch_id: string }>();

  let permissions: PermissionsMap = {};
  try {
    permissions = JSON.parse(String(row.permissions_json || '{}'));
  } catch {
    permissions = {};
  }

  return {
    id: String(row.id),
    business_id: String(row.business_id),
    role_id: String(row.role_id),
    role_slug: String(row.role_slug),
    role_name: String(row.role_name),
    full_name: String(row.full_name),
    email: String(row.email),
    can_access_all_branches: Number(row.can_access_all_branches) === 1,
    can_view_cost_and_profit: Number(row.can_view_cost_and_profit) === 1,
    permissions,
    assigned_branch_ids: branchRows.results.map((b) => b.branch_id),
    default_branch_id: row.default_branch_id ? String(row.default_branch_id) : null,
    session_id: String(row.session_id),
  };
}

export async function requireAuth(
  c: Context<{ Bindings: AppEnv; Variables: HonoVariables }>,
  next: Next
) {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  const token = authHeader.slice(7).trim();
  const user = await resolveAuthUser(c.env.DB, token);
  if (!user) {
    return c.json({ error: 'Invalid or expired session' }, 401);
  }
  c.set('user', user);
  await next();
}

export function hasPermission(user: AuthUser, moduleName: string, action: PermissionAction): boolean {
  if (user.role_slug === 'super_admin') return true;
  const allowed = user.permissions[moduleName];
  if (!allowed) return false;
  return allowed.includes(action);
}

export function requireAnyPermission(...pairs: Array<[string, PermissionAction]>) {
  return async (c: Context<{ Bindings: AppEnv; Variables: HonoVariables }>, next: Next) => {
    if (!pairs.some(([m, a]) => hasPermission(c.get('user'), m, a))) return c.json({ error: 'Forbidden: missing permission' }, 403);
    await next();
  };
}

export function requirePermission(moduleName: string, action: PermissionAction) {
  return async (c: Context<{ Bindings: AppEnv; Variables: HonoVariables }>, next: Next) => {
    const user = c.get('user');
    if (!hasPermission(user, moduleName, action)) {
      return c.json(
        { error: `Forbidden: missing '${action}' permission on '${moduleName}'` },
        403
      );
    }
    await next();
  };
}

/**
 * Strict server-side branch isolation enforcement.
 * Ensures a user cannot access another branch by manipulating query strings or JSON payloads.
 */
export function assertBranchAccess(user: AuthUser, branchId: string): { ok: true } | { ok: false; message: string } {
  if (user.can_access_all_branches || user.role_slug === 'super_admin') {
    return { ok: true };
  }
  if (user.assigned_branch_ids.includes(branchId)) {
    return { ok: true };
  }
  return {
    ok: false,
    message: `Forbidden: you are not authorized to access branch '${branchId}'`,
  };
}

/**
 * Resolves allowed branch IDs for multi-branch queries (dashboard, reports, listings).
 */
export async function resolveScopedBranchIds(
  db: D1DatabaseLike,
  user: AuthUser,
  requestedBranchParam?: string | null
): Promise<{ ok: true; branchIds: string[] } | { ok: false; status: 403; message: string }> {
  if (!requestedBranchParam || requestedBranchParam === 'ALL') {
    if (user.can_access_all_branches || user.role_slug === 'super_admin') {
      const all = await db
        .prepare(`SELECT id FROM branches WHERE business_id = ?`)
        .bind(user.business_id)
        .all<{ id: string }>();
      return { ok: true, branchIds: all.results.map((r) => r.id) };
    }
    return { ok: true, branchIds: user.assigned_branch_ids };
  }

  const requestedIds = requestedBranchParam
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const bid of requestedIds) {
    const check = assertBranchAccess(user, bid);
    if (!check.ok) {
      return { ok: false, status: 403, message: check.message };
    }
  }
  return { ok: true, branchIds: requestedIds };
}

export interface AuditInput {
  businessId: string;
  branchId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export function auditStatement(db: D1DatabaseLike, params: AuditInput): D1PreparedStatementLike {
  return db
    .prepare(
      `INSERT INTO audit_logs (id, business_id, branch_id, user_id, action, entity_type, entity_id, details_json, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      generateId('aud'), params.businessId, params.branchId ?? null, params.userId ?? null, params.action, params.entityType,
      params.entityId ?? null, params.details ? JSON.stringify(params.details) : null, params.ipAddress ?? null
    );
}

export async function recordAuditLog(db: D1DatabaseLike, params: AuditInput): Promise<void> {
  await auditStatement(db, params).run();
}

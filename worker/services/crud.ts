import type { D1DatabaseLike } from '../types';

/** UPDATE only the columns that were sent (undefined = keep, null = clear). */
export async function updateColumns(
  db: D1DatabaseLike,
  table: string,
  id: string,
  businessId: string,
  data: Record<string, unknown>,
  opts: { touchUpdatedAt?: boolean } = {}
): Promise<number> {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return 0;
  const sets = entries.map(([k]) => `"${k}" = ?`);
  if (opts.touchUpdatedAt !== false) sets.push(`updated_at = datetime('now')`);
  const values = entries.map(([, v]) => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
  await db
    .prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ? AND business_id = ?`)
    .bind(...values, id, businessId)
    .run();
  return entries.length;
}

/** Short random suffix used to free UNIQUE codes/emails when a record is removed. */
export const removedTag = () => Date.now().toString(36).slice(-5);

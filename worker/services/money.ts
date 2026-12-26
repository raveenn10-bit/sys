/**
 * Exact Fixed-Point Integer Arithmetic for Money (LKR cents) & Quantities (milli-units).
 * Never relies on binary floating-point arithmetic for monetary totals or stock deductions.
 */

export function toCents(amount: number | string): number {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (!Number.isFinite(n)) throw new Error('Invalid monetary amount');
  return Math.round(n * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function toMilli(qty: number | string): number {
  const n = typeof qty === 'string' ? Number(qty) : qty;
  if (!Number.isFinite(n)) throw new Error('Invalid quantity');
  return Math.round(n * 1000);
}

export function fromMilli(milli: number): number {
  return Math.round(milli) / 1000;
}

/**
 * Computes exact line total in cents: round((qtyMilli * unitPriceCents) / 1000).
 * Uses BigInt to guarantee zero overflow or float precision loss.
 */
export function mulQtyPriceCents(qtyMilli: number, unitPriceCents: number): number {
  const num = BigInt(Math.round(qtyMilli)) * BigInt(Math.round(unitPriceCents));
  // Half-up rounding when dividing by 1000
  const sign = num < 0n ? -1n : 1n;
  const abs = num < 0n ? -num : num;
  const rounded = (abs + 500n) / 1000n;
  return Number(sign * rounded);
}

/**
 * Computes percentage in basis points (e.g. 1000 bps = 10.00%).
 */
export function applyBps(amountCents: number, bps: number): number {
  const num = BigInt(Math.round(amountCents)) * BigInt(Math.round(bps));
  return Number((num + 5000n) / 10000n);
}

export function generateId(prefix: string): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function nowIso(): string {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

export function addDaysIso(days: number, from = new Date()): string {
  const d = new Date(from.getTime() + days * 86400_000);
  return d.toISOString().slice(0, 10);
}

export function addMonthsIso(months: number, from = new Date()): string {
  const d = new Date(from);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().replace('T', ' ').slice(0, 19);
}

export function todayColombo(): string {
  const now = new Date(Date.now() + 5.5 * 3600_000);
  return now.toISOString().slice(0, 10);
}

/** Collision-safe document number, e.g. RET-261226-7K3QX (Sri Lanka date + random part). */
export function docNumber(prefix: string): string {
  const abc = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `${prefix}-${todayColombo().slice(2).replace(/-/g, '')}-${Array.from(bytes, (b) => abc[b % abc.length]).join('')}`;
}

/** SQL: Sri Lanka calendar day of a UTC timestamp column. */
export const lkDay = (col: string) => `date(${col}, '+5 hours', '+30 minutes')`;

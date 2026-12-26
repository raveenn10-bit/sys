const TOKEN_KEY = 'spc_auth_token';
const OFFLINE_QUEUE_KEY = 'spc_offline_invoice_queue';
const DRAFT_BILLS_KEY = 'spc_local_draft_bills';

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function createIdempotencyKey(prefix = 'txn'): string {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now()}_${rand}`;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The request may or may not have reached the server (no internet, timeout). */
export class NetworkError extends Error {
  constructor() {
    super('No connection to the server. Check the internet and try again.');
  }
}

export async function apiFetch<T = Record<string, unknown>>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  let text: string;
  try {
    res = await fetch(path, { ...options, headers, signal: options.signal ?? AbortSignal.timeout(30_000) });
    text = await res.text();
  } catch {
    throw new NetworkError();
  }
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    if (res.status === 401 && token && token === getAuthToken()) window.dispatchEvent(new Event('spc:session-expired'));
    throw new ApiError(res.status, String(json.error || `Request failed (${res.status})`));
  }
  return json as T;
}

export interface QueuedOfflineInvoice {
  idempotency_key: string;
  created_at: string;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'CONFLICT';
  error?: string;
}

export function getOfflineQueue(): QueuedOfflineInvoice[] {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
  } catch {
    return [];
  }
}

export function enqueueOfflineInvoice(payload: Record<string, unknown>): QueuedOfflineInvoice {
  const queue = getOfflineQueue();
  const item: QueuedOfflineInvoice = {
    idempotency_key: String(payload.idempotency_key || createIdempotencyKey('off')),
    created_at: new Date().toISOString(),
    payload,
    status: 'PENDING',
  };
  queue.push(item);
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue));
  return item;
}

/** Always re-reads the queue, so a bill saved while a sync is running is never overwritten. */
function updateQueue(change: (q: QueuedOfflineInvoice[]) => QueuedOfflineInvoice[]): void {
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(change(getOfflineQueue())));
}

export function removeQueuedInvoice(key: string): void {
  updateQueue((q) => q.filter((i) => i.idempotency_key !== key));
}

let syncing: Promise<{ synced: number; conflicts: number }> | null = null;
/** Sends waiting bills. retryConflicts also re-sends bills the server refused earlier. */
export function syncOfflineQueue(retryConflicts = false): Promise<{ synced: number; conflicts: number }> {
  syncing ??= runSync(retryConflicts).finally(() => {
    syncing = null;
  });
  return syncing;
}

async function runSync(retryConflicts: boolean): Promise<{ synced: number; conflicts: number }> {
  let synced = 0;
  let conflicts = 0;
  for (const item of getOfflineQueue()) {
    if (item.status === 'CONFLICT' && !retryConflicts) continue;
    try {
      await apiFetch('/api/pos/invoices', { method: 'POST', body: JSON.stringify({ ...item.payload, idempotency_key: item.idempotency_key }) });
      synced++;
      removeQueuedInvoice(item.idempotency_key);
    } catch (err) {
      // Refused by a business rule: keep it for a person to look at. Anything else (offline, signed out, server error) waits.
      if (err instanceof ApiError && [400, 403, 404, 409].includes(err.status)) {
        conflicts++;
        updateQueue((q) => q.map((i) => (i.idempotency_key === item.idempotency_key ? { ...i, status: 'CONFLICT', error: err.message } : i)));
      } else break;
    }
  }
  return { synced, conflicts };
}

export interface LocalDraftBill {
  id: string;
  label: string;
  branchId: string;
  createdAt: string;
  data: unknown;
}

export function getLocalDraftBills(): LocalDraftBill[] {
  try {
    return JSON.parse(localStorage.getItem(DRAFT_BILLS_KEY) || '[]');
  } catch {
    return [];
  }
}

export function saveLocalDraftBill(draft: LocalDraftBill): void {
  const list = getLocalDraftBills().filter((d) => d.id !== draft.id);
  list.unshift(draft);
  localStorage.setItem(DRAFT_BILLS_KEY, JSON.stringify(list));
}

export function deleteLocalDraftBill(id: string): void {
  const list = getLocalDraftBills().filter((d) => d.id !== id);
  localStorage.setItem(DRAFT_BILLS_KEY, JSON.stringify(list));
}

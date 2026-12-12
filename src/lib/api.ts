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
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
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

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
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

export async function syncOfflineQueue(): Promise<{ synced: number; conflicts: number }> {
  const queue = getOfflineQueue();
  if (!queue.length) return { synced: 0, conflicts: 0 };
  const remaining: QueuedOfflineInvoice[] = [];
  let synced = 0;
  let conflicts = 0;

  for (const item of queue) {
    try {
      await apiFetch('/api/pos/invoices', {
        method: 'POST',
        body: JSON.stringify({ ...item.payload, idempotency_key: item.idempotency_key }),
      });
      synced++;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 409 || err.status === 400 || err.status === 403)) {
        conflicts++;
        remaining.push({ ...item, status: 'CONFLICT', error: err.message });
      } else {
        remaining.push(item);
      }
    }
  }
  localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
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

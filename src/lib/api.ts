import { createClient, SupabaseClient } from '@supabase/supabase-js';
import type { PublicAppConfig } from '../shared/types.ts';

let supabaseInstance: SupabaseClient | null = null;
let activeToken: string | null = null;
let activeCompanyId: string | null = null;

export class ApiError extends Error {
  status: number;
  code?: string;
  reasons?: string[];

  constructor(message: string, status: number, code?: string, reasons?: string[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.reasons = reasons;
  }
}

export function setAuthContext(token: string | null, companyId: string | null) {
  activeToken = token;
  activeCompanyId = companyId;
}

// --- Stale-while-revalidate list cache -------------------------------------
// List pages remount on every navigation, which used to blank the page with
// a skeleton on each visit even when the data was fetched seconds ago.
// Pages seed their state from this short-lived (60 s) cache and refresh in
// the background, so revisits render instantly and only the very first
// visit ever shows a skeleton. Mutations invalidate their own key.
const LIST_CACHE_TTL_MS = 60_000;
const listCache = new Map<string, { data: unknown; at: number }>();

export function getListCache<T>(key: string): T | null {
  const entry = listCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > LIST_CACHE_TTL_MS) {
    listCache.delete(key);
    return null;
  }
  return entry.data as T;
}

export function setListCache(key: string, data: unknown): void {
  listCache.set(key, { data, at: Date.now() });
}

export function invalidateListCache(keyPrefix: string): void {
  for (const key of [...listCache.keys()]) {
    if (key === keyPrefix || key.startsWith(`${keyPrefix}:`)) listCache.delete(key);
  }
}

export function getBrowserSupabase(config: PublicAppConfig): SupabaseClient | null {
  if (!config.supabaseConfigured || !config.supabaseUrl || !config.supabasePublishableKey) {
    return null;
  }
  if (!supabaseInstance) {
    supabaseInstance = createClient(config.supabaseUrl, config.supabasePublishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      },
    });
  }
  return supabaseInstance;
}

export async function fetchPublicConfig(): Promise<PublicAppConfig> {
  // Never let a raw network/JSON error reach the login screen (round 2,
  // bug 11): an HTML error page from a proxy or cold start used to surface
  // as "Unexpected token '<' ... is not valid JSON". Every failure here is
  // reported the same friendly way, with the login page offering a retry.
  const unreachable = new Error(
    'The server could not be reached. Please check your connection and try again.'
  );
  let res: Response;
  try {
    res = await fetch('/api/config/public');
  } catch {
    throw unreachable;
  }
  if (!res.ok) throw unreachable;
  const text = await res.text();
  try {
    return JSON.parse(text) as PublicAppConfig;
  } catch {
    throw unreachable;
  }
}

export async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  if (activeCompanyId) {
    headers.set('x-company-id', activeCompanyId);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    throw new ApiError(
      String(json.error || `Request failed (${res.status})`),
      res.status,
      json.code ? String(json.code) : undefined,
      Array.isArray(json.reasons) ? (json.reasons as string[]) : undefined
    );
  }

  return json as T;
}

export async function downloadProtectedPdf(apiPath: string, filename: string): Promise<void> {
  const headers = new Headers();
  if (activeToken) headers.set('Authorization', `Bearer ${activeToken}`);
  if (activeCompanyId) headers.set('x-company-id', activeCompanyId);

  const res = await fetch(`/api${apiPath}`, { headers });
  if (!res.ok) {
    const errText = await res.text();
    let msg = 'Failed to generate PDF.';
    try {
      msg = JSON.parse(errText).error || msg;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function exportToCsv(filename: string, rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escape = (val: unknown) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function formatAud(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return 'Not set';
  return new Intl.NumberFormat('en-AU', {
    style: 'currency',
    currency: 'AUD',
    minimumFractionDigits: 2,
  }).format(Number(amount));
}

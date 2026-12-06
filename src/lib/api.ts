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
//
// Round 3, bug 5: the in-memory cache died on every full page load, so a
// direct navigation still showed the full-page splash and then a white
// content box / skeleton bars while the first fetch ran. The cache is now
// also persisted to localStorage: a persisted copy up to 10 minutes old is
// used as a seed (always revalidated in the background by the page's load),
// so direct loads and revisits render the last-known list instantly.
const LIST_CACHE_TTL_MS = 60_000;
const PERSISTED_CACHE_TTL_MS = 10 * 60_000;
const PERSISTED_CACHE_PREFIX = 'solarops:list-cache:';
const listCache = new Map<string, { data: unknown; at: number }>();

function readPersistedCache<T>(key: string): T | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${PERSISTED_CACHE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data: unknown; at: number };
    if (!parsed || typeof parsed.at !== 'number' || Date.now() - parsed.at > PERSISTED_CACHE_TTL_MS) {
      localStorage.removeItem(`${PERSISTED_CACHE_PREFIX}${key}`);
      return null;
    }
    return parsed.data as T;
  } catch {
    return null;
  }
}

function writePersistedCache(key: string, data: unknown): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${PERSISTED_CACHE_PREFIX}${key}`, JSON.stringify({ data, at: Date.now() }));
  } catch {
    // Storage full or unavailable (private mode): the in-memory cache
    // still works; the persisted seed is a best-effort optimisation.
  }
}

function removePersistedCache(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(`${PERSISTED_CACHE_PREFIX}${key}`);
  } catch {
    // Ignore — the in-memory entry is already gone.
  }
}

export function getListCache<T>(key: string): T | null {
  const entry = listCache.get(key);
  if (entry) {
    if (Date.now() - entry.at > LIST_CACHE_TTL_MS) {
      listCache.delete(key);
    } else {
      return entry.data as T;
    }
  }
  // No fresh in-memory entry (cold load or >60 s since the last fetch):
  // fall back to the persisted seed so the page renders instantly.
  const persisted = readPersistedCache<T>(key);
  if (persisted !== null) listCache.set(key, { data: persisted, at: Date.now() });
  return persisted;
}

export function setListCache(key: string, data: unknown): void {
  listCache.set(key, { data, at: Date.now() });
  writePersistedCache(key, data);
}

export function invalidateListCache(keyPrefix: string): void {
  for (const key of [...listCache.keys()]) {
    if (key === keyPrefix || key.startsWith(`${keyPrefix}:`)) {
      listCache.delete(key);
      removePersistedCache(key);
    }
  }
  // Also drop persisted entries whose in-memory twin was already gone
  // (e.g. a cold load followed by a mutation).
  try {
    if (typeof localStorage !== 'undefined') {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const storageKey = localStorage.key(i);
        if (!storageKey || !storageKey.startsWith(PERSISTED_CACHE_PREFIX)) continue;
        const cacheKey = storageKey.slice(PERSISTED_CACHE_PREFIX.length);
        if (cacheKey === keyPrefix || cacheKey.startsWith(`${keyPrefix}:`)) {
          localStorage.removeItem(storageKey);
        }
      }
    }
  } catch {
    // Ignore — the in-memory invalidation already happened.
  }
}

// --- Route prefetch (round 4, bug 1) ---------------------------------------
// A sidebar link prefetches its page's list data on hover/focus, so a cold
// first visit is already warm by the time the user taps it. Only fires
// when the page has no cached data yet; failures are silent — the page's
// own load still runs on navigation and shows the error state if needed.
// The `select` for each route extracts exactly what the page caches under
// its key (same shapes as the pages' own load() calls).
export interface PrefetchEntry {
  key: string;
  path: string;
  select: (res: Record<string, unknown>) => unknown;
}

export const ROUTE_PREFETCH_MAP: Record<string, PrefetchEntry> = {
  '/dashboard': { key: 'dashboard', path: '/dashboard', select: (res) => res },
  '/jobs': { key: 'jobs:list', path: '/jobs', select: (res) => res.jobs },
  '/customers': { key: 'customers:list', path: '/customers', select: (res) => res.customers },
  '/quotes': { key: 'quotes:list', path: '/quotes', select: (res) => res.quotes },
  '/dnsps': { key: 'dnsps:list', path: '/dnsps', select: (res) => res.applications },
  '/stc': { key: 'stc:list', path: '/stc', select: (res) => res.claims },
  '/handovers': { key: 'handovers:list', path: '/handovers', select: (res) => res.handovers },
  '/invoices': { key: 'invoices:list', path: '/invoices', select: (res) => res },
  '/admin/reference': { key: 'reference:list', path: '/reference', select: (res) => res },
  '/settings': { key: 'settings:company', path: '/settings/company', select: (res) => res },
};

const prefetchInFlight = new Set<string>();

export function prefetchListForRoute(to: string): void {
  const entry = ROUTE_PREFETCH_MAP[to];
  if (!entry) return;
  if (getListCache(entry.key) !== null) return;
  if (prefetchInFlight.has(entry.key)) return;
  prefetchInFlight.add(entry.key);
  apiFetch(entry.path)
    .then((res) => setListCache(entry.key, entry.select(res as Record<string, unknown>)))
    .catch(() => {
      // Silent: the page's own load retries on navigation.
    })
    .finally(() => {
      prefetchInFlight.delete(entry.key);
    });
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
    if (res.status === 402 && json.code === 'BILLING_REQUIRED' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('solarops:billing-required'));
    }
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

import { describe, expect, it, vi } from 'vitest';
import { getListCache, invalidateListCache, setListCache } from '../src/lib/api.ts';

/**
 * Round 2, bug 8 — dashboard/job pages flashed an empty skeleton on every
 * visit because the components remounted and blanked their state. Pages
 * now seed from this short-lived list cache and refresh in the background.
 *
 * Round 3, bug 5 — the in-memory cache died on every full page load, so a
 * direct navigation still showed the full-page splash and then a white
 * content box / skeleton bars while the first fetch ran. The cache is now
 * also persisted to localStorage: a persisted copy up to 10 minutes old
 * seeds the page (always revalidated in the background), so the 60 s
 * memory expiry no longer means "no seed at all".
 *
 * Node has no localStorage, so the persistence tests install a small
 * in-memory stub on globalThis (the cache code guards with
 * `typeof localStorage === 'undefined'`).
 */
function installLocalStorageStub(): Map<string, string> {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
    clear: () => store.clear(),
  } as Storage;
  return store;
}

const persistedStore = installLocalStorageStub();

describe('list cache (round 2, bug 8)', () => {
  it('returns what was stored, under the same key', () => {
    setListCache('jobs:list', [{ id: '1' }]);
    expect(getListCache('jobs:list')).toEqual([{ id: '1' }]);
  });

  it('returns null for a key that was never stored', () => {
    expect(getListCache('never:stored')).toBeNull();
  });

  it('memory entries expire after 60 seconds but the persisted seed survives up to 10 minutes', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
      setListCache('dashboard', { jobsThisMonth: 1 });
      vi.setSystemTime(new Date('2026-12-05T12:00:59Z'));
      expect(getListCache('dashboard')).toEqual({ jobsThisMonth: 1 });
      // Past the 60 s memory TTL the persisted seed is returned instead
      // of null, so a direct load still renders instantly. The seed
      // re-seeds memory at the read time, so the 10-minute clock runs
      // from the last read, not the original write.
      vi.setSystemTime(new Date('2026-12-05T12:01:01Z'));
      expect(getListCache('dashboard')).toEqual({ jobsThisMonth: 1 });
      vi.setSystemTime(new Date('2026-12-05T12:11:02Z'));
      expect(getListCache('dashboard')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidateListCache removes a key and its namespaced children, in memory and persisted', () => {
    setListCache('jobs', [{ id: '1' }]);
    setListCache('jobs:detail-1', { id: '1' });
    setListCache('customers:list', [{ id: '2' }]);
    expect(persistedStore.size).toBeGreaterThan(0);
    invalidateListCache('jobs');
    expect(getListCache('jobs')).toBeNull();
    expect(getListCache('jobs:detail-1')).toBeNull();
    expect(getListCache('customers:list')).toEqual([{ id: '2' }]);
    for (const key of [...persistedStore.keys()]) {
      expect(key).not.toContain('jobs');
    }
  });

  it('returns null after 60 seconds when localStorage is unavailable', () => {
    const saved = (globalThis as unknown as { localStorage?: Storage }).localStorage;
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
      setListCache('no-storage', { v: 1 });
      vi.setSystemTime(new Date('2026-12-05T12:01:01Z'));
      expect(getListCache('no-storage')).toBeNull();
    } finally {
      vi.useRealTimers();
      (globalThis as unknown as { localStorage: Storage }).localStorage = saved!;
    }
  });
});

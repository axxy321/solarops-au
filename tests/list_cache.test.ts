import { describe, expect, it, vi } from 'vitest';
import { getListCache, invalidateListCache, setListCache } from '../src/lib/api.ts';

/**
 * Round 2, bug 8 — dashboard/job pages flashed an empty skeleton on every
 * visit because the components remounted and blanked their state. Pages
 * now seed from this short-lived list cache and refresh in the background.
 */
describe('list cache (round 2, bug 8)', () => {
  it('returns what was stored, under the same key', () => {
    setListCache('jobs:list', [{ id: '1' }]);
    expect(getListCache('jobs:list')).toEqual([{ id: '1' }]);
  });

  it('returns null for a key that was never stored', () => {
    expect(getListCache('never:stored')).toBeNull();
  });

  it('expires entries after 60 seconds', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-05T12:00:00Z'));
      setListCache('dashboard', { jobsThisMonth: 1 });
      vi.setSystemTime(new Date('2026-12-05T12:00:59Z'));
      expect(getListCache('dashboard')).toEqual({ jobsThisMonth: 1 });
      vi.setSystemTime(new Date('2026-12-05T12:01:01Z'));
      expect(getListCache('dashboard')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('invalidateListCache removes a key and its namespaced children', () => {
    setListCache('jobs', [{ id: '1' }]);
    setListCache('jobs:detail-1', { id: '1' });
    setListCache('customers:list', [{ id: '2' }]);
    invalidateListCache('jobs');
    expect(getListCache('jobs')).toBeNull();
    expect(getListCache('jobs:detail-1')).toBeNull();
    expect(getListCache('customers:list')).toEqual([{ id: '2' }]);
  });
});

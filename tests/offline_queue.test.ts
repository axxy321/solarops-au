import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The transport is stubbed at the module boundary; the queue logic
// (IndexedDB stores, counts, sync, 409 dedup, offline guard) is real.
const { apiCalls, apiBehavior } = vi.hoisted(() => {
  const apiCalls: Array<{ url: string; options?: { body?: unknown } }> = [];
  const apiBehavior: { mode: 'ok' | 'serial409' | 'photoFail' } = { mode: 'ok' };
  return { apiCalls, apiBehavior };
});

vi.mock('../src/lib/api.ts', () => ({
  apiFetch: vi.fn(async (url: string, options?: { body?: unknown }) => {
    apiCalls.push({ url, options });
    if (apiBehavior.mode === 'serial409' && url.includes('/serials')) {
      const err = new Error('Duplicate serial number.') as Error & { status: number };
      err.status = 409;
      throw err;
    }
    if (apiBehavior.mode === 'photoFail' && url.includes('/photos')) {
      throw new Error('Network error');
    }
    return { ok: true };
  }),
}));

import {
  enqueueOfflineInstallUpdate,
  enqueueOfflinePhoto,
  enqueueOfflineSerial,
  getOfflineQueueCounts,
  syncOfflineQueue,
} from '../src/lib/offlineQueue.ts';

function setOnline(onLine: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: onLine, configurable: true });
}

beforeEach(() => {
  apiCalls.length = 0;
  apiBehavior.mode = 'ok';
  setOnline(true);
});

describe('Offline installer queue (real IndexedDB via fake-indexeddb)', () => {
  it('enqueues photos, serials and installs and counts them per job', async () => {
    await enqueueOfflinePhoto({
      jobId: 'job-counts',
      category: 'ROOF',
      blob: new Blob(['fake-jpeg'], { type: 'image/jpeg' }),
      fileName: 'roof.jpg',
      mimeType: 'image/jpeg',
      gpsLat: -33.8688,
      gpsLng: 151.2093,
      takenAt: '2026-03-18T10:00:00Z',
    });
    await enqueueOfflineSerial({
      jobId: 'job-counts',
      type: 'PANEL',
      brand: 'Jinko',
      model: 'Tiger Neo 440W',
      serialNumber: 'SN-1',
      quantity: 1,
    });
    await enqueueOfflineInstallUpdate({
      jobId: 'job-counts',
      commissioningNotes: 'All good',
      checklist: {
        isolators: true,
        labels: true,
        earthing: true,
        testing: true,
        monitoring: true,
      },
      signatureName: 'Installer One',
    });

    const counts = await getOfflineQueueCounts('job-counts');
    expect(counts).toEqual({ photos: 1, serials: 1, installs: 1, total: 3 });
    const other = await getOfflineQueueCounts('job-other');
    expect(other.total).toBe(0);
  });

  it('syncs queued items and removes them from the queue', async () => {
    await syncOfflineQueue(); // drain leftovers from earlier tests
    apiCalls.length = 0;
    await enqueueOfflinePhoto({
      jobId: 'job-sync',
      category: 'SERIAL_LABEL',
      blob: new Blob(['fake-jpeg'], { type: 'image/jpeg' }),
      fileName: 'serial.jpg',
      mimeType: 'image/jpeg',
      gpsLat: -33.8688,
      gpsLng: 151.2093,
      takenAt: '2026-03-18T10:00:00Z',
    });
    await enqueueOfflineSerial({
      jobId: 'job-sync',
      type: 'INVERTER',
      brand: 'Fronius',
      model: 'Primo GEN24 5.0',
      serialNumber: 'SN-INV-1',
      quantity: 1,
    });
    await enqueueOfflineInstallUpdate({
      jobId: 'job-sync',
      commissioningNotes: 'Done',
      checklist: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
      signatureName: 'Installer One',
    });

    const result = await syncOfflineQueue();
    expect(result).toEqual({ synced: 3, failed: 0, remaining: 0 });
    expect(await getOfflineQueueCounts('job-sync')).toEqual({
      photos: 0,
      serials: 0,
      installs: 0,
      total: 0,
    });

    // GPS survives the queue round-trip into the upload body.
    const photoCall = apiCalls.find((c) => c.url.includes('/photos'));
    expect(photoCall).toBeDefined();
    const body = photoCall!.options!.body as FormData;
    expect(body.get('gps_lat')).toBe('-33.8688');
    expect(body.get('gps_lng')).toBe('151.2093');
    expect(body.get('category')).toBe('SERIAL_LABEL');
  });

  it('drops a duplicate serial (409) instead of retrying it forever', async () => {
    await syncOfflineQueue();
    apiBehavior.mode = 'serial409';
    await enqueueOfflineSerial({
      jobId: 'job-dup',
      type: 'PANEL',
      brand: 'Jinko',
      model: 'Tiger Neo 440W',
      serialNumber: 'SN-DUP',
      quantity: 1,
    });
    const result = await syncOfflineQueue();
    expect(result.failed).toBe(0);
    expect(result.remaining).toBe(0);
    expect((await getOfflineQueueCounts('job-dup')).total).toBe(0);
  });

  it('keeps a failed photo queued and reports it', async () => {
    await syncOfflineQueue();
    apiBehavior.mode = 'photoFail';
    await enqueueOfflinePhoto({
      jobId: 'job-fail',
      category: 'TESTING',
      blob: new Blob(['fake-jpeg'], { type: 'image/jpeg' }),
      fileName: 'test.jpg',
      mimeType: 'image/jpeg',
      gpsLat: null,
      gpsLng: null,
      takenAt: '2026-03-18T10:00:00Z',
    });
    const result = await syncOfflineQueue();
    expect(result.synced).toBe(0);
    expect(result.failed).toBe(1);
    expect(result.remaining).toBe(1);
    expect((await getOfflineQueueCounts('job-fail')).photos).toBe(1);
    // Clean up so later tests start empty.
    apiBehavior.mode = 'ok';
    await syncOfflineQueue();
  });

  it('does not attempt any upload while offline', async () => {
    await syncOfflineQueue();
    apiCalls.length = 0;
    setOnline(false);
    await enqueueOfflineSerial({
      jobId: 'job-offline',
      type: 'PANEL',
      brand: 'Jinko',
      model: 'Tiger Neo 440W',
      serialNumber: 'SN-OFF',
      quantity: 1,
    });
    const result = await syncOfflineQueue();
    expect(result).toEqual({ synced: 0, failed: 0, remaining: 1 });
    expect(apiCalls).toHaveLength(0);
    expect((await getOfflineQueueCounts('job-offline')).serials).toBe(1);
    setOnline(true);
    await syncOfflineQueue();
  });
});

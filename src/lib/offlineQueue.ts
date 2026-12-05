import { openDB, DBSchema, IDBPDatabase } from 'idb';
import type { CommissioningChecklist, EquipmentType, PhotoCategory } from '../shared/types.ts';
import { apiFetch } from './api.ts';

export interface QueuedPhoto {
  id: string;
  jobId: string;
  category: PhotoCategory;
  blob: Blob;
  fileName: string;
  mimeType: string;
  gpsLat: number | null;
  gpsLng: number | null;
  takenAt: string;
  queuedAt: string;
}

export interface QueuedSerial {
  id: string;
  jobId: string;
  type: EquipmentType;
  brand: string;
  model: string;
  serialNumber: string;
  quantity: number;
  queuedAt: string;
}

export interface QueuedInstallUpdate {
  jobId: string;
  commissioningNotes: string;
  checklist: CommissioningChecklist;
  signatureName: string;
  queuedAt: string;
}

interface SolarOpsOfflineDB extends DBSchema {
  photos: { key: string; value: QueuedPhoto };
  serials: { key: string; value: QueuedSerial };
  installs: { key: string; value: QueuedInstallUpdate };
}

let dbPromise: Promise<IDBPDatabase<SolarOpsOfflineDB>> | null = null;

function getDb() {
  if (!dbPromise) {
    dbPromise = openDB<SolarOpsOfflineDB>('solarops-installer-offline', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('photos')) {
          db.createObjectStore('photos', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('serials')) {
          db.createObjectStore('serials', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('installs')) {
          db.createObjectStore('installs', { keyPath: 'jobId' });
        }
      },
    });
  }
  return dbPromise;
}

export async function enqueueOfflinePhoto(photo: Omit<QueuedPhoto, 'id' | 'queuedAt'>): Promise<QueuedPhoto> {
  const db = await getDb();
  const entry: QueuedPhoto = {
    ...photo,
    id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: new Date().toISOString(),
  };
  await db.put('photos', entry);
  return entry;
}

export async function enqueueOfflineSerial(serial: Omit<QueuedSerial, 'id' | 'queuedAt'>): Promise<QueuedSerial> {
  const db = await getDb();
  const entry: QueuedSerial = {
    ...serial,
    id: `serial_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: new Date().toISOString(),
  };
  await db.put('serials', entry);
  return entry;
}

export async function enqueueOfflineInstallUpdate(update: Omit<QueuedInstallUpdate, 'queuedAt'>): Promise<void> {
  const db = await getDb();
  await db.put('installs', { ...update, queuedAt: new Date().toISOString() });
}

export async function getOfflineQueueCounts(jobId?: string): Promise<{
  photos: number;
  serials: number;
  installs: number;
  total: number;
}> {
  const db = await getDb();
  const [allPhotos, allSerials, allInstalls] = await Promise.all([
    db.getAll('photos'),
    db.getAll('serials'),
    db.getAll('installs'),
  ]);
  const photos = jobId ? allPhotos.filter((p) => p.jobId === jobId).length : allPhotos.length;
  const serials = jobId ? allSerials.filter((s) => s.jobId === jobId).length : allSerials.length;
  const installs = jobId ? allInstalls.filter((i) => i.jobId === jobId).length : allInstalls.length;
  return { photos, serials, installs, total: photos + serials + installs };
}

export async function syncOfflineQueue(): Promise<{ synced: number; failed: number; remaining: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const counts = await getOfflineQueueCounts();
    return { synced: 0, failed: 0, remaining: counts.total };
  }

  const db = await getDb();
  let synced = 0;
  let failed = 0;

  const photos = await db.getAll('photos');
  for (const p of photos) {
    try {
      const fd = new FormData();
      fd.append('file', p.blob, p.fileName);
      fd.append('category', p.category);
      if (p.gpsLat !== null) fd.append('gps_lat', String(p.gpsLat));
      if (p.gpsLng !== null) fd.append('gps_lng', String(p.gpsLng));
      fd.append('taken_at', p.takenAt);
      await apiFetch(`/jobs/${p.jobId}/photos`, { method: 'POST', body: fd });
      await db.delete('photos', p.id);
      synced += 1;
    } catch {
      failed += 1;
    }
  }

  const serials = await db.getAll('serials');
  for (const s of serials) {
    try {
      await apiFetch(`/jobs/${s.jobId}/serials`, {
        method: 'POST',
        body: JSON.stringify({
          type: s.type,
          brand: s.brand,
          model: s.model,
          serial_number: s.serialNumber,
          quantity: s.quantity,
        }),
      });
      await db.delete('serials', s.id);
      synced += 1;
    } catch (err) {
      // Remove duplicates (409) so queue does not loop forever
      if (err instanceof Error && 'status' in err && (err as { status: number }).status === 409) {
        await db.delete('serials', s.id);
      } else {
        failed += 1;
      }
    }
  }

  const installs = await db.getAll('installs');
  for (const inst of installs) {
    try {
      await apiFetch(`/jobs/${inst.jobId}/install`, {
        method: 'PUT',
        body: JSON.stringify({
          commissioning_notes: inst.commissioningNotes,
          commissioning_checklist_json: inst.checklist,
          installer_signature_name: inst.signatureName,
        }),
      });
      await db.delete('installs', inst.jobId);
      synced += 1;
    } catch {
      failed += 1;
    }
  }

  const remaining = (await getOfflineQueueCounts()).total;
  return { synced, failed, remaining };
}

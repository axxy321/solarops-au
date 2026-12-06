/**
 * Evidence-integrity helpers shared by the upload route, the job UI and the
 * STC-agent pack export.
 *
 * Honesty rules encoded here:
 * - EXIF values read server-side from the original bytes win over values the
 *   client claims; client GPS / taken_at are only a fallback.
 * - Missing EXIF is a warning, never a block on upload.
 * - A photo only "has a timestamp" when a capture time was actually supplied
 *   (EXIF or client) — the upload time is never dressed up as capture time.
 */
import type { JpegExifResult } from './exif.ts';
import { requiredStcPhotoCategories, type PhotoCategory } from './types.ts';

export interface PhotoEvidenceFields {
  category: string;
  gps_lat: number | null;
  gps_lng: number | null;
  taken_at: string | null;
  has_gps: boolean;
  has_timestamp: boolean;
}

export interface PhotoEvidenceStatus {
  hasTimestamp: boolean;
  hasGeotag: boolean;
  warnings: string[];
}

export function photoEvidenceStatus(photo: PhotoEvidenceFields): PhotoEvidenceStatus {
  const hasGeotag = Boolean(
    photo.has_gps && photo.gps_lat !== null && photo.gps_lng !== null
  );
  const hasTimestamp = Boolean(photo.has_timestamp && photo.taken_at);
  const warnings: string[] = [];
  if (!hasTimestamp) warnings.push(`${photo.category}: capture timestamp missing.`);
  if (!hasGeotag) warnings.push(`${photo.category}: GPS geotag missing.`);
  return { hasTimestamp, hasGeotag, warnings };
}

export interface ResolvedPhotoEvidence {
  gpsLat: number | null;
  gpsLng: number | null;
  hasGps: boolean;
  /** Capture time to store in taken_at, or null when none was supplied. */
  takenAt: string | null;
  hasTimestamp: boolean;
  gpsSource: 'exif' | 'client' | null;
  timestampSource: 'exif' | 'client' | null;
  warnings: string[];
}

function validClientTakenAt(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  // A capture time far in the future is a clock/claim problem, not evidence.
  if (parsed.getTime() > Date.now() + 24 * 60 * 60 * 1000) return null;
  return parsed.toISOString();
}

/**
 * Merge server-parsed EXIF with client-claimed GPS/taken_at for storage in
 * the existing evidence_photos columns (gps_lat/gps_lng/taken_at/has_gps/
 * has_timestamp). There is no column recording which source won, so the
 * sources are returned for the upload response / manifest only.
 */
export function resolvePhotoUploadEvidence(input: {
  exif: JpegExifResult;
  clientGps: { gpsLat: number | null; gpsLng: number | null; hasGps: boolean };
  clientTakenAt: unknown;
}): ResolvedPhotoEvidence {
  const warnings = [...input.exif.warnings];

  let gpsLat: number | null = null;
  let gpsLng: number | null = null;
  let gpsSource: ResolvedPhotoEvidence['gpsSource'] = null;
  if (input.exif.gps) {
    gpsLat = input.exif.gps.lat;
    gpsLng = input.exif.gps.lng;
    gpsSource = 'exif';
  } else if (input.clientGps.hasGps) {
    gpsLat = input.clientGps.gpsLat;
    gpsLng = input.clientGps.gpsLng;
    gpsSource = 'client';
    warnings.push('GPS taken from the uploading device claim, not embedded EXIF.');
  } else {
    warnings.push('No GPS geotag for this photo (EXIF and device claim both missing).');
  }

  let takenAt: string | null = null;
  let timestampSource: ResolvedPhotoEvidence['timestampSource'] = null;
  if (input.exif.dateTimeOriginalIso) {
    takenAt = input.exif.dateTimeOriginalIso;
    timestampSource = 'exif';
    if (!input.exif.utcOffset) {
      warnings.push(
        'EXIF capture time has no timezone offset; stored as the camera clock time as written.'
      );
    }
  } else {
    const clientTakenAt = validClientTakenAt(input.clientTakenAt);
    if (clientTakenAt) {
      takenAt = clientTakenAt;
      timestampSource = 'client';
      warnings.push('Capture time taken from the uploading device claim, not embedded EXIF.');
    } else {
      warnings.push('No capture timestamp for this photo.');
    }
  }

  return {
    gpsLat,
    gpsLng,
    hasGps: gpsLat !== null && gpsLng !== null,
    takenAt,
    hasTimestamp: takenAt !== null,
    gpsSource,
    timestampSource,
    warnings,
  };
}

export interface SerialCoverage {
  type: 'PANEL' | 'INVERTER' | 'BATTERY';
  captured: number;
  expected: number;
  ok: boolean;
}

export interface EvidenceReadiness {
  /** Missing evidence that should stop handover / STC pack sign-off. */
  blockers: string[];
  /** Integrity gaps that warn but do not block (e.g. GPS missing). */
  warnings: string[];
  missingCategories: PhotoCategory[];
  serialCoverage: SerialCoverage[];
  totalSerials: number;
  serialLabelPhotos: number;
}

const COMMISSIONING_KEYS = ['isolators', 'labels', 'earthing', 'testing', 'monitoring'] as const;

export interface EvidenceReadinessInput {
  photos: PhotoEvidenceFields[];
  equipment: Array<{ type: string }>;
  design: { panel_qty: number; inverter_qty: number; battery_qty: number; battery_kwh?: number } | null;
  install?: {
    commissioning_checklist_json?: Partial<Record<(typeof COMMISSIONING_KEYS)[number], boolean>> | null;
    installer_signature_name?: string | null;
    installer_signed_at?: string | null;
  } | null;
}

export function evaluateEvidenceReadiness(input: EvidenceReadinessInput): EvidenceReadiness {
  const blockers: string[] = [];
  const warnings: string[] = [];

  const hasBattery = (input.design?.battery_qty ?? 0) > 0 || (input.design?.battery_kwh ?? 0) > 0;
  const requiredCategories = requiredStcPhotoCategories(hasBattery);
  const present = new Set(input.photos.map((p) => p.category));
  const missingCategories = requiredCategories.filter((c) => !present.has(c));
  for (const category of missingCategories) {
    blockers.push(`Missing mandatory CER install photo: ${category}.`);
  }

  for (const photo of input.photos) {
    if (!requiredCategories.includes(photo.category as PhotoCategory)) continue;
    // CER: all evidence photos must include time/date metadata and geolocation.
    blockers.push(...photoEvidenceStatus(photo).warnings);
  }

  const countOf = (type: string) => input.equipment.filter((e) => e.type === type).length;
  const serialCoverage: SerialCoverage[] = (
    [
      ['PANEL', input.design?.panel_qty ?? 0],
      ['INVERTER', input.design?.inverter_qty ?? 0],
      ['BATTERY', input.design?.battery_qty ?? 0],
    ] as Array<[SerialCoverage['type'], number]>
  ).map(([type, expected]) => {
    const captured = countOf(type);
    return { type, captured, expected, ok: captured >= expected };
  });

  if (!input.design) {
    blockers.push('No system design recorded, so serial counts cannot be verified against expected quantities.');
  } else {
    for (const row of serialCoverage) {
      if (row.expected > 0 && !row.ok) {
        blockers.push(
          `${row.type} serials incomplete: ${row.captured}/${row.expected} captured.`
        );
      }
    }
  }

  const totalSerials = input.equipment.length;
  const serialLabelPhotos = input.photos.filter((p) => p.category === 'SERIAL_LABEL').length;
  if (totalSerials > 0 && serialLabelPhotos === 0) {
    blockers.push(
      `${totalSerials} serial number(s) recorded but no SERIAL_LABEL photo to evidence them.`
    );
  } else if (totalSerials > 0 && serialLabelPhotos < totalSerials) {
    // One label photo may show several serials, so this warns rather than blocks.
    warnings.push(
      `Only ${serialLabelPhotos} SERIAL_LABEL photo(s) for ${totalSerials} serial number(s); ` +
        'check every serial is actually photographed.'
    );
  }

  if (input.install !== undefined) {
    const checklist = input.install?.commissioning_checklist_json ?? {};
    const unchecked = COMMISSIONING_KEYS.filter((k) => !checklist[k]);
    if (unchecked.length > 0) {
      blockers.push(`Commissioning checklist incomplete: ${unchecked.join(', ')}.`);
    }
    if (!input.install?.installer_signature_name || !input.install?.installer_signed_at) {
      blockers.push('Installer on-site sign-off (signature + timestamp) missing.');
    }
  }

  return { blockers, warnings, missingCategories, serialCoverage, totalSerials, serialLabelPhotos };
}

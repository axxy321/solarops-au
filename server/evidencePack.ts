/**
 * STC-agent evidence pack: a stored (no-compression) ZIP built with no new
 * dependencies. Photos are embedded as their original stored bytes; if a
 * photo cannot be downloaded from storage the manifest says so honestly
 * instead of silently omitting it.
 */
import crypto from 'crypto';
import { evaluateEvidenceReadiness, photoEvidenceStatus } from '../src/shared/evidence.ts';
import type { PreLodgementResult } from '../src/shared/preLodgement.ts';
import type { EvidencePhoto, JobBundle, StcValidationItem } from '../src/shared/types.ts';

// --- CRC32 (IEEE, table-driven) --------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// --- Stored ZIP writer ------------------------------------------------------
export interface ZipEntryInput {
  name: string;
  data: Uint8Array | string;
  modifiedAt?: Date;
}

function sanitizeZipName(name: string): string {
  const cleaned = name
    .replace(/\\/g, '/')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
  return cleaned || 'file';
}

function dosDateTime(date: Date): { time: number; day: number } {
  const year = Math.min(2107, Math.max(1980, date.getFullYear()));
  const day =
    ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const time =
    (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { time, day };
}

export function createStoredZip(entries: ZipEntryInput[]): Buffer {
  const encoder = new TextEncoder();
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(sanitizeZipName(entry.name));
    const data =
      typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = crc32(data);
    const { time, day } = dosDateTime(entry.modifiedAt ?? new Date());

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    local.writeUInt16LE(0, 8); // method 0 = stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); // compressed size
    local.writeUInt32LE(data.length, 22); // uncompressed size
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(0, 28); // extra length
    localParts.push(local, Buffer.from(nameBytes), Buffer.from(data));

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory header
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    // extra/comment/disk/attrs all zero (offsets 30..41)
    central.writeUInt32LE(offset, 42); // local header offset
    centralParts.push(central, Buffer.from(nameBytes));

    offset += local.length + nameBytes.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

// --- Evidence pack assembly -------------------------------------------------
export interface PackPhotoFile {
  photo: EvidencePhoto;
  /** Original stored bytes, or null when the download failed. */
  data: Uint8Array | null;
  error?: string;
}

export interface EvidencePackManifest {
  generatedAt: string;
  jobNumber: string;
  companyName: string | null;
  notes: string[];
  blockers: string[];
  warnings: string[];
  validation: StcValidationItem[];
  /** Full 26-check pre-lodgement panel, or null when it was not evaluated for this export. */
  preLodgement: PreLodgementResult | null;
  handover: { generatedAt: string | null; sentAt: string | null; status: string };
  photos: Array<{
    category: string;
    storagePath: string;
    fileInPack: string | null;
    included: boolean;
    downloadError: string | null;
    bytes: number | null;
    sha256: string | null;
    gpsLat: number | null;
    gpsLng: number | null;
    hasGps: boolean;
    takenAt: string | null;
    hasTimestamp: boolean;
  }>;
  files: string[];
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function photoFileName(photo: EvidencePhoto, index: number): string {
  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(photo.storage_path || '');
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const safeCategory = photo.category.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `photos/${String(index + 1).padStart(2, '0')}-${safeCategory}-${photo.id}.${ext}`;
}

export function buildEvidencePack(input: {
  bundle: JobBundle;
  companyName?: string | null;
  validation: StcValidationItem[];
  photoFiles: PackPhotoFile[];
  generatedAt?: Date;
  /** Full 26-check pre-lodgement panel; embedded as pre-lodgement-checks.json + manifest.preLodgement. */
  preLodgement?: PreLodgementResult | null;
}): { zip: Buffer; manifest: EvidencePackManifest } {
  const { bundle, validation, preLodgement = null } = input;
  const generatedAt = input.generatedAt ?? new Date();
  const readiness = evaluateEvidenceReadiness({
    photos: bundle.photos,
    equipment: bundle.equipment,
    design: bundle.design,
    install: bundle.install,
  });
  const acceptedQuote =
    bundle.quotes.find((q) => q.status === 'ACCEPTED') || bundle.quotes[0] || null;

  const photoEntries: ZipEntryInput[] = [];
  const manifestPhotos: EvidencePackManifest['photos'] = input.photoFiles.map(
    ({ photo, data, error }, index) => {
      const status = photoEvidenceStatus(photo);
      const included = data !== null;
      const fileInPack = included ? photoFileName(photo, index) : null;
      if (included && fileInPack) {
        photoEntries.push({ name: fileInPack, data, modifiedAt: generatedAt });
      }
      return {
        category: photo.category,
        storagePath: photo.storage_path,
        fileInPack,
        included,
        downloadError: included ? null : error || 'Photo could not be downloaded from storage.',
        bytes: included ? data.length : null,
        sha256: included ? crypto.createHash('sha256').update(data).digest('hex') : null,
        gpsLat: photo.gps_lat,
        gpsLng: photo.gps_lng,
        hasGps: status.hasGeotag,
        takenAt: photo.taken_at,
        hasTimestamp: status.hasTimestamp,
      };
    }
  );

  const failedDownloads = manifestPhotos.filter((p) => !p.included);
  const notes = [
    'Photo files are the original uploaded bytes (no recompression); embedded EXIF is preserved where the camera wrote it.',
    'GPS/timestamp values in this manifest are the stored evidence_photos columns. EXIF values win at upload; device-claimed values are the fallback. The schema does not record which source supplied a stored value.',
    'CER requires time/date metadata and geolocation on evidence photos; missing metadata is listed as a blocker.',
    'Pack is for manual REC Registry / STC-agent submission; SolarOps does not auto-submit. Keep CER documents available for 5 years.',
  ];
  if (failedDownloads.length > 0) {
    notes.push(
      `${failedDownloads.length} photo(s) could NOT be downloaded from storage and are missing from this pack; see manifest photos[].downloadError.`
    );
  }
  if (readiness.blockers.length > 0) {
    notes.push('This pack was exported with missing-evidence blockers outstanding; see manifest blockers.');
  }
  if (preLodgement) {
    notes.push(
      `Pre-lodgement 26-check panel embedded (pre-lodgement-checks.json): ${preLodgement.passed} passed / ${preLodgement.failed} failed / ${preLodgement.notChecked} not checked / ${preLodgement.warnings} warnings. Passing all 26 does NOT guarantee CER acceptance.`,
    );
  } else {
    notes.push('Pre-lodgement 26-check panel was not evaluated for this export — review the panel on the job before lodging.');
  }

  const handover = {
    generatedAt: bundle.handover?.generated_at ?? null,
    sentAt: bundle.handover?.sent_at ?? null,
    status: bundle.handover?.sent_at
      ? 'sent'
      : bundle.handover?.generated_at
        ? 'generated_not_sent'
        : 'not_generated',
  };

  const jobSummary = {
    jobNumber: bundle.job.job_number,
    status: bundle.job.status,
    siteAddress: [bundle.job.site_address, bundle.job.suburb, bundle.job.state, bundle.job.postcode]
      .filter(Boolean)
      .join(', '),
    customer: bundle.customer
      ? `${bundle.customer.first_name} ${bundle.customer.last_name}`.trim()
      : null,
    scheduledDate: bundle.job.scheduled_date,
    design: bundle.design
      ? {
          systemKw: bundle.design.system_kw,
          panelModel: bundle.design.panel_model,
          panelQty: bundle.design.panel_qty,
          inverterModel: bundle.design.inverter_model,
          inverterQty: bundle.design.inverter_qty,
          batteryModel: bundle.design.battery_model,
          batteryKwh: bundle.design.battery_kwh,
          batteryQty: bundle.design.battery_qty,
          designerAccreditationNo: bundle.design.designer_accreditation_no,
        }
      : null,
    installerAccreditationNo: bundle.install?.installer_accreditation_no || null,
    stcClaim: bundle.stcClaim
      ? {
          claimType: bundle.stcClaim.claim_type,
          stcCount: bundle.stcClaim.stc_count,
          claimStatus: bundle.stcClaim.claim_status,
          recRegistryRef: bundle.stcClaim.rec_registry_ref,
        }
      : null,
  };

  const serialsCsv = [
    'type,brand,model,serial_number,quantity,scanned_at',
    ...bundle.equipment.map((e) =>
      [e.type, e.brand, e.model, e.serial_number, e.quantity, e.scanned_at].map(csvCell).join(',')
    ),
  ].join('\n');

  const checklist = {
    commissioning: bundle.install?.commissioning_checklist_json ?? null,
    commissioningNotes: bundle.install?.commissioning_notes ?? null,
    installerSignatureName: bundle.install?.installer_signature_name || null,
    installerSignedAt: bundle.install?.installer_signed_at ?? null,
    installComplete: bundle.install?.is_complete ?? false,
    stcValidation: validation,
    evidenceBlockers: readiness.blockers,
    evidenceWarnings: readiness.warnings,
    serialCoverage: readiness.serialCoverage,
    serialLabelPhotos: readiness.serialLabelPhotos,
    stcDocuments: bundle.install?.stc_documents_json ?? {},
    totalSerials: readiness.totalSerials,
  };

  const manifest: EvidencePackManifest = {
    generatedAt: generatedAt.toISOString(),
    jobNumber: bundle.job.job_number,
    companyName: input.companyName ?? null,
    notes,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
    validation,
    preLodgement,
    handover,
    photos: manifestPhotos,
    files: [],
  };

  const entries: ZipEntryInput[] = [
    { name: 'job-summary.json', data: JSON.stringify(jobSummary, null, 2), modifiedAt: generatedAt },
    {
      name: 'quote.json',
      data: JSON.stringify(
        acceptedQuote
          ? { acceptedQuote, allQuotes: bundle.quotes }
          : { acceptedQuote: null, allQuotes: [], note: 'No quote recorded for this job.' },
        null,
        2
      ),
      modifiedAt: generatedAt,
    },
    {
      name: 'contract.json',
      data: JSON.stringify(
        bundle.contract ?? { note: 'No contract recorded for this job.' },
        null,
        2
      ),
      modifiedAt: generatedAt,
    },
    { name: 'serials.csv', data: serialsCsv, modifiedAt: generatedAt },
    {
      name: 'serials.json',
      data: JSON.stringify(bundle.equipment, null, 2),
      modifiedAt: generatedAt,
    },
    { name: 'checklist.json', data: JSON.stringify(checklist, null, 2), modifiedAt: generatedAt },
    {
      name: 'handover.json',
      data: JSON.stringify(
        {
          ...handover,
          warrantyYears: bundle.handover?.warranty_years ?? null,
          monitoringPlatform: bundle.handover?.monitoring_platform || null,
          serviceContact: bundle.handover?.service_contact || null,
          nextServiceDue: bundle.handover?.next_service_due ?? null,
          manuals: bundle.handover?.manuals_list_json ?? [],
        },
        null,
        2
      ),
      modifiedAt: generatedAt,
    },
    ...photoEntries,
  ];
  if (preLodgement) {
    entries.push({
      name: 'pre-lodgement-checks.json',
      data: JSON.stringify(preLodgement, null, 2),
      modifiedAt: generatedAt,
    });
  }
  manifest.files = ['manifest.json', ...entries.map((e) => sanitizeZipName(e.name))];
  entries.unshift({
    name: 'manifest.json',
    data: JSON.stringify(manifest, null, 2),
    modifiedAt: generatedAt,
  });

  return { zip: createStoredZip(entries), manifest };
}

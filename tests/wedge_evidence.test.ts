import { describe, expect, it } from 'vitest';
import { parseJpegExif } from '../src/shared/exif.ts';
import {
  evaluateEvidenceReadiness,
  photoEvidenceStatus,
  resolvePhotoUploadEvidence,
} from '../src/shared/evidence.ts';
import { buildEvidencePack, crc32, createStoredZip } from '../server/evidencePack.ts';
import type { EvidencePhoto, JobBundle } from '../src/shared/types.ts';

// --- Synthetic JPEG+EXIF builder (both TIFF byte orders) --------------------
interface TestEntry {
  tag: number;
  type: number;
  count: number;
  value: Uint8Array;
}

function buildJpegExif(opts: {
  littleEndian: boolean;
  dateTimeOriginal?: string;
  utcOffset?: string;
  latRef?: string;
  lat?: Array<[number, number]>;
  lngRef?: string;
  lng?: Array<[number, number]>;
}): Uint8Array {
  const le = opts.littleEndian;
  const ascii = (text: string): TestEntry['value'] =>
    new Uint8Array([...text.split('').map((c) => c.charCodeAt(0)), 0]);
  const rationals = (parts: Array<[number, number]>): Uint8Array => {
    const buf = new Uint8Array(parts.length * 8);
    const view = new DataView(buf.buffer);
    parts.forEach(([num, den], i) => {
      view.setUint32(i * 8, num, le);
      view.setUint32(i * 8 + 4, den, le);
    });
    return buf;
  };
  const longPlaceholder = new Uint8Array(4);

  const exifEntries: TestEntry[] = [];
  if (opts.dateTimeOriginal) {
    const value = ascii(opts.dateTimeOriginal);
    exifEntries.push({ tag: 0x9003, type: 2, count: value.length, value });
  }
  if (opts.utcOffset) {
    const value = ascii(opts.utcOffset);
    exifEntries.push({ tag: 0x9011, type: 2, count: value.length, value });
  }
  const gpsEntries: TestEntry[] = [];
  if (opts.latRef && opts.lat) {
    const ref = ascii(opts.latRef);
    gpsEntries.push({ tag: 1, type: 2, count: ref.length, value: ref });
    gpsEntries.push({ tag: 2, type: 5, count: 3, value: rationals(opts.lat) });
  }
  if (opts.lngRef && opts.lng) {
    const ref = ascii(opts.lngRef);
    gpsEntries.push({ tag: 3, type: 2, count: ref.length, value: ref });
    gpsEntries.push({ tag: 4, type: 5, count: 3, value: rationals(opts.lng) });
  }
  const ifd0Entries: TestEntry[] = [
    { tag: 0x8769, type: 4, count: 1, value: longPlaceholder },
    { tag: 0x8825, type: 4, count: 1, value: new Uint8Array(4) },
  ];

  const ifdSize = (entries: TestEntry[]) => 2 + entries.length * 12 + 4;
  const ifd0Offset = 8;
  const exifOffset = ifd0Offset + ifdSize(ifd0Entries);
  const gpsOffset = exifOffset + ifdSize(exifEntries);
  let dataOffset = gpsOffset + ifdSize(gpsEntries);

  const external: Array<{ offset: number; value: Uint8Array }> = [];
  const allocate = (entries: TestEntry[]) => {
    for (const entry of entries) {
      if (entry.value.length > 4) {
        external.push({ offset: dataOffset, value: entry.value });
        (entry as TestEntry & { dataOffset?: number }).dataOffset = dataOffset;
        dataOffset += entry.value.length;
        if (dataOffset % 2) dataOffset += 1;
      }
    }
  };
  allocate(exifEntries);
  allocate(gpsEntries);

  const tiff = new Uint8Array(dataOffset);
  const view = new DataView(tiff.buffer);
  tiff[0] = le ? 0x49 : 0x4d;
  tiff[1] = le ? 0x49 : 0x4d;
  view.setUint16(2, 42, le);
  view.setUint32(4, ifd0Offset, le);

  const writeIfd = (offset: number, entries: TestEntry[]) => {
    view.setUint16(offset, entries.length, le);
    entries.forEach((entry, i) => {
      const at = offset + 2 + i * 12;
      view.setUint16(at, entry.tag, le);
      view.setUint16(at + 2, entry.type, le);
      view.setUint32(at + 4, entry.count, le);
      if (entry.value.length <= 4) {
        tiff.set(entry.value, at + 8);
      } else {
        view.setUint32(at + 8, (entry as TestEntry & { dataOffset?: number }).dataOffset!, le);
      }
    });
    view.setUint32(offset + 2 + entries.length * 12, 0, le);
  };
  // Patch IFD pointers into IFD0 inline values.
  const exifPointer = new Uint8Array(4);
  new DataView(exifPointer.buffer).setUint32(0, exifOffset, le);
  ifd0Entries[0].value = exifPointer;
  const gpsPointer = new Uint8Array(4);
  new DataView(gpsPointer.buffer).setUint32(0, gpsOffset, le);
  ifd0Entries[1].value = gpsPointer;

  writeIfd(ifd0Offset, ifd0Entries);
  writeIfd(exifOffset, exifEntries);
  writeIfd(gpsOffset, gpsEntries);
  for (const blob of external) tiff.set(blob.value, blob.offset);

  const app1Length = 2 + 6 + tiff.length;
  const jpeg = new Uint8Array(2 + 2 + app1Length + 2);
  jpeg.set([0xff, 0xd8, 0xff, 0xe1, (app1Length >> 8) & 0xff, app1Length & 0xff], 0);
  jpeg.set([0x45, 0x78, 0x69, 0x66, 0x00, 0x00], 6); // Exif\0\0
  jpeg.set(tiff, 12);
  jpeg.set([0xff, 0xd9], jpeg.length - 2);
  return jpeg;
}

// Sydney: 33°52'7.68"S 151°12'33.48"E  ≈ -33.8688, 151.2093
const SYDNEY = {
  dateTimeOriginal: '2026:12:06 10:15:30',
  utcOffset: '+11:00',
  latRef: 'S',
  lat: [[33, 1], [52, 1], [768, 100]] as Array<[number, number]>,
  lngRef: 'E',
  lng: [[151, 1], [12, 1], [3348, 100]] as Array<[number, number]>,
};

describe('parseJpegExif', () => {
  it.each([true, false])('reads timestamp + GPS (littleEndian=%s)', (littleEndian) => {
    const result = parseJpegExif(buildJpegExif({ littleEndian, ...SYDNEY }));
    expect(result.isJpeg).toBe(true);
    expect(result.hasExif).toBe(true);
    expect(result.dateTimeOriginalRaw).toBe('2026:12:06 10:15:30');
    expect(result.dateTimeOriginalIso).toBe('2026-12-06T10:15:30+11:00');
    expect(result.gps?.lat).toBeCloseTo(-33.8688, 4);
    expect(result.gps?.lng).toBeCloseTo(151.2093, 4);
    expect(result.warnings).toEqual([]);
  });

  it('applies N/W hemisphere refs and leaves offset-less time naive', () => {
    const result = parseJpegExif(
      buildJpegExif({
        littleEndian: true,
        dateTimeOriginal: '2026:01:02 03:04:05',
        latRef: 'N',
        lat: [[40, 1], [30, 1], [0, 1]],
        lngRef: 'W',
        lng: [[73, 1], [0, 1], [0, 1]],
      })
    );
    expect(result.dateTimeOriginalIso).toBe('2026-01-02T03:04:05');
    expect(result.utcOffset).toBeNull();
    expect(result.gps).toEqual({ lat: 40.5, lng: -73 });
  });

  it('accepts ArrayBuffer input', () => {
    const bytes = buildJpegExif({ littleEndian: false, ...SYDNEY });
    const copy = new Uint8Array(bytes);
    expect(parseJpegExif(copy.buffer).gps?.lat).toBeCloseTo(-33.8688, 4);
  });

  it('warns (does not throw) when EXIF is absent or the file is not JPEG', () => {
    const plainJpeg = parseJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    expect(plainJpeg).toMatchObject({ isJpeg: true, hasExif: false, gps: null });
    expect(plainJpeg.warnings.length).toBeGreaterThan(0);

    const png = parseJpegExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    expect(png).toMatchObject({ isJpeg: false, hasExif: false, gps: null });

    expect(parseJpegExif(new Uint8Array(0)).hasExif).toBe(false);
  });

  it('survives truncated / corrupt EXIF without throwing', () => {
    const full = buildJpegExif({ littleEndian: true, ...SYDNEY });
    for (const cut of [6, 12, 20, 40, full.length - 3]) {
      expect(() => parseJpegExif(full.slice(0, cut))).not.toThrow();
    }
    const corrupt = new Uint8Array(full);
    corrupt[14] = 0x00; // break TIFF magic
    corrupt[15] = 0x00;
    expect(parseJpegExif(corrupt).hasExif).toBe(false);
  });

  it('rejects impossible EXIF dates and zero GPS', () => {
    const badDate = parseJpegExif(
      buildJpegExif({ littleEndian: true, dateTimeOriginal: '2026:02:31 10:00:00' })
    );
    expect(badDate.dateTimeOriginalIso).toBeNull();

    const zeroGps = parseJpegExif(
      buildJpegExif({
        littleEndian: true,
        latRef: 'N',
        lat: [[0, 1], [0, 1], [0, 1]],
        lngRef: 'E',
        lng: [[0, 1], [0, 1], [0, 1]],
      })
    );
    expect(zeroGps.gps).toBeNull();
  });
});

describe('resolvePhotoUploadEvidence', () => {
  const noClient = { gpsLat: null, gpsLng: null, hasGps: false };

  it('prefers EXIF over client claims', () => {
    const exif = parseJpegExif(buildJpegExif({ littleEndian: true, ...SYDNEY }));
    const resolved = resolvePhotoUploadEvidence({
      exif,
      clientGps: { gpsLat: -27.4, gpsLng: 153.0, hasGps: true },
      clientTakenAt: '2020-01-01T00:00:00.000Z',
    });
    expect(resolved.gpsSource).toBe('exif');
    expect(resolved.gpsLat).toBeCloseTo(-33.8688, 4);
    expect(resolved.timestampSource).toBe('exif');
    expect(resolved.takenAt).toBe('2026-12-06T10:15:30+11:00');
    expect(resolved.hasGps).toBe(true);
    expect(resolved.hasTimestamp).toBe(true);
  });

  it('falls back to client claim with a warning when EXIF is missing', () => {
    const exif = parseJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const resolved = resolvePhotoUploadEvidence({
      exif,
      clientGps: { gpsLat: -33.8688, gpsLng: 151.2093, hasGps: true },
      clientTakenAt: '2026-12-06T00:15:30.000Z',
    });
    expect(resolved.gpsSource).toBe('client');
    expect(resolved.timestampSource).toBe('client');
    expect(resolved.warnings.join(' ')).toMatch(/device claim/);
  });

  it('never invents a timestamp: none supplied means hasTimestamp=false', () => {
    const exif = parseJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    const resolved = resolvePhotoUploadEvidence({ exif, clientGps: noClient, clientTakenAt: undefined });
    expect(resolved.takenAt).toBeNull();
    expect(resolved.hasTimestamp).toBe(false);
    expect(resolved.hasGps).toBe(false);
  });

  it('rejects garbage / far-future client taken_at', () => {
    const exif = parseJpegExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
    expect(
      resolvePhotoUploadEvidence({ exif, clientGps: noClient, clientTakenAt: 'not-a-date' }).takenAt
    ).toBeNull();
    expect(
      resolvePhotoUploadEvidence({ exif, clientGps: noClient, clientTakenAt: '2999-01-01T00:00:00Z' }).takenAt
    ).toBeNull();
  });
});

// --- Evidence readiness ------------------------------------------------------
function photo(partial: Partial<EvidencePhoto>): EvidencePhoto {
  return {
    id: 'p1',
    company_id: 'c1',
    job_id: 'j1',
    category: 'ROOF',
    storage_path: 'c1/j1/ROOF_1.jpg',
    gps_lat: -33.8688,
    gps_lng: 151.2093,
    taken_at: '2026-12-06T10:15:30+11:00',
    uploaded_by: null,
    has_gps: true,
    has_timestamp: true,
    created_at: '2026-12-06T00:00:00Z',
    ...partial,
  };
}

const ALL_CATEGORIES = ['INSTALLER_SETUP','INSTALLER_MID','INSTALLER_COMMISSIONING','COMPLETION','SERIAL_LABEL','LABELLING_METER_BOX','LABELLING_SWITCHBOARD','LABELLING_BATTERY'] as const;

describe('evaluateEvidenceReadiness', () => {
  const design = { panel_qty: 2, inverter_qty: 1, battery_qty: 0 };
  const equipment = [{ type: 'PANEL' }, { type: 'PANEL' }, { type: 'INVERTER' }];
  const install = {
    commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
    installer_signature_name: 'Installer',
    installer_signed_at: '2026-12-06T01:00:00Z',
  };

  it('passes clean evidence, warning only on serial-photo count', () => {
    const readiness = evaluateEvidenceReadiness({
      photos: ALL_CATEGORIES.map((category, i) => photo({ id: `p${i}`, category })),
      equipment,
      design,
      install,
    });
    expect(readiness.blockers).toEqual([]);
    expect(readiness.serialCoverage).toContainEqual({ type: 'PANEL', captured: 2, expected: 2, ok: true });
    expect(readiness.serialLabelPhotos).toBe(1);
    expect(readiness.warnings.join(' ')).toMatch(/SERIAL_LABEL/);
  });

  it('lists missing categories, serial shortfall and checklist gaps as blockers', () => {
    const readiness = evaluateEvidenceReadiness({
      photos: [photo({ category: 'INSTALLER_SETUP', has_gps: false, gps_lat: null, gps_lng: null, has_timestamp: false, taken_at: null })],
      equipment: [{ type: 'PANEL' }],
      design,
      install: { commissioning_checklist_json: { isolators: true }, installer_signature_name: '', installer_signed_at: null },
    });
    expect(readiness.missingCategories).toContain('SERIAL_LABEL');
    expect(readiness.blockers.join('\n')).toMatch(/Missing mandatory CER install photo: INSTALLER_MID/);
    expect(readiness.blockers.join('\n')).toMatch(/PANEL serials incomplete: 1\/2/);
    expect(readiness.blockers.join('\n')).toMatch(/INVERTER serials incomplete: 0\/1/);
    expect(readiness.blockers.join('\n')).toMatch(/no SERIAL_LABEL photo/);
    expect(readiness.blockers.join('\n')).toMatch(/Commissioning checklist incomplete/);
    expect(readiness.blockers.join('\n')).toMatch(/sign-off/);
    // CER: GPS/timestamp gaps block readiness.
    expect(readiness.blockers.join('\n')).toMatch(/INSTALLER_SETUP: GPS geotag missing/);
    expect(readiness.blockers.join('\n')).toMatch(/INSTALLER_SETUP: capture timestamp missing/);
  });

  it('photoEvidenceStatus requires both flag and value', () => {
    expect(photoEvidenceStatus(photo({ has_gps: true, gps_lat: null })).hasGeotag).toBe(false);
    expect(photoEvidenceStatus(photo({ has_timestamp: true, taken_at: null })).hasTimestamp).toBe(false);
    expect(photoEvidenceStatus(photo({}))).toMatchObject({ hasGeotag: true, hasTimestamp: true });
  });
});

// --- ZIP + pack ---------------------------------------------------------------
function readStoredZip(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + 30 <= zip.length && zip.readUInt32LE(offset) === 0x04034b50) {
    const method = zip.readUInt16LE(offset + 8);
    const crc = zip.readUInt32LE(offset + 14);
    const size = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const extraLength = zip.readUInt16LE(offset + 28);
    const name = zip.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const dataStart = offset + 30 + nameLength + extraLength;
    const data = zip.subarray(dataStart, dataStart + size);
    expect(method).toBe(0);
    expect(crc32(data)).toBe(crc);
    entries.set(name, Buffer.from(data));
    offset = dataStart + size;
  }
  // Central directory + EOCD follow the local entries.
  expect(zip.readUInt32LE(offset)).toBe(0x02014b50);
  const eocd = zip.length - 22;
  expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
  expect(zip.readUInt16LE(eocd + 10)).toBe(entries.size);
  return entries;
}

describe('createStoredZip', () => {
  it('crc32 matches the standard check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('round-trips stored entries and sanitizes traversal names', () => {
    const zip = createStoredZip([
      { name: 'a.txt', data: 'hello' },
      { name: '../evil/b.bin', data: new Uint8Array([1, 2, 3, 255]) },
    ]);
    const entries = readStoredZip(zip);
    expect(entries.get('a.txt')?.toString()).toBe('hello');
    expect([...entries.get('evil/b.bin')!]).toEqual([1, 2, 3, 255]);
    expect([...entries.keys()].some((k) => k.includes('..'))).toBe(false);
  });
});

describe('buildEvidencePack', () => {
  it('bundles summary/quote/contract/serials/checklist/handover/photos + honest manifest', () => {
    const photos = [
      photo({ id: 'p1', category: 'ROOF' }),
      photo({ id: 'p2', category: 'SERIAL_LABEL', storage_path: 'c1/j1/SERIAL_LABEL_2.jpg', has_gps: false, gps_lat: null, gps_lng: null }),
    ];
    const bundle = {
      job: { job_number: 'SO-1001', status: 'EVIDENCE_REVIEW', site_address: '1 Test St', suburb: 'Sydney', state: 'NSW', postcode: '2000', scheduled_date: '2026-12-06' },
      customer: { first_name: 'Test', last_name: 'Customer' },
      design: { system_kw: 6.6, panel_model: 'Panel X', panel_qty: 2, inverter_model: 'Inv Y', inverter_qty: 1, battery_model: '', battery_kwh: 0, battery_qty: 0, designer_accreditation_no: 'SAA-D1' },
      quotes: [{ status: 'ACCEPTED', stc_count: 45 }],
      contract: { signed_at: '2026-12-01T00:00:00Z', signer_name: 'Test Customer' },
      install: {
        installer_accreditation_no: 'SAA-I1',
        commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
        commissioning_notes: 'ok',
        installer_signature_name: 'Installer',
        installer_signed_at: '2026-12-06T01:00:00Z',
        is_complete: true,
      },
      equipment: [
        { type: 'PANEL', brand: 'B', model: 'M', serial_number: 'SN,1', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
        { type: 'PANEL', brand: 'B', model: 'M', serial_number: 'SN2', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
        { type: 'INVERTER', brand: 'B', model: 'M', serial_number: 'INV1', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
      ],
      photos,
      stcClaim: { claim_type: 'SOLAR', stc_count: 45, claim_status: 'NOT_READY', rec_registry_ref: '' },
      handover: { generated_at: null, sent_at: null, warranty_years: 10, monitoring_platform: '', service_contact: '', next_service_due: null, manuals_list_json: [] },
    } as unknown as JobBundle;

    const photoBytes = buildJpegExif({ littleEndian: true, ...SYDNEY });
    const { zip, manifest } = buildEvidencePack({
      bundle,
      companyName: 'Test Solar Co',
      validation: [{ key: 'forced_photos', label: 'Photos', status: 'FAIL', detail: 'missing' }],
      photoFiles: [
        { photo: photos[0], data: photoBytes },
        { photo: photos[1], data: null, error: 'Object not found' },
      ],
      generatedAt: new Date('2026-12-06T02:00:00Z'),
    });

    const entries = readStoredZip(zip);
    for (const name of ['manifest.json', 'job-summary.json', 'quote.json', 'contract.json', 'serials.csv', 'serials.json', 'checklist.json', 'handover.json']) {
      expect(entries.has(name), name).toBe(true);
    }
    // Original photo bytes preserved byte-for-byte.
    expect(entries.get('photos/01-ROOF-p1.jpg')).toEqual(Buffer.from(photoBytes));
    expect([...entries.keys()].some((k) => k.includes('SERIAL_LABEL'))).toBe(false);

    const manifestJson = JSON.parse(entries.get('manifest.json')!.toString());
    expect(manifestJson.jobNumber).toBe('SO-1001');
    expect(manifestJson.handover.status).toBe('not_generated');
    expect(manifestJson.photos[0]).toMatchObject({ included: true, hasGps: true, hasTimestamp: true });
    expect(manifestJson.photos[0].sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(manifestJson.photos[1]).toMatchObject({ included: false, downloadError: 'Object not found', hasGps: false });
    expect(manifestJson.notes.join(' ')).toMatch(/could NOT be downloaded/);
    expect(manifest.blockers.join('\n')).toMatch(/Missing mandatory CER install photo/);
    expect(entries.get('serials.csv')!.toString()).toContain('"SN,1"');
    expect(JSON.parse(entries.get('handover.json')!.toString()).status).toBe('not_generated');
  });
});

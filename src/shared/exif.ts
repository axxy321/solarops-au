/**
 * Minimal, dependency-free JPEG EXIF parser (client + server safe).
 *
 * Extracts only what evidence integrity needs: capture timestamp
 * (DateTimeOriginal, falling back to CreateDate / IFD0 DateTime) and GPS
 * coordinates (with hemisphere refs). Everything is bounds-checked and the
 * parser never throws: absent or malformed EXIF yields nulls plus warnings,
 * so callers can warn without blocking an upload.
 */

export interface ExifGps {
  lat: number;
  lng: number;
}

export interface JpegExifResult {
  /** True when the bytes start with the JPEG SOI marker. */
  isJpeg: boolean;
  /** True when an EXIF APP1 segment with a readable TIFF header was found. */
  hasExif: boolean;
  /** Raw EXIF capture time as written by the camera, e.g. "2026:12:06 10:15:30". */
  dateTimeOriginalRaw: string | null;
  /**
   * ISO-8601 capture time. Carries the EXIF UTC offset when the camera wrote
   * one (OffsetTimeOriginal); otherwise it is a naive local time with no
   * suffix — EXIF timestamps have no timezone of their own, so none is invented.
   */
  dateTimeOriginalIso: string | null;
  /** EXIF UTC offset such as "+11:00", when present. */
  utcOffset: string | null;
  gps: ExifGps | null;
  warnings: string[];
}

const TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

interface IfdEntry {
  type: number;
  count: number;
  /** Offset (relative to TIFF start) of the value bytes. */
  valueOffset: number;
}

class TiffReader {
  readonly view: DataView;
  readonly bytes: Uint8Array;
  readonly base: number; // offset of TIFF header within bytes
  readonly littleEndian: boolean;
  readonly length: number; // bytes available from base

  constructor(bytes: Uint8Array, base: number, length: number, littleEndian: boolean) {
    this.bytes = bytes;
    this.base = base;
    this.length = length;
    this.littleEndian = littleEndian;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  inRange(offset: number, size: number): boolean {
    return offset >= 0 && size >= 0 && offset + size <= this.length;
  }

  u16(offset: number): number | null {
    if (!this.inRange(offset, 2)) return null;
    return this.view.getUint16(this.base + offset, this.littleEndian);
  }

  u32(offset: number): number | null {
    if (!this.inRange(offset, 4)) return null;
    return this.view.getUint32(this.base + offset, this.littleEndian);
  }

  i32(offset: number): number | null {
    if (!this.inRange(offset, 4)) return null;
    return this.view.getInt32(this.base + offset, this.littleEndian);
  }

  readIfd(offset: number): Map<number, IfdEntry> {
    const entries = new Map<number, IfdEntry>();
    const count = this.u16(offset);
    if (count === null || count > 512) return entries;
    for (let i = 0; i < count; i++) {
      const entryOffset = offset + 2 + i * 12;
      const tag = this.u16(entryOffset);
      const type = this.u16(entryOffset + 2);
      const valueCount = this.u32(entryOffset + 4);
      if (tag === null || type === null || valueCount === null) break;
      const typeSize = TYPE_SIZES[type];
      if (!typeSize) continue;
      const totalSize = typeSize * valueCount;
      // Values of 4 bytes or fewer are stored inline in the entry itself.
      const valueOffset =
        totalSize <= 4 ? entryOffset + 8 : this.u32(entryOffset + 8);
      if (valueOffset === null || !this.inRange(valueOffset, totalSize)) continue;
      entries.set(tag, { type, count: valueCount, valueOffset });
    }
    return entries;
  }

  ascii(entry: IfdEntry | undefined): string | null {
    if (!entry || entry.type !== 2) return null;
    let out = '';
    for (let i = 0; i < entry.count; i++) {
      const code = this.bytes[this.base + entry.valueOffset + i];
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    const trimmed = out.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  /** First numeric value of a SHORT/LONG entry (used for IFD pointers). */
  pointer(entry: IfdEntry | undefined): number | null {
    if (!entry) return null;
    if (entry.type === 3) return this.u16(entry.valueOffset);
    if (entry.type === 4) return this.u32(entry.valueOffset);
    return null;
  }

  rationals(entry: IfdEntry | undefined): number[] | null {
    if (!entry || (entry.type !== 5 && entry.type !== 10)) return null;
    const values: number[] = [];
    for (let i = 0; i < entry.count; i++) {
      const at = entry.valueOffset + i * 8;
      const numerator = entry.type === 5 ? this.u32(at) : this.i32(at);
      const denominator = entry.type === 5 ? this.u32(at + 4) : this.i32(at + 4);
      if (numerator === null || denominator === null || denominator === 0) return null;
      values.push(numerator / denominator);
    }
    return values;
  }
}

function parseExifDateTime(raw: string | null, utcOffset: string | null): string | null {
  if (!raw) return null;
  const match = /^(\d{4}):(\d{2}):(\d{2})[ ](\d{2}):(\d{2}):(\d{2})/.exec(raw);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  if (
    year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31 ||
    hour > 23 || minute > 59 || second > 60
  ) {
    return null;
  }
  // Reject impossible dates such as 2026:02:31 instead of rolling them over.
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  const naive = `${y}-${mo}-${d}T${h}:${mi}:${s}`;
  return utcOffset ? `${naive}${utcOffset}` : naive;
}

function parseUtcOffset(raw: string | null): string | null {
  if (!raw) return null;
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const hours = Number(match[2]);
  const minutes = Number(match[3]);
  if (hours > 14 || minutes > 59) return null;
  return `${match[1]}${match[2]}:${match[3]}`;
}

function dmsToDecimal(parts: number[] | null, ref: string | null, positiveRef: string, negativeRef: string): number | null {
  if (!parts || parts.length < 3 || !ref) return null;
  const [degrees, minutes, seconds] = parts;
  if (![degrees, minutes, seconds].every((v) => Number.isFinite(v) && v >= 0)) return null;
  if (minutes >= 60 || seconds >= 60) return null;
  const decimal = degrees + minutes / 60 + seconds / 3600;
  const hemisphere = ref.trim().toUpperCase();
  if (hemisphere === positiveRef) return decimal;
  if (hemisphere === negativeRef) return -decimal;
  return null;
}

function emptyResult(isJpeg: boolean, warnings: string[]): JpegExifResult {
  return {
    isJpeg,
    hasExif: false,
    dateTimeOriginalRaw: null,
    dateTimeOriginalIso: null,
    utcOffset: null,
    gps: null,
    warnings,
  };
}

export function parseJpegExif(input: ArrayBuffer | Uint8Array): JpegExifResult {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return emptyResult(false, ['Not a JPEG file; EXIF metadata cannot be read.']);
  }

  // Walk JPEG segments looking for APP1 "Exif\0\0".
  let offset = 2;
  let tiffBase = -1;
  let tiffLength = 0;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) break; // start of scan / end of image
    const segmentLength = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (segmentLength < 2 || offset + 2 + segmentLength > bytes.length) break;
    if (
      marker === 0xe1 &&
      segmentLength >= 8 &&
      bytes[offset + 4] === 0x45 && // E
      bytes[offset + 5] === 0x78 && // x
      bytes[offset + 6] === 0x69 && // i
      bytes[offset + 7] === 0x66 && // f
      bytes[offset + 8] === 0x00 &&
      bytes[offset + 9] === 0x00
    ) {
      tiffBase = offset + 10;
      tiffLength = segmentLength - 8;
      break;
    }
    offset += 2 + segmentLength;
  }

  if (tiffBase < 0 || tiffLength < 8) {
    return emptyResult(true, ['No EXIF metadata in this photo (timestamp/geotag not embedded).']);
  }

  const byteOrder = String.fromCharCode(bytes[tiffBase], bytes[tiffBase + 1]);
  const littleEndian = byteOrder === 'II';
  if (!littleEndian && byteOrder !== 'MM') {
    return emptyResult(true, ['EXIF block is malformed (unknown TIFF byte order).']);
  }
  const tiff = new TiffReader(bytes, tiffBase, tiffLength, littleEndian);
  if (tiff.u16(2) !== 42) {
    return emptyResult(true, ['EXIF block is malformed (bad TIFF magic).']);
  }
  const ifd0Offset = tiff.u32(4);
  if (ifd0Offset === null) {
    return emptyResult(true, ['EXIF block is malformed (missing IFD0).']);
  }

  const warnings: string[] = [];
  const ifd0 = tiff.readIfd(ifd0Offset);

  const exifIfdOffset = tiff.pointer(ifd0.get(0x8769));
  const exifIfd = exifIfdOffset !== null ? tiff.readIfd(exifIfdOffset) : new Map<number, IfdEntry>();
  const gpsIfdOffset = tiff.pointer(ifd0.get(0x8825));
  const gpsIfd = gpsIfdOffset !== null ? tiff.readIfd(gpsIfdOffset) : new Map<number, IfdEntry>();

  const utcOffset = parseUtcOffset(
    tiff.ascii(exifIfd.get(0x9011)) ?? tiff.ascii(exifIfd.get(0x9010))
  );
  const rawDateTime =
    tiff.ascii(exifIfd.get(0x9003)) ?? // DateTimeOriginal
    tiff.ascii(exifIfd.get(0x9004)) ?? // CreateDate
    tiff.ascii(ifd0.get(0x0132)); // DateTime
  const dateTimeOriginalIso = parseExifDateTime(rawDateTime, utcOffset);
  if (!dateTimeOriginalIso) {
    warnings.push('EXIF capture timestamp missing or unreadable.');
  }

  const lat = dmsToDecimal(tiff.rationals(gpsIfd.get(2)), tiff.ascii(gpsIfd.get(1)), 'N', 'S');
  const lng = dmsToDecimal(tiff.rationals(gpsIfd.get(4)), tiff.ascii(gpsIfd.get(3)), 'E', 'W');
  let gps: ExifGps | null = null;
  if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)) {
    gps = { lat, lng };
  } else {
    warnings.push('EXIF GPS geotag missing or unreadable.');
  }

  return {
    isJpeg: true,
    hasExif: true,
    dateTimeOriginalRaw: dateTimeOriginalIso ? rawDateTime : null,
    dateTimeOriginalIso,
    utcOffset,
    gps,
    warnings,
  };
}

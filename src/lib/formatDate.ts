/** Australian date display (dd/mm/yyyy). Date-only values are parsed as
 * local calendar dates so they never shift a day across timezones. */
export function formatDateAU(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleDateString('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatDateTimeAU(value: string | null | undefined, fallback = '—'): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString('en-AU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** ISO yyyy-mm-dd -> dd/mm/yyyy for text inputs ('' when empty/invalid). */
export function isoToAuDateInput(value: string | null | undefined): string {
  if (!value) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return '';
  return auDateInputToIso(`${m[3]}/${m[2]}/${m[1]}`) ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/**
 * Parse a user-typed dd/mm/yyyy date to ISO yyyy-mm-dd.
 * Returns null for incomplete or impossible dates (e.g. 31/02/2026).
 * Also accepts pasted ISO yyyy-mm-dd.
 */
export function auDateInputToIso(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const au = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  const [y, mo, d] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : au
      ? [Number(au[3]), Number(au[2]), Number(au[1])]
      : [NaN, NaN, NaN];
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Auto-insert slashes while typing: 06012026 -> 06/01/2026. */
export function maskAuDateInput(text: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(text.trim())) return isoToAuDateInput(text.trim());
  const digits = text.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** Local datetime value yyyy-mm-ddThh:mm -> dd/mm/yyyy hh:mm. */
export function isoToAuDateTimeInput(value: string | null | undefined): string {
  if (!value) return '';
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!m) return '';
  const d = isoToAuDateInput(m[1]);
  return d ? `${d} ${m[2]}:${m[3]}` : '';
}

/** Parse dd/mm/yyyy hh:mm (24-hour) to local yyyy-mm-ddThh:mm, or null. */
export function auDateTimeInputToIso(text: string): string | null {
  const m = /^(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const date = auDateInputToIso(m[1]);
  const hh = Number(m[2]);
  const mm = Number(m[3]);
  if (!date || hh > 23 || mm > 59) return null;
  return `${date}T${String(hh).padStart(2, '0')}:${m[3]}`;
}

export function maskAuDateTimeInput(text: string): string {
  const digits = text.replace(/\D/g, '').slice(0, 12);
  const date = maskAuDateInput(digits.slice(0, 8));
  if (digits.length <= 8) return date;
  const time = digits.slice(8);
  return `${date} ${time.length <= 2 ? time : `${time.slice(0, 2)}:${time.slice(2)}`}`;
}

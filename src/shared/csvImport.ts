import { createJobSchema, customerSchema } from './validators.ts';

/**
 * CSV import for customers and jobs (wedge part C).
 *
 * One shared implementation used by the browser preview AND the server
 * commit (server/csvImport.ts re-parses the uploaded text; it never
 * trusts rows the client claims are valid). Validation reuses the same
 * Zod schemas as the single-record create endpoints, so an imported row
 * can never be weaker than a hand-typed one.
 *
 * Duplicate policy (honest, no silent merging):
 *  - Customers: duplicate = same email (case-insensitive) already in the
 *    file, or already an active customer of the company. Skipped and
 *    reported per row; the existing record is never overwritten.
 *  - Jobs: duplicate = same customer + same site address + same
 *    postcode already in the file, or already a non-archived job of the
 *    company. Skipped and reported per row.
 * Rows that fail validation are reported per row and not imported.
 * Nothing here invents placeholder/example data: templates are
 * header-only.
 */

export const MAX_IMPORT_ROWS = 500;
export const MAX_CSV_CHARS = 1_000_000;

export const CUSTOMER_CSV_HEADERS = [
  'first_name',
  'last_name',
  'email',
  'phone',
  'address',
  'suburb',
  'state',
  'postcode',
  'property_type',
  'notes',
] as const;

export const JOB_CSV_HEADERS = [
  'customer_email',
  'customer_id',
  'site_address',
  'suburb',
  'state',
  'postcode',
  'source',
  'dnsps_name',
  'phase_type',
  'existing_system_kw',
  'notes',
] as const;

export type CustomerImportData = ReturnType<typeof customerSchema.parse>;

export interface JobImportData {
  /** Matched against an existing company customer at commit time. */
  customer_email: string;
  /** Alternative to customer_email; must belong to the company. */
  customer_id: string;
  source: string;
  site_address: string;
  suburb: string;
  state: string;
  postcode: string;
  dnsps_name: string;
  phase_type: 'SINGLE' | 'THREE';
  existing_system_kw: number;
  notes: string;
}

export interface CsvRowIssue {
  /** Spreadsheet row number: header is row 1, first data row is row 2. */
  row: number;
  field?: string;
  kind: 'error' | 'duplicate';
  message: string;
}

export interface CsvPreview<T> {
  /** Non-blank data rows in the file. */
  totalRows: number;
  /** Rows that passed validation and are not known duplicates. */
  valid: Array<{ row: number; data: T }>;
  /** Per-row validation errors and duplicates (excluded from `valid`). */
  issues: CsvRowIssue[];
  /** Fatal file-level problems (missing headers, too many rows, ...). */
  headerErrors: string[];
}

/** Result shape returned by POST /api/import/customers|jobs. */
export interface CsvImportResult {
  totalRows: number;
  created: number;
  /** Rows skipped as duplicates (also listed in `issues`). */
  skippedDuplicates: number;
  /** Rows rejected for validation / unknown customer / plan limit. */
  rejected: number;
  issues: CsvRowIssue[];
  /** Ids of created customers (customers import only). */
  createdIds?: string[];
  /** Job numbers of created jobs (jobs import only). */
  createdJobNumbers?: string[];
}

function escapeCsvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function buildCsvTemplate(headers: readonly string[]): string {
  return `${headers.map(escapeCsvCell).join(',')}\n`;
}

/** Header-only template; deliberately contains no example/fake row. */
export function customerCsvTemplate(): string {
  return buildCsvTemplate(CUSTOMER_CSV_HEADERS);
}

/** Header-only template; deliberately contains no example/fake row. */
export function jobCsvTemplate(): string {
  return buildCsvTemplate(JOB_CSV_HEADERS);
}

/**
 * Minimal RFC-4180-style parser: quoted cells, escaped quotes (""),
 * commas/newlines inside quotes, CRLF, and a leading BOM. Throws on an
 * unterminated quoted cell rather than guessing.
 */
export function parseCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let cellStarted = false;

  const endCell = () => {
    row.push(cell);
    cell = '';
    cellStarted = false;
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && !cellStarted) {
      inQuotes = true;
      cellStarted = true;
    } else if (ch === ',') {
      endCell();
    } else if (ch === '\n') {
      endRow();
    } else if (ch === '\r') {
      if (input[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
      cellStarted = true;
    }
  }
  if (inQuotes) throw new Error('CSV has an unterminated quoted cell.');
  if (cellStarted || cell.length > 0 || row.length > 0) endRow();
  return rows;
}

const HEADER_ALIASES: Record<string, string> = {
  firstname: 'first_name',
  given_name: 'first_name',
  lastname: 'last_name',
  surname: 'last_name',
  family_name: 'last_name',
  email_address: 'email',
  customeremail: 'customer_email',
  mobile: 'phone',
  phone_number: 'phone',
  street_address: 'address',
  street: 'address',
  site_street_address: 'site_address',
  propertytype: 'property_type',
  dnsp: 'dnsps_name',
  dnsps: 'dnsps_name',
  dnsp_name: 'dnsps_name',
  network: 'dnsps_name',
  phase: 'phase_type',
  supply_phase: 'phase_type',
  existing_kw: 'existing_system_kw',
  existing_system_size_kw: 'existing_system_kw',
  lead_source: 'source',
  note: 'notes',
};

function normalizeHeader(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return HEADER_ALIASES[key] ?? key;
}

interface ParsedTable {
  records: Array<{ row: number; values: Record<string, string> }>;
  headerErrors: string[];
  totalRows: number;
}

function parseTable(
  text: string,
  requiredHeaders: string[],
  anyOfHeaders: string[][] = []
): ParsedTable {
  if (typeof text !== 'string' || text.trim() === '') {
    return { records: [], totalRows: 0, headerErrors: ['CSV file is empty.'] };
  }
  if (text.length > MAX_CSV_CHARS) {
    return {
      records: [],
      totalRows: 0,
      headerErrors: [`CSV file is too large (max ${MAX_CSV_CHARS} characters). Split it and import in parts.`],
    };
  }
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (err) {
    return { records: [], totalRows: 0, headerErrors: [err instanceof Error ? err.message : 'CSV could not be parsed.'] };
  }
  const [headerRow, ...dataRows] = rows;
  if (!headerRow || headerRow.every((h) => h.trim() === '')) {
    return { records: [], totalRows: 0, headerErrors: ['CSV file has no header row. Download the template and keep its headers.'] };
  }
  const headers = headerRow.map(normalizeHeader);
  const headerErrors: string[] = [];
  const seen = new Set<string>();
  for (const h of headers) {
    if (h && seen.has(h)) headerErrors.push(`Duplicate column header: ${h}.`);
    seen.add(h);
  }
  for (const required of requiredHeaders) {
    if (!headers.includes(required)) headerErrors.push(`Missing required column: ${required}.`);
  }
  for (const group of anyOfHeaders) {
    if (!group.some((h) => headers.includes(h))) {
      headerErrors.push(`Missing required column: one of ${group.join(' or ')}.`);
    }
  }

  const records: ParsedTable['records'] = [];
  dataRows.forEach((cells, idx) => {
    if (cells.every((c) => c.trim() === '')) return; // blank line, not a row
    const values: Record<string, string> = {};
    headers.forEach((h, col) => {
      if (h) values[h] = (cells[col] ?? '').trim();
    });
    records.push({ row: idx + 2, values });
  });

  if (records.length > MAX_IMPORT_ROWS) {
    headerErrors.push(
      `Too many rows: ${records.length} (max ${MAX_IMPORT_ROWS} per import). Split the file and import in parts.`
    );
  }
  if (records.length === 0 && headerErrors.length === 0) {
    headerErrors.push('CSV has headers but no data rows.');
  }
  return { records, totalRows: records.length, headerErrors };
}

function zodIssues(row: number, error: { issues: Array<{ path: PropertyKey[]; message: string }> }): CsvRowIssue[] {
  return error.issues.map((issue) => ({
    row,
    field: issue.path.length ? String(issue.path[0]) : undefined,
    kind: 'error' as const,
    message: issue.message,
  }));
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Duplicate key for a job: customer reference + normalised site address. */
export function jobDuplicateKey(customerRef: string, siteAddress: string, postcode: string): string {
  const addr = siteAddress.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return `${normalizeEmail(customerRef)}|${addr}|${postcode.trim()}`;
}

export function validateCustomerCsv(
  text: string,
  options: { existingEmails?: Iterable<string> } = {}
): CsvPreview<CustomerImportData> {
  const table = parseTable(text, [
    'first_name', 'last_name', 'email', 'phone', 'address', 'suburb', 'state', 'postcode',
  ]);
  const preview: CsvPreview<CustomerImportData> = {
    totalRows: table.totalRows,
    valid: [],
    issues: [],
    headerErrors: table.headerErrors,
  };
  if (table.headerErrors.length > 0) return preview;

  const existing = new Set([...(options.existingEmails ?? [])].map(normalizeEmail));
  const seenInFile = new Map<string, number>();

  for (const { row, values } of table.records) {
    const parsed = customerSchema.safeParse({
      first_name: values.first_name ?? '',
      last_name: values.last_name ?? '',
      email: normalizeEmail(values.email ?? ''),
      phone: values.phone ?? '',
      address: values.address ?? '',
      suburb: values.suburb ?? '',
      state: (values.state ?? '').toUpperCase(),
      // Keep as string so leading-zero postcodes (e.g. 0800) survive.
      postcode: values.postcode ?? '',
      property_type: (values.property_type || 'RESIDENTIAL').toUpperCase(),
      notes: values.notes ?? '',
    });
    if (!parsed.success) {
      preview.issues.push(...zodIssues(row, parsed.error));
      continue;
    }
    const email = normalizeEmail(parsed.data.email);
    if (existing.has(email)) {
      preview.issues.push({
        row, field: 'email', kind: 'duplicate',
        message: `Customer with email ${email} already exists in your company; row skipped (existing record unchanged).`,
      });
      continue;
    }
    const firstRow = seenInFile.get(email);
    if (firstRow !== undefined) {
      preview.issues.push({
        row, field: 'email', kind: 'duplicate',
        message: `Duplicate of row ${firstRow} in this file (same email ${email}); row skipped.`,
      });
      continue;
    }
    seenInFile.set(email, row);
    preview.valid.push({ row, data: { ...parsed.data, email } });
  }
  return preview;
}

function normalizePhase(raw: string): string {
  const v = raw.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (v === '' || v === 'SINGLE' || v === 'SINGLE_PHASE' || v === '1' || v === '1_PHASE') return 'SINGLE';
  if (v === 'THREE' || v === 'THREE_PHASE' || v === '3' || v === '3_PHASE') return 'THREE';
  return v;
}

export function validateJobCsv(
  text: string,
  options: {
    /** When provided, customer_email/customer_id must match one of these. */
    knownCustomerEmails?: Iterable<string>;
    knownCustomerIds?: Iterable<string>;
    /** jobDuplicateKey(...) values for jobs the company already has. */
    existingJobKeys?: Iterable<string>;
  } = {}
): CsvPreview<JobImportData> {
  const table = parseTable(
    text,
    ['site_address', 'suburb', 'state', 'postcode'],
    [['customer_email', 'customer_id']]
  );
  const preview: CsvPreview<JobImportData> = {
    totalRows: table.totalRows,
    valid: [],
    issues: [],
    headerErrors: table.headerErrors,
  };
  if (table.headerErrors.length > 0) return preview;

  const knownEmails = options.knownCustomerEmails
    ? new Set([...options.knownCustomerEmails].map(normalizeEmail))
    : null;
  const knownIds = options.knownCustomerIds ? new Set(options.knownCustomerIds) : null;
  const existingKeys = new Set(options.existingJobKeys ?? []);
  const seenInFile = new Map<string, number>();

  for (const { row, values } of table.records) {
    const customerEmail = normalizeEmail(values.customer_email ?? '');
    const customerId = (values.customer_id ?? '').trim();
    if (!customerEmail && !customerId) {
      preview.issues.push({
        row, field: 'customer_email', kind: 'error',
        message: 'customer_email (or customer_id) is required so the job can be linked to an existing customer.',
      });
      continue;
    }
    if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
      preview.issues.push({ row, field: 'customer_email', kind: 'error', message: 'Valid customer email is required.' });
      continue;
    }

    const kwRaw = (values.existing_system_kw ?? '').trim();
    const kw = kwRaw === '' ? 0 : Number(kwRaw);
    if (!Number.isFinite(kw)) {
      preview.issues.push({
        row, field: 'existing_system_kw', kind: 'error',
        message: `existing_system_kw must be a number (got "${kwRaw}").`,
      });
      continue;
    }

    // Reuse the single-job create schema. When only an email is given the
    // real customer_id is resolved server-side, so validate the rest of
    // the row against a placeholder UUID and strip it back out.
    const parsed = createJobSchema.safeParse({
      customer_id: customerId || '00000000-0000-4000-8000-000000000000',
      source: values.source || 'CSV import',
      site_address: values.site_address ?? '',
      suburb: values.suburb ?? '',
      state: (values.state ?? '').toUpperCase(),
      postcode: values.postcode ?? '',
      dnsps_name: values.dnsps_name ?? '',
      phase_type: normalizePhase(values.phase_type ?? ''),
      existing_system_kw: kw,
      notes: values.notes ?? '',
    });
    if (!parsed.success) {
      preview.issues.push(
        ...zodIssues(row, parsed.error).map((issue) =>
          issue.field === 'customer_id'
            ? { ...issue, message: 'customer_id must be a valid customer ID, or use customer_email instead.' }
            : issue
        )
      );
      continue;
    }

    if (knownEmails || knownIds) {
      const matched =
        (customerEmail && knownEmails?.has(customerEmail)) ||
        (customerId && knownIds?.has(customerId));
      if (!matched) {
        preview.issues.push({
          row, field: 'customer_email', kind: 'error',
          message: `No existing customer in your company matches ${customerEmail || customerId}. Import the customer first, then re-import this job row.`,
        });
        continue;
      }
    }

    const dupKey = jobDuplicateKey(
      customerEmail || customerId,
      parsed.data.site_address,
      parsed.data.postcode
    );
    if (existingKeys.has(dupKey)) {
      preview.issues.push({
        row, field: 'site_address', kind: 'duplicate',
        message: 'A job for this customer at this site address already exists; row skipped.',
      });
      continue;
    }
    const firstRow = seenInFile.get(dupKey);
    if (firstRow !== undefined) {
      preview.issues.push({
        row, field: 'site_address', kind: 'duplicate',
        message: `Duplicate of row ${firstRow} in this file (same customer and site address); row skipped.`,
      });
      continue;
    }
    seenInFile.set(dupKey, row);
    preview.valid.push({
      row,
      data: {
        customer_email: customerEmail,
        customer_id: customerId,
        source: parsed.data.source,
        site_address: parsed.data.site_address,
        suburb: parsed.data.suburb,
        state: parsed.data.state,
        postcode: parsed.data.postcode,
        dnsps_name: parsed.data.dnsps_name,
        phase_type: parsed.data.phase_type,
        existing_system_kw: parsed.data.existing_system_kw,
        notes: parsed.data.notes,
      },
    });
  }
  return preview;
}

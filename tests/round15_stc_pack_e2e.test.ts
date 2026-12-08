/**
 * Round 15: STC evidence pack download, end to end over HTTP.
 *
 * Round 14 proved the pack *builders* (buildEvidencePack /
 * generateStcPackPdf) embed the 26-check panel, but no test ever exercised
 * the actual download endpoints. This file drives the real Express router
 * (createApiRouter) with a mocked Supabase admin client, so the full chain
 * is covered: requireAuth -> requireCompany -> requirePerm('read:all') ->
 * loadAuthorizedJobBundle (tenant guard) -> storage download ->
 * buildEvidencePack -> ZIP bytes on the wire.
 *
 * Honesty contract pinned here:
 * - unauthenticated / bad-token requests are rejected (401) on both
 *   pack.zip and pack.pdf;
 * - a tenant asking for another tenant's job gets 404 (never the pack,
 *   never a confirmation the job exists), with no audit entry and no
 *   storage download for the foreign job;
 * - INSTALLERs (no read:all) get 403 even on their assigned job;
 * - a valid pack is a real stored ZIP whose manifest lists every file,
 *   carries a sha256 per included photo, and records a failed photo
 *   download as included:false + downloadError (never a fake pass);
 * - a missing serial is a manifest/checklist blocker, not a silent gap.
 *
 * No live Supabase, no network, no secrets: all data is fake and local.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { crc32 } from '../server/evidencePack.ts';

const { fakeDb, fakeAdmin, storageDownloads, JOB_A, JOB_B, PHOTO_OK_BYTES } = vi.hoisted(() => {
  const JOB_A = '11111111-1111-4111-8111-111111111111';
  const JOB_B = '33333333-3333-4333-8333-333333333333';
  const ACC_A = '66666666-6666-4666-8666-666666666666';
  // Small fake JPEG: SOI + APP0 + EOI. The pack must preserve these bytes
  // exactly; the content is irrelevant, the byte-identity is the point.
  const PHOTO_OK_BYTES = new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
  ]);

  type Row = Record<string, unknown>;
  const user = (id: string, auth_id: string, company_id: string, role: string) => ({
    id, auth_id, company_id, role,
    full_name: id, email: `${id}@example.test`, is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  });
  const job = (id: string, company_id: string, customer_id: string, jobNumber: string, assigned_installer_id: string | null) => ({
    id, company_id, customer_id, job_number: jobNumber, status: 'INSTALLING',
    site_address: '1 Test Street', suburb: 'Sydney', state: 'NSW', postcode: '2000',
    phase_type: 'SINGLE', dnsps_name: 'Ausgrid',
    assigned_installer_id, assigned_designer_id: null,
    scheduled_date: '2026-12-06', archived_at: null,
    created_at: '2026-03-01T00:00:00Z', created_by: 'u-admin-a',
  });

  const fakeDb: Record<string, Row[]> = {
    users: [
      user('u-admin-a', 'auth-admin-a', 'company-a', 'ADMIN'),
      user('u-viewer-a', 'auth-viewer-a', 'company-a', 'VIEWER'),
      user('u-installer-a', 'auth-installer-a', 'company-a', 'INSTALLER'),
      user('u-admin-b', 'auth-admin-b', 'company-b', 'ADMIN'),
    ],
    companies: [
      { id: 'company-a', name: 'Company A', abn: '51824753556', email: 'a@example.test', phone: '0400000000', stc_price_aud: 38, next_job_seq: 1003, next_invoice_seq: 1001, created_at: '2026-03-01T00:00:00Z' },
      { id: 'company-b', name: 'Company B', abn: '51824753556', email: 'b@example.test', phone: '0400000000', stc_price_aud: 38, next_job_seq: 1003, next_invoice_seq: 1001, created_at: '2026-03-01T00:00:00Z' },
    ],
    customers: [
      { id: 'customer-a', company_id: 'company-a', first_name: 'A', last_name: 'Customer', email: 'a.customer@example.test', phone: '0400000000', address: '1 Test Street', suburb: 'Sydney', state: 'NSW', postcode: '2000', deleted_at: null },
      { id: 'customer-b', company_id: 'company-b', first_name: 'B', last_name: 'Customer', email: 'b.customer@example.test', phone: '0400000000', address: '2 Test Street', suburb: 'Sydney', state: 'NSW', postcode: '2000', deleted_at: null },
    ],
    jobs: [
      job(JOB_A, 'company-a', 'customer-a', 'SO-A1', ACC_A),
      job(JOB_B, 'company-b', 'customer-b', 'SO-B1', null),
    ],
    accreditations: [
      { id: ACC_A, company_id: 'company-a', user_id: 'u-installer-a', full_name: 'Installer A', saa_accreditation_no: 'SAA-A', expiry_date: '2028-01-01', is_active: true },
    ],
    site_surveys: [
      { id: 'survey-a', company_id: 'company-a', job_id: JOB_A, is_complete: true, created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
    ],
    designs: [
      { id: 'design-a', company_id: 'company-a', job_id: JOB_A, system_kw: 6.6, panel_model: 'Panel A', panel_qty: 2, panel_kw_each: 0.44, inverter_model: 'Inv A', inverter_kw: 5, inverter_qty: 1, battery_model: 'Bat A', battery_kwh: 13.5, battery_qty: 1, designer_accreditation_no: 'SAA-D', design_date: '2026-11-25', created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
      { id: 'design-b', company_id: 'company-b', job_id: JOB_B, system_kw: 6.6, panel_model: 'Panel B', panel_qty: 2, panel_kw_each: 0.44, inverter_model: 'Inv B', inverter_kw: 5, inverter_qty: 1, battery_model: '', battery_kwh: 0, battery_qty: 0, designer_accreditation_no: 'SAA-D', design_date: '2026-11-25', created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
    ],
    quotes: [
      { id: 'quote-a', company_id: 'company-a', job_id: JOB_A, version: 1, status: 'ACCEPTED', system_kw: 6.6, panel_cost: 3000, inverter_cost: 2200, battery_cost: 8500, labour_cost: 2500, other_cost: 300, subtotal: 16500, stc_count: 45, stc_price_used: 38, stc_value: 1710, battery_stc_count: 91, battery_stc_value: 3458, total_payable: 11332, valid_until: '2026-12-31', created_at: '2026-03-01T00:00:00Z' },
      { id: 'quote-b', company_id: 'company-b', job_id: JOB_B, version: 1, status: 'ACCEPTED', system_kw: 6.6, stc_count: 45, battery_stc_count: 0, total_payable: 10000, valid_until: '2026-12-31', created_at: '2026-03-01T00:00:00Z' },
    ],
    contracts: [
      { id: 'contract-a', company_id: 'company-a', job_id: JOB_A, quote_id: 'quote-a', signer_name: 'A Customer', signer_email: 'a.customer@example.test', consent_checked: true, signed_at: '2026-03-01T00:00:00Z', deposit_amount: 100, deposit_paid: true, deposit_waived: false, deposit_waived_reason: '', terms_version: 'v1', created_at: '2026-03-01T00:00:00Z' },
    ],
    dnsps_applications: [
      { id: 'dnsp-a', company_id: 'company-a', job_id: JOB_A, dnsps_name: 'Ausgrid', status: 'APPROVED', created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
    ],
    installs: [
      { id: 'install-a', company_id: 'company-a', job_id: JOB_A, install_date: '2026-12-06', installer_id: ACC_A, installer_accreditation_no: 'SAA-A', commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true }, commissioning_notes: 'ok', stc_documents_json: { designer_installer_statement: true, retailer_statement: true, electrical_safety_certificate: true, wa_notice_of_completion: true, assignment_form_or_owner_rights: true }, installer_signature_name: 'Installer A', installer_signed_at: '2026-12-06T01:00:00Z', is_complete: true, created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
    ],
    // Deliberate shortfall: design wants 2 PANEL serials, only 1 recorded.
    // The pack must surface this as a blocker, not hide it.
    equipment_items: [
      { id: 'serial-a-panel', company_id: 'company-a', job_id: JOB_A, type: 'PANEL', brand: 'Panel', model: 'A', serial_number: 'PANEL-A-ONLY', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
      { id: 'serial-a-inverter', company_id: 'company-a', job_id: JOB_A, type: 'INVERTER', brand: 'Inverter', model: 'A', serial_number: 'INV-A', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
      { id: 'serial-b-panel', company_id: 'company-b', job_id: JOB_B, type: 'PANEL', brand: 'Panel', model: 'B', serial_number: 'PANEL-B', quantity: 1, scanned_at: '2026-12-06T00:00:00Z' },
    ],
    evidence_photos: [
      { id: 'photo-a-ok', company_id: 'company-a', job_id: JOB_A, category: 'INSTALLER_SETUP', storage_path: 'company-a/job-a/setup.jpg', gps_lat: -33.86, gps_lng: 151.2, has_gps: true, has_timestamp: true, taken_at: '2026-12-06T10:15:30+11:00', created_at: '2026-12-06T00:00:00Z' },
      // This object does not exist in storage: download fails and the
      // manifest must say so honestly instead of faking a pass.
      { id: 'photo-a-missing', company_id: 'company-a', job_id: JOB_A, category: 'SERIAL_LABEL', storage_path: 'company-a/job-a/missing-label.jpg', gps_lat: -33.86, gps_lng: 151.2, has_gps: true, has_timestamp: true, taken_at: '2026-12-06T10:16:00+11:00', created_at: '2026-12-06T00:00:00Z' },
      { id: 'photo-b-1', company_id: 'company-b', job_id: JOB_B, category: 'INSTALLER_SETUP', storage_path: 'company-b/job-b/setup.jpg', gps_lat: -33.86, gps_lng: 151.2, has_gps: true, has_timestamp: true, taken_at: '2026-12-06T10:15:30+11:00', created_at: '2026-12-06T00:00:00Z' },
    ],
    stc_claims: [
      { id: 'stc-a', company_id: 'company-a', job_id: JOB_A, claim_type: 'BOTH', stc_count: 136, stc_price_used: 38, stc_value: 5168, claim_status: 'NOT_READY', rec_registry_ref: '', created_at: '2026-03-01T00:00:00Z', updated_at: '2026-03-01T00:00:00Z' },
    ],
    state_schemes: [],
    handovers: [],
    invoices: [],
    services: [],
    complaints: [],
    audit_logs: [],
    team_invites: [],
    equipment_library: [],
    price_book_items: [],
    reference_zone_ratings: [{ id: 'zone-1', postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' }],
    reference_deeming: [{ id: 'deeming-1', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' }],
    reference_battery_factors: [
      { id: 'battery-1', effective_from: '2026-01-01', effective_to: '2026-04-30', stc_per_kwh: 8.4, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1 }], notes: '', updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'battery-2', effective_from: '2026-05-01', effective_to: '2026-12-31', stc_per_kwh: 6.8, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: '', updated_by_name: 'CER', updated_at: '2026-05-01T00:00:00Z' },
    ],
    reference_dnsps: [],
    reference_state_schemes: [],
  };

  const storageDownloads: string[] = [];
  let counter = 0;

  class FakeQuery {
    private filters: Array<{ col: string; val: unknown; op: string }> = [];
    private operation: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
    private payload: Row | Row[] | null = null;
    private conflict = '';
    private orderBy: { col: string; asc: boolean } | null = null;
    private limitCount: number | null = null;
    private singleMode = false;
    private maybeMode = false;
    private selectCols = '';

    constructor(private table: string) {}
    select(cols?: string) { this.selectCols = cols ?? ''; return this; }
    insert(payload: Row | Row[]) { this.operation = 'insert'; this.payload = payload; return this; }
    update(payload: Row) { this.operation = 'update'; this.payload = payload; return this; }
    delete() { this.operation = 'delete'; return this; }
    upsert(payload: Row | Row[], opts?: { onConflict?: string }) {
      this.operation = 'upsert'; this.payload = payload; this.conflict = opts?.onConflict ?? ''; return this;
    }
    eq(col: string, val: unknown) { this.filters.push({ col, val, op: 'eq' }); return this; }
    neq(col: string, val: unknown) { this.filters.push({ col, val, op: 'neq' }); return this; }
    is(col: string, val: unknown) { this.filters.push({ col, val, op: 'is' }); return this; }
    in(col: string, val: unknown[]) { this.filters.push({ col, val, op: 'in' }); return this; }
    gte(col: string, val: unknown) { this.filters.push({ col, val, op: 'gte' }); return this; }
    lte(col: string, val: unknown) { this.filters.push({ col, val, op: 'lte' }); return this; }
    gt(col: string, val: unknown) { this.filters.push({ col, val, op: 'gt' }); return this; }
    lt(col: string, val: unknown) { this.filters.push({ col, val, op: 'lt' }); return this; }
    order(col: string, opts?: { ascending?: boolean }) { this.orderBy = { col, asc: opts?.ascending ?? true }; return this; }
    limit(n: number) { this.limitCount = n; return this; }
    single() { this.singleMode = true; return this; }
    maybeSingle() { this.maybeMode = true; return this; }

    private matches(row: Row) {
      return this.filters.every((f) => {
        if (f.op === 'eq' || f.op === 'is') return row[f.col] === f.val;
        if (f.op === 'neq') return row[f.col] !== f.val;
        if (f.op === 'in') return (f.val as unknown[]).includes(row[f.col]);
        if (f.op === 'gte') return (row[f.col] as string) >= (f.val as string);
        if (f.op === 'lte') return (row[f.col] as string) <= (f.val as string);
        if (f.op === 'gt') return (row[f.col] as string) > (f.val as string);
        if (f.op === 'lt') return (row[f.col] as string) < (f.val as string);
        return true;
      });
    }

    then(resolve: (v: { data: unknown; error: null; count?: number }) => void, reject: (e: unknown) => void) {
      try {
        const table = (fakeDb[this.table] ??= []);
        let rows: Row[] = [];
        if (this.operation === 'insert' || this.operation === 'upsert') {
          const incoming = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
          for (const item of incoming) {
            const existing = this.operation === 'upsert' && this.conflict
              ? table.find((row) => row[this.conflict] === item[this.conflict])
              : undefined;
            if (existing) {
              Object.assign(existing, item);
              rows.push(existing);
            } else {
              const row = { id: item.id ?? `${this.table}-${++counter}`, ...item };
              table.push(row);
              rows.push(row);
            }
          }
        } else if (this.operation === 'update') {
          rows = table.filter((row) => this.matches(row));
          for (const row of rows) Object.assign(row, this.payload as Row);
        } else if (this.operation === 'delete') {
          rows = table.filter((row) => this.matches(row));
          fakeDb[this.table] = table.filter((row) => !this.matches(row));
        } else {
          rows = table.filter((row) => this.matches(row));
        }
        if (this.orderBy) {
          const { col, asc } = this.orderBy;
          rows = [...rows].sort((a, b) => (a[col] === b[col] ? 0 : (a[col]! < b[col]! ? -1 : 1) * (asc ? 1 : -1)));
        }
        if (this.limitCount !== null) rows = rows.slice(0, this.limitCount);
        if (this.table === 'users' && this.selectCols.includes('company:companies(*)')) {
          rows = rows.map((row) => ({ ...row, company: fakeDb.companies.find((c) => c.id === row.company_id) ?? null }));
        }
        if (this.singleMode || this.maybeMode) resolve({ data: rows[0] ?? null, error: null, count: rows.length });
        else resolve({ data: rows, error: null, count: rows.length });
      } catch (e) {
        reject(e);
      }
    }
  }

  const fakeAdmin = {
    from: (table: string) => new FakeQuery(table),
    auth: {
      admin: {
        getUserById: async () => ({ data: { user: { factors: [] } }, error: null }),
      },
    },
    storage: {
      listBuckets: async () => ({ data: [{ name: 'solarops-private' }], error: null }),
      from: () => ({
        upload: async (path: string) => ({ data: { path }, error: null }),
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://example.test/${path}` }, error: null }),
        download: async (path: string) => {
          storageDownloads.push(path);
          if (path === 'company-a/job-a/setup.jpg') {
            return { data: new Blob([PHOTO_OK_BYTES]), error: null };
          }
          return { data: null, error: { message: 'Object not found' } };
        },
      }),
    },
  };
  return { fakeDb, fakeAdmin, storageDownloads, JOB_A, JOB_B, PHOTO_OK_BYTES };
});

vi.mock('../server/supabase.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/supabase.ts')>();
  return {
    ...actual,
    getAdminClient: () => fakeAdmin,
    ensurePrivateStorageBucket: async () => undefined,
    verifySupabaseToken: async (token: string) => {
      if (!token.startsWith('token-auth-')) return null;
      const authId = token.slice('token-'.length);
      return { authId, email: `${authId.replace('auth-', '')}@example.test` };
    },
  };
});

import { createApiRouter } from '../server/routes.ts';

// Minimal stored-ZIP reader (packs are method-0 stored entries) with CRC
// verification, mirroring tests/wedge_evidence.test.ts.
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
  expect(zip.readUInt32LE(offset)).toBe(0x02014b50); // central directory
  const eocd = zip.length - 22;
  expect(zip.readUInt32LE(eocd)).toBe(0x06054b50);
  expect(zip.readUInt16LE(eocd + 10)).toBe(entries.size);
  return entries;
}

describe('Round 15: STC pack download — code-level guard audit', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  it('both pack endpoints require auth + company + read:all and load via the tenant-guarded bundle loader', () => {
    const routes = read('server/routes.ts');
    expect(routes).toContain("router.get('/jobs/:id/stc/pack.zip', requireAuth, requireCompany, requirePerm('read:all')");
    expect(routes).toContain("router.get('/jobs/:id/stc/pack.pdf', requireAuth, requireCompany, requirePerm('read:all')");
    // Both handlers resolve the job through loadAuthorizedJobBundle, which
    // 404s for foreign/unassigned jobs instead of serving them.
    const zipHandler = routes.slice(routes.indexOf("router.get('/jobs/:id/stc/pack.zip'"));
    expect(zipHandler).toContain('loadAuthorizedJobBundle');
    const pdfHandler = routes.slice(routes.indexOf("router.get('/jobs/:id/stc/pack.pdf'"));
    expect(pdfHandler).toContain('loadAuthorizedJobBundle');
    // The tenant guard itself: job must belong to the caller's company.
    expect(routes).toContain(".from('jobs')");
    expect(routes).toContain(".eq('company_id', req.companyId!)");
  });

  it('a failed photo download is recorded honestly in the manifest, never silently dropped or faked', () => {
    const pack = read('server/evidencePack.ts');
    expect(pack).toContain('downloadError');
    expect(pack).toContain('downloadError: included ? null');
    expect(pack).toContain('fileInPack = included ?');
    expect(pack).toContain('could NOT be downloaded from storage');
    expect(pack).toContain('sha256');
    // Missing evidence is a blocker, not a pass.
    const evidence = read('src/shared/evidence.ts');
    expect(evidence).toContain('serials incomplete');
    expect(evidence).toContain('Missing mandatory CER install photo');
  });
});

describe('Round 15: STC pack download — HTTP end to end', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use('/api', createApiRouter());
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  const call = async (role: string | null, method: string, path: string) => {
    const headers: Record<string, string> = {};
    if (role) headers.Authorization = `Bearer token-auth-${role}`;
    const res = await fetch(`${baseUrl}/api${path}`, { method, headers });
    const buf = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, buf, text: buf.toString('utf8') };
  };

  it('rejects unauthenticated pack.zip and pack.pdf (401, no bytes leak)', async () => {
    for (const p of [`/jobs/${JOB_A}/stc/pack.zip`, `/jobs/${JOB_A}/stc/pack.pdf`]) {
      const res = await call(null, 'GET', p);
      expect(res.status, p).toBe(401);
      expect(res.text).not.toContain('SO-A1');
      expect(res.text).not.toContain('PK\x03\x04');
    }
  });

  it('rejects a bad token on both pack endpoints (401)', async () => {
    const res = await fetch(`${baseUrl}/api/jobs/${JOB_A}/stc/pack.zip`, {
      headers: { Authorization: 'Bearer not-a-real-token' },
    });
    expect(res.status).toBe(401);
    const pdf = await fetch(`${baseUrl}/api/jobs/${JOB_A}/stc/pack.pdf`, {
      headers: { Authorization: 'Bearer not-a-real-token' },
    });
    expect(pdf.status).toBe(401);
  });

  it('rejects an INSTALLER (no read:all) with 403 even on their assigned job; a VIEWER may download', async () => {
    const denied = await call('installer-a', 'GET', `/jobs/${JOB_A}/stc/pack.zip`);
    expect(denied.status).toBe(403);
    expect(denied.buf.length).toBeLessThan(500); // error JSON, not a ZIP
    const allowed = await call('viewer-a', 'GET', `/jobs/${JOB_A}/stc/pack.zip`);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('content-type')).toContain('application/zip');
  });

  it('rejects cross-tenant pack.zip and pack.pdf with 404 and no leak, audit, or foreign storage download', async () => {
    const auditsBefore = fakeDb.audit_logs.length;
    const downloadsBefore = storageDownloads.length;
    for (const [role, jobId, label] of [
      ['admin-a', JOB_B, 'admin-a -> job B'],
      ['admin-b', JOB_A, 'admin-b -> job A'],
    ] as const) {
      for (const suffix of ['pack.zip', 'pack.pdf']) {
        const res = await call(role, 'GET', `/jobs/${jobId}/stc/${suffix}`);
        expect(res.status, `${label} ${suffix}`).toBe(404);
        expect(res.text, `${label} ${suffix}`).not.toContain('SO-B1');
        expect(res.text, `${label} ${suffix}`).not.toContain('SO-A1');
        expect(res.text, `${label} ${suffix}`).not.toContain('PANEL-B');
        expect(res.text, `${label} ${suffix}`).not.toContain('PANEL-A-ONLY');
      }
    }
    expect(fakeDb.audit_logs.length).toBe(auditsBefore); // no export logged
    expect(storageDownloads.slice(downloadsBefore)).not.toContain('company-b/job-b/setup.jpg');
    expect(storageDownloads.slice(downloadsBefore)).not.toContain('company-a/job-a/setup.jpg');
  });

  it('returns 404 for an unknown job id', async () => {
    const res = await call('admin-a', 'GET', '/jobs/00000000-0000-4000-8000-000000000000/stc/pack.zip');
    expect(res.status).toBe(404);
  });

  it('valid admin pack.zip is a real ZIP with a manifest, sha256 photo hash, and honest failure entries', async () => {
    const auditsBefore = fakeDb.audit_logs.length;
    const res = await call('admin-a', 'GET', `/jobs/${JOB_A}/stc/pack.zip`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/zip');
    expect(res.headers.get('content-disposition')).toContain('attachment; filename="STC-Agent-Pack-SO-A1.zip"');

    const entries = readStoredZip(res.buf); // asserts method-0, CRC32, EOCD count
    for (const name of [
      'manifest.json', 'job-summary.json', 'quote.json', 'contract.json',
      'serials.csv', 'serials.json', 'checklist.json', 'handover.json',
      'pre-lodgement-checks.json',
    ]) {
      expect(entries.has(name), name).toBe(true);
    }

    const manifest = JSON.parse(entries.get('manifest.json')!.toString());
    expect(manifest.jobNumber).toBe('SO-A1');
    expect(manifest.companyName).toBe('Company A');
    expect([...entries.keys()].sort()).toEqual([...manifest.files].sort());
    expect(manifest.preLodgement?.total).toBe(26);
    expect(JSON.parse(entries.get('pre-lodgement-checks.json')!.toString()).checks).toHaveLength(26);

    // Included photo: original bytes preserved, sha256 matches.
    const photoEntry = [...entries.keys()].find((k) => k.startsWith('photos/') && k.includes('INSTALLER_SETUP'));
    expect(photoEntry).toBeDefined();
    expect(entries.get(photoEntry!)).toEqual(Buffer.from(PHOTO_OK_BYTES));
    const okPhoto = manifest.photos.find((p: { category: string }) => p.category === 'INSTALLER_SETUP');
    expect(okPhoto).toMatchObject({ included: true, hasGps: true, hasTimestamp: true });
    expect(okPhoto.sha256).toBe(crypto.createHash('sha256').update(PHOTO_OK_BYTES).digest('hex'));
    expect(okPhoto.bytes).toBe(PHOTO_OK_BYTES.length);

    // Missing photo: NOT in the ZIP, but present in the manifest as a
    // failed entry — honest, not a fake pass and not silently dropped.
    expect([...entries.keys()].some((k) => k.includes('SERIAL_LABEL'))).toBe(false);
    const missingPhoto = manifest.photos.find((p: { category: string }) => p.category === 'SERIAL_LABEL');
    expect(missingPhoto).toMatchObject({ included: false, fileInPack: null, bytes: null, sha256: null });
    expect(missingPhoto.downloadError).toMatch(/Object not found/);
    expect(manifest.notes.join(' ')).toMatch(/could NOT be downloaded/);

    // Missing serial: design wants 2 PANEL serials, 1 recorded — a
    // blocker in the manifest and checklist, never a pass.
    expect(manifest.blockers.join('\n')).toMatch(/PANEL serials incomplete: 1\/2 captured/);
    expect(manifest.blockers.join('\n')).toMatch(/Missing mandatory CER install photo/);
    const checklist = JSON.parse(entries.get('checklist.json')!.toString());
    expect(checklist.serialCoverage).toContainEqual({ type: 'PANEL', captured: 1, expected: 2, ok: false });
    expect(checklist.evidenceBlockers.length).toBeGreaterThan(0);
    expect(entries.get('serials.csv')!.toString()).toContain('PANEL-A-ONLY');
    expect(entries.get('serials.csv')!.toString()).not.toContain('PANEL-B');

    // Export is audited with honest counts.
    const audits = fakeDb.audit_logs.slice(auditsBefore);
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('STC_EVIDENCE_PACK_EXPORTED');
    expect(audits[0].new_value_json).toMatchObject({ photosIncluded: 1, photosMissing: 1 });
    expect((audits[0].new_value_json as { blockers: number }).blockers).toBeGreaterThan(0);
  });

  it('valid admin pack.pdf returns a real PDF (and cross-tenant gets 404, not the PDF)', async () => {
    const res = await call('admin-a', 'GET', `/jobs/${JOB_A}/stc/pack.pdf`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('STC-Evidence-Pack-SO-A1.pdf');
    expect(res.buf.subarray(0, 5).toString()).toBe('%PDF-');

    const foreign = await call('admin-a', 'GET', `/jobs/${JOB_B}/stc/pack.pdf`);
    expect(foreign.status).toBe(404);
    expect(foreign.buf.subarray(0, 5).toString()).not.toBe('%PDF-');
  });
});

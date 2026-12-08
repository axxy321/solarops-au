import fs from 'fs';
import http from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { canTransitionJobStatus, hasPermission } from '../src/shared/compliance.ts';
import {
  parseMonitoringPortalDetails,
  sanitizeHandoverRecord,
  serializeMonitoringPortalDetails,
} from '../src/shared/monitoring.ts';
import { handoverSchema } from '../src/shared/validators.ts';

const { fakeDb, fakeAdmin, storageUploads, JOB_A, JOB_A2, JOB_B, QUOTE_A, QUOTE_B, ACC_A, ACC_B, INVOICE_B, SERIAL_B, SERVICE_B, COMPLAINT_B, LEGACY_SECRET } = vi.hoisted(() => {
const JOB_A = '11111111-1111-4111-8111-111111111111';
const JOB_A2 = '22222222-2222-4222-8222-222222222222';
const JOB_B = '33333333-3333-4333-8333-333333333333';
const QUOTE_A = '44444444-4444-4444-8444-444444444444';
const QUOTE_B = '55555555-5555-4555-8555-555555555555';
const ACC_A = '66666666-6666-4666-8666-666666666666';
const ACC_B = '77777777-7777-4777-8777-777777777777';
const INVOICE_B = '88888888-8888-4888-8888-888888888888';
const SERIAL_B = '99999999-9999-4999-8999-999999999999';
const SERVICE_B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COMPLAINT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const LEGACY_SECRET = 'LegacyMonitoringSecret123';


  type Row = Record<string, unknown>;
  const user = (id: string, auth_id: string, company_id: string, role: string) => ({
    id,
    auth_id,
    company_id,
    role,
    full_name: id,
    email: `${id}@example.test`,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
  });
  const job = (id: string, company_id: string, customer_id: string, assigned_installer_id: string | null) => ({
    id,
    company_id,
    customer_id,
    job_number: id === JOB_B ? 'SO-B1' : id === JOB_A ? 'SO-A1' : 'SO-A2',
    status: 'INSTALLING',
    site_address: '1 Test Street',
    suburb: 'Sydney',
    state: 'NSW',
    postcode: '2000',
    phase_type: 'SINGLE',
    dnsps_name: 'Ausgrid',
    assigned_installer_id,
    assigned_designer_id: null,
    scheduled_date: '2026-03-18',
    archived_at: null,
    created_at: '2026-03-01T00:00:00Z',
    created_by: 'u-admin-a',
  });
  const child = (table: string, company_id: string, job_id: string, extra: Row = {}) => ({
    id: `${table}-${company_id}`,
    company_id,
    job_id,
    created_at: '2026-03-01T00:00:00Z',
    updated_at: '2026-03-01T00:00:00Z',
    ...extra,
  });

  const fakeDb: Record<string, Row[]> = {
    users: [
      user('u-owner-a', 'auth-owner-a', 'company-a', 'OWNER'),
      user('u-admin-a', 'auth-admin-a', 'company-a', 'ADMIN'),
      user('u-sales-a', 'auth-sales-a', 'company-a', 'SALES'),
      user('u-designer-a', 'auth-designer-a', 'company-a', 'DESIGNER'),
      user('u-installer-a', 'auth-installer-a', 'company-a', 'INSTALLER'),
      user('u-installer-none', 'auth-installer-none', 'company-a', 'INSTALLER'),
      user('u-viewer-a', 'auth-viewer-a', 'company-a', 'VIEWER'),
      user('u-office-a', 'auth-office-a', 'company-a', 'OFFICE'),
      user('u-admin-b', 'auth-admin-b', 'company-b', 'ADMIN'),
      user('u-owner-b', 'auth-owner-b', 'company-b', 'OWNER'),
    ],
    companies: [
      { id: 'company-a', name: 'Company A', abn: '12345678012', email: 'a@example.test', phone: '0400000000', stc_price_aud: 39, next_job_seq: 1003, next_invoice_seq: 1001, created_at: '2026-03-01T00:00:00Z' },
      { id: 'company-b', name: 'Company B', abn: '12345678012', email: 'b@example.test', phone: '0400000000', stc_price_aud: 39, next_job_seq: 1003, next_invoice_seq: 1001, created_at: '2026-03-01T00:00:00Z' },
    ],
    customers: [
      { id: 'customer-a', company_id: 'company-a', first_name: 'A', last_name: 'Customer', email: 'a.customer@example.test', phone: '0400000000', address: '1 Test Street', suburb: 'Sydney', state: 'NSW', postcode: '2000', deleted_at: null },
      { id: 'customer-b', company_id: 'company-b', first_name: 'B', last_name: 'Customer', email: 'b.customer@example.test', phone: '0400000000', address: '2 Test Street', suburb: 'Sydney', state: 'NSW', postcode: '2000', deleted_at: null },
    ],
    jobs: [
      job(JOB_A, 'company-a', 'customer-a', ACC_A),
      job(JOB_A2, 'company-a', 'customer-a', null),
      job(JOB_B, 'company-b', 'customer-b', ACC_B),
    ],
    accreditations: [
      { id: ACC_A, company_id: 'company-a', user_id: 'u-installer-a', full_name: 'Installer A', saa_accreditation_no: 'SAA-A', expiry_date: '2028-01-01', is_active: true },
      { id: ACC_B, company_id: 'company-b', user_id: 'u-admin-b', full_name: 'Installer B', saa_accreditation_no: 'SAA-B', expiry_date: '2028-01-01', is_active: true },
    ],
    site_surveys: [child('survey', 'company-a', JOB_A, { is_complete: true }), child('survey', 'company-b', JOB_B, { is_complete: true })],
    designs: [
      child('design', 'company-a', JOB_A, { panel_qty: 1, inverter_qty: 1, system_kw: 6.6, battery_kwh: 0, panel_model: 'Panel A', designer_accreditation_no: 'SAA-D' }),
      child('design', 'company-b', JOB_B, { panel_qty: 1, inverter_qty: 1, system_kw: 6.6, battery_kwh: 0, panel_model: 'Panel B', designer_accreditation_no: 'SAA-D' }),
    ],
    quotes: [
      { id: QUOTE_A, company_id: 'company-a', job_id: JOB_A, version: 1, status: 'ACCEPTED', total_payable: 10000, stc_count: 45, battery_stc_count: 0, valid_until: '2026-12-31', created_at: '2026-03-01T00:00:00Z' },
      { id: QUOTE_B, company_id: 'company-b', job_id: JOB_B, version: 1, status: 'ACCEPTED', total_payable: 10000, stc_count: 45, battery_stc_count: 0, valid_until: '2026-12-31', created_at: '2026-03-01T00:00:00Z' },
    ],
    contracts: [
      child('contract', 'company-a', JOB_A, { quote_id: QUOTE_A, signer_name: 'A', signer_email: 'a@example.test', consent_checked: true, signed_at: '2026-03-01T00:00:00Z', deposit_amount: 100, deposit_paid: true, deposit_waived: false, deposit_waived_reason: '', terms_version: 'v1' }),
      child('contract', 'company-b', JOB_B, { quote_id: QUOTE_B, signer_name: 'B', signer_email: 'b@example.test', consent_checked: true, signed_at: '2026-03-01T00:00:00Z', deposit_amount: 100, deposit_paid: true, deposit_waived: false, deposit_waived_reason: '', terms_version: 'v1' }),
    ],
    dnsps_applications: [child('dnsp', 'company-a', JOB_A, { dnsps_name: 'Ausgrid', status: 'APPROVED' }), child('dnsp', 'company-b', JOB_B, { dnsps_name: 'Ausgrid', status: 'APPROVED' })],
    installs: [
      child('install', 'company-a', JOB_A, { install_date: '2026-03-18', installer_id: ACC_A, installer_accreditation_no: 'SAA-A', commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true }, stc_documents_json: { designer_installer_statement:true, retailer_statement:true, electrical_safety_certificate:true, wa_notice_of_completion:true, assignment_form_or_owner_rights:true }, installer_signature_name: 'Installer A', installer_signed_at: '2026-03-18T00:00:00Z', is_complete: true }),
      child('install', 'company-b', JOB_B, { install_date: '2026-03-18', installer_id: ACC_B, installer_accreditation_no: 'SAA-B', commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true }, installer_signature_name: 'Installer B', installer_signed_at: '2026-03-18T00:00:00Z', is_complete: true }),
    ],
    equipment_items: [
      { id: 'serial-a-panel', company_id: 'company-a', job_id: JOB_A, type: 'PANEL', brand: 'Panel', model: 'A', serial_number: 'PANEL-A', scanned_at: '2026-03-18T00:00:00Z' },
      { id: 'serial-a-inverter', company_id: 'company-a', job_id: JOB_A, type: 'INVERTER', brand: 'Inverter', model: 'A', serial_number: 'INV-A', scanned_at: '2026-03-18T00:00:00Z' },
      { id: SERIAL_B, company_id: 'company-b', job_id: JOB_B, type: 'PANEL', brand: 'Panel', model: 'B', serial_number: 'PANEL-B', scanned_at: '2026-03-18T00:00:00Z' },
    ],
    evidence_photos: ['INSTALLER_SETUP','INSTALLER_MID','INSTALLER_COMMISSIONING','COMPLETION','SERIAL_LABEL','LABELLING_METER_BOX','LABELLING_SWITCHBOARD','LABELLING_BATTERY'].map((category, i) => ({
      id: `photo-a-${i}`,
      company_id: 'company-a',
      job_id: JOB_A,
      category,
      storage_path: '',
      gps_lat: -33.86,
      gps_lng: 151.2,
      has_gps: true,
      has_timestamp: true,
      taken_at: '2026-03-18T00:00:00Z',
      created_at: '2026-03-18T00:00:00Z',
    })),
    stc_claims: [child('stc', 'company-a', JOB_A, { claim_status: 'NOT_READY' }), child('stc', 'company-b', JOB_B, { claim_status: 'NOT_READY' })],
    state_schemes: [child('scheme', 'company-a', JOB_A, { scheme_name: 'NSW_PDRS' }), child('scheme', 'company-b', JOB_B, { scheme_name: 'NSW_PDRS' })],
    handovers: [
      child('handover', 'company-a', JOB_A, { generated_at: '2026-03-19T00:00:00Z', sent_at: null, warranty_years: 10, monitoring_login_details: `username customer@example.test password ${LEGACY_SECRET}`, service_contact: '0400000000', next_service_due: '2027-03-19', manuals_list_json: [] }),
      child('handover', 'company-b', JOB_B, { generated_at: '2026-03-19T00:00:00Z', sent_at: null, warranty_years: 10, monitoring_login_details: `password ${LEGACY_SECRET}`, service_contact: '0400000000', next_service_due: '2027-03-19', manuals_list_json: [] }),
    ],
    invoices: [
      { id: 'invoice-a', company_id: 'company-a', job_id: JOB_A, invoice_number: 'INV-1001', total: 10000, gst: 909.09, amount: 9090.91, status: 'DRAFT', due_date: '2026-04-01', created_at: '2026-03-19T00:00:00Z' },
      { id: INVOICE_B, company_id: 'company-b', job_id: JOB_B, invoice_number: 'INV-1001', total: 10000, gst: 909.09, amount: 9090.91, status: 'DRAFT', due_date: '2026-04-01', created_at: '2026-03-19T00:00:00Z' },
    ],
    services: [{ id: SERVICE_B, company_id: 'company-b', job_id: JOB_B, status: 'OPEN', due_date: '2027-01-01' }],
    complaints: [{ id: COMPLAINT_B, company_id: 'company-b', job_id: JOB_B, status: 'OPEN', raised_at: '2026-03-01T00:00:00Z' }],
    audit_logs: [],
    team_invites: [],
    equipment_library: [],
    price_book_items: [],
    reference_zone_ratings: [{ id: 'zone-1', postcode_prefix_or_state: 'NSW', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' }],
    reference_deeming: [{ id: 'deeming-1', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' }],
    reference_battery_factors: [{ id: 'battery-1', effective_from: '2026-01-01', stc_per_kwh: 8.4, notes: '', updated_by_name: 'CER', updated_at: '2026-01-01T00:00:00Z' }],
    reference_dnsps: [{ id: 'dnsp-ref-1', dnsps_name: 'Ausgrid', state: 'NSW', standard_export_limit_single_kw: 10, standard_export_limit_three_kw: 30, portal_url: '', required_docs_json: [], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'Seed', updated_at: '2026-01-01T00:00:00Z' }],
    reference_state_schemes: [{ id: 'scheme-ref-1', scheme_name: 'NSW_PDRS', state: 'NSW', description: 'Scheme', eligibility_rules_json: {}, effective_from: '2026-01-01', effective_to: null, is_active: true, updated_by_name: 'Seed', updated_at: '2026-01-01T00:00:00Z' }],
  };

  const storageUploads: string[] = [];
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
    storage: {
      listBuckets: async () => ({ data: [{ name: 'solarops-private' }], error: null }),
      from: () => ({
        upload: async (path: string) => { storageUploads.push(path); return { data: { path }, error: null }; },
        createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://example.test/${path}` }, error: null }),
      }),
    },
  };
  return { fakeDb, fakeAdmin, storageUploads, JOB_A, JOB_A2, JOB_B, QUOTE_A, QUOTE_B, ACC_A, ACC_B, INVOICE_B, SERIAL_B, SERVICE_B, COMPLAINT_B, LEGACY_SECRET };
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

describe('round 7 P0 security', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    delete process.env.PLATFORM_ADMIN_AUTH_IDS;
    delete process.env.PLATFORM_ADMIN_EMAILS;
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
    delete process.env.PLATFORM_ADMIN_AUTH_IDS;
    delete process.env.PLATFORM_ADMIN_EMAILS;
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  const call = async (role: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`${baseUrl}/api${path}`, {
      method,
      headers: {
        Authorization: `Bearer token-auth-${role}`,
        ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* PDF */ }
    return { status: res.status, text, json };
  };

  it('denies every cross-tenant job-child read/write/PDF and leaves tenant B untouched', async () => {
    const before = JSON.stringify(fakeDb);
    const survey = { roof_type: 'Tile', roof_pitch: 22, roof_azimuth: 'North', meter_number: '123456', phase_type: 'SINGLE', survey_date: '2026-03-01', is_complete: true };
    const design = { panel_model: 'Panel X', panel_qty: 10, panel_kw_each: 0.66, inverter_model: 'Inv X', inverter_kw: 5, designer_accreditation_no: 'SAA-D', design_date: '2026-03-01' };
    const attempts: Array<[string, string, string, unknown?]> = [
      ['GET job', 'GET', `/jobs/${JOB_B}`],
      ['DELETE job', 'DELETE', `/jobs/${JOB_B}`],
      ['status', 'PATCH', `/jobs/${JOB_B}/status`, { status: 'SURVEY' }],
      ['survey', 'PUT', `/jobs/${JOB_B}/survey`, survey],
      ['design', 'PUT', `/jobs/${JOB_B}/design`, design],
      ['quote create', 'POST', `/jobs/${JOB_B}/quotes`, { panel_cost: 1, inverter_cost: 1, labour_cost: 1, valid_until: '2026-12-31' }],
      ['quote status', 'PATCH', `/quotes/${QUOTE_B}/status`, { status: 'SENT' }],
      ['quote pdf', 'GET', `/quotes/${QUOTE_B}/pdf`],
      ['quote send', 'POST', `/quotes/${QUOTE_B}/send`, {}],
      ['contract sign', 'POST', `/jobs/${JOB_B}/contract/sign`, { quote_id: QUOTE_B, signer_name: 'B Customer', signer_email: 'b@example.test', consent_checked: true, deposit_amount: 100 }],
      ['contract deposit', 'PATCH', `/jobs/${JOB_B}/contract/deposit`, { deposit_paid: false, deposit_waived: false }],
      ['contract pdf', 'GET', `/jobs/${JOB_B}/contract/pdf`],
      ['dnsp', 'PUT', `/jobs/${JOB_B}/dnsp`, { dnsps_name: 'Ausgrid', status: 'APPROVED', export_limit_requested_kw: 5 }],
      ['schedule', 'POST', `/jobs/${JOB_B}/schedule`, { assigned_installer_id: ACC_A, scheduled_date: '2026-03-20' }],
      ['install', 'PUT', `/jobs/${JOB_B}/install`, { commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true }, installer_signature_name: 'A' }],
      ['serial create', 'POST', `/jobs/${JOB_B}/serials`, { type: 'PANEL', brand: 'Panel', model: 'X', serial_number: 'CROSS-1' }],
      ['serial delete', 'DELETE', `/jobs/${JOB_B}/serials/${SERIAL_B}`],
      ['stc', 'PUT', `/jobs/${JOB_B}/stc`, { claim_status: 'NOT_READY' }],
      ['stc pdf', 'GET', `/jobs/${JOB_B}/stc/pack.pdf`],
      ['state scheme', 'POST', `/jobs/${JOB_B}/state-schemes`, { scheme_name: 'NSW_PDRS', eligible: false, status: 'NOT_APPLICABLE' }],
      ['handover', 'PUT', `/jobs/${JOB_B}/handover`, { warranty_years: 10, monitoring_platform: 'Portal', monitoring_username: 'b@example.test', service_contact: '0400000000' }],
      ['handover pdf', 'GET', `/jobs/${JOB_B}/handover/pack.pdf`],
      ['handover send', 'POST', `/jobs/${JOB_B}/handover/send`, {}],
      ['handover mark sent', 'POST', `/jobs/${JOB_B}/handover/mark-sent`, {}],
      ['invoice create', 'POST', `/jobs/${JOB_B}/invoices`, { due_date: '2026-04-01' }],
      ['invoice pay', 'PATCH', `/invoices/${INVOICE_B}/pay`, { payment_method: 'EFT', paid_at: '2026-03-20T00:00:00Z' }],
      ['invoice pdf', 'GET', `/invoices/${INVOICE_B}/pdf`],
      ['invoice send', 'POST', `/invoices/${INVOICE_B}/send`, {}],
      ['service create', 'POST', '/services', { job_id: JOB_B, service_type: 'WARRANTY_CHECK', due_date: '2027-01-01' }],
      ['service done', 'PATCH', `/services/${SERVICE_B}/done`, {}],
      ['complaint create', 'POST', '/complaints', { job_id: JOB_B, category: 'Delay', description: 'Cross tenant complaint', coordinator_name: 'Admin A' }],
      ['complaint patch', 'PATCH', `/complaints/${COMPLAINT_B}`, { status: 'RESOLVED', resolution_notes: 'x' }],
    ];
    for (const [name, method, path, body] of attempts) {
      const res = await call('admin-a', method, path, body);
      expect(res.status, name).toBe(404);
      expect(res.text, name).not.toContain(LEGACY_SECRET);
    }

    const fd = new FormData();
    fd.append('file', new Blob(['fake-jpeg'], { type: 'image/jpeg' }), 'roof.jpg');
    fd.append('category', 'ROOF');
    const photo = await call('admin-a', 'POST', `/jobs/${JOB_B}/photos`, fd);
    expect(photo.status).toBe(404);
    expect(storageUploads).toEqual([]);
    expect(JSON.stringify(fakeDb)).toBe(before);
  });

  it('limits installers to assigned jobs and redacts office/financial bundle data', async () => {
    const jobs = await call('installer-a', 'GET', '/jobs');
    expect(jobs.status).toBe(200);
    expect((jobs.json.jobs as Array<{ id: string }>).map((j) => j.id)).toEqual([JOB_A]);

    const noAccJobs = await call('installer-none', 'GET', '/jobs');
    expect(noAccJobs.json.jobs).toEqual([]);

    const assigned = await call('installer-a', 'GET', `/jobs/${JOB_A}`);
    expect(assigned.status).toBe(200);
    const bundle = assigned.json.bundle as Record<string, unknown>;
    expect(bundle.quotes).toEqual([]);
    expect(bundle.invoices).toEqual([]);
    expect(bundle.handover).toBeNull();
    expect(assigned.text).not.toContain(LEGACY_SECRET);

    for (const path of [`/jobs/${JOB_A2}`, `/jobs/${JOB_B}`]) {
      expect((await call('installer-a', 'GET', path)).status).toBe(404);
    }
    expect((await call('installer-a', 'PUT', `/jobs/${JOB_A2}/install`, {
      commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
      stc_documents_json: { designer_installer_statement:true, retailer_statement:true, electrical_safety_certificate:true, wa_notice_of_completion:true, assignment_form_or_owner_rights:true }, installer_signature_name: 'Installer A',
    })).status).toBe(404);
    expect((await call('installer-a', 'POST', `/jobs/${JOB_A2}/serials`, {
      type: 'PANEL', brand: 'Panel', model: 'X', serial_number: 'UNASSIGNED-1',
    })).status).toBe(404);

    for (const path of ['/dashboard', '/customers', '/reference', '/quotes', '/dnsps', '/stc', '/handovers', '/invoices', '/services', '/complaints', '/settings/company']) {
      expect((await call('installer-a', 'GET', path)).status, path).toBe(403);
    }

    expect((await call('installer-a', 'PUT', `/jobs/${JOB_A}/install`, {
      commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
      stc_documents_json: { designer_installer_statement:true, retailer_statement:true, electrical_safety_certificate:true, wa_notice_of_completion:true, assignment_form_or_owner_rights:true }, installer_signature_name: 'Installer A',
    })).status).toBe(200);
    expect((await call('installer-a', 'POST', `/jobs/${JOB_A}/serials`, {
      type: 'OTHER', brand: 'Accessory', model: 'X', serial_number: 'ASSIGNED-1',
    })).status).toBe(201);
    const fd = new FormData();
    fd.append('file', new Blob(['fake-jpeg'], { type: 'image/jpeg' }), 'roof.jpg');
    fd.append('category', 'ROOF');
    expect((await call('installer-a', 'POST', `/jobs/${JOB_A}/photos`, fd)).status).toBe(201);
    expect((await call('installer-a', 'PATCH', `/jobs/${JOB_A}/status`, { status: 'EVIDENCE_REVIEW' })).status).toBe(200);
    expect((await call('installer-a', 'PATCH', `/jobs/${JOB_A}/status`, { status: 'PAID' })).status).toBe(403);
  });

  it('enforces write roles for viewer/sales/designer', async () => {
    expect(hasPermission('OWNER', 'reference:edit')).toBe(false);
    expect(hasPermission('ADMIN', 'reference:edit')).toBe(false);
    expect(canTransitionJobStatus('VIEWER', 'SURVEY')).toBe(false);
    expect(canTransitionJobStatus('INSTALLER', 'EVIDENCE_REVIEW')).toBe(true);
    expect(canTransitionJobStatus('INSTALLER', 'PAID')).toBe(false);

    expect((await call('viewer-a', 'PUT', `/jobs/${JOB_A}/survey`, {
      roof_type: 'Tile', roof_pitch: 22, roof_azimuth: 'North', meter_number: '123456', phase_type: 'SINGLE', survey_date: '2026-03-01',
    })).status).toBe(403);
    expect((await call('viewer-a', 'PUT', `/jobs/${JOB_A}/install`, {
      commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
    })).status).toBe(403);
    expect((await call('viewer-a', 'POST', `/jobs/${JOB_A}/state-schemes`, {
      scheme_name: 'NSW_PDRS', eligible: false,
    })).status).toBe(403);
    expect((await call('viewer-a', 'PATCH', `/jobs/${JOB_A}/status`, { status: 'SURVEY' })).status).toBe(403);
    expect((await call('sales-a', 'PUT', `/jobs/${JOB_A}/design`, {
      panel_model: 'Panel X', panel_qty: 1, panel_kw_each: 0.66, inverter_model: 'Inv', inverter_kw: 5,
      designer_accreditation_no: 'SAA-D', design_date: '2026-03-01',
    })).status).toBe(403);
    expect((await call('designer-a', 'PUT', `/jobs/${JOB_A}/stc`, { claim_status: 'NOT_READY' })).status).toBe(403);
  });

  it('makes global reference data read-only for tenant OWNER/ADMIN and editable only by platform allowlist', async () => {
    const zone = { postcode_prefix_or_state: 'NSW', zone: 3, rating: 1.382, effective_from: '2026-01-01' };
    const dnsp = { dnsps_name: 'Ausgrid', state: 'NSW', standard_export_limit_single_kw: 10, standard_export_limit_three_kw: 30, portal_url: '', required_docs_json: [], typical_days_min: 10, typical_days_max: 20 };
    for (const role of ['owner-a', 'admin-a', 'owner-b', 'admin-b']) {
      expect((await call(role, 'POST', '/reference/zones', zone)).status, role).toBe(403);
      expect((await call(role, 'PUT', '/reference/dnsps/dnsp-ref-1', dnsp)).status, role).toBe(403);
      expect((await call(role, 'POST', '/setup/seed-reference', {})).status, role).toBe(403);
    }
    const read = await call('admin-a', 'GET', '/reference');
    expect(read.status).toBe(200);
    expect(read.json.canEditReference).toBe(false);

    process.env.PLATFORM_ADMIN_AUTH_IDS = 'auth-admin-a';
    try {
      const platformRead = await call('admin-a', 'GET', '/reference');
      expect(platformRead.json.canEditReference).toBe(true);
      expect((await call('admin-a', 'POST', '/reference/zones', zone)).status).toBe(201);
      expect((await call('admin-a', 'PUT', '/reference/dnsps/dnsp-ref-1', dnsp)).status).toBe(200);
      expect((await call('admin-a', 'POST', '/setup/seed-reference', {})).status).toBe(200);
      // Another tenant admin remains denied even while allowlist is set.
      expect((await call('admin-b', 'POST', '/reference/zones', zone)).status).toBe(403);
    } finally {
      delete process.env.PLATFORM_ADMIN_AUTH_IDS;
    }
  });

  it('never returns, persists, or prints monitoring passwords', async () => {
    expect(parseMonitoringPortalDetails(`password ${LEGACY_SECRET}`)).toEqual({ platform: '', username: '' });
    expect(parseMonitoringPortalDetails(serializeMonitoringPortalDetails({ platform: 'Solar.web', username: 'customer@example.test' })))
      .toEqual({ platform: 'Solar.web', username: 'customer@example.test' });
    expect(sanitizeHandoverRecord({ id: 'h', monitoring_login_details: `password ${LEGACY_SECRET}` }))
      .toEqual({ id: 'h', monitoring_platform: '', monitoring_username: '' });
    expect(handoverSchema.safeParse({
      service_contact: '0400000000',
      monitoring_platform: `Solar.web password ${LEGACY_SECRET}`,
    }).success).toBe(false);

    const bundle = await call('admin-a', 'GET', `/jobs/${JOB_A}`);
    expect(bundle.status).toBe(200);
    expect(bundle.text).not.toContain(LEGACY_SECRET);
    expect(bundle.text).not.toContain('monitoring_login_details');

    const list = await call('admin-a', 'GET', '/handovers');
    expect(list.status).toBe(200);
    expect(list.text).not.toContain(LEGACY_SECRET);
    expect(list.text).not.toContain('monitoring_login_details');

    const saved = await call('admin-a', 'PUT', `/jobs/${JOB_A}/handover`, {
      warranty_years: 10,
      monitoring_platform: 'Fronius Solar.web',
      monitoring_username: 'customer@example.test',
      monitoring_login_details: `password ${LEGACY_SECRET}`,
      service_contact: '0400000000',
    });
    expect(saved.status).toBe(200);
    expect(saved.text).not.toContain(LEGACY_SECRET);
    expect(saved.text).not.toContain('monitoring_login_details');
    const stored = fakeDb.handovers.find((h) => h.job_id === JOB_A)!;
    expect(String(stored.monitoring_login_details)).not.toContain(LEGACY_SECRET);
    expect(parseMonitoringPortalDetails(stored.monitoring_login_details))
      .toEqual({ platform: 'Fronius Solar.web', username: 'customer@example.test' });

    const pdf = await call('admin-a', 'GET', `/jobs/${JOB_A}/handover/pack.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.text).not.toContain(LEGACY_SECRET);
  });

  it('does not claim the audit log is immutable', () => {
    const readme = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    expect(readme.toLowerCase()).not.toContain('immutable audit');
    expect(readme).toContain('not tamper-proof or immutable');
  });
});

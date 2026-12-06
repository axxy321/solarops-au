import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_CSV_HEADERS,
  JOB_CSV_HEADERS,
  customerCsvTemplate,
  jobCsvTemplate,
  jobDuplicateKey,
  parseCsv,
  validateCustomerCsv,
  validateJobCsv,
} from '../src/shared/csvImport.ts';
import {
  createCustomerImportHandler,
  createJobImportHandler,
} from '../server/csvImport.ts';
import {
  DATA_EXIT_WORDING,
  INSTALLER_RESPONSIBILITY_WORDING,
  MFA_SIGNIN_WORDING,
  SUPPORT_WORDING,
  mfaStatusLabel,
} from '../src/pages/SettingsPage.tsx';

const CUSTOMER_HEADER = CUSTOMER_CSV_HEADERS.join(',');
const JOB_HEADER = JOB_CSV_HEADERS.join(',');
const CUSTOMER_ROW =
  'Ada,Lovelace,ADA@example.com,0400000000,"1 Main St, Unit 2",Sydney,NSW,2000,RESIDENTIAL,note';

describe('csv parsing + templates', () => {
  it('parses quoted commas, escaped quotes, CRLF and BOM', () => {
    expect(parseCsv('\uFEFFa,b\r\n"x,y","say ""hi"""\r\n')).toEqual([
      ['a', 'b'],
      ['x,y', 'say "hi"'],
    ]);
    expect(() => parseCsv('a,b\n"unterminated')).toThrow(/unterminated/);
  });

  it('templates are header-only with no example/fake row', () => {
    expect(customerCsvTemplate()).toBe(`${CUSTOMER_HEADER}\n`);
    expect(jobCsvTemplate()).toBe(`${JOB_HEADER}\n`);
    expect(validateCustomerCsv(customerCsvTemplate()).headerErrors[0]).toMatch(/no data rows/);
  });
});

describe('customer CSV validation', () => {
  it('accepts a valid row, normalises email/state, keeps leading-zero postcode', () => {
    const preview = validateCustomerCsv(
      `${CUSTOMER_HEADER}\nAda,Lovelace,ADA@Example.com,0400000000,1 Main St,Darwin,nt,0800,,`
    );
    expect(preview.headerErrors).toEqual([]);
    expect(preview.valid).toHaveLength(1);
    expect(preview.valid[0]).toMatchObject({ row: 2 });
    expect(preview.valid[0].data).toMatchObject({
      email: 'ada@example.com',
      state: 'NT',
      postcode: '0800',
      property_type: 'RESIDENTIAL',
    });
  });

  it('reports per-row errors with spreadsheet row numbers', () => {
    const preview = validateCustomerCsv(
      `${CUSTOMER_HEADER}\n${CUSTOMER_ROW}\nBad,Row,not-an-email,0400,1 St,Sydney,XX,123,RESIDENTIAL,`
    );
    expect(preview.valid).toHaveLength(1);
    const row3 = preview.issues.filter((i) => i.row === 3);
    expect(row3.length).toBeGreaterThanOrEqual(3);
    expect(row3.map((i) => i.field)).toEqual(expect.arrayContaining(['email', 'state', 'postcode']));
  });

  it('skips duplicates in-file and against existing company emails', () => {
    const preview = validateCustomerCsv(`${CUSTOMER_HEADER}\n${CUSTOMER_ROW}\n${CUSTOMER_ROW}`, {
      existingEmails: ['someone@example.com'],
    });
    expect(preview.valid).toHaveLength(1);
    expect(preview.issues).toEqual([
      expect.objectContaining({ row: 3, kind: 'duplicate', message: expect.stringContaining('Duplicate of row 2') }),
    ]);

    const existing = validateCustomerCsv(`${CUSTOMER_HEADER}\n${CUSTOMER_ROW}`, {
      existingEmails: ['ada@example.com'],
    });
    expect(existing.valid).toHaveLength(0);
    expect(existing.issues[0]).toMatchObject({ row: 2, kind: 'duplicate' });
    expect(existing.issues[0].message).toMatch(/already exists/);
  });

  it('rejects missing headers and accepts common header aliases', () => {
    expect(validateCustomerCsv('first_name,last_name\nAda,Lovelace').headerErrors.join(' ')).toMatch(
      /Missing required column: email/
    );
    const aliased = validateCustomerCsv(
      'First Name,Last Name,Email Address,Mobile,Street Address,Suburb,State,Postcode\n' +
        'Ada,Lovelace,ada@example.com,0400000000,1 Main St,Sydney,NSW,2000'
    );
    expect(aliased.valid).toHaveLength(1);
  });
});

describe('job CSV validation', () => {
  const jobRow = (email: string, address = '1 Main St') =>
    `${email},,${address},Sydney,NSW,2000,Referral,Ausgrid,single phase,3.5,`;

  it('accepts a job linked by customer_email and normalises phase', () => {
    const preview = validateJobCsv(`${JOB_HEADER}\n${jobRow('ADA@example.com')}`, {
      knownCustomerEmails: ['ada@example.com'],
    });
    expect(preview.valid).toHaveLength(1);
    expect(preview.valid[0].data).toMatchObject({
      customer_email: 'ada@example.com',
      phase_type: 'SINGLE',
      existing_system_kw: 3.5,
    });
  });

  it('rejects unknown customers and bad numbers per row', () => {
    const preview = validateJobCsv(
      `${JOB_HEADER}\n${jobRow('ghost@example.com')}\nada@example.com,,2 Main St,Sydney,NSW,2000,,Ausgrid,SINGLE,abc,`,
      { knownCustomerEmails: ['ada@example.com'] }
    );
    expect(preview.valid).toHaveLength(0);
    expect(preview.issues[0]).toMatchObject({ row: 2, kind: 'error' });
    expect(preview.issues[0].message).toMatch(/Import the customer first/);
    expect(preview.issues[1]).toMatchObject({ row: 3, field: 'existing_system_kw' });
  });

  it('skips duplicate jobs in-file and against existing jobs', () => {
    const csv = `${JOB_HEADER}\n${jobRow('ada@example.com')}\n${jobRow('ada@example.com', '1  Main St.')}`;
    const preview = validateJobCsv(csv, { knownCustomerEmails: ['ada@example.com'] });
    expect(preview.valid).toHaveLength(1);
    expect(preview.issues[0]).toMatchObject({ row: 3, kind: 'duplicate' });

    const existing = validateJobCsv(`${JOB_HEADER}\n${jobRow('ada@example.com')}`, {
      knownCustomerEmails: ['ada@example.com'],
      existingJobKeys: [jobDuplicateKey('ada@example.com', '1 Main St', '2000')],
    });
    expect(existing.valid).toHaveLength(0);
    expect(existing.issues[0].kind).toBe('duplicate');
  });
});

// --- Server handlers with a fake tenant-scoped admin client ---------------
type Row = Record<string, unknown>;

function fakeAdmin(tables: Record<string, Row[]>) {
  const inserted: Array<{ table: string; row: Row }> = [];
  const updates: Array<{ table: string; row: Row }> = [];
  const from = (table: string) => {
    let pendingInsert: Row | null = null;
    let pendingUpdate: Row | null = null;
    let countMode = false;
    const builder: Record<string, unknown> = {};
    const chain = () => builder;
    builder.select = (_cols?: string, opts?: { count?: string }) => {
      countMode = Boolean(opts?.count);
      return builder;
    };
    builder.eq = chain;
    builder.is = chain;
    builder.gte = chain;
    builder.insert = (row: Row) => {
      pendingInsert = row;
      return builder;
    };
    builder.update = (row: Row) => {
      pendingUpdate = row;
      return builder;
    };
    builder.single = async () => {
      if (pendingInsert) {
        const row = { id: `new-${table}-${inserted.length + 1}`, ...pendingInsert };
        inserted.push({ table, row });
        return { data: row, error: null };
      }
      return { data: null, error: { message: 'no row' } };
    };
    builder.then = (resolve: (v: unknown) => void) => {
      if (pendingUpdate) {
        updates.push({ table, row: pendingUpdate });
        return resolve({ data: null, error: null });
      }
      if (countMode) return resolve({ count: 0, error: null });
      return resolve({ data: tables[table] ?? [], error: null });
    };
    return builder;
  };
  return { client: { from } as never, inserted, updates };
}

function fakeReqRes(csv: string) {
  const req = {
    body: { csv },
    companyId: 'company-1',
    companyUser: { id: 'user-1', full_name: 'Owner One', role: 'OWNER' },
    company: { id: 'company-1', next_job_seq: 1001 },
  } as never;
  const res = {
    statusCode: 200,
    payload: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.payload = payload;
      return this;
    },
  };
  return { req, res };
}

describe('server CSV import handlers', () => {
  it('customers: inserts tenant-scoped, skips existing duplicates, audits', async () => {
    const { client, inserted } = fakeAdmin({ customers: [{ email: 'ada@example.com' }] });
    const audits: Row[] = [];
    const handler = createCustomerImportHandler({
      getAdminClient: () => client,
      writeAuditLog: async (params) => void audits.push(params as unknown as Row),
    });
    const csv =
      `${CUSTOMER_HEADER}\n${CUSTOMER_ROW}\n` +
      'Grace,Hopper,grace@example.com,0400000001,2 Main St,Sydney,NSW,2000,RESIDENTIAL,';
    const { req, res } = fakeReqRes(csv);
    await handler(req, res as never);
    expect(res.payload).toMatchObject({ totalRows: 2, created: 1, skippedDuplicates: 1, rejected: 0 });
    expect(inserted).toHaveLength(1);
    expect(inserted[0].row).toMatchObject({ email: 'grace@example.com', company_id: 'company-1' });
    expect(audits[0]).toMatchObject({ action: 'CUSTOMERS_CSV_IMPORTED', companyId: 'company-1' });
  });

  it('customers: unusable file is a 400, not a partial import', async () => {
    const { client, inserted } = fakeAdmin({ customers: [] });
    const handler = createCustomerImportHandler({
      getAdminClient: () => client,
      writeAuditLog: async () => {},
    });
    const { req, res } = fakeReqRes('first_name\nAda');
    await handler(req, res as never);
    expect(res.statusCode).toBe(400);
    expect(inserted).toHaveLength(0);
  });

  it('jobs: links by email, assigns job numbers, bumps sequence, tenant-scoped', async () => {
    const { client, inserted, updates } = fakeAdmin({
      customers: [{ id: 'cust-1', email: 'ada@example.com' }],
      jobs: [],
    });
    const handler = createJobImportHandler({
      getAdminClient: () => client,
      writeAuditLog: async () => {},
      jobDecisionForCompany: (() => ({ allowed: true, reason: '' })) as never,
    });
    const csv = `${JOB_HEADER}\nada@example.com,,1 Main St,Sydney,NSW,2000,Referral,Ausgrid,SINGLE,0,`;
    const { req, res } = fakeReqRes(csv);
    await handler(req, res as never);
    expect(res.payload).toMatchObject({ created: 1, createdJobNumbers: ['SO-1001'] });
    expect(inserted[0].row).toMatchObject({
      company_id: 'company-1',
      customer_id: 'cust-1',
      job_number: 'SO-1001',
      status: 'LEAD',
    });
    expect(updates).toEqual([{ table: 'companies', row: { next_job_seq: 1002 } }]);
  });

  it('jobs: plan limit and unknown customer reject rows without inserting', async () => {
    const { client, inserted } = fakeAdmin({
      customers: [{ id: 'cust-1', email: 'ada@example.com' }],
      jobs: [],
    });
    const handler = createJobImportHandler({
      getAdminClient: () => client,
      writeAuditLog: async () => {},
      jobDecisionForCompany: (() => ({ allowed: false, reason: 'Plan job limit reached.' })) as never,
    });
    const csv =
      `${JOB_HEADER}\nada@example.com,,1 Main St,Sydney,NSW,2000,,Ausgrid,SINGLE,0,\n` +
      'ghost@example.com,,9 Main St,Sydney,NSW,2000,,Ausgrid,SINGLE,0,';
    const { req, res } = fakeReqRes(csv);
    await handler(req, res as never);
    expect(res.payload).toMatchObject({ created: 0, rejected: 2 });
    expect(inserted).toHaveLength(0);
    const issues = (res.payload as { issues: Array<{ message: string }> }).issues;
    expect(issues.map((i) => i.message).join(' ')).toMatch(/Plan job limit/);
    expect(issues.map((i) => i.message).join(' ')).toMatch(/Import the customer first/);
  });
});

describe('MFA + settings wording honesty', () => {
  it('mfaStatusLabel never overclaims', () => {
    expect(mfaStatusLabel(false, [])).toMatch(/unavailable/);
    expect(mfaStatusLabel(true, [])).toMatch(/No TOTP factor/);
    expect(
      mfaStatusLabel(true, [{ id: '1', factor_type: 'totp', status: 'unverified' }])
    ).toMatch(/not verified/);
    expect(
      mfaStatusLabel(true, [{ id: '1', factor_type: 'totp', status: 'verified' }])
    ).toMatch(/enrolled and verified/);
  });

  it('wording: AU-hours target not guarantee, installer lodges, export/exit clear', () => {
    expect(SUPPORT_WORDING).toMatch(/Australian business hours/);
    expect(SUPPORT_WORDING).toMatch(/target, not a guarantee/);
    expect(INSTALLER_RESPONSIBILITY_WORDING).toMatch(/installer\/retailer remains responsible/);
    expect(INSTALLER_RESPONSIBILITY_WORDING).toMatch(/Clean Energy Regulator/);
    expect(DATA_EXIT_WORDING).toMatch(/download a full JSON export/);
    expect(DATA_EXIT_WORDING).toMatch(/not deleted immediately/);
    expect(MFA_SIGNIN_WORDING).toMatch(/asks for the 6-digit authenticator code/);
    expect(MFA_SIGNIN_WORDING).toMatch(/no self-service bypass/);
  });

  it('pages wire preview-then-commit import, templates, MFA and data export', () => {
    const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    const customers = read('src/pages/CustomersPage.tsx');
    const jobs = read('src/pages/JobsPage.tsx');
    const settings = read('src/pages/SettingsPage.tsx');
    const server = read('server/csvImport.ts');

    expect(customers).toContain("'/import/customers'");
    expect(customers).toContain('customerCsvTemplate');
    expect(customers).toContain('validateCustomerCsv');
    expect(jobs).toContain("'/import/jobs'");
    expect(jobs).toContain('jobCsvTemplate');
    expect(jobs).toContain('validateJobCsv');

    expect(settings).toContain("'/settings/data-export'");
    expect(settings).toContain('supabase.auth.mfa.listFactors()');
    expect(settings).toContain('supabase.auth.mfa.enroll(');
    expect(settings).toContain('supabase.auth.mfa.challengeAndVerify(');
    expect(settings).toContain('supabase.auth.mfa.unenroll(');

    // Server gate is the same RBAC as single-record create, tenant-scoped.
    expect(server).toContain("requirePerm('jobs:create')");
    expect(server).toContain('registerCsvImportRoutes(router)');
  });
});

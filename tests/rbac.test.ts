import http from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// --- Fake Supabase at the module boundary ---------------------------------
// The REAL middleware (requireAuth/requireCompany/requirePerm) and the REAL
// router run against this in-memory stand-in for the Supabase client, so
// the test exercises the production auth + company-filtering logic, not a
// copy of it. Only the DB transport is faked.
const { fakeDb, fakeAdmin, lastJobsFilter } = vi.hoisted(() => {
  type Row = Record<string, unknown>;
  const fakeDb: Record<string, Row[]> = {
    users: [
      {
        id: 'u1',
        auth_id: 'auth-admin-a',
        company_id: 'company-a',
        role: 'ADMIN',
        is_active: true,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 'u2',
        auth_id: 'auth-installer-a',
        company_id: 'company-a',
        role: 'INSTALLER',
        is_active: true,
        created_at: '2026-01-02T00:00:00Z',
      },
    ],
    companies: [
      { id: 'company-a', name: 'Company A', next_invoice_seq: 1001 },
      { id: 'company-b', name: 'Company B', next_invoice_seq: 1001 },
    ],
    jobs: [
      { id: 'job-a1', company_id: 'company-a', job_number: 'SO-A1', status: 'LEAD', archived_at: null, created_at: '2026-03-01T00:00:00Z' },
      { id: 'job-b1', company_id: 'company-b', job_number: 'SO-B1', status: 'LEAD', archived_at: null, created_at: '2026-03-01T00:00:00Z' },
    ],
    accreditations: [],
  };

  const lastJobsFilter: { companyId: string | null } = { companyId: null };

  class FakeQuery {
    private filters: Array<{ col: string; val: unknown; op: 'eq' | 'is' | 'in' | 'gte' | 'lte' | 'gt' | 'lt' }> = [];
    private orderBy: { col: string; asc: boolean } | null = null;
    private singleMode = false;
    private selectCols = '';
    constructor(
      private table: string,
      private db: Record<string, Row[]>
    ) {}
    select(cols?: string) {
      // Records the column list so embedded joins (e.g. the
      // `company:companies(*)` embed requireCompany uses since round 4)
      // can be resolved when the query executes.
      this.selectCols = cols ?? '';
      return this;
    }
    eq(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'eq' });
      if (this.table === 'jobs' && col === 'company_id') lastJobsFilter.companyId = String(val);
      return this;
    }
    // Range filters — used by the settings/company billing count
    // (jobs created since the 1st of the month); the fake applies them
    // with plain < / > comparisons, which is correct for ISO dates.
    gte(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'gte' });
      return this;
    }
    lte(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'lte' });
      return this;
    }
    gt(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'gt' });
      return this;
    }
    lt(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'lt' });
      return this;
    }
    is(col: string, val: unknown) {
      this.filters.push({ col, val, op: 'is' });
      return this;
    }
    in(col: string, vals: unknown[]) {
      this.filters.push({ col, val: vals, op: 'in' });
      return this;
    }
    order(col: string, opts?: { ascending?: boolean }) {
      this.orderBy = { col, asc: opts?.ascending ?? true };
      return this;
    }
    single() {
      this.singleMode = true;
      return this;
    }
    then(
      resolve: (v: { data: unknown; error: null }) => void,
      reject: (e: unknown) => void
    ) {
      try {
        let rows = [...(this.db[this.table] ?? [])];
        for (const f of this.filters) {
          if (f.op === 'eq') rows = rows.filter((r) => r[f.col] === f.val);
          else if (f.op === 'is') rows = rows.filter((r) => r[f.col] === f.val);
          else if (f.op === 'gte') rows = rows.filter((r) => (r[f.col] as string | number) >= (f.val as string | number));
          else if (f.op === 'lte') rows = rows.filter((r) => (r[f.col] as string | number) <= (f.val as string | number));
          else if (f.op === 'gt') rows = rows.filter((r) => (r[f.col] as string | number) > (f.val as string | number));
          else if (f.op === 'lt') rows = rows.filter((r) => (r[f.col] as string | number) < (f.val as string | number));
          else rows = rows.filter((r) => (f.val as unknown[]).includes(r[f.col]));
        }
        if (this.orderBy) {
          const { col, asc } = this.orderBy;
          rows.sort((a, b) => {
            if (a[col] === b[col]) return 0;
            return (a[col]! < b[col]! ? -1 : 1) * (asc ? 1 : -1);
          });
        }
        // Resolve PostgREST many-to-one embeds the production code asks
        // for (round 4: requireCompany embeds the company in the user row
        // instead of a second sequential lookup).
        if (this.table === 'users' && this.selectCols.includes('company:companies(*)')) {
          rows = rows.map((r) => ({
            ...r,
            company: (this.db.companies ?? []).find((c) => c.id === r.company_id) ?? null,
          }));
        }
        if (this.singleMode) resolve({ data: rows[0] ?? null, error: null });
        else resolve({ data: rows, error: null });
      } catch (e) {
        reject(e);
      }
    }
  }

  const fakeAdmin = {
    from: (table: string) => new FakeQuery(table, fakeDb),
  };
  return { fakeDb, fakeAdmin, lastJobsFilter };
});

vi.mock('../server/supabase.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/supabase.ts')>();
  return {
    ...actual,
    getAdminClient: () => fakeAdmin,
    verifySupabaseToken: async (token: string) => {
      if (token === 'valid-token-admin-a')
        return { authId: 'auth-admin-a', email: 'admin@companya.test' };
      if (token === 'valid-token-installer-a')
        return { authId: 'auth-installer-a', email: 'installer@companya.test' };
      return null;
    },
  };
});

import { createApiRouter } from '../server/routes.ts';

describe('RBAC / cross-company isolation (real middleware + real router)', () => {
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
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  const auth = (token: string, companyId?: string) => ({
    Authorization: `Bearer ${token}`,
    ...(companyId ? { 'x-company-id': companyId } : {}),
  });

  it('rejects unauthenticated job listing with 401', async () => {
    const res = await fetch(`${baseUrl}/api/jobs`);
    expect(res.status).toBe(401);
  });

  it('rejects an invalid token with 401', async () => {
    const res = await fetch(`${baseUrl}/api/jobs`, { headers: auth('bogus-token') });
    expect(res.status).toBe(401);
  });

  it('rejects a user asking for a company they do not belong to (403 NO_COMPANY)', async () => {
    const res = await fetch(`${baseUrl}/api/jobs`, {
      headers: auth('valid-token-admin-a', 'company-b'),
    });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { code?: string };
    expect(body.code).toBe('NO_COMPANY');
  });

  it('scopes the job list to the caller company only — never leaks the other company job', async () => {
    const res = await fetch(`${baseUrl}/api/jobs`, { headers: auth('valid-token-admin-a') });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { jobs: Array<{ job_number: string }> };
    expect(body.jobs.map((j) => j.job_number)).toEqual(['SO-A1']);
    expect(JSON.stringify(body)).not.toContain('SO-B1');
    // The route itself filtered by the caller's company id.
    expect(lastJobsFilter.companyId).toBe('company-a');
  });

  it('allows the same user to explicitly select their own company', async () => {
    const res = await fetch(`${baseUrl}/api/jobs`, {
      headers: auth('valid-token-admin-a', 'company-a'),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { jobs: Array<{ job_number: string }> };
    expect(body.jobs.map((j) => j.job_number)).toEqual(['SO-A1']);
  });

  it('denies an INSTALLER the reference:edit permission (seed-reference is ADMIN/OWNER only)', async () => {
    const res = await fetch(`${baseUrl}/api/setup/seed-reference`, {
      method: 'POST',
      headers: auth('valid-token-installer-a'),
    });
    expect(res.status).toBe(403);
  });

  it('resolves the company from the single membership query (round 4 embed)', async () => {
    // /settings/company echoes req.company, which requireCompany now
    // resolves from the embedded join instead of a second lookup. If the
    // embed did not resolve, the middleware answers 403 NO_COMPANY.
    const res = await fetch(`${baseUrl}/api/settings/company`, {
      headers: auth('valid-token-admin-a'),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { company?: { id?: string; name?: string } };
    expect(body.company?.id).toBe('company-a');
    expect(body.company?.name).toBe('Company A');
  });
});

import fs from 'fs';
import http from 'http';
import path from 'path';
import express, { Router } from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const fakeDb: Record<string, Array<Record<string, unknown>>> = {
  companies: [
    {
      id: 'company-1',
      name: 'Alpha Solar',
      abn: '12345678012',
      email: 'owner@alpha.example',
      state: 'NSW',
      postcode: '2000',
      address: '1 Secret Street',
      payment_bsb: '062-000',
      payment_account_number: '87654321',
      paddle_customer_id: 'cus_secret',
      paddle_subscription_id: 'sub_secret',
      subscription_plan: 'TEAM',
      subscription_status: 'ACTIVE',
      trial_ends_at: '2026-12-20T00:00:00.000Z',
      subscription_current_period_end: '2027-01-06T00:00:00.000Z',
      xero_connected: true,
      xero_tenant_id: 'tenant-secret',
      xero_sales_account_code: '200',
      xero_bank_account_code: '090',
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-06T00:00:00.000Z',
    },
    {
      id: 'company-2',
      name: 'Beta Battery',
      email: 'owner@beta.example',
      state: 'VIC',
      postcode: '3000',
      subscription_plan: 'FREE_TRIAL',
      subscription_status: 'TRIALING',
      xero_connected: false,
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    },
  ],
  users: [
    {
      id: 'user-1',
      company_id: 'company-1',
      auth_id: 'auth-secret-1',
      full_name: 'Alpha Owner',
      email: 'owner@alpha.example',
      role: 'OWNER',
      is_active: true,
      created_at: '2026-12-05T00:00:00.000Z',
    },
    {
      id: 'user-2',
      company_id: 'company-1',
      auth_id: 'auth-secret-2',
      full_name: 'Alpha Installer',
      email: 'installer@alpha.example',
      role: 'INSTALLER',
      is_active: false,
      created_at: '2026-12-04T00:00:00.000Z',
    },
  ],
  jobs: [
    {
      id: 'job-1',
      company_id: 'company-1',
      job_number: 'SO-1001',
      status: 'LEAD',
      site_address: '99 Private Road',
      state: 'NSW',
      postcode: '2000',
      dnsps_name: 'Ausgrid',
      scheduled_date: '2026-12-10',
      archived_at: null,
      created_at: '2026-12-05T00:00:00.000Z',
    },
  ],
  customers: [{ id: 'customer-1' }, { id: 'customer-2' }, { id: 'customer-3' }],
  integration_tokens: [
    {
      company_id: 'company-1',
      provider: 'XERO',
      tenant_id: 'tenant-secret',
      encrypted_payload: 'encrypted-secret-payload',
      expires_at: '2026-12-06T01:00:00.000Z',
      created_at: '2026-12-05T00:00:00.000Z',
      updated_at: '2026-12-05T00:00:00.000Z',
    },
  ],
};

class FakeQuery {
  private rows: Array<Record<string, unknown>>;
  private countOnly = false;

  constructor(table: string) {
    this.rows = [...(fakeDb[table] || [])];
  }

  select(_columns: string, options?: { count?: string; head?: boolean }) {
    this.countOnly = Boolean(options?.head);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }) {
    const direction = options?.ascending === false ? -1 : 1;
    this.rows.sort(
      (a, b) =>
        direction *
        (Date.parse(String(a[column] || '')) - Date.parse(String(b[column] || ''))),
    );
    return this;
  }

  range(from: number, to: number) {
    return Promise.resolve({ data: this.rows.slice(from, to + 1), error: null });
  }

  then(resolve: (value: unknown) => void) {
    resolve({
      data: this.countOnly ? null : this.rows,
      error: null,
      count: this.rows.length,
    });
  }
}

vi.mock('../server/supabase.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/supabase.ts')>();
  return {
    ...actual,
    getAdminClient: () => ({ from: (table: string) => new FakeQuery(table) }),
    getPublicAppConfig: () => ({
      paddleConfigured: true,
      paddleEnvironment: 'production',
      resendConfigured: true,
      xeroConfigured: true,
      email: { customerEmailReady: false },
    }),
    verifySupabaseToken: async (token: string) => {
      if (token === 'admin-email-token') {
        return { authId: 'auth-other', email: 'ADMIN@example.test', aal: 'aal2' };
      }
      if (token === 'admin-id-token') {
        return { authId: 'AUTH-ADMIN-ID', email: 'someone@example.test', aal: 'aal2' };
      }
      if (token === 'tenant-token') {
        return { authId: 'auth-tenant', email: 'owner@alpha.example', aal: 'aal2' };
      }
      return null;
    },
  };
});

import { isPlatformAdmin } from '../server/middleware.ts';
import {
  buildPlatformAdminOverview,
  registerPlatformAdminRoutes,
} from '../server/platformAdmin.ts';

describe('platform admin allowlist', () => {
  it('matches comma-separated emails and auth ids case-insensitively', () => {
    process.env.PLATFORM_ADMIN_EMAILS = ' Admin@Example.Test , second@example.test ';
    process.env.PLATFORM_ADMIN_AUTH_IDS = ' Auth-Admin-Id ';
    try {
      expect(isPlatformAdmin({ authId: 'x', email: 'admin@example.test' })).toBe(true);
      expect(isPlatformAdmin({ authId: 'auth-admin-id', email: 'x@example.test' })).toBe(true);
      expect(isPlatformAdmin({ authId: 'x', email: 'owner@alpha.example' })).toBe(false);
      expect(isPlatformAdmin(undefined)).toBe(false);
    } finally {
      delete process.env.PLATFORM_ADMIN_EMAILS;
      delete process.env.PLATFORM_ADMIN_AUTH_IDS;
    }
    expect(isPlatformAdmin({ authId: 'auth-admin-id', email: 'admin@example.test' })).toBe(false);
  });
});

describe('platform admin overview builder', () => {
  it('returns totals, lists, billing and readiness without secret fields', () => {
    const overview = buildPlatformAdminOverview(
      {
        companies: fakeDb.companies,
        users: fakeDb.users,
        jobs: fakeDb.jobs,
        customersTotal: fakeDb.customers.length,
        integrationTokens: fakeDb.integration_tokens,
      },
      {
        paddleConfigured: true,
        paddleEnvironment: 'production',
        resendConfigured: true,
        customerEmailReady: false,
        xeroConfigured: true,
      },
      new Date('2026-12-06T00:00:00.000Z'),
    );

    expect(overview.readOnly).toBe(true);
    expect(overview.totals).toMatchObject({
      companies: 2,
      users: 2,
      activeUsers: 1,
      jobs: 1,
      customers: 3,
      subscriptions: 1,
      activeSubscriptions: 1,
      trialingSubscriptions: 1,
      signupsLast7Days: 1,
      jobsLast30Days: 1,
    });
    expect(overview.companies[0]).toMatchObject({
      name: 'Alpha Solar',
      memberCount: 2,
      activeMemberCount: 1,
      jobCount: 1,
      hasPaddleSubscription: true,
      xeroSyncReady: true,
    });
    expect(overview.users[0].companyName).toBe('Alpha Solar');
    expect(overview.jobs[0].companyName).toBe('Alpha Solar');
    expect(overview.subscriptions[0]).toMatchObject({ plan: 'TEAM', status: 'ACTIVE' });
    expect(overview.recentSignups[0].name).toBe('Alpha Solar');
    expect(overview.recentJobs[0].jobNumber).toBe('SO-1001');
    expect(overview.integrationReadiness).toMatchObject({
      paddleConfigured: true,
      customerEmailReady: false,
      xeroConnectedCompanies: 1,
      xeroTokenCompanies: 1,
      xeroAccountCodeCompanies: 1,
      xeroSyncReadyCompanies: 1,
    });

    const serialized = JSON.stringify(overview);
    for (const secret of [
      'cus_secret',
      'sub_secret',
      'tenant-secret',
      'encrypted-secret-payload',
      'auth-secret-1',
      '87654321',
      '1 Secret Street',
      '99 Private Road',
      '"200"',
      '"090"',
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
});

describe('platform admin API and UI gating', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    process.env.PLATFORM_ADMIN_EMAILS = 'admin@example.test';
    process.env.PLATFORM_ADMIN_AUTH_IDS = 'auth-admin-id';
    const app = express();
    const router = Router();
    registerPlatformAdminRoutes(router);
    app.use('/api', router);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (address && typeof address === 'object') {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    delete process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.PLATFORM_ADMIN_AUTH_IDS;
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  });

  it('requires auth and allowlist, then serves read-only overview', async () => {
    expect((await fetch(`${baseUrl}/api/admin/overview`)).status).toBe(401);

    const denied = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: 'Bearer tenant-token' },
    });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: 'PLATFORM_ADMIN_REQUIRED' });

    for (const token of ['admin-email-token', 'admin-id-token']) {
      const response = await fetch(`${baseUrl}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(response.status).toBe(200);
      const json = (await response.json()) as Record<string, unknown>;
      expect(json.readOnly).toBe(true);
      expect(JSON.stringify(json)).not.toContain('encrypted-secret-payload');
    }
  });

  it('only registers admin route/nav for allowlisted users', () => {
    const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const layout = fs.readFileSync(
      path.join(process.cwd(), 'src/components/Layout.tsx'),
      'utf8',
    );
    const authContext = fs.readFileSync(
      path.join(process.cwd(), 'src/lib/authContext.tsx'),
      'utf8',
    );
    expect(app).toContain('{platformAdmin && <Route path="/admin"');
    expect(layout).toContain('platformAdmin');
    expect(layout).toContain("{ to: '/admin', label: 'Platform Admin'");
    expect(authContext).toContain('setPlatformAdmin(data.isPlatformAdmin === true)');
  });

  it('has a separate admin login page that verifies isPlatformAdmin via /me', () => {
    const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const adminLogin = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/AdminLoginPage.tsx'),
      'utf8',
    );
    const landing = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/LandingPage.tsx'),
      'utf8',
    );
    // Public admin login route; unauthenticated /admin goes there, and
    // the normal installer login is preserved.
    expect(app).toContain('<Route path="/admin/login" element={<AdminLoginPage />} />');
    expect(app).toContain(
      '<Route path="/admin" element={<Navigate to="/admin/login" replace />} />',
    );
    expect(app).toContain('<Route path="/login" element={<AuthPage />} />');
    // Clear platform-admin sign-in, verified against /me before entry.
    expect(adminLogin).toContain('Platform Admin sign-in');
    expect(adminLogin).toContain("fetch('/api/me'");
    expect(adminLogin).toContain('json.isPlatformAdmin !== true');
    expect(adminLogin).toContain("navigate('/admin', { replace: true })");
    // Non-admin accounts are signed back out with an access-denied notice.
    expect(adminLogin).toContain('await signOut()');
    expect(adminLogin).toContain('Access denied. That account is not a platform admin');
    // Discreet footer entry point.
    expect(landing).toContain('<Link to="/admin/login"');
  });
});

describe('admin access-denied flash guard', () => {
  it('shows neutral checking state until /me resolves platform admin', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
    const auth = read('src/lib/authContext.tsx');
    const app = read('src/App.tsx');
    const login = read('src/pages/AdminLoginPage.tsx');
    expect(auth).toContain('platformAdminResolved');
    expect(auth).toContain('setPlatformAdminResolved(true)');
    expect(app).toContain('Checking admin access…');
    expect(app).toContain('platformAdminResolved ?');
    expect(login).toContain('!platformAdminResolved');
    expect(login).toContain('platformAdminResolved && !platformAdmin');
  });
});

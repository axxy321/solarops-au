/**
 * SolarOps AU — Round 6 regression specs.
 *
 * These specs intercept the public config, Supabase Auth token endpoint,
 * and app API in the browser. They need no credentials and never touch a
 * database. Run against a local dev/preview server, for example:
 *   BASE_URL=http://127.0.0.1:4173 npx playwright test tests/e2e/round6.spec.ts
 *
 * npm test excludes tests/e2e/** by design.
 */

import { expect, test, type Page, type Route } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:4173';

const company = {
  id: 'company-1',
  name: 'Round Six Solar Co',
  abn: '12345678012',
  phone: '0400000000',
  email: 'owner@example.com',
  address: '1 Test Street',
  suburb: 'Sydney',
  state: 'NSW',
  postcode: '2000',
  saa_cec_details: '',
  netcc_number: '',
  netcc_status: 'NOT_REGISTERED',
  stc_price_aud: null,
  paddle_customer_id: null,
  paddle_subscription_id: null,
  subscription_plan: 'FREE_TRIAL',
  subscription_status: 'INACTIVE',
  xero_connected: false,
  xero_tenant_id: null,
  logo_url: null,
  next_job_seq: 1001,
  next_invoice_seq: 1001,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const membership = {
  id: 'membership-1',
  company_id: company.id,
  auth_id: 'auth-1',
  full_name: 'Round Six Owner',
  email: 'owner@example.com',
  role: 'OWNER',
  phone: '',
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  company,
};

const customer = {
  id: 'customer-1',
  company_id: company.id,
  first_name: 'Alexandria',
  last_name: 'Longcustomername',
  email: 'alexandria.longcustomername@averylongexampledomain.com.au',
  phone: '0400000000',
  address: '123 Extremely Long Street Name',
  suburb: 'Sydney',
  state: 'NSW',
  postcode: '2000',
  property_type: 'RESIDENTIAL',
  notes: '',
  deleted_at: null,
  created_at: '2026-01-01T00:00:00Z',
};

const reference = {
  zoneRatings: [],
  deeming: [],
  batteryFactors: [],
  dnsps: [
    {
      id: 'dnsp-1',
      dnsps_name: 'South Australian Power Networks',
      state: 'SA',
      standard_export_limit_single_kw: 5,
      standard_export_limit_three_kw: 10,
      portal_url: '',
      required_docs_json: [],
      typical_days_min: 5,
      typical_days_max: 10,
      effective_from: '2026-01-01',
      effective_to: null,
      updated_by_name: 'Round Six Owner',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ],
  stateSchemes: [],
};

const dashboard = {
  kpis: {
    jobsThisMonth: 0,
    totalActiveJobs: 0,
    jobsAwaitingDnsp: 0,
    jobsAwaitingEvidence: 0,
    stcValueReady: 0,
    stcPriceConfigured: false,
    overdueInvoices: 0,
    accreditationsExpiringSoon: 0,
    openComplaints: 0,
  },
  expiringAccreditations: [],
  recentJobs: [],
};

const jobBundle = {
  job: {
    id: 'job-1',
    company_id: company.id,
    customer_id: customer.id,
    job_number: 'SO-1001',
    status: 'LEAD',
    source: 'TEST',
    site_address: customer.address,
    suburb: customer.suburb,
    state: customer.state,
    postcode: customer.postcode,
    dnsps_name: 'Ausgrid',
    phase_type: 'SINGLE',
    existing_system_kw: 0,
    notes: '',
    assigned_installer_id: null,
    assigned_designer_id: null,
    scheduled_date: null,
    archived_at: null,
    created_at: '2026-01-01T00:00:00Z',
    created_by: null,
  },
  customer,
  survey: null,
  design: null,
  quotes: [],
  contract: null,
  dnsp: null,
  install: null,
  equipment: [],
  photos: [],
  stcClaim: null,
  stateSchemes: [],
  handover: null,
  invoices: [],
  services: [],
  complaints: [],
  auditLogs: [],
};

function sessionPayload() {
  return {
    access_token: 'round6-access-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: 'round6-refresh-token',
    user: {
      id: 'auth-1',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'owner@example.com',
      app_metadata: {},
      user_metadata: {},
      created_at: '2026-01-01T00:00:00Z',
    },
  };
}

async function json(route: Route, body: unknown, delayMs = 0) {
  if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

async function mockApi(
  page: Page,
  options: { memberships?: unknown[]; meDelayMs?: number; meFailuresBeforeSuccess?: number; supportDelayMs?: number } = {}
) {
  let meFailuresRemaining = options.meFailuresBeforeSuccess ?? 0;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/config/public') {
      return json(route, {
        supabaseUrl: 'https://round6.supabase.co',
        supabasePublishableKey: 'round6-publishable-key',
        supabaseConfigured: true,
        paddleClientToken: '',
        paddleEnvironment: 'sandbox',
        paddleConfigured: false,
        resendConfigured: false,
        xeroConfigured: false,
      });
    }
    if (path === '/api/me') {
      if (meFailuresRemaining > 0) {
        meFailuresRemaining -= 1;
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Profile temporarily unavailable' }),
        });
        return;
      }
      return json(
        route,
        { memberships: options.memberships ?? [membership], pendingInvites: [] },
        options.meDelayMs ?? 0
      );
    }
    if (path === '/api/dashboard') return json(route, dashboard);
    if (path === '/api/customers') return json(route, { customers: [customer] });
    if (path === '/api/reference') return json(route, reference, options.supportDelayMs ?? 0);
    if (path === '/api/jobs') return json(route, { jobs: [{ ...jobBundle.job, customer }] });
    if (path === '/api/settings/company') {
      return json(
        route,
        {
          company,
          team: [],
          invites: [],
          accreditations: [],
          equipmentLibrary: [],
          priceBook: [],
          billingUsage: { seatsUsed: 1, jobsThisMonth: 0, plans: [] },
          integrations: {
            xero: { connected: false, oauth: { configured: false } },
            paddle: { configured: false, environment: 'sandbox' },
            resend: { configured: false },
          },
        },
        options.supportDelayMs ?? 0
      );
    }
    if (path === '/api/jobs/job-1') return json(route, { bundle: jobBundle, stcValidation: [] });
    return json(route, {});
  });

  await page.route('https://round6.supabase.co/auth/v1/**', async (route) => {
    await json(route, sessionPayload());
  });
}

async function seedSignedIn(page: Page) {
  await page.addInitScript(
    ({ session, snapshot }) => {
      localStorage.setItem('sb-round6-auth-token', JSON.stringify(session));
      localStorage.setItem('solarops:auth-snapshot', JSON.stringify(snapshot));
    },
    {
      session: sessionPayload(),
      snapshot: { memberships: [membership], activeCompanyId: company.id, at: Date.now() },
    }
  );
}

async function expectNoHorizontalOverflow(page: Page, width: number) {
  const metrics = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    documentScrollWidth: document.documentElement.scrollWidth,
    bodyScrollWidth: document.body.scrollWidth,
  }));
  expect(metrics.innerWidth).toBe(width);
  expect(metrics.documentScrollWidth).toBeLessThanOrEqual(width);
  expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(width);
}

async function expectButtonInsideViewport(page: Page, name: string, width: number) {
  const button = page.getByRole('button', { name, exact: true }).first();
  await expect(button).toBeVisible();
  const box = await button.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
}

test.describe('Round 6 — sign-in landing race', () => {
  test('onboarded user waits in signing-in state, then lands on dashboard', async ({ page }) => {
    await mockApi(page, { meDelayMs: 1200 });
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('password123');
    await page.locator('form').getByRole('button', { name: 'Sign In', exact: true }).click();

    await expect(page.getByText('Checking your workspace…')).toBeVisible();
    await expect(page.getByText('Register Your Solar Installation Company')).toHaveCount(0);
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Operations Dashboard')).toBeVisible();
  });

  test('company-less user still lands on onboarding after profile resolves', async ({ page }) => {
    await mockApi(page, { memberships: [], meDelayMs: 600 });
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('password123');
    await page.locator('form').getByRole('button', { name: 'Sign In', exact: true }).click();

    await expect(page.getByText('Checking your workspace…')).toBeVisible();
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByText('Register Your Solar Installation Company')).toBeVisible();
  });
  test('failed profile lookup shows retry instead of onboarding', async ({ page }) => {
    await mockApi(page, { meFailuresBeforeSuccess: 1 });
    await page.goto(`${BASE_URL}/login`);
    await page.getByLabel('Work Email').fill('owner@example.com');
    await page.getByLabel('Password').fill('password123');
    await page.locator('form').getByRole('button', { name: 'Sign In', exact: true }).click();

    await expect(page.getByText('Couldn’t load your workspace')).toBeVisible();
    await expect(page.getByText('Register Your Solar Installation Company')).toHaveCount(0);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Operations Dashboard')).toBeVisible();
  });
});

for (const width of [375, 540]) {
  test.describe(`Round 6 — phone overflow at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockApi(page);
      await seedSignedIn(page);
    });

    test('customers card keeps Edit and Archive inside the viewport', async ({ page }) => {
      await page.goto(`${BASE_URL}/customers`);
      await expect(page.getByRole('button', { name: 'Alexandria Longcustomername' }).first()).toBeVisible();
      await expectNoHorizontalOverflow(page, width);
      await expectButtonInsideViewport(page, 'Edit', width);
      await expectButtonInsideViewport(page, 'Archive', width);
    });

    test('dashboard, jobs, customers and settings have no horizontal overflow', async ({ page }) => {
      for (const [path, text] of [
        ['/dashboard', 'Operations Dashboard'],
        ['/jobs', 'SO-1001'],
        ['/customers', 'Alexandria Longcustomername'],
        ['/settings', 'Company Profile'],
      ] as const) {
        await page.goto(`${BASE_URL}${path}`);
        await expect(page.getByText(text).first()).toBeVisible();
        await expectNoHorizontalOverflow(page, width);
      }
    });

    test('reference DNSP card keeps Save inside the viewport', async ({ page }) => {
      await page.goto(`${BASE_URL}/admin/reference`);
      await page.getByRole('button', { name: /DNSPs/ }).click();
      await expect(page.getByRole('heading', { name: 'South Australian Power Networks' })).toBeVisible();
      await expect(page.getByLabel('1-Phase Limit (kW)')).toBeVisible();
      await expect(page.getByLabel('3-Phase Limit (kW)')).toBeVisible();
      await expectNoHorizontalOverflow(page, width);
      await expectButtonInsideViewport(page, 'Save', width);
    });
  });
}

test('job detail renders before slow reference/settings support calls finish', async ({ page }) => {
  await mockApi(page, { supportDelayMs: 1500 });
  await seedSignedIn(page);
  await page.goto(`${BASE_URL}/jobs/job-1`);
  await expect(page.getByText('SO-1001')).toBeVisible({ timeout: 1000 });
});

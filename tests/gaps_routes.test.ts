import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiRouter } from '../server/routes.ts';
import { createAcceptanceSnapshot, verifyAcceptanceSnapshot } from '../server/acceptance.ts';
import {
  billingAccessForCompany,
  contractSnapshot,
  deadlineQueueForPage,
  deriveInvoiceState,
  designChecksForPage,
  encryptionKeyMaterial,
  isMissingSchemaError,
  jobDecisionForCompany,
  operationsReports,
  paddleCompanyPatch,
  quoteSnapshot,
  sanitizeExportRows,
  seatDecisionForCompany,
  summarizeJobMoney,
  xeroConfiguration,
} from '../server/gapClosure.ts';

describe('migration-002 tolerance detection', () => {
  it('recognises missing table/column errors only', () => {
    expect(isMissingSchemaError({ code: 'PGRST205', message: 'x' })).toBe(true);
    expect(isMissingSchemaError({ code: 'PGRST204', message: 'x' })).toBe(true);
    expect(
      isMissingSchemaError({ message: "Could not find the 'gross_amount' column in the schema cache" })
    ).toBe(true);
    expect(isMissingSchemaError({ code: '23505', message: 'duplicate key' })).toBe(false);
    expect(isMissingSchemaError(null)).toBe(false);
  });

  it('migration 002 creates the gap tables with RLS and no plaintext token column', () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/002_gap_closure.sql'),
      'utf8'
    );
    for (const table of [
      'invoice_payments',
      'invoice_credits',
      'acceptance_links',
      'integration_tokens',
      'data_requests',
      'lead_tasks',
      'communication_logs',
      'schedule_events',
      'inventory_items',
      'inventory_reservations',
    ]) {
      expect(sql).toContain(`public.${table}`);
    }
    expect(sql).toContain('encrypted_payload');
    expect(sql).toContain('token_hash');
    expect(sql).not.toMatch(/access_token\s+text/);
    expect(sql).toContain('enable row level security');
  });
});

describe('money derivation from DB rows', () => {
  const invoice = {
    id: 'inv-1',
    invoice_kind: 'FINAL',
    gross_amount: 11000,
    deposit_applied: 1000,
    total: 10000,
    status: 'SENT',
    due_date: '2026-12-01',
  };

  it('derives partial payment, balance and overdue state', () => {
    const derived = deriveInvoiceState(
      invoice,
      [{ id: 'p1', invoice_id: 'inv-1', amount: 4000 }],
      [],
      '2026-12-06'
    );
    expect(derived.amountPaidAud).toBe(4000);
    expect(derived.balanceDueAud).toBe(6000);
    expect(derived.derivedStatus).toBe('OVERDUE');
    expect(derived.daysOverdue).toBe(5);
    expect(derived.reminderReady).toBe(true);
  });

  it('credits reduce balance and refunds reopen it', () => {
    const derived = deriveInvoiceState(
      invoice,
      [{ id: 'p1', invoice_id: 'inv-1', amount: 10000 }],
      [
        { id: 'c1', invoice_id: 'inv-1', kind: 'CREDIT', amount: 500 },
        { id: 'c2', invoice_id: 'inv-1', kind: 'REFUND', amount: 1000 },
      ],
      '2026-11-20'
    );
    // 10000 total - 500 credit - (10000 paid - 1000 refund) = 500 due
    expect(derived.balanceDueAud).toBe(500);
    expect(derived.derivedStatus).toBe('PARTIALLY_PAID');
  });

  it('legacy PAID invoices without payment rows count as paid', () => {
    const derived = deriveInvoiceState(
      { id: 'old', total: 5500, status: 'PAID', due_date: '2026-01-01' },
      [],
      [],
      '2026-12-06'
    );
    expect(derived.balanceDueAud).toBe(0);
    expect(derived.derivedStatus).toBe('PAID');
    expect(derived.reminderReady).toBe(false);
  });

  it('job summary caps invoicing at the accepted quote and counts deposit once', () => {
    const summary = summarizeJobMoney({
      contractTotalAud: 11000,
      depositAud: 1100,
      invoices: [
        { id: 'd', invoice_kind: 'DEPOSIT', gross_amount: 1100, total: 1100, status: 'PAID' },
        { id: 'f', invoice_kind: 'FINAL', gross_amount: 9900, total: 9900, status: 'SENT' },
      ],
      payments: [{ id: 'p', invoice_id: 'd', amount: 1100 }],
      credits: [],
    });
    expect(summary.grossInvoicedAud).toBe(11000);
    expect(summary.remainingToInvoiceAud).toBe(0);
    expect(summary.isFullyInvoiced).toBe(true);
    expect(summary.balanceDueAud).toBe(9900);
    expect(summary.issues).toEqual([]);
  });
});

describe('billing enforcement mapping', () => {
  const legacy = {
    id: 'c1',
    created_at: '2026-12-05T00:00:00.000Z',
    subscription_plan: 'FREE_TRIAL',
    subscription_status: 'INACTIVE',
    trial_ends_at: null,
    paddle_customer_id: null,
    paddle_subscription_id: null,
  };

  it('grandfathers pre-enforcement workspaces instead of locking them out', () => {
    const access = billingAccessForCompany(legacy, new Date('2026-12-06T00:00:00Z'));
    expect(access.allowed).toBe(true);
    expect(access.code).toBe('LEGACY_GRANDFATHERED');
    expect(seatDecisionForCompany(legacy, 50).allowed).toBe(true);
    expect(jobDecisionForCompany(legacy, 500).allowed).toBe(true);
  });

  it('enforces trial expiry, seat and job limits once a trial exists', () => {
    const trialing = {
      ...legacy,
      subscription_status: 'TRIALING',
      trial_ends_at: '2026-12-20T00:00:00.000Z',
    };
    expect(billingAccessForCompany(trialing, new Date('2026-12-06T00:00:00Z')).allowed).toBe(true);
    const expired = billingAccessForCompany(trialing, new Date('2026-12-21T00:00:00Z'));
    expect(expired.allowed).toBe(false);
    expect(expired.code).toBe('TRIAL_EXPIRED');
    expect(seatDecisionForCompany(trialing, 2, new Date('2026-12-06T00:00:00Z')).allowed).toBe(false);
    expect(jobDecisionForCompany(trialing, 25, new Date('2026-12-06T00:00:00Z')).allowed).toBe(false);
  });

  it('past-due patch records a 7-day grace window', () => {
    const patch = paddleCompanyPatch({
      companyId: 'c1',
      planId: 'TEAM',
      status: 'PAST_DUE',
      paddleCustomerId: 'cus_1',
      paddleSubscriptionId: 'sub_1',
      trialEndsAt: null,
      currentPeriodEndsAt: '2027-01-01T00:00:00.000Z',
      pastDueSince: '2026-12-06T00:00:00.000Z',
      pausedAt: null,
      canceledAt: null,
      lastEventId: 'evt_1',
      lastEventAt: '2026-12-06T00:00:00.000Z',
    });
    expect(patch.subscription_status).toBe('PAST_DUE');
    expect(patch.billing_grace_until).toBe('2026-12-13T00:00:00.000Z');
  });
});

describe('acceptance snapshots and export sanitisation', () => {
  const company = { name: 'Test Solar Co', abn: '12345678012', email: 'a@example.com' };
  const job = {
    job_number: 'SO-1001',
    site_address: '1 Test St',
    suburb: 'Sydney',
    state: 'NSW',
    postcode: '2000',
  };
  const customer = { first_name: 'Test', last_name: 'Customer', email: 'c@example.com' };
  const quote = {
    id: 'q1',
    version: 2,
    system_kw: 6.6,
    total_payable: 11000,
    stc_count: 45,
    valid_until: '2027-01-01',
    calculation_breakdown_json: { zone: 3 },
  };

  it('quote/contract snapshots hash-verify and contain no undefined', () => {
    const qs = quoteSnapshot(company, job, customer, quote);
    const snap = createAcceptanceSnapshot(qs);
    expect(verifyAcceptanceSnapshot(snap, qs)).toBe(true);
    expect(JSON.stringify(qs)).not.toContain('undefined');
    const cs = contractSnapshot(company, job, customer, quote, {
      depositAmountAud: 1100,
      termsVersion: 'v1.0-AU-NETCC',
    });
    expect((cs as any).contract.depositAmountAud).toBe(1100);
    expect(createAcceptanceSnapshot(cs).sha256).not.toBe(snap.sha256);
  });

  it('export strips auth ids, invite tokens and acceptance token hashes', () => {
    expect(sanitizeExportRows('users', [{ id: '1', auth_id: 'secret', email: 'a@b.c' }])).toEqual([
      { id: '1', email: 'a@b.c' },
    ]);
    expect(sanitizeExportRows('team_invites', [{ id: '1', token: 'secret' }])).toEqual([{ id: '1' }]);
    expect(sanitizeExportRows('acceptance_links', [{ id: '1', token_hash: 'secret' }])).toEqual([
      { id: '1' },
    ]);
  });
});

describe('xero configuration truthfulness', () => {
  it('is not ready without encryption key and state secret', () => {
    const config = xeroConfiguration({
      XERO_CLIENT_ID: 'id',
      XERO_CLIENT_SECRET: 'secret',
      XERO_REDIRECT_URI: 'https://example.com/callback',
    });
    expect(config.oauthConfigured).toBe(true);
    expect(config.readyToConnect).toBe(false);
    expect(config.missing).toContain('INTEGRATION_TOKEN_ENCRYPTION_KEY');
    expect(config.missing).toContain('OAUTH_STATE_SECRET');
  });

  it('accepts a 64-hex encryption key', () => {
    const key = 'a'.repeat(64);
    expect(encryptionKeyMaterial({ INTEGRATION_TOKEN_ENCRYPTION_KEY: key })).toEqual({
      value: key,
      encoding: 'hex',
    });
    const config = xeroConfiguration({
      XERO_CLIENT_ID: 'id',
      XERO_CLIENT_SECRET: 'secret',
      XERO_REDIRECT_URI: 'https://example.com/callback',
      INTEGRATION_TOKEN_ENCRYPTION_KEY: key,
      OAUTH_STATE_SECRET: 's'.repeat(40),
    });
    expect(config.readyToConnect).toBe(true);
  });
});

describe('operations mapping', () => {
  it('reports receivables from balances, deadlines and design warnings', () => {
    const reports = operationsReports({
      jobs: [{ id: 'j1', job_number: 'SO-1', status: 'CONTRACT' }],
      quotes: [
        {
          job_id: 'j1',
          status: 'ACCEPTED',
          total_payable: 11000,
          panel_cost: 4000,
          inverter_cost: 1500,
          battery_cost: 0,
          labour_cost: 2000,
          other_cost: 500,
        },
      ],
      invoices: [
        { id: 'i1', status: 'PARTIALLY_PAID', total: 10000, due_date: '2026-12-01' },
      ],
      payments: [{ id: 'p1', invoice_id: 'i1', amount: 4000 }],
      credits: [],
      stcClaims: [{ claim_status: 'READY', stc_count: 45, stc_value: 1800, created_at: '2026-11-01' }],
      tasks: [{ id: 't1', status: 'OPEN', due_at: '2026-12-01T00:00:00Z' }],
      inventory: [{ id: 'inv', quantity_on_hand: 10, quantity_reserved: 3, unit_cost_aud: 100, reorder_level: 2 }],
      services: [],
      now: new Date('2026-12-06T00:00:00Z'),
    });
    expect(reports.receivablesAud).toBe(6000);
    expect(reports.overdueInvoices).toBe(1);
    expect(reports.openTasks).toBe(1);
    expect(reports.margin.revenueAud).toBe(11000);

    const deadlines = deadlineQueueForPage({
      dnsp: [{ id: 'd1', job_id: 'j1', status: 'SUBMITTED', submitted_at: '2026-11-01', dnsps_name: 'Ausgrid' }],
      stc: [],
      schemes: [],
      jobs: [{ id: 'j1', job_number: 'SO-1' }],
      now: new Date('2026-12-06T00:00:00Z'),
    });
    expect(deadlines[0]).toMatchObject({ type: 'DNSP', jobNumber: 'SO-1', state: 'OVERDUE' });

    const checks = designChecksForPage({
      jobs: [{ id: 'j1', job_number: 'SO-1', phase_type: 'SINGLE' }],
      designs: [
        {
          job_id: 'j1',
          system_kw: 6.6,
          panel_qty: 15,
          panel_kw_each: 0.44,
          inverter_kw: 3,
          inverter_qty: 1,
          export_limit_kw: 5,
        },
      ],
    });
    expect(checks.some((c) => c.key === 'dc_ac_ratio')).toBe(true);
  });
});

describe('gap routes HTTP surface', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use((req, res, next) => {
      if (req.path === '/api/webhooks/paddle') return next();
      return express.json({ limit: '4mb' })(req, res, next);
    });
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

  it('protects every new authenticated gap route', async () => {
    const requests: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/operations' },
      { method: 'POST', path: '/api/operations/tasks', body: {} },
      { method: 'POST', path: '/api/operations/communications', body: {} },
      { method: 'POST', path: '/api/operations/schedule-events', body: {} },
      { method: 'POST', path: '/api/operations/inventory', body: {} },
      { method: 'POST', path: '/api/operations/inventory/reservations', body: {} },
      { method: 'GET', path: '/api/jobs/00000000-0000-0000-0000-000000000000/money' },
      { method: 'POST', path: '/api/jobs/00000000-0000-0000-0000-000000000000/credits', body: {} },
      { method: 'POST', path: '/api/jobs/00000000-0000-0000-0000-000000000000/acceptance-links', body: {} },
      { method: 'POST', path: '/api/invoices/00000000-0000-0000-0000-000000000000/remind' },
      { method: 'POST', path: '/api/invoices/00000000-0000-0000-0000-000000000000/xero-sync' },
      { method: 'PATCH', path: '/api/settings/members/00000000-0000-0000-0000-000000000000', body: {} },
      { method: 'DELETE', path: '/api/settings/members/00000000-0000-0000-0000-000000000000' },
      { method: 'GET', path: '/api/settings/data-export' },
      { method: 'POST', path: '/api/settings/data-requests', body: {} },
      { method: 'PATCH', path: '/api/services/00000000-0000-0000-0000-000000000000', body: {} },
    ];
    for (const spec of requests) {
      const res = await fetch(`${baseUrl}${spec.path}`, {
        method: spec.method,
        headers: spec.body ? { 'Content-Type': 'application/json' } : undefined,
        body: spec.body ? JSON.stringify(spec.body) : undefined,
      });
      expect(res.status, `${spec.method} ${spec.path}`).toBe(401);
    }
  });

  it('public acceptance rejects malformed tokens without leaking state', async () => {
    const res = await fetch(`${baseUrl}/api/public/accept/not-a-real-token`);
    expect(res.status).toBe(404);
    const post = await fetch(`${baseUrl}/api/public/accept/not-a-real-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ signer_name: 'Test', signer_email: 'a@b.com', consent_checked: true }),
    });
    expect(post.status).toBe(404);
  });

  it('xero callback requires code and signed state', async () => {
    const res = await fetch(`${baseUrl}/api/integrations/xero/callback`);
    expect(res.status).toBe(400);
  });
});

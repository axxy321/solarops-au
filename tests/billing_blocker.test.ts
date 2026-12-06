import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { billingAccessForCompany } from '../server/gapClosure.ts';

const base = {
  id: 'c-new',
  subscription_plan: 'FREE_TRIAL',
  subscription_status: 'INACTIVE',
  trial_ends_at: null,
  paddle_customer_id: null,
  paddle_subscription_id: null,
};

describe('billing blocker', () => {
  it('does not grandfather a new workspace with no plan', () => {
    const access = billingAccessForCompany(
      { ...base, created_at: '2026-12-07T00:00:00.000Z' },
      new Date('2026-12-07T01:00:00Z')
    );
    expect(access).toMatchObject({ allowed: false, code: 'NO_SUBSCRIPTION', grandfathered: false });
  });

  it('grandfathers only pre-cutoff or allowlisted workspaces explicitly', () => {
    expect(
      billingAccessForCompany({ ...base, created_at: '2026-12-05T00:00:00.000Z' })
    ).toMatchObject({ allowed: true, code: 'LEGACY_GRANDFATHERED', grandfathered: true });
    process.env.BILLING_GRANDFATHERED_COMPANY_IDS = 'c-new';
    try {
      expect(
        billingAccessForCompany({ ...base, created_at: '2026-12-07T00:00:00.000Z' })
      ).toMatchObject({ allowed: true, grandfathered: true });
    } finally {
      delete process.env.BILLING_GRANDFATHERED_COMPANY_IDS;
    }
  });

  it('blocks expired trial and past-due after grace, allows grace window', () => {
    expect(
      billingAccessForCompany(
        { ...base, subscription_status: 'TRIALING', trial_ends_at: '2026-12-20T00:00:00.000Z', created_at: '2026-12-06T00:00:00.000Z' },
        new Date('2026-12-21T00:00:00Z')
      )
    ).toMatchObject({ allowed: false, code: 'TRIAL_EXPIRED' });
    const pastDue = {
      ...base,
      subscription_plan: 'SOLO',
      subscription_status: 'PAST_DUE',
      subscription_past_due_since: '2026-12-01T00:00:00.000Z',
      paddle_subscription_id: 'sub_1',
      created_at: '2026-12-06T00:00:00.000Z',
    };
    expect(billingAccessForCompany(pastDue, new Date('2026-12-05T00:00:00Z')).allowed).toBe(true);
    expect(billingAccessForCompany(pastDue, new Date('2026-12-09T00:00:00Z'))).toMatchObject({
      allowed: false,
      code: 'PAST_DUE_GRACE_EXPIRED',
    });
  });

  it('server blocks mutations with 402 while reads/export/checkout stay exempt', () => {
    const mw = fs.readFileSync(path.join(process.cwd(), 'server/middleware.ts'), 'utf8');
    expect(mw).toContain("res.status(402)");
    expect(mw).toContain("'BILLING_REQUIRED'");
    expect(mw).toContain("method === 'GET'");
    expect(mw).toContain("'/billing/paddle/checkout'");
    expect(mw).toContain("'/settings/data-requests'");
    expect(mw).not.toContain("path === '/settings/company'");
    const gap = fs.readFileSync(path.join(process.cwd(), 'server/gapRoutes.ts'), 'utf8');
    expect(gap).toContain("code: 'BILLING_REQUIRED'");
    expect(gap).toContain('billingAccessForCompany(billingCompany as Row)');
  });

  it('buy-plan popup lists all AUD prices with Paddle checkout', () => {
    const modal = fs.readFileSync(
      path.join(process.cwd(), 'src/components/BillingBlockerModal.tsx'),
      'utf8'
    );
    for (const price of ['$19 AUD', '$129 AUD', '$299 AUD', '$599 AUD']) {
      expect(modal).toContain(price);
    }
    expect(modal).toContain('/billing/paddle/checkout');
    expect(modal).toContain('read-only');
    expect(modal).toContain('export');
  });
});

describe('billing fail-closed dates', () => {
  it('blocks paused/canceled and unknown trial/past-due dates', () => {
    for (const status of ['PAUSED','CANCELED']) expect(billingAccessForCompany({...base,subscription_plan:'SOLO',subscription_status:status,created_at:'2026-12-07T00:00:00.000Z'})).toMatchObject({allowed:false});
    expect(billingAccessForCompany({...base,subscription_status:'TRIALING',trial_ends_at:null,created_at:'2026-12-07T00:00:00.000Z'})).toMatchObject({allowed:false,code:'TRIAL_END_UNKNOWN'});
    expect(billingAccessForCompany({...base,subscription_plan:'SOLO',subscription_status:'PAST_DUE',subscription_past_due_since:null,created_at:'2026-12-07T00:00:00.000Z'})).toMatchObject({allowed:false,code:'PAST_DUE_GRACE_EXPIRED'});
  });
});

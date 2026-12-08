import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { billingAccessForCompany } from '../server/gapClosure.ts';
import { getPaddlePlans } from '../server/integrations.ts';
import { PRICING_PLANS, planPriceLabel } from '../src/shared/pricing.ts';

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
    // Round 33: the modal carries no price literals of its own — it
    // renders the shared plans. The rendered labels are pinned at
    // runtime from the shared module, so this still fails if a price
    // ever changes or a plan goes missing from the popup.
    expect(modal).toContain("from '../shared/pricing.ts'");
    expect(modal).toContain('PRICING_PLANS.map');
    expect(modal).not.toContain('const PLANS = [');
    for (const price of ['$5 AUD', '$99 AUD', '$249 AUD', '$499 AUD']) {
      expect(PRICING_PLANS.map(planPriceLabel)).toContain(price);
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

describe('Dec 2026 repricing ($5/job, $99/$249/$499 monthly)', () => {
  it('server plan labels match the new live Paddle prices', () => {
    // Round 33: getPaddlePlans() derives its rows from the shared
    // pricing module, so the labels are asserted at runtime — a source
    // grep would miss a drift introduced through the shared module.
    expect(getPaddlePlans().map((p) => p.priceLabel).sort()).toEqual(
      ['$249 AUD', '$499 AUD', '$5 AUD', '$99 AUD'].sort(),
    );
    for (const old of ['$19 AUD', '$129 AUD', '$299 AUD', '$599 AUD']) {
      expect(getPaddlePlans().map((p) => p.priceLabel)).not.toContain(old);
    }
  });
  it('prerender script carries no old prices', () => {
    const script = fs.readFileSync(path.join(process.cwd(), 'scripts/prerender-public.mjs'), 'utf8');
    for (const old of ['$19 AUD', '$129', '$299', '$599']) expect(script).not.toContain(old);
    for (const label of ['$5 AUD', '$99 AUD', '$249 AUD', '$499 AUD']) expect(script).toContain(label);
  });
  it('landing JSON-LD offers match the new prices', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    const software = ld['@graph'].find((n: any) => n['@type'] === 'SoftwareApplication');
    expect(software.offers.map((o: any) => o.price)).toEqual(['5', '99', '249', '499']);
  });
});

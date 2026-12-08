import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { getPaddlePlans } from '../server/integrations.ts';
import { PLAN_LIMITS } from '../server/integrationLifecycle.ts';
import { priceIdToPlanFromEnv } from '../server/gapClosure.ts';
import {
  getPricingPlan,
  planBillingCadence,
  planJobsSlash,
  planLimits,
  planModalCadence,
  planModalDetail,
  planPriceLabel,
  planPricePerPeriod,
  PRICING_PLANS,
} from '../src/shared/pricing.ts';
import {
  PLAN_INTENT_LABELS,
  PLAN_INTENT_PRICE_LABELS,
} from '../src/shared/planIntent.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const STALE_PRICES = ['$19', '$129', '$299', '$599'];

// Round 33 — pricing unify ONLY. Round 32 made src/shared/pricing.ts
// the single source for the public pages, but the in-app
// BillingBlockerModal, the server Paddle plans, the plan-intent price
// labels, the enforcement limits and the Paddle price-id mapping each
// still carried their own hardcoded copy of the same prices and
// seat/job limits. This round moves all of them onto the shared
// module: no price change ($5/job, $99/$249/$499 AUD), no Paddle or
// billing-logic change, no personal name, no mock data. The per-surface
// spellings ("25 jobs / month" on the billing card, "25 jobs/month" in
// the modal, "per job created" vs "per job") are derived from the
// shared numeric limits + cadence by helpers in pricing.ts, and the
// tests below pin every surface's rendered strings byte-identical to
// before the move.
describe('Round 33 — shared pricing module is the single source', () => {
  it('carries exactly the four live plans with prices and limits', () => {
    expect(
      PRICING_PLANS.map((p) => [
        p.id,
        p.name,
        p.price,
        p.priceAud,
        p.cadence,
        p.unit,
        p.seats,
        p.seatsLimit,
        p.jobs,
        p.jobsPerMonth,
        p.paddlePriceIdEnvVar,
      ]),
    ).toEqual([
      [
        'PAY_PER_JOB',
        'Pay Per Job',
        '$5',
        5,
        'job',
        'AUD / job',
        'Unlimited seats',
        null,
        'Billed per active job',
        null,
        'PADDLE_PRICE_ID_PAY_PER_JOB',
      ],
      [
        'SOLO',
        'Solo',
        '$99',
        99,
        'month',
        'AUD / month',
        'Up to 2 seats',
        2,
        '25 jobs per month',
        25,
        'PADDLE_PRICE_ID_SOLO',
      ],
      [
        'TEAM',
        'Team',
        '$249',
        249,
        'month',
        'AUD / month',
        'Up to 8 seats',
        8,
        '100 jobs per month',
        100,
        'PADDLE_PRICE_ID_TEAM',
      ],
      [
        'BUSINESS',
        'Business',
        '$499',
        499,
        'month',
        'AUD / month',
        'Up to 20 seats',
        20,
        'Unlimited jobs',
        null,
        'PADDLE_PRICE_ID_BUSINESS',
      ],
    ]);
    expect(getPricingPlan('SOLO')?.name).toBe('Solo');
    expect(getPricingPlan('BOGUS')).toBeUndefined();
    expect(planLimits(getPricingPlan('TEAM')!)).toEqual({ seats: 8, jobsPerMonth: 100 });
    expect(planLimits(getPricingPlan('PAY_PER_JOB')!)).toEqual({ seats: null, jobsPerMonth: null });
  });

  it('helpers produce every surface spelling from the shared facts', () => {
    const byId = Object.fromEntries(PRICING_PLANS.map((p) => [p.id, p]));
    expect(PRICING_PLANS.map(planPriceLabel)).toEqual(['$5 AUD', '$99 AUD', '$249 AUD', '$499 AUD']);
    expect(PRICING_PLANS.map(planPricePerPeriod)).toEqual([
      '$5 AUD / job',
      '$99 AUD / month',
      '$249 AUD / month',
      '$499 AUD / month',
    ]);
    expect(PRICING_PLANS.map(planBillingCadence)).toEqual([
      'per job created',
      'per month',
      'per month',
      'per month',
    ]);
    expect(PRICING_PLANS.map(planModalCadence)).toEqual(['per job', 'per month', 'per month', 'per month']);
    expect(PRICING_PLANS.map(planJobsSlash)).toEqual([
      'Billed per active job',
      '25 jobs / month',
      '100 jobs / month',
      'Unlimited jobs',
    ]);
    expect(PRICING_PLANS.map(planModalDetail)).toEqual([
      'Unlimited seats · billed per active job',
      'Up to 2 seats · 25 jobs/month',
      'Up to 8 seats · 100 jobs/month',
      'Up to 20 seats · unlimited jobs',
    ]);
    // The billing-card audience is the public one except Pay Per Job,
    // whose card wording is preserved from before the move.
    expect(byId.PAY_PER_JOB.billingAudience).toBe('For seasonal or low-volume compliance packs');
    expect(byId.SOLO.billingAudience).toBeUndefined();
    expect(byId.SOLO.audience).toBe('For owner-operator accredited installers');
  });

  it('has no stale prices and no personal name', () => {
    for (const f of [
      'src/shared/pricing.ts',
      'src/components/BillingBlockerModal.tsx',
      'server/integrations.ts',
      'src/shared/planIntent.ts',
      'server/integrationLifecycle.ts',
      'server/gapClosure.ts',
    ]) {
      const src = read(f);
      for (const stale of STALE_PRICES) expect(src, `${f} ${stale}`).not.toContain(stale);
      expect(src, f).not.toContain('Ankur');
    }
  });
});

describe('Round 33 — server Paddle plans derive from the shared module', () => {
  it('getPaddlePlans() returns the exact pre-move rows, same order', () => {
    // No Paddle price ids are configured in the test env; pin that
    // explicitly so a leaked env var cannot make this test order- or
    // value-dependent.
    const saved: Record<string, string | undefined> = {};
    for (const name of [
      'PADDLE_PRICE_ID_SOLO',
      'PADDLE_PRICE_ID_TEAM',
      'PADDLE_PRICE_ID_BUSINESS',
      'PADDLE_PRICE_ID_PAY_PER_JOB',
    ]) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
    try {
      expect(getPaddlePlans()).toEqual([
      {
        id: 'SOLO',
        name: 'Solo',
        audience: 'For owner-operator accredited installers',
        priceLabel: '$99 AUD',
        cadence: 'per month',
        seatsIncluded: 'Up to 2 seats',
        jobsIncluded: '25 jobs / month',
        priceIdEnvVar: 'PADDLE_PRICE_ID_SOLO',
        priceId: null,
      },
      {
        id: 'TEAM',
        name: 'Team',
        audience: 'For growing 2–8 person solar crews',
        priceLabel: '$249 AUD',
        cadence: 'per month',
        seatsIncluded: 'Up to 8 seats',
        jobsIncluded: '100 jobs / month',
        priceIdEnvVar: 'PADDLE_PRICE_ID_TEAM',
        priceId: null,
      },
      {
        id: 'BUSINESS',
        name: 'Business',
        audience: 'For multi-crew residential & battery teams',
        priceLabel: '$499 AUD',
        cadence: 'per month',
        seatsIncluded: 'Up to 20 seats',
        jobsIncluded: 'Unlimited jobs',
        priceIdEnvVar: 'PADDLE_PRICE_ID_BUSINESS',
        priceId: null,
      },
      {
        id: 'PAY_PER_JOB',
        name: 'Pay Per Job',
        audience: 'For seasonal or low-volume compliance packs',
        priceLabel: '$5 AUD',
        cadence: 'per job created',
        seatsIncluded: 'Unlimited seats',
        jobsIncluded: 'Billed per active job',
        priceIdEnvVar: 'PADDLE_PRICE_ID_PAY_PER_JOB',
        priceId: null,
      },
      ]);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it('reads the Paddle price ids from the shared env-var names', () => {
    process.env.PADDLE_PRICE_ID_SOLO = 'pri_solo_test';
    process.env.PADDLE_PRICE_ID_PAY_PER_JOB = 'pri_ppj_test';
    try {
      const plans = getPaddlePlans();
      expect(plans.find((p) => p.id === 'SOLO')?.priceId).toBe('pri_solo_test');
      expect(plans.find((p) => p.id === 'PAY_PER_JOB')?.priceId).toBe('pri_ppj_test');
      expect(plans.find((p) => p.id === 'TEAM')?.priceId).toBeNull();
    } finally {
      delete process.env.PADDLE_PRICE_ID_SOLO;
      delete process.env.PADDLE_PRICE_ID_PAY_PER_JOB;
    }
  });

  it('server/integrations.ts carries no hardcoded plan copy', () => {
    const src = read('server/integrations.ts');
    expect(src).toContain("from '../src/shared/pricing.ts'");
    expect(src).toContain('getPricingPlan');
    expect(src).not.toContain("priceLabel: '$");
    expect(src).not.toContain("jobsIncluded: '");
    expect(src).not.toContain("seatsIncluded: '");
    expect(src).not.toContain('PADDLE_PRICE_ID_');
    expect(src).toContain('createPaddleTransaction');
  });
});

describe('Round 33 — blocker modal and plan intent derive from the shared module', () => {
  it('BillingBlockerModal renders the shared plans, no local copy', () => {
    const modal = read('src/components/BillingBlockerModal.tsx');
    expect(modal).toContain("from '../shared/pricing.ts'");
    expect(modal).toContain('PRICING_PLANS.map');
    expect(modal).toContain('planPriceLabel(plan)');
    expect(modal).toContain('planModalCadence(plan)');
    expect(modal).toContain('planModalDetail(plan)');
    expect(modal).not.toContain('const PLANS = [');
    expect(modal).not.toContain("price: '$");
    expect(modal).not.toContain("cadence: 'per ");
    expect(modal).not.toContain("detail: '");
    // Checkout behaviour untouched: same endpoint, same planId.
    expect(modal).toContain("'/billing/paddle/checkout'");
    expect(modal).toContain('JSON.stringify({ planId })');
    // The modal's rendered rows, recomputed from the shared module the
    // way the component renders them, match the pre-move literals.
    expect(
      PRICING_PLANS.map((p) => [p.name, planPriceLabel(p), planModalCadence(p), planModalDetail(p)]),
    ).toEqual([
      ['Pay Per Job', '$5 AUD', 'per job', 'Unlimited seats · billed per active job'],
      ['Solo', '$99 AUD', 'per month', 'Up to 2 seats · 25 jobs/month'],
      ['Team', '$249 AUD', 'per month', 'Up to 8 seats · 100 jobs/month'],
      ['Business', '$499 AUD', 'per month', 'Up to 20 seats · unlimited jobs'],
    ]);
  });

  it('plan-intent labels and prices derive from the shared module', () => {
    expect(PLAN_INTENT_LABELS).toEqual({
      SOLO: 'Solo',
      TEAM: 'Team',
      BUSINESS: 'Business',
      PAY_PER_JOB: 'Pay Per Job',
    });
    expect(PLAN_INTENT_PRICE_LABELS).toEqual({
      SOLO: '$99 AUD / month',
      TEAM: '$249 AUD / month',
      BUSINESS: '$499 AUD / month',
      PAY_PER_JOB: '$5 AUD / job',
    });
    const src = read('src/shared/planIntent.ts');
    expect(src).toContain("from './pricing.ts'");
    expect(src).not.toContain("SOLO: '$99");
    expect(src).not.toContain("PAY_PER_JOB: '$5");
  });
});

describe('Round 33 — limits and price-id mapping derive from the shared module', () => {
  it('PLAN_LIMITS match the shared numeric limits; FREE_TRIAL mirrors SOLO', () => {
    expect(PLAN_LIMITS).toEqual({
      FREE_TRIAL: { seats: 2, jobsPerMonth: 25 },
      PAY_PER_JOB: { seats: null, jobsPerMonth: null },
      SOLO: { seats: 2, jobsPerMonth: 25 },
      TEAM: { seats: 8, jobsPerMonth: 100 },
      BUSINESS: { seats: 20, jobsPerMonth: null },
    });
    for (const plan of PRICING_PLANS) {
      expect(PLAN_LIMITS[plan.id]).toEqual(planLimits(plan));
    }
  });

  it('priceIdToPlanFromEnv uses the shared env-var names', () => {
    expect(
      priceIdToPlanFromEnv({
        PADDLE_PRICE_ID_SOLO: 'pri_1',
        PADDLE_PRICE_ID_TEAM: 'pri_2',
        PADDLE_PRICE_ID_BUSINESS: 'pri_3',
        PADDLE_PRICE_ID_PAY_PER_JOB: 'pri_4',
      }),
    ).toEqual({ pri_1: 'SOLO', pri_2: 'TEAM', pri_3: 'BUSINESS', pri_4: 'PAY_PER_JOB' });
    expect(priceIdToPlanFromEnv({})).toEqual({});
    const src = read('server/gapClosure.ts');
    expect(src).toContain("from '../src/shared/pricing.ts'");
    expect(src).not.toContain('PADDLE_PRICE_ID_');
  });

  it('no duplicated hardcoded price remains in any unified file', () => {
    for (const f of [
      'src/components/BillingBlockerModal.tsx',
      'server/integrations.ts',
      'src/shared/planIntent.ts',
      'server/integrationLifecycle.ts',
      'server/gapClosure.ts',
    ]) {
      const src = read(f);
      for (const literal of ['$99', '$249', '$499']) {
        expect(src, `${f} ${literal}`).not.toContain(literal);
      }
      // '$5' alone would false-positive on unrelated text, so pin the
      // label forms instead.
      for (const literal of ["'$5 AUD'", '"$5 AUD"', '$5 AUD / job']) {
        expect(src, `${f} ${literal}`).not.toContain(literal);
      }
    }
    // The shared module is the only place the four prices are written.
    expect(read('src/shared/pricing.ts')).toContain("price: '$5'");
    expect(read('src/shared/pricing.ts')).toContain('priceAud: 499');
  });
});

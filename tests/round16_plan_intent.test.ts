import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPaddlePlans } from '../server/integrations.ts';
import {
  clearStoredPlanIntent,
  parsePlanIntent,
  PLAN_INTENT_IDS,
  PLAN_INTENT_LABELS,
  PLAN_INTENT_PRICE_LABELS,
  PLAN_INTENT_STORAGE_KEY,
  PLAN_INTENT_USER_METADATA_KEY,
  planIntentBillingLink,
  planIntentSignupLink,
  planIntentSummary,
  readStoredPlanIntent,
  storePlanIntent,
} from '../src/shared/planIntent.ts';

/**
 * Round 16 — ?plan= plan preservation, signup -> onboarding -> billing.
 *
 * A pricing-card click used to lose the plan: every signup CTA pointed
 * at plain /login?mode=signup and nothing read a plan param, so a
 * visitor who picked "Team" arrived at Billing with no trace of the
 * choice. Now the intent is carried end to end:
 *   landing pricing card (?plan=) -> AuthPage (capture + store + record
 *   at register) -> OnboardingPage (note) -> Settings > Billing
 *   (highlight the selected card).
 *
 * Hard limits, pinned here:
 *   * The intent never activates, subscribes or pays for a plan. New
 *     workspaces always start on the 14-day FREE_TRIAL; the plan is
 *     only subscribed via the existing Paddle checkout in Billing.
 *   * Prices are unchanged ($5/job, $99/$249/$499 AUD) and the display
 *     labels must match server/integrations.ts getPaddlePlans().
 *   * Invalid plan values are dropped, never trusted or displayed.
 *   * No personal name, no fake claims, no mock data.
 */

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (rel: string) => readFile(path.join(root, rel), 'utf8');

describe('round 16: parsePlanIntent allowlist', () => {
  it('accepts exactly the four Paddle plan ids', () => {
    for (const id of PLAN_INTENT_IDS) expect(parsePlanIntent(id)).toBe(id);
    expect(PLAN_INTENT_IDS).toEqual(['SOLO', 'TEAM', 'BUSINESS', 'PAY_PER_JOB']);
  });

  it('normalises case and surrounding whitespace', () => {
    expect(parsePlanIntent('solo')).toBe('SOLO');
    expect(parsePlanIntent('  pay_per_job ')).toBe('PAY_PER_JOB');
    expect(parsePlanIntent('Team')).toBe('TEAM');
  });

  it('rejects everything else — never trust a raw string as a plan', () => {
    for (const bad of [
      'FREE_TRIAL',
      'ENTERPRISE',
      'pay-per-job',
      'pay per job',
      'SOLO2',
      '',
      '   ',
      null,
      undefined,
      99,
      {},
      ['SOLO'],
    ]) {
      expect(parsePlanIntent(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('labels and prices match the live billing plans (no price changes)', async () => {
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
    // And the server side agrees — same ids, names and price labels,
    // asserted at runtime (Round 33: both sides derive from the shared
    // pricing module, so there is no price literal left to grep for in
    // server/integrations.ts).
    const serverPlans = getPaddlePlans();
    for (const [id, name, price] of [
      ['SOLO', 'Solo', '$99 AUD'],
      ['TEAM', 'Team', '$249 AUD'],
      ['BUSINESS', 'Business', '$499 AUD'],
      ['PAY_PER_JOB', 'Pay Per Job', '$5 AUD'],
    ] as const) {
      const server = serverPlans.find((p) => p.id === id);
      expect(server, `no server plan ${id}`).toBeDefined();
      expect(server!.name).toBe(name);
      expect(server!.priceLabel).toBe(price);
    }
    expect(planIntentSummary('PAY_PER_JOB')).toBe('Pay Per Job ($5 AUD / job)');
    expect(planIntentSummary('TEAM')).toBe('Team ($249 AUD / month)');
  });
});

describe('round 16: plan links', () => {
  it('signup link uses the real signup route with ?plan=', () => {
    expect(planIntentSignupLink('TEAM')).toBe(
      'https://www.ausolarops.website/login?mode=signup&plan=TEAM'
    );
    expect(planIntentSignupLink('pay_per_job')).toBe(
      'https://www.ausolarops.website/login?mode=signup&plan=PAY_PER_JOB'
    );
    expect(planIntentSignupLink('FREE_TRIAL')).toBeNull();
    expect(planIntentSignupLink('bogus')).toBeNull();
    expect(planIntentSignupLink('SOLO', 'https://example.test/')).toBe(
      'https://example.test/login?mode=signup&plan=SOLO'
    );
  });

  it('billing deep link targets Settings > Billing with ?tab=billing&plan=', () => {
    expect(planIntentBillingLink('BUSINESS')).toBe('/settings?tab=billing&plan=BUSINESS');
    expect(planIntentBillingLink('nope')).toBeNull();
  });
});

describe('round 16: browser storage (guarded)', () => {
  it('round-trips through localStorage and clears', () => {
    const store = new Map<string, string>();
    const g = globalThis as Record<string, unknown>;
    const prev = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    try {
      expect(PLAN_INTENT_STORAGE_KEY).toBe('solarops:intended-plan');
      expect(readStoredPlanIntent()).toBeNull();
      storePlanIntent('SOLO');
      expect(readStoredPlanIntent()).toBe('SOLO');
      // A tampered stored value is dropped, not displayed.
      store.set(PLAN_INTENT_STORAGE_KEY, 'ENTERPRISE');
      expect(readStoredPlanIntent()).toBeNull();
      clearStoredPlanIntent();
      expect(readStoredPlanIntent()).toBeNull();
    } finally {
      if (prev === undefined) delete g.localStorage;
      else g.localStorage = prev;
    }
  });

  it('is a no-op without localStorage (node/SSR must not throw)', () => {
    const g = globalThis as Record<string, unknown>;
    const prev = g.localStorage;
    delete g.localStorage;
    try {
      expect(readStoredPlanIntent()).toBeNull();
      expect(() => storePlanIntent('TEAM')).not.toThrow();
      expect(() => clearStoredPlanIntent()).not.toThrow();
    } finally {
      if (prev !== undefined) g.localStorage = prev;
    }
  });
});

describe('round 16: landing pricing cards carry the plan', () => {
  it('each pricing card links to signup with its plan id', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('to={`/login?mode=signup&plan=${plan.id}`}');
    // Round 32: the plan ids live in the shared pricing module now
    // (LandingPage + PricingPage render from it).
    const pricing = await read('src/shared/pricing.ts');
    for (const id of PLAN_INTENT_IDS) {
      expect(pricing).toContain(`id: '${id}'`);
    }
    // Generic CTAs (hero, refer section, conversion band) stay plain
    // signup — no plan was chosen there.
    const plainCount = (landing.match(/to="\/login\?mode=signup"/g) || []).length;
    expect(plainCount).toBeGreaterThanOrEqual(4);
  });
});

describe('round 16: AuthPage captures and records the intent', () => {
  it('reads ?plan=, stores it, shows the trial-first notice, sends it at register', async () => {
    const auth = await read('src/pages/AuthPage.tsx');
    expect(auth).toContain("searchParams.get('plan')");
    expect(auth).toContain('storePlanIntent(fromUrl)');
    expect(auth).toContain('readStoredPlanIntent()');
    expect(auth).toContain('planIntent');
    // Sent with the register request (recorded in user metadata server-side).
    expect(auth).toContain('...(planIntent ? { planIntent } : {})');
    // Honest copy: trial first, plan picked later in Billing.
    expect(auth).toContain('You selected the');
    expect(auth).toContain('You still start on the 14-day free trial');
    expect(auth).toContain('Settings → Billing');
    expect(auth).not.toMatch(/plan activated|plan subscribed|your .* plan is active/i);
  });
});

describe('round 16: server records the intent at register (no billing effect)', () => {
  it('register schema accepts a validated planIntent and stores it as user metadata', async () => {
    const routes = await read('server/routes.ts');
    expect(routes).toContain('PLAN_INTENT_USER_METADATA_KEY');
    expect(routes).toContain('parsePlanIntent');
    expect(routes).toContain("message: 'Plan must be SOLO, TEAM, BUSINESS or PAY_PER_JOB.'");
    expect(routes).toContain('[PLAN_INTENT_USER_METADATA_KEY]: intent');
    // The metadata is a record only — the createUser call still creates
    // the account the same way, and nothing here sets a subscription
    // plan or calls Paddle.
    expect(PLAN_INTENT_USER_METADATA_KEY).toBe('intended_plan');
  });

  it('new workspaces still start on FREE_TRIAL — the intent never changes the trial', async () => {
    const routes = await read('server/routes.ts');
    expect(routes).toContain("subscription_plan: 'FREE_TRIAL'");
    // No code path sets subscription_plan from the intent.
    expect(routes).not.toContain('subscription_plan: intent');
    expect(routes).not.toContain('subscription_plan: planIntent');
  });
});

describe('round 16: onboarding shows the intent, billing highlights it', () => {
  it('onboarding notes the selected plan with trial-first copy', async () => {
    const onboarding = await read('src/pages/OnboardingPage.tsx');
    expect(onboarding).toContain('intended_plan');
    expect(onboarding).toContain('planIntentSummary(planIntent)');
    expect(onboarding).toContain('You selected the');
    // (JSX wraps "Your / workspace" across two source lines.)
    expect(onboarding).toContain('workspace still starts on the 14-day free trial');
    expect(onboarding).toContain('Settings → Billing');
  });

  it('billing highlights the intended card and clears the intent on checkout', async () => {
    const settings = await read('src/pages/SettingsPage.tsx');
    expect(settings).toContain("window.location.search).get('plan')");
    expect(settings).toContain('intended_plan');
    expect(settings).toContain('readStoredPlanIntent()');
    expect(settings).toContain('Your selected plan');
    expect(settings).toContain('ring-[#0B1F3A]');
    expect(settings).toContain('You selected the');
    expect(settings).toContain('Your 14-day free trial runs first');
    // Checkout is the only thing that clears it — and the Paddle
    // checkout call itself is untouched (same endpoint, same planId).
    expect(settings).toContain('clearStoredPlanIntent()');
    expect(settings).toContain("'/billing/paddle/checkout'");
    expect(settings).toContain('setIntendedPlan(null)');
  });

  it('prerendered home body carries the plan signup links (round 16)', async () => {
    const prerender = await read('scripts/prerender-public.mjs');
    for (const id of ['PAY_PER_JOB', 'SOLO', 'TEAM', 'BUSINESS']) {
      expect(prerender).toContain(`/login?mode=signup&plan=${id}`);
    }
    expect(prerender).toContain('Pay Per Job founding pilot $5 AUD per active job — start here');
  });

  it('no billing logic changed: checkout still posts the chosen planId to Paddle', async () => {
    const settings = await read('src/pages/SettingsPage.tsx');
    expect(settings).toContain('body: JSON.stringify({ planId })');
    // Round 33: the server plan rows are built from the shared pricing
    // module at runtime, so the price labels are asserted on the
    // returned rows, not by grepping source for literals.
    expect(getPaddlePlans().map((p) => p.priceLabel).sort()).toEqual(
      ['$249 AUD', '$499 AUD', '$5 AUD', '$99 AUD'].sort(),
    );
  });
});

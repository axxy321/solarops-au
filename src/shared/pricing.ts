// Public pricing — the single source of truth for plan prices and
// limits (Rounds 32–33). Round 32 moved the four plans out of a
// LandingPage-local constant (the shell JSON-LD offers in index.html
// carried a second copy); Round 33 unified the remaining plan copies
// into this module: the in-app BillingBlockerModal, the server Paddle
// plans in server/integrations.ts, the plan-intent price labels in
// planIntent.ts, the enforcement limits in
// server/integrationLifecycle.ts (PLAN_LIMITS), and the Paddle
// price-id -> plan mapping in server/gapClosure.ts. Every one of those
// surfaces now imports from here and derives its display strings with
// the helpers below, so a price or limit edit lands in exactly one
// place. Prices are the live ones ($5/job founding pilot; Solo $99,
// Team $249, Business $499 AUD/month) — no change in this round, only
// the move. No Paddle/billing logic changed: the server still reads
// the Paddle price ids from the same env vars, in the same order.
//
// Display-string variants: the surfaces spell the same facts slightly
// differently ("25 jobs per month" on the pricing page, "25 jobs /
// month" on the Settings billing card, "25 jobs/month" in the blocker
// modal, "per job created" vs "per job" for the Pay Per Job cadence).
// Those spellings are derived here from the numeric limits + cadence
// by the helpers below and pinned by tests/round33_pricing_unify.test.ts,
// so the rendered text on every surface is byte-identical to before.

export type PlanId = 'PAY_PER_JOB' | 'SOLO' | 'TEAM' | 'BUSINESS';

export interface PricingPlan {
  id: PlanId;
  name: string;
  /** Audience line on the public pricing page / landing page. */
  audience: string;
  /** Display price, e.g. '$5' (public pages render `${price} ${unit}`). */
  price: string;
  /** Numeric AUD price — the value every other surface derives from. */
  priceAud: number;
  /** Billing cadence: 'job' = per active job, 'month' = per month. */
  cadence: 'job' | 'month';
  unit: string;
  /** Seat line on the public pages, e.g. 'Up to 2 seats'. */
  seats: string;
  /** Numeric seat cap; null = unlimited seats. */
  seatsLimit: number | null;
  /** Job line on the public pages, e.g. '25 jobs per month'. */
  jobs: string;
  /** Numeric monthly job cap; null = unlimited, or per-job billing
   *  for Pay Per Job (see cadence). */
  jobsPerMonth: number | null;
  featured: boolean;
  badge: string;
  /** Env var holding this plan's Paddle price id. */
  paddlePriceIdEnvVar: string;
  /**
   * Audience line on the Settings billing card, where it differs from
   * the public audience. Only Pay Per Job differs today; the rest fall
   * back to `audience`.
   */
  billingAudience?: string;
}

export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    id: 'PAY_PER_JOB',
    name: 'Pay Per Job',
    audience: 'Founding pilot — start with one battery job at a time',
    billingAudience: 'For seasonal or low-volume compliance packs',
    price: '$5',
    priceAud: 5,
    cadence: 'job',
    unit: 'AUD / job',
    seats: 'Unlimited seats',
    seatsLimit: null,
    jobs: 'Billed per active job',
    jobsPerMonth: null,
    featured: true,
    badge: 'Founding pilot — start here',
    paddlePriceIdEnvVar: 'PADDLE_PRICE_ID_PAY_PER_JOB',
  },
  {
    id: 'SOLO',
    name: 'Solo',
    audience: 'For owner-operator accredited installers',
    price: '$99',
    priceAud: 99,
    cadence: 'month',
    unit: 'AUD / month',
    seats: 'Up to 2 seats',
    seatsLimit: 2,
    jobs: '25 jobs per month',
    jobsPerMonth: 25,
    featured: false,
    badge: '',
    paddlePriceIdEnvVar: 'PADDLE_PRICE_ID_SOLO',
  },
  {
    id: 'TEAM',
    name: 'Team',
    audience: 'For growing 2–8 person solar crews',
    price: '$249',
    priceAud: 249,
    cadence: 'month',
    unit: 'AUD / month',
    seats: 'Up to 8 seats',
    seatsLimit: 8,
    jobs: '100 jobs per month',
    jobsPerMonth: 100,
    featured: false,
    badge: '',
    paddlePriceIdEnvVar: 'PADDLE_PRICE_ID_TEAM',
  },
  {
    id: 'BUSINESS',
    name: 'Business',
    audience: 'For multi-crew residential & battery teams',
    price: '$499',
    priceAud: 499,
    cadence: 'month',
    unit: 'AUD / month',
    seats: 'Up to 20 seats',
    seatsLimit: 20,
    jobs: 'Unlimited jobs',
    jobsPerMonth: null,
    featured: false,
    badge: '',
    paddlePriceIdEnvVar: 'PADDLE_PRICE_ID_BUSINESS',
  },
];

export function getPricingPlan(id: string): PricingPlan | undefined {
  return PRICING_PLANS.find((p) => p.id === id);
}

/** Numeric enforcement limits for a plan (seats / jobs per month). */
export function planLimits(plan: PricingPlan): {
  seats: number | null;
  jobsPerMonth: number | null;
} {
  return { seats: plan.seatsLimit, jobsPerMonth: plan.jobsPerMonth };
}

/** '$99 AUD' — the server PaddlePlan priceLabel and the blocker modal price. */
export function planPriceLabel(plan: PricingPlan): string {
  return `${plan.price} AUD`;
}

/** '$99 AUD / month' / '$5 AUD / job' — the plan-intent price label. */
export function planPricePerPeriod(plan: PricingPlan): string {
  return `${plan.price} AUD / ${plan.cadence}`;
}

/** 'per job created' / 'per month' — the Settings billing card cadence. */
export function planBillingCadence(plan: PricingPlan): string {
  return plan.cadence === 'job' ? 'per job created' : 'per month';
}

/** 'per job' / 'per month' — the blocker modal cadence. */
export function planModalCadence(plan: PricingPlan): string {
  return plan.cadence === 'job' ? 'per job' : 'per month';
}

/**
 * '25 jobs / month' / 'Unlimited jobs' / 'Billed per active job' —
 * the Settings billing card jobs line, derived from the numeric cap
 * so it can never drift from the enforced limit.
 */
export function planJobsSlash(plan: PricingPlan): string {
  if (plan.jobsPerMonth !== null) return `${plan.jobsPerMonth} jobs / month`;
  return plan.cadence === 'job' ? 'Billed per active job' : 'Unlimited jobs';
}

/**
 * 'Up to 2 seats · 25 jobs/month' — the blocker modal detail line.
 * Same facts as the public `seats`/`jobs` lines, in the modal's
 * compact spelling.
 */
export function planModalDetail(plan: PricingPlan): string {
  const jobs =
    plan.jobsPerMonth !== null
      ? `${plan.jobsPerMonth} jobs/month`
      : plan.jobs.charAt(0).toLowerCase() + plan.jobs.slice(1);
  return `${plan.seats} · ${jobs}`;
}

/** Signup URL carrying the chosen plan through to Billing. */
export function planSignupUrl(planId: PricingPlan['id']): string {
  return `/login?mode=signup&plan=${planId}`;
}

/** The pricing answer used by the landing FAQ, the pricing page FAQ and
 *  the prerendered /pricing FAQ JSON-LD — one string, three surfaces. */
export const PRICING_FAQ_QUESTION = 'How much does SolarOps AU cost?';
export const PRICING_FAQ_ANSWER =
  'Eligible new workspaces get one 14-day free trial per ABN and owner account. After the trial, the founding pilot is $5 AUD per active job. Monthly plans are Solo $99 AUD, Team $249 AUD and Business $499 AUD, with GST treatment shown at checkout.';

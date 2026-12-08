// Public pricing — the single source of truth for the prices shown on
// the public pages (Round 32). Before this round the four plans lived in
// a LandingPage-local constant while the shell JSON-LD offers in
// index.html carried a second copy, so a price edit could update one
// page and silently leave the other stale. LandingPage and PricingPage
// both render from this module; a test pins it against the JSON-LD
// offers. Prices are the live ones ($5/job founding pilot; Solo $99,
// Team $249, Business $499 AUD/month) — no change in this round, only
// the move. The in-app BillingBlockerModal and the server plan copy in
// server/integrations.ts still carry their own copies (app/billing
// surface, not public pages); they are out of scope here.

export interface PricingPlan {
  id: 'PAY_PER_JOB' | 'SOLO' | 'TEAM' | 'BUSINESS';
  name: string;
  audience: string;
  price: string;
  unit: string;
  seats: string;
  jobs: string;
  featured: boolean;
  badge: string;
}

export const PRICING_PLANS: readonly PricingPlan[] = [
  {
    id: 'PAY_PER_JOB',
    name: 'Pay Per Job',
    audience: 'Founding pilot — start with one battery job at a time',
    price: '$5',
    unit: 'AUD / job',
    seats: 'Unlimited seats',
    jobs: 'Billed per active job',
    featured: true,
    badge: 'Founding pilot — start here',
  },
  {
    id: 'SOLO',
    name: 'Solo',
    audience: 'For owner-operator accredited installers',
    price: '$99',
    unit: 'AUD / month',
    seats: 'Up to 2 seats',
    jobs: '25 jobs per month',
    featured: false,
    badge: '',
  },
  {
    id: 'TEAM',
    name: 'Team',
    audience: 'For growing 2–8 person solar crews',
    price: '$249',
    unit: 'AUD / month',
    seats: 'Up to 8 seats',
    jobs: '100 jobs per month',
    featured: false,
    badge: '',
  },
  {
    id: 'BUSINESS',
    name: 'Business',
    audience: 'For multi-crew residential & battery teams',
    price: '$499',
    unit: 'AUD / month',
    seats: 'Up to 20 seats',
    jobs: 'Unlimited jobs',
    featured: false,
    badge: '',
  },
];

/** Signup URL carrying the chosen plan through to Billing. */
export function planSignupUrl(planId: PricingPlan['id']): string {
  return `/login?mode=signup&plan=${planId}`;
}

/** The pricing answer used by the landing FAQ, the pricing page FAQ and
 *  the prerendered /pricing FAQ JSON-LD — one string, three surfaces. */
export const PRICING_FAQ_QUESTION = 'How much does SolarOps AU cost?';
export const PRICING_FAQ_ANSWER =
  'Eligible new workspaces get one 14-day free trial per ABN and owner account. After the trial, the founding pilot is $5 AUD per active job. Monthly plans are Solo $99 AUD, Team $249 AUD and Business $499 AUD, with GST treatment shown at checkout.';

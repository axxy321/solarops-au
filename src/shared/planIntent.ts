import { PRICING_PLANS, planPricePerPeriod } from './pricing.ts';

// SolarOps AU plan intent (?plan=) — pure logic + guarded browser storage.
//
// Round 16: a pricing-card click used to lose the plan. Every signup CTA
// on the landing page pointed at plain /login?mode=signup, and nothing in
// the codebase read a plan query param, so a visitor who picked "Team"
// arrived at billing with no trace of the choice. This module is the
// single source of truth for carrying that choice through
// signup -> onboarding -> Settings > Billing.
//
// What it is NOT:
//   * It does NOT choose, activate or pay for a plan. New workspaces
//     always start on the 14-day FREE_TRIAL (server/routes.ts); the plan
//     is only subscribed via the existing Paddle checkout in
//     Settings > Billing, which this module never touches.
//   * It does NOT change prices. The labels below are derived from
//     src/shared/pricing.ts (Round 33 — they used to be a hardcoded
//     copy of server/integrations.ts getPaddlePlans()); a test pins
//     them against the shared plans and the server Paddle plans.
//   * It is an intent, not a subscription: the UI copy everywhere must
//     say the trial runs first and the plan is picked in Billing.
//
// Storage model — no migration, no new DB column:
//   * The intent is captured on the signup page from ?plan=, validated
//     against the allowlist (anything else is dropped, never trusted),
//     and kept in localStorage (solarops:intended-plan) as the primary
//     transport, mirroring the installer-referral pattern.
//   * POST /auth/register also accepts an optional, validated planIntent
//     and records it in the new Supabase user's user_metadata as
//     `intended_plan`, so the choice survives a device/browser change.
//     It grants nothing and touches no billing.

export const PLAN_INTENT_SITE_URL = 'https://www.ausolarops.website';

/** The four subscribable plans — the same ids Paddle checkout accepts. */
export const PLAN_INTENT_IDS = ['SOLO', 'TEAM', 'BUSINESS', 'PAY_PER_JOB'] as const;

export type PlanIntentId = (typeof PLAN_INTENT_IDS)[number];

/** Display names, derived from the shared pricing module. */
export const PLAN_INTENT_LABELS: Record<PlanIntentId, string> = Object.fromEntries(
  PRICING_PLANS.map((p) => [p.id, p.name]),
) as Record<PlanIntentId, string>;

/**
 * Price labels, derived from the shared pricing module — no hardcoded
 * copy here. The signup and onboarding notices can name the selected
 * plan without a server round-trip, and the labels can never drift
 * from the billing plans.
 */
export const PLAN_INTENT_PRICE_LABELS: Record<PlanIntentId, string> = Object.fromEntries(
  PRICING_PLANS.map((p) => [p.id, planPricePerPeriod(p)]),
) as Record<PlanIntentId, string>;

/** localStorage key holding the intent captured on the signup page. */
export const PLAN_INTENT_STORAGE_KEY = 'solarops:intended-plan';

/** Supabase user_metadata key set by POST /auth/register. */
export const PLAN_INTENT_USER_METADATA_KEY = 'intended_plan';

/**
 * Validate/normalise a raw plan value from a URL (?plan=), a stored
 * value or user metadata. Case-insensitive and whitespace-tolerant;
 * returns the canonical id, or null for anything else — including
 * FREE_TRIAL (the trial is automatic, never a "selected plan") and
 * invented ids. Never trust a raw string as a plan id.
 */
export function parsePlanIntent(raw: unknown): PlanIntentId | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().toUpperCase();
  return (PLAN_INTENT_IDS as readonly string[]).includes(value)
    ? (value as PlanIntentId)
    : null;
}

export function isValidPlanIntent(raw: unknown): boolean {
  return parsePlanIntent(raw) !== null;
}

/**
 * Signup link carrying the selected plan. Signup lives at
 * /login?mode=signup — there is NO /signup route in the app (App.tsx),
 * so a /signup link would 404. Returns null for an invalid plan rather
 * than a broken or misleading link.
 */
export function planIntentSignupLink(
  planId: string,
  baseUrl: string = PLAN_INTENT_SITE_URL
): string | null {
  const valid = parsePlanIntent(planId);
  if (!valid) return null;
  const base = String(baseUrl || '').replace(/\/$/, '');
  if (!base) return null;
  return `${base}/login?mode=signup&plan=${valid}`;
}

/**
 * Deep link to Settings > Billing with the plan pre-selected
 * (highlighted, not subscribed). The billing tab already reads ?tab=
 * on mount, so ?tab=billing&plan= is honoured by SettingsPage.
 */
export function planIntentBillingLink(planId: string): string | null {
  const valid = parsePlanIntent(planId);
  if (!valid) return null;
  return `/settings?tab=billing&plan=${valid}`;
}

/** Honest one-line summary of the intent for signup/onboarding notices. */
export function planIntentSummary(planId: PlanIntentId): string {
  return `${PLAN_INTENT_LABELS[planId]} (${PLAN_INTENT_PRICE_LABELS[planId]})`;
}

// ---------------------------------------------------------------------------
// Browser storage (guarded: SSR/tests without localStorage must not throw)
// ---------------------------------------------------------------------------

export function readStoredPlanIntent(): PlanIntentId | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return parsePlanIntent(localStorage.getItem(PLAN_INTENT_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storePlanIntent(planId: PlanIntentId): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PLAN_INTENT_STORAGE_KEY, planId);
  } catch {
    // Storage unavailable — the intent still travels with the signup
    // request via user metadata; billing just won't pre-highlight it.
  }
}

export function clearStoredPlanIntent(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(PLAN_INTENT_STORAGE_KEY);
  } catch {
    // Nothing to do — a stale key only pre-highlights a card.
  }
}

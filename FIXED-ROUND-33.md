# FIXED — Round 33: pricing unify (single source of truth) (2026-12-08)

No emails, posts, DMs, or payments. No pricing change ($5/job, $99/$249/$499 AUD untouched), no Paddle/billing logic change, no personal name, no mock/fake data. Migration 006 still owner-only to apply in Supabase SQL Editor — not attempted. No deploy/push — coordinator handles that.

## 1. The duplication

Round 32 made `src/shared/pricing.ts` the single source for the public pages, and explicitly left the billing surfaces out of scope. Five plan copies still existed after it:

- `src/components/BillingBlockerModal.tsx` — its own `PLANS` constant (name, `$5/$99/$249/$499 AUD`, cadence, seat/job detail).
- `server/integrations.ts` — `getPaddlePlans()` returned a second hardcoded table (price labels, cadences, seats/jobs, `PADDLE_PRICE_ID_*` env-var names), which the Settings billing cards render via API.
- `src/shared/planIntent.ts` — `PLAN_INTENT_LABELS` / `PLAN_INTENT_PRICE_LABELS` hardcoded (comment: "duplicated here deliberately").
- `server/integrationLifecycle.ts` — `PLAN_LIMITS` hardcoded the numeric seat/job caps (2/25, 8/100, 20/null, null/null) a second time, plus a hardcoded `PADDLE_PRICE_ID_*` missing-list.
- `server/gapClosure.ts` — `priceIdToPlanFromEnv()` hardcoded the four env-var → plan pairs.

A price or limit edit could therefore update the pricing page and silently leave the blocker modal, the billing cards, the signup notices, or the enforced caps stale.

## 2. The fix

- `src/shared/pricing.ts` (extended, still the single source) — each plan now also carries `priceAud` (numeric AUD price), `cadence` (`'job' | 'month'`), `seatsLimit` / `jobsPerMonth` (numeric caps, `null` = unlimited), `paddlePriceIdEnvVar`, and `billingAudience` (only Pay Per Job differs from the public audience: "For seasonal or low-volume compliance packs"). Pure helpers derive every surface's spelling from those facts, so no surface re-states a price: `planPriceLabel` (`$99 AUD`), `planPricePerPeriod` (`$99 AUD / month`), `planBillingCadence` (`per job created` / `per month`), `planModalCadence` (`per job` / `per month`), `planJobsSlash` (`25 jobs / month`), `planModalDetail` (`Up to 2 seats · 25 jobs/month`), `planLimits`, `getPricingPlan`. The per-surface spellings ("25 jobs per month" vs "25 jobs / month" vs "25 jobs/month", "per job created" vs "per job") are preserved exactly — derived, not re-typed.
- `src/components/BillingBlockerModal.tsx` — local `PLANS` constant deleted; renders `PRICING_PLANS` via `planPriceLabel` / `planModalCadence` / `planModalDetail`. Checkout call untouched (same endpoint, same `planId`).
- `server/integrations.ts` — `getPaddlePlans()` builds its rows from the shared plans in the same billing-card order (SOLO, TEAM, BUSINESS, PAY_PER_JOB), adding only the server layer: the Paddle price id read from the env var the shared plan names. `createPaddleTransaction` and the webhook code untouched.
- `src/shared/planIntent.ts` — `PLAN_INTENT_LABELS` / `PLAN_INTENT_PRICE_LABELS` derived from `PRICING_PLANS` via `planPricePerPeriod`. Same exported names and values; signup/onboarding notices unchanged.
- `server/integrationLifecycle.ts` — `PLAN_LIMITS` derived from the shared numeric limits (`FREE_TRIAL` still mirrors SOLO, now by lookup instead of a second literal); the Paddle price-id missing-list derived from the shared env-var names in the same order.
- `server/gapClosure.ts` — `priceIdToPlanFromEnv()` iterates the shared plans' env-var names instead of a hardcoded pair list.
- Deliberately NOT changed: prose price mentions in sentences (`src/shared/guides.ts`, `src/shared/manualSections.ts`, `src/lib/seo.ts`, landing/pricing-page copy, `index.html` JSON-LD offers, `scripts/prerender-public.mjs` link labels) — those are sentences, not plan data structures, and existing tests already pin them against the shared module. The public-page module itself (`LandingPage`, `PricingPage`, prerender) was already unified in Round 32.

## 3. Tests

- New `tests/round33_pricing_unify.test.ts` (11 tests): shared table exact (ids, names, display + numeric prices, cadence, seats/jobs strings + numeric limits, env-var names); helpers produce every surface spelling; no stale prices / no personal name in any unified file; `getPaddlePlans()` returns the exact pre-move rows in the same order, and reads price ids from the shared env-var names; modal imports the shared module, carries no local copy, renders the pre-move rows, checkout untouched; plan-intent labels/prices derived with the same values; `PLAN_LIMITS` equals the shared limits with FREE_TRIAL mirroring SOLO; `priceIdToPlanFromEnv` uses the shared env-var names; no `$99/$249/$499` (or `$5 AUD` label-form) literal remains in any unified file.
- Updated, not weakened, the two older tests that asserted the duplication by grepping source literals — they now assert the same values at runtime: `tests/billing_blocker.test.ts` (modal test checks the import + runtime labels; server test calls `getPaddlePlans()`) and `tests/round16_plan_intent.test.ts` (server-agreement and no-billing-logic-change tests call `getPaddlePlans()`). Runtime assertions are strictly stronger than the source greps they replace: a drift introduced through the shared module would have passed the old greps.

## 4. Verification

- `npm test`: **827 passed, 77 files** (816 baseline + 11 new). `npx tsc --noEmit`: clean.
- `npm run build` NOT run: no public page, route, prerender, or `dist/` input changed, so no prerendered output is affected. Coordinator's deploy will rebuild as usual.

## 5. Files changed

- `src/shared/pricing.ts` — extended plan records + derivation helpers.
- `src/components/BillingBlockerModal.tsx` — renders shared plans.
- `server/integrations.ts` — `getPaddlePlans()` derives from shared plans.
- `src/shared/planIntent.ts` — labels/prices derived from shared plans.
- `server/integrationLifecycle.ts` — `PLAN_LIMITS` + Paddle missing-list derived.
- `server/gapClosure.ts` — `priceIdToPlanFromEnv()` derives from shared plans.
- `tests/round33_pricing_unify.test.ts` — new, 11 tests.
- `tests/billing_blocker.test.ts`, `tests/round16_plan_intent.test.ts` — source-grep price assertions replaced with runtime assertions (see §3).
- `FIXED-ROUND-33.md` — this note.

## 6. Still open (unchanged)

- Migration 006 still to be applied in the Supabase SQL Editor (owner-only).
- Deploy + live verify (coordinator): billing cards, blocker modal, and signup plan notices should render the same prices as before — $5/job, $99/$249/$499 AUD — since every value is now read from the one shared module.

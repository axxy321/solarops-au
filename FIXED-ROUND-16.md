# FIXED — Round 16: `?plan=` plan preservation, signup → onboarding → billing (code only, no deploy)

Date: 2026-12-08. No deploy, no push, no emails/posts/payments, no secrets touched, no `.env` changes.

## The gap (verified first, not assumed)

Round 15 explicitly left `?plan=` unsupported: every signup CTA pointed at plain `/login?mode=signup` and nothing in the codebase read a plan query param. A visitor who picked "Team" on the pricing section arrived at Billing with no trace of the choice. Live check before starting: `https://www.ausolarops.website` 200, `/calculator` 200, `/login` 200 — the site is up; this round is code-only, same as rounds 14–15.

## What changed

### 1. New shared module — the single source of truth (`src/shared/planIntent.ts`)
- `parsePlanIntent()` — allowlist validator: accepts only `SOLO`, `TEAM`, `BUSINESS`, `PAY_PER_JOB` (case-insensitive, whitespace-tolerant). Anything else — `FREE_TRIAL`, invented ids, `pay-per-job` — returns `null` and is never trusted or displayed.
- `planIntentSignupLink()` → `https://www.ausolarops.website/login?mode=signup&plan=<ID>` (null for invalid plans); `planIntentBillingLink()` → `/settings?tab=billing&plan=<ID>`.
- Labels and prices match `server/integrations.ts` `getPaddlePlans()` exactly (Solo $99, Team $249, Business $499 AUD/month; Pay Per Job $5 AUD/job) — pinned by tests on both sides.
- Guarded localStorage helpers (`solarops:intended-plan`): no-ops when storage is unavailable. `intended_plan` is the Supabase `user_metadata` key.
- **Hard limit, stated in the module:** the intent never activates, subscribes or pays for a plan. New workspaces always start on the 14-day `FREE_TRIAL`; the plan is only subscribed via the existing Paddle checkout in Settings → Billing, which this module never calls.

### 2. Landing pricing cards carry the plan (`src/pages/LandingPage.tsx`)
- Each `PRICING_PLANS` entry gained its plan `id`; the card CTA is now `` `/login?mode=signup&plan=${plan.id}` ``.
- Generic CTAs (hero, refer-an-installer, conversion band, footer) stay plain `/login?mode=signup` — no plan was chosen there.

### 3. Signup captures and records it (`src/pages/AuthPage.tsx`, `server/routes.ts`)
- AuthPage reads `?plan=` on mount (same pattern as the existing `?ref=` referral capture), validates it, stores it in localStorage, and shows a signup-mode notice: "You selected the X plan — it will be waiting for you in Settings → Billing. You still start on the 14-day free trial, and you can pick any plan there after setup."
- `POST /auth/register` accepts an optional validated `planIntent` (invalid value is a 400, same as an invalid referral code) and records it in the new Supabase user's `user_metadata` as `intended_plan`, merged with the referral key. Record only — no subscription, no Paddle call, no `subscription_plan` change. This is what lets the choice survive a device/browser change; no migration, no new DB column.

### 4. Onboarding shows it (`src/pages/OnboardingPage.tsx`)
- Reads the intent from the account record (`session.user.user_metadata.intended_plan`) first, localStorage second, and shows a banner on the company form: "You selected the X plan. Your workspace still starts on the 14-day free trial — once it is created, choose this plan (or any plan) in Settings → Billing." No link (Settings requires a company first, so a link here would dead-end).

### 5. Billing highlights it (`src/pages/SettingsPage.tsx`)
- Billing tab reads the intent with precedence `?plan=` deep link → account record → localStorage, shows an explainer banner ("You selected the X plan when you signed up — it is highlighted below. Your 14-day free trial runs first; subscribe here when you are ready, to this plan or any other."), and marks the matching card with a ring plus a "Your selected plan" badge.
- The intent is cleared only when a Paddle checkout is successfully started (`clearStoredPlanIntent()` + state reset in `handlePaddleCheckout`). The checkout call itself is untouched: same endpoint, same `planId`, no billing logic changed.

### 6. Prerender stays in sync (`scripts/prerender-public.mjs`)
- The prerendered home body's Pricing section is now four links to the plan signup URLs instead of plain text, so crawlers and first paint get the same plan links as the live React cards. Verified in `dist/index.html` after build: all four `login?mode=signup&plan=<ID>` links present.

## What was checked and deliberately NOT changed
- Pricing untouched: $5/job, $99/$249/$499 AUD — verified identical in `getPaddlePlans()` and the new module.
- Paddle/billing logic untouched: webhook reducer, checkout transaction creation, trial/plan enforcement all unchanged; the only billing-adjacent change is clearing a localStorage key after a successful checkout start.
- Round 15's `?plan=` "not supported" test was updated in place (it now asserts the new behaviour) with a note that round 16 supersedes it — not silently deleted.
- No personal name, no testimonials, no fake claims, no mock data added.

## Verification
- `npm test`: **637 passed, 58 files** (was 612 in round 15; +16 new tests in `tests/round16_plan_intent.test.ts`, +1 updated test in `tests/round15_landing_conversion.test.ts`, plus tests added by intervening work). New coverage: allowlist parsing (incl. rejection of `FREE_TRIAL`/invented ids), link builders, localStorage round-trip + tamper-drop + no-storage no-op, landing/prerender links, AuthPage capture/notice/register body, server register schema + metadata record + `FREE_TRIAL` start preserved, onboarding note, billing highlight + clear-on-checkout, price parity with `getPaddlePlans()`.
- `npx tsc --noEmit`: exit 0.
- `npm run build`: succeeds; all 15 public routes prerendered; home `dist/index.html` carries all four plan signup links.
- Live site re-checked after the work (code-only, not deployed): home 200. The live site does **not** yet have this change — deploy is the parent's step.

## Files changed
- `src/shared/planIntent.ts` (new)
- `src/pages/LandingPage.tsx`
- `src/pages/AuthPage.tsx`
- `src/pages/OnboardingPage.tsx`
- `src/pages/SettingsPage.tsx`
- `server/routes.ts` (register schema + user_metadata only)
- `scripts/prerender-public.mjs`
- `tests/round16_plan_intent.test.ts` (new)
- `tests/round15_landing_conversion.test.ts` (one test updated to the new behaviour)
- `FIXED-ROUND-16.md` (this note)
- `dist/` regenerated by the local build only (build artifact, not deployed)

## Honest limits / still open
- End-to-end proof against production (click a pricing card → sign up → onboard → see the highlighted card) was not exercised live: it needs a real signup + Paddle-configured billing, and no deploy was done in this round. The flow is covered by unit + source-level tests on the same code paths the browser runs.
- The intent lives in localStorage + user metadata; if a user signs up on one device, clears storage, and opens Settings on another device before the account record is read, the billing highlight falls back to the metadata read (present in SettingsPage) — but a user who never completes signup has only the browser copy.
- If Paddle checkout is unconfigured, the highlighted card's button still reads "Configure Paddle for …" (existing behaviour, unchanged) — the intent highlights, it does not enable checkout.

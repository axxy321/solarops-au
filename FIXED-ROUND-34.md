# FIXED — Round 34: referral reward derives from shared pricing (2026-12-08)

No emails, posts, DMs, or payments. No pricing change ($5/job, $99/$249/$499 AUD untouched), no Paddle/billing logic change, no personal name, no mock/fake data. Migration 006 still owner-only to apply in Supabase SQL Editor — not attempted. No deploy/push — coordinator handles that.

## 1. Audit first — everything else held

- Pricing unification (Rounds 32–33) verified: `BillingBlockerModal`, `server/integrations.ts` `getPaddlePlans()`, `planIntent.ts` labels, `PLAN_LIMITS` in `server/integrationLifecycle.ts`, and `priceIdToPlanFromEnv()` in `server/gapClosure.ts` all still derive from `src/shared/pricing.ts`; no `$19/$129/$299/$599` anywhere in `src/`, `server/`, `api/`, `scripts/`, `public/`, or `index.html`; no personal name in app code.
- SEO parity holds at 17 routes: `public/sitemap.xml` = `dist/sitemap.xml` = 17 URLs, `llms.txt` lists the same 17, `seo.ts` `PUBLIC_PAGES`/`SITEMAP_META` cover all 17, Vercel rewrites exist for `/pricing` and every other public route.
- Guides current: `GUIDE_DATE_MODIFIED` 2026-12-08, battery factors 6.8 (May–Dec 2026) / 5.7 (Jan–Jun 2027) in `batteryStc.ts`, STC maths unchanged.
- No mock/fake data in app code (only deliberate "never a fake PASS" guards).

## 2. The one real gap: the referral reward was the last price copy outside pricing.ts

`src/shared/installerReferral.ts` hardcoded the Pay Per Job price a sixth time, missed by Round 33 (which unified five surfaces):

- `INSTALLER_REFERRAL_REWARD_AUD = 5` — a numeric literal.
- Three rendered `"$5 value"` strings (`INSTALLER_REFERRAL_REWARD_TEXT`, the third `INSTALLER_REFERRAL_HOW_IT_WORKS` step, plus the reward comment).
- Both builders fed it into `rewardAud`: `buildInstallerReferralRecord()` and `buildInstallerReferralMe()` (the `/api/referral/me` response), so the reward shown on the Growth page, Settings, and landing referral line all carried the copy.

A Pay Per Job price edit would therefore have moved the pricing page, blocker modal, billing cards, signup notices, and enforced caps — and silently left the referral reward promising the old price.

## 3. The fix

- `src/shared/installerReferral.ts` — imports `getPricingPlan` from `./pricing.ts`; `INSTALLER_REFERRAL_REWARD_AUD` is now `getPricingPlan('PAY_PER_JOB')!.priceAud`; the reward text and how-it-works step are template strings over that constant; header/interface comments no longer state a literal price. Every exported name and every rendered value is byte-identical (`$5`, same sentences) — only the source of the number changed.
- Deliberately NOT changed: prose price mentions in sentences (`guides.ts`, `manualSections.ts`, `seo.ts`, landing/pricing copy, `index.html` JSON-LD offers, prerender intro lines) — sentences, not price data, same call Round 33 made and pinned by their own tests.

## 4. Tests

- New `tests/round34_referral_pricing.test.ts` (5 tests): reward equals the shared Pay Per Job `priceAud`; reward text + how-it-works step render the shared price, byte-identical to before; both builders report the shared price as `rewardAud`; the module imports the shared module and holds no `$5` literal (numeric, rendered, or comment); no `$5` literal remains in any of the six unified data surfaces (the five Round 33 files + this one).
- Existing `tests/referral_program.test.ts` (21 tests) untouched and still passing — it pins the same $5 values at runtime.

## 5. Verification

- `npm test`: **832 passed, 78 files** (827 baseline + 5 new). `npx tsc --noEmit`: clean.
- `npm run build`: succeeds; 17 routes prerendered; `dist/sitemap.xml` still 17 URLs, identical count to `public/sitemap.xml`.

## 6. Files changed

- `src/shared/installerReferral.ts` — reward derived from shared pricing.
- `tests/round34_referral_pricing.test.ts` — new, 5 tests.
- `FIXED-ROUND-34.md` — this note.

## 7. Still open (unchanged)

- Migration 006 still to be applied in the Supabase SQL Editor (owner-only).
- Deploy + live verify (coordinator): referral reward line should still read "$5 value" everywhere (Growth page, Settings, landing) — the value is now read from the one shared pricing module.

# FIXED — Round 20 (2026-12-08)

Scope: product/SEO stream, code only. No deploy, no push, no sends/posts/
payments. No pricing, billing, auth, trial/ABN guard or Paddle changes.
No tracker or leads files touched.

## 0. What was verified already-done (not re-fixed)

- **Route coverage**: sitemap == prerender == seo.ts == guides was still 15
  public routes / 8 guides before this round; the Round 19 cross-source
  test pins it, so the new guide below had to be wired in all four places
  to stay green.
- **Meta descriptions**: all 15 pre-existing descriptions ≤160 chars; all
  prerender `<title>`s ≤60 chars.
- **Images**: the 3 `<img>` tags the grep flagged (JobInstallStcTab,
  AuthPage, LandingPage) all carry `alt` on the following lines —
  no missing alt text.
- **Labels**: Round 12 sweep still pinned by the Round 18 test (209
  controls, 0 unlabeled); labels without `htmlFor` wrap their control,
  which is a real association.
- **Focus**: `:focus-visible` outlines exist in `src/index.css`
  (2px, incl. amber skip-link focus) — no keyboard-focus gap found.
- **Reference-data freshness**: STC Trust page already labels seeded
  values with effective dates; ReferenceAdminPage already shows
  "Last updated by/on" per row — no freshness-display gap.
- **robots.txt**: already declares the sitemap; guide rewrites are a
  single parameterized `/guides/:slug` rule in `vercel.json`, so no
  per-guide rewrite was needed.

## 1. New 9th guide — Victoria solar + battery rebate stacking

Slug: `victoria-solar-battery-rebate-stacking` (5 sections).
Wired into all four sources: `src/shared/guides.ts`, `src/lib/seo.ts`,
`scripts/prerender-public.mjs` (entry + links on home and `/guides`),
`public/sitemap.xml` (lastmod 2026-12-08, priority 0.7). The `/guides`
description was reworded to mention Victoria stacking (156 chars, was
151) in both `seo.ts` and prerender.

Facts checked 2026-12-08:
- Solar Victoria (solar.vic.gov.au, official): Solar Homes PV rebate up
  to $1,400, equivalent interest-free loan, combined household income
  cap $150,000 from 1 July 2026 (was $210,000).
- Secondary sources agreeing (SEC Victoria, SolarQuotes, SolarCobber,
  Enbright, Mission Green, Protec): rebate is up to 50% of panel cost
  after other discounts, property under $3M, no solar at the address in
  10 years, no previous Solar Homes rebate, authorised retailer,
  approval BEFORE install.
- Repo-verified arithmetic: 6.6 kW Zone 4 2026 = 39 STCs; 13.5 kWh
  battery Dec 2026 (6.8) = 91, Jan 2027 (5.7) = 76; combined
  39 + 91 = 130 STCs, $5,200 cap-only value at the $40 cap.
- Labelled NOT VERIFIED (secondary sources only): old Victorian battery
  loan closure, CEC approved-list + 5–100 kWh nominal range + no means
  test, monthly rebate release + loan-chosen-at-application timing,
  rental pathway details, Solar Homes closing 30 June 2027 with support
  moving to VEU from 1 July 2027.
- The guide states plainly there is NO Victorian state battery rebate in
  2026, never presents a single "you save $X" figure (cap-only STC
  dollars, capped 50%-of-post-STC-cost rebate, loan is finance to be
  repaid), and says it is not a Solar Victoria or CER publication.

## 2. Over-long guide display titles (H1) trimmed to the 60-char rule

The `<title>`s were already ≤60, but the on-page H1s (from `guides.ts`)
were not: Jan-2027 guide 98 chars, NSW guide 75, pre-lodgement 62.
Trimmed in `guides.ts` and in the prerender H1s (seo titles unchanged):
- `January 2027 Battery Rebate Step-Down: What Installers Must Tell
  Customers Before 31 December 2026` → `January 2027 Battery Rebate
  Step-Down` (36)
- `NSW CER Installer Portal and CSIP-AUS Backstop: What Changes for
  Installers` → `NSW CER Installer Portal and CSIP-AUS Backstop` (44)
- `STC Claim Pre-Lodgement Checklist: 26 Checks Before You Submit` →
  `STC Claim Pre-Lodgement Checklist: 26 Checks` (43)
New guide title is 42 chars. Now pinned: every guide title ≤60 chars.

## 3. Visible "Last updated" dateline on guide pages

Article JSON-LD, sitemap lastmod and `seo.ts` all carried 2026-12-08,
but readers saw no date on the page itself.
- `src/pages/GuidesPage.tsx`: `GuidePage` now renders
  "Last updated 8 December 2026 — verify current CER and Solar Victoria
  rules before relying on this guide." under the intro, from
  `seoForPath(...).dateModified` (same source as sitemap/JSON-LD) via a
  small ISO→plain-date formatter.
- `scripts/prerender-public.mjs`: `page()` takes an optional dateline;
  all 9 guide entries pass `'8 December 2026'`, so the prerendered
  (crawler) HTML carries the same line. Non-guide pages get none.

## Tests

- New `tests/round20_vic_stacking_guide.test.ts` (13 tests): guide
  exists/wired (9 guides, 16 routes, sitemap lastmod, prerender
  title/description/date match, hub+home links), VIC facts present,
  5 NOT VERIFIED labels, worked example vs repo STC functions
  (39/91/76/130, $5,200 cap-only), no stale pricing / no guarantee
  language, all guide titles ≤60, prerender H1s match, dateline in
  React source and in all 9 prerender bodies (and absent elsewhere).
- Updated counts for the 9th guide (legitimate count changes, same
  assertions): `tests/seo.test.ts` (+VIC route in the title list),
  `tests/round18_seo_a11y.test.ts` (prerender titles 15→16, guide
  entries 8→9), `tests/calculator.test.ts` and
  `tests/guides_worked_examples.test.ts` (GUIDES length 8→9).

## Verification

- `npm test`: **693 passed, 63 files** (was 680/680, 62 files: +13 new
  tests). `npx tsc --noEmit` clean. `npm run build` succeeds; all 16
  public routes prerendered, verified in `dist/`: new guide page has
  the correct `<title>`, `og:type=article`, dateline and H1; trimmed
  Jan-2027 H1 live; new guide linked from `/` and `/guides`.
- No stale $19/$129/$299/$599 in any changed file. No personal name in
  copy. No deploy/push/send/post/payment (code-only stream).

## Still open / deliberately left

- Live verification after deploy is owed (new guide URL, trimmed H1s
  and datelines on the live site) — no live browser in this stream.
- The VEU-transition / 30 June 2027 closure and the other NOT VERIFIED
  items stay labelled until checked against Solar Victoria / CER
  publications; the monthly rebate-release claim is likewise unverified.
- "Zone 4 covers most of Victoria" is stated with a verify-the-postcode
  caveat, as in the existing worked-examples guide.
- Soft-404 on noindex app routes: unchanged, still accepted (Rounds
  14/17/18).
- The `tests/e2e/**` Playwright specs are excluded from `npm test` by
  design (`vitest run --exclude "tests/e2e/**"`; `@playwright/test`
  is not installed) — untouched, pre-existing.

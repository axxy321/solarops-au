# FIXED — Round 29: branded 404 page — unknown URLs no longer hit Vercel's bare page or a home-titled 404 (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new figures, no claim changes. One real gap found and fixed;
everything else audited held up.

## Audit before fixing — checked first, found NOT broken

- **(1) Live public pages:** `/`, `/calculator`, `/manual`,
  `/stc-trust`, `/privacy`, `/terms`, `/guides` + all 9 guide slugs
  return 200 with the correct title from `seo.ts`; live sitemap and
  robots.txt are byte-identical to `public/sitemap.xml` /
  `public/robots.txt`; all 9 guides listed on live `/guides`.
- **(2) SEO / structured data:** home title 55 chars; live JSON-LD has
  Organization / WebSite / WebPage / SoftwareApplication / FAQPage,
  offers exactly $5 / $99 / $249 / $499 AUD, no ratings/reviews; live
  og-image is genuinely 1200×630 JPEG as the tags claim;
  `twitter:card` is `summary_large_image` on home and guides;
  guide `article:modified_time` is `2026-12-08`, matching sitemap
  lastmod and `GUIDE_DATE_MODIFIED`; home FAQPage's 5 Q&As match the
  LandingPage FAQ verbatim; calculator FAQPage's 4 Q&As match the React
  FAQ verbatim; sitemap is exactly the 16 public routes.
- **(3) STC maths:** calculator worked examples recomputed by hand —
  40 kWh 164/137 STCs, 50 kWh 174/146 STCs, 13.5 kWh 91/76, 20 kWh
  119/100 — all correct; zone ratings 1.622/1.536/1.382/1.185 and
  6.6 kW Zone 3 = 45 / Zone 4 = 39 correct; Victoria zone claim
  (Melbourne/Geelong/Gippsland Zone 4; Ballarat/Bendigo/Mildura Zone 3)
  confirmed against independent sources citing the CER postcode table.
  `auDateInputToIso` rejects impossible dates (31/02). Battery factor
  schedule in `batteryStc.ts` unchanged (6.8 May–Dec 2026 → 5.7 from
  1 Jan 2027). The 7 Round 28 official guide-source URLs re-checked
  live: CER SRES, CER calculator and Solar Victoria pages all 200.
- **(4) Product:** trial/ABN wording ("one 14-day free trial per ABN
  and owner account") consistent across landing, prerender and FAQ;
  billing blocker lists the live plans with correct prices; referral
  card shows no counts/earnings (none tracked); Jan 2027 banner only
  fires for blank/December-2026 dates and never changes a price;
  26-check pre-lodgement panel unchanged (Round 28 pins hold).
- **(5) 404 status itself:** unknown URLs already returned a real
  HTTP 404 on both hosts (Round 12) — the status was never the bug.
  The bug was the *body* (see §1).
- **Migration 006:** unchanged, still to be applied by the owner in
  the Supabase SQL Editor.

## The real gap

### 1. Unknown URLs returned a 404 with the wrong body on both hosts

- **Live (Vercel), verified 2026-12-08 with curl:**
  `https://solarops-au.vercel.app/nonexistent-page-xyz` and
  `/guides/does-not-exist` both returned Vercel's bare plain-text
  page — `The page could not be found / NOT_FOUND` — no branding, no
  navigation, no way home. Same on `www.ausolarops.website`.
  (Vercel has no catch-all rewrite to `/index.html` by design, Round
  12, so unknown paths 404 at the edge instead of soft-404ing.)
- **Express server (`server.ts`), verified in code:** the prod
  catch-all sent the *prerendered home page* (`dist/index.html`) with
  a 404 status, so a crawler saw a 404 titled "SolarOps AU —
  Battery-Job Evidence Packs for Installers" and bodied as the home
  page; a no-JS visitor saw home content on a missing page. The
  branded `NotFoundPage` only appeared after JS ran.

## What changed

### 1. Branded static 404 — `scripts/prerender-public.mjs`

- New exported `NOT_FOUND` (title `Page not found — SolarOps AU`,
  description, body built with the same `page()` helper as the other
  prerendered pages: skip link, nav, "Page not found" heading, links
  to Home / Calculator / Guides / Manual / STC Maths / Sign in, and
  the standard footer). No pricing, no guarantee, no home-page copy.
- New exported pure `renderNotFound(shellHtml)`: title/description/
  robots (`noindex, nofollow`), og/twitter titles; **removes** the
  canonical link, both hreflang alternates and `og:url` (a 404 must
  not canonicalize to home); JSON-LD keeps only the site-wide
  Organization + WebSite nodes and drops the home page's WebPage /
  SoftwareApplication / FAQPage, which would misdescribe a missing
  page. Body lands in `#root` with `data-prerendered="/404"`.
- The build loop now also writes `dist/404.html`. Vercel serves a
  root `404.html` from the output directory with a 404 status for
  unmatched paths, no configuration needed (verified against Vercel's
  documented behaviour; live check owed after deploy). The 404 is
  deliberately **not** a prerender route and **not** in the sitemap.
- `npm run build` still prerenders all 16 public routes plus
  `404.html` (`prerendered /404 -> 404.html`).

### 2. Express server serves it — `server.ts`

- The prod catch-all now serves `dist/404.html` with the 404 status
  for unknown paths, falling back to the home shell only when a build
  has not generated `404.html` yet. Known SPA routes unchanged.
  (One-line `res.status(404).sendFile(...)` kept so the Round 12
  string pin still matches; the first draft's chained formatting broke
  that test and was reverted.)

## Tests

- New `tests/round29_not_found.test.ts` (4 tests): 404 copy is honest
  and links home; `renderNotFound` strips canonical/hreflang/og:url
  and home JSON-LD nodes, sets `noindex, nofollow`; `dist/404.html`
  on disk is byte-identical to `renderNotFound(shell)`; `server.ts`
  serves `404.html` and no longer sends the home shell with a 404.
- **Result: 794/794 tests pass (73 files), `npx tsc --noEmit`
  clean.** Was 790/790 (72 files) before this round (+4 new, +1 file).
- `npm run build` passes; all 16 routes prerendered + `404.html`.
  Verified in `dist/404.html`: title `Page not found — SolarOps AU`,
  robots `noindex, nofollow`, zero canonical/og:url links, JSON-LD
  types exactly `['Organization', 'WebSite']`.
- Live-verified the Express side on a throwaway prod instance
  (`NODE_ENV=production`, scratch port 3199, dummy OTP secret, stopped
  afterwards): `/nonexistent-page-xyz` → **404** with the branded
  title + `noindex, nofollow`; `/guides/does-not-exist` → **404**;
  `/guides/dnsp-tracking-guide` → 301 (static trailing-slash
  redirect, pre-existing); `/dashboard` and `/` → 200.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check:
  `https://www.ausolarops.website/nonexistent-page-xyz` and
  `https://www.ausolarops.website/guides/does-not-exist` — expect
  HTTP **404** with the branded "Page not found — SolarOps AU" page
  (title, links to Home/Calculator/Guides), **not** Vercel's bare
  plain-text page; and confirm a known page (e.g. `/calculator`)
  still returns 200.
- Still open: Supabase migration `006` still to be applied in the
  Supabase SQL Editor.
- Deliberately unchanged: sitemap, robots.txt, vercel.json (no
  rewrite/config change needed — `404.html` is picked up
  automatically), seo titles/descriptions, pricing copy, guide body
  copy, STC maths.

## Files changed

- `scripts/prerender-public.mjs` — `NOT_FOUND` + `renderNotFound()`,
  writes `dist/404.html` in the build loop.
- `server.ts` — prod catch-all serves `dist/404.html` (fallback to
  the home shell) for unknown paths.
- `tests/round29_not_found.test.ts` — new, 4 tests.
- `FIXED-ROUND-29.md` — this note.

# FIXED — Round 19 (SEO / product stream)

Scope: SEO audit of sitemap / prerender / `seo.ts` / `guides.ts`, plus 1–2 small
safe product items. No billing, Paddle, auth, or trial-guard changes. No
emails, posts, payments, secrets, personal names, or fake claims.

Note: a second Round 19 stream (skip-link shells) worked in this repo
concurrently — its files are `tests/round19_skip_link_shells.test.ts`,
`src/components/SkipLink.tsx`, `src/components/Layout.tsx` and the 7 shell
pages. This note covers only the SEO/product stream; that stream owns its
own note. The Round 18 leftover "skip link on auth/acceptance/portal pages"
was already closed in the working tree by that stream — not re-done here.

## 0. What was checked first

- **Public route coverage**: sitemap.xml, `PRERENDER_PAGES`, `seoForPath`
  public pages, and `GUIDES` all list exactly the same 15 public routes
  (7 standalone pages + `/guides` + 8 guides). No public route was missing
  from any source; no private route leaked into the sitemap. No fix needed —
  now pinned by a cross-source test instead (see §2).
- **Canonicals / hreflang / robots / JSON-LD**: home shell, `seo.ts`, and
  prerender `render()` agree; private routes stay `noindex, nofollow` with
  `X-Robots-Tag` in `vercel.json`; all 8 guides carry `og:type=article` +
  `article:modified_time=2026-12-08` + Article JSON-LD `dateModified`
  matching the sitemap `lastmod`. No gaps found.
- **Stale pricing**: no `$19` / `$129` / `$299` / `$599` anywhere in
  `src/`, `server/`, `scripts/`, `public/` or `index.html` (only the
  existing tests that assert their absence). Nothing to fix.
- **STC numbers in prerender copy**: every worked-example figure was
  recomputed against the repo's own functions and matches:
  `calculatePublicBatteryStcs` gives 13.5 kWh Dec 2026 = 91, Jan 2027 = 76,
  Jul 2027 = 70; 20 kWh = 119/100; 28 kWh = 152; 40 kWh = 164;
  50 kWh = 174. `calculateSolarStcs(6.6, zone, years)` gives 2026
  Zone 1/2/3/4 = 53/50/45/39 and 2027 Zone 3/4 = 36/31. All match the
  prerender copy verbatim. No fix needed — now pinned by tests (see §2).

## 1. Real gap found and fixed — 3 meta descriptions exceeded 160 chars

Only the home description was length-checked (in `tests/seo.test.ts`).
Three others exceeded the ~160-char search-snippet limit and would have
been truncated in results:

| Page | Was | Now |
| --- | --- | --- |
| `/calculator` | 161 | 153 |
| `/guides/jan-2027-battery-rebate-step-down` | 168 | 155 |
| `/guides/stc-calculator-worked-examples` | 179 | 153 |

Trims keep every fact and number (factor 6.8→5.7, 31 Dec 2026 date, zone
ratings, REC Registry): "verify current CER rules" → "verify CER rules";
"The battery STC factor steps down from 6.8 to 5.7 … the
certification-date rule" → "Battery STC factor steps down 6.8 to 5.7 …
certification-date rule"; "with the exact arithmetic:" → ":". Each
description lives in three sources and was trimmed in all three so they
cannot drift: `src/lib/seo.ts`, `scripts/prerender-public.mjs`,
`src/shared/guides.ts` (guides only; the calculator is in the first two).

## 2. Tests — `tests/round19_seo_descriptions.test.ts` (new, 10 tests)

- Every public-page description ≤160 chars in `seo.ts` (all 15 routes),
  in `PRERENDER_PAGES`, and in `guides.ts` (8 guide cards).
- The three trimmed descriptions still contain their key facts/numbers.
- Cross-source route lock: sitemap `<loc>` set == prerender route set ==
  `seo.ts` public routes == the 7 pages + `/guides` + `GUIDES` slugs.
  A 9th guide added to `guides.ts` without sitemap/prerender/seo entries
  now fails the suite instead of going live unindexed.
- Prerender titles/descriptions match `seo.ts`; guide descriptions match
  `guides.ts`; every guide's sitemap `lastmod` matches its prerender
  `dateModified` (2026-12-08).
- Prerendered STC figures match the repo functions (battery + solar cases
  from §0, asserted against `calculatePublicBatteryStcs` /
  `calculateSolarStcs`, not hard-coded re-typing).

## 3. Verification

- `npm test`: **680 passed, 62 files** (was 670/61 before this stream:
  +10 new tests). One mid-run failure (5 tests in the sibling stream's
  `round19_skip_link_shells.test.ts`) was that stream's tests running
  against its own half-edited source; a re-run after its edits settled is
  fully green. No test in this stream ever failed.
- `npx tsc --noEmit`: exit 0.
- `npm run build`: succeeds; all 15 public routes prerendered. Verified
  in `dist/` (local build only, not deployed): the three trimmed
  descriptions are live in `dist/calculator/index.html` and the two guide
  pages; all 8 guide pages still carry `og:type=article`.
- Live site not re-checked in this stream (code-only, no deploy); the live
  site does not yet have this round's changes — deploy is the
  coordinator's step.

## Files changed

- `src/lib/seo.ts` (3 descriptions trimmed)
- `scripts/prerender-public.mjs` (same 3 descriptions trimmed)
- `src/shared/guides.ts` (2 guide descriptions trimmed)
- `tests/round19_seo_descriptions.test.ts` (new, 10 tests)
- `FIXED-ROUND-19-SEO.md` (this note)
- `dist/` regenerated by the local build only (build artifact, not deployed)

## Honest limits / still open

- No live end-to-end proof: trimmed descriptions verified in the local
  build output only; a live fetch after deploy is still owed (no live
  browser in this stream).
- Soft-404 on noindex app routes: unchanged, still accepted (Rounds 14/17/18).
- No fake claims, testimonials, ratings, CER-acceptance guarantee, or mock
  data added. No personal name in copy. No Paddle/billing changes.

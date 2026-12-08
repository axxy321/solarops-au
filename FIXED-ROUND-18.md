# FIXED — Round 18: guide pages are articles + skip-to-content link (code only, no deploy)

Date: 2026-12-08. No deploy, no push, no emails/posts/payments, no secrets touched, no `.env` changes, no pricing changes ($5/job, $99/$249/$499 AUD untouched).

## 0. Open items checked first — Round 17's four, plus Round 12's two leftovers

- **Soft-404 on noindex app routes** (`/jobs/<unknown-id>`, `/settings` return the 200 SPA shell): re-verified in `vercel.json` — app routes rewrite to `/index.html` and carry `X-Robots-Tag: noindex, nofollow`, plus robots-disallowed. Still accepted, as in Rounds 14 and 17 — only fixable with a DB-aware edge check. Unknown *public* URLs still return real Vercel 404s.
- **No live end-to-end proof**: unchanged — this round is code-only, no deploy. The new behaviour is covered by unit + source-level tests and verified in the local `dist/` build output (see §3).
- **Expected date is not the install date**: by design, unchanged — a slipped install still fails pre-lodgement checks 25–26 and blocks lodgement until repriced.
- **Reference data still ends in 2030**: intended behaviour, unchanged — quotes for 2031+ are refused with a clear 422 (Round 17), not silently priced at 0 STCs.
- **Round 12 leftover — label sweep (~100 labels in Job tabs/Settings/Customers/Jobs)**: verified CLOSED, not re-done. A scripted audit of all 209 form controls in `src/pages` + `src/components` found 0 genuinely unlabeled: every control has a native `htmlFor`/`id` association, an `aria-label`, a wrapping `<label>`, or an OperationsPage `<Field>` wrapper (a real `<label>`). The 9 apparent orphan `htmlFor`s (e.g. `design-expected-install-date`, `survey-survey-date`) are `AuDateInput`/`AuDateTimeInput` usages that pass the matching `id` prop, which the component forwards to the inner `<input>`. Pinned by a regression test in `tests/round18_seo_a11y.test.ts` (see §3).
- **Round 12 leftover — page titles >60 chars (guides 65–85)**: verified CLOSED — all 15 prerendered titles are now ≤60 chars (longest: NSW guide at 60). Pinned by a test.
- **Round 12 leftover — `/calculator` rewrite → `/index.html`**: verified CLOSED — `vercel.json` now rewrites `/calculator` to `/calculator/index.html`.

## 1. Guide pages now ship `og:type=article` + `article:modified_time` (was `website`, no modified date)

The gap was real but small. All 8 prerendered guide pages carried `og:type=website` (the shell default — `render()` never replaced it), so crawlers saw articles as the site front page, and there was no `article:modified_time` meta at all. Separately, 3 of the 8 guides (`battery-stc-evidence-checklist`, `cer-photo-labelling-guide`, `dnsp-tracking-guide`) had no explicit `dateModified`, so their Article JSON-LD fell back to `2026-12-06` while the sitemap `lastmod` for the same URLs says `2026-12-08` — three sources disagreeing about one date.

What changed:

- `scripts/prerender-public.mjs` — the 3 guides gained explicit `dateModified: '2026-12-08'` (matching the sitemap lastmod); `render()` now computes `isGuide`/`modified` once and, for guide routes, replaces `og:type` with `article` and inserts `<meta property="article:modified_time" content="2026-12-08" />`. Non-guide pages keep `og:type=website`. The Article JSON-LD now uses the same `modified` value instead of the inline `p.dateModified ?? '2026-12-06'` fallback.
- `src/lib/seo.ts` — `SeoMeta` gains `ogType` (`'website' | 'article'`) and optional `dateModified`; `seoForPath` returns `article` + `2026-12-08` for `/guides/*` routes and `website` elsewhere; `applySeo` now sets `meta[property="og:type"]` and `article:modified_time` on client-side navigation, and removes a stale `article:modified_time` when navigating away from a guide (so the home page never inherits a guide's modified date).

## 2. "Skip to main content" link on every public page + the app shell (WCAG 2.4.1)

The gap was real: no page had a bypass block — keyboard and screen-reader users had to tab through the whole header/nav (and, in the app, the sidebar) on every page before reaching content.

What changed:

- `src/components/SkipLink.tsx` (new) — one shared `<a href="#main-content" class="skip-link">Skip to main content</a>`.
- `src/index.css` — `.skip-link` is visually hidden off-screen (`top: -100%`) until keyboard focus, when it appears as a navy pill with an amber focus ring. Respects the existing `prefers-reduced-motion` handling (transition is 0.15s; the reduced-motion block zeroes transitions globally).
- `src/pages/LandingPage.tsx`, `CalculatorPage.tsx`, `GuidesPage.tsx` (Shell, so guide index + all 8 guide pages), `ManualPage.tsx`, `StcTrustPage.tsx`, `LegalPage.tsx` (LegalShell, so Privacy + Terms), and `src/components/Layout.tsx` (app shell, so dashboard/jobs/settings and every workspace page) — each renders `<SkipLink />` as its first focusable element and gives its `<main>` `id="main-content"`.
- `scripts/prerender-public.mjs` — `page()` emits the same skip link as the first element inside `#root`, before the nav, and `<main id="main-content">`, so the link is present on first paint before React hydrates. The nav/footer moved outside `<main>` accordingly (they were inside it before).

Deliberately not done: the single-purpose auth/acceptance/portal pages (`AuthPage`, `AcceptancePage`, `CustomerPortalPage`, `MfaChallengePage`, `AdminLoginPage`, `OnboardingPage`, `PlatformAdminPage`) have no skip link yet — each has its own minimal shell, and adding one per page is a separate small pass (see §4).

## 3. Verification

- `npm test`: **664 passed, 60 files** (was 653/59; +11 new tests in `tests/round18_seo_a11y.test.ts`). New coverage: `seoForPath` ogType/dateModified per route, all 8 prerender entries carrying `2026-12-08`, og:type/article meta replacement in the prerender source, Article dateModified == sitemap lastmod for all 8 guides, `applySeo` setting/removing the article meta, SkipLink markup + `.skip-link` CSS, exactly one `<SkipLink />` + one `<main id="main-content">` per shell (6 public pages + Layout), the same in the prerender source, the label-sweep regression audit (209 controls, 0 unlabeled), and all 15 titles ≤60 chars. One pre-existing assertion in `tests/calculator.test.ts` was updated in place to the refactored `modified` variable (it asserted the old inline `dateModified: p.dateModified ?? '2026-12-06'` string) — noted, not silently deleted.
- `npx tsc --noEmit`: exit 0.
- `npm run build`: succeeds; all 15 public routes prerendered. Verified in `dist/` (local build only, not deployed): all 8 guide pages carry `og:type=article` + `article:modified_time=2026-12-08` + Article JSON-LD `dateModified=2026-12-08`; home/calculator/manual keep `og:type=website` with no article meta; every prerendered page has the skip link as the first element inside `#root` (before the nav) and exactly one `id="main-content"`; the built CSS contains the `.skip-link` rules and the built JS bundle contains the SkipLink markup.
- Live site spot-checked during this round (code-only, not deployed): home and `/guides/stc-agent-handoff-deep-dive` both fetch cleanly with the current honest copy and pricing ($5/job, $99/$249/$499 AUD). The live site does not yet have this round's changes — deploy is the coordinator's step.

## Files changed

- `src/components/SkipLink.tsx` (new)
- `src/index.css` (`.skip-link` styles)
- `src/pages/LandingPage.tsx`, `CalculatorPage.tsx`, `GuidesPage.tsx`, `ManualPage.tsx`, `StcTrustPage.tsx`, `LegalPage.tsx` (skip link + `main#main-content`)
- `src/components/Layout.tsx` (skip link + `main#main-content`)
- `src/lib/seo.ts` (`ogType` / `dateModified` in `SeoMeta`, `seoForPath`, `applySeo`)
- `scripts/prerender-public.mjs` (guide `dateModified`, og:type/article meta, skip link + main id in `page()`)
- `tests/round18_seo_a11y.test.ts` (new, 11 tests)
- `tests/calculator.test.ts` (one assertion updated to the refactored `modified` variable)
- `FIXED-ROUND-18.md` (this note)
- `dist/` regenerated by the local build only (build artifact, not deployed)

## Honest limits / still open

- **Soft-404 on noindex app routes**: accepted (see §0) — needs a DB-aware edge check.
- **No live end-to-end proof**: skip link keyboard behaviour and guide `og:type` were verified in the local build output only; a live browser/keyboard pass after deploy is still owed (no live browser in this stream).
- **Skip link not yet on auth/acceptance/portal pages**: `AuthPage`, `AcceptancePage`, `CustomerPortalPage`, `MfaChallengePage`, `AdminLoginPage`, `OnboardingPage`, `PlatformAdminPage` each have their own shell without `<SkipLink />` / `main#main-content`. Small follow-up; the prerendered public pages and the whole workspace app are covered.
- **Expected date ≠ install date; reference data ends 2030**: by design / intended (see §0).
- No fake claims, testimonials, ratings, CER-acceptance guarantee, or mock data added. No personal name in copy. No Paddle/billing changes.

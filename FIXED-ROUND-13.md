# FIXED-ROUND-13 — role08 leads, calculator prerender, guide titles, label sweep

Date: 2026-12-08. No emails, posts, or payments sent.

## 1. Lead tracker — role08 batch appended
- `solarops-lead-tracker-2026-12-06.csv`: 94 → **109 rows**. All 15 role08 leads
  (Aussie Solar Tech, Solvitec Solar, SolarGenTas, Expert Energy Tasmania,
  Solargain Bendigo, Ampy, Solar Integrity, Sunoxi, Rimfire Energy, Watters
  Electrical, Jayco Solar, Next Generation Energy, SAE Group, Talk Energy,
  Countryside Solar) appended as `not_contacted`, deduped on business/email/
  website — **0 duplicates**. Source: `solarops-leads-research-2026-12-08-role.md`.

## 2. /calculator now serves its prerendered page
- Root cause: `dist/calculator/index.html` was prerendered by the build, but
  `vercel.json` rewrote `/calculator` → `/index.html`, so crawlers and
  no-JS visitors only ever got the SPA shell. Fixed the rewrite to
  `/calculator/index.html`, matching the other public pages.
- Live verified after deploy: `/calculator` returns 200 with
  `data-prerendered="/calculator"` and the worked-example content.

## 3. Guide titles trimmed to ≤60 chars
- Three titles were 70–83 chars and would truncate in search results:
  - Battery STC Evidence Checklist for Australian Installers (70) →
    **Battery STC Evidence Checklist** (44 with suffix)
  - STC Calculator Worked Examples: Solar and Battery, Step by Step (77) →
    **STC Calculator Worked Examples** (44)
  - STC Agent Handoff Deep-Dive: From Evidence Pack to REC Registry Claim (83) →
    **STC Agent Handoff Deep-Dive** (41)
- Trimmed in all three places titles live: `src/shared/guides.ts` (display
  titles, H1s, guide list), `src/lib/seo.ts` (SPA `<title>`), and
  `scripts/prerender-public.mjs` (prerender `<title>`, H1, link labels).
- All other public titles were already ≤60 (home 55, NSW guide exactly 60).

## 4. Label association sweep — 113 → 0 unassociated controls
- Every visible form control in `src/**/*.tsx` now has an associated label:
  ~100 controls got `htmlFor` + matching `id` (stable per-file/tab prefixes,
  e.g. `survey-roof-type`, `design-panel-brand-model`); 8 date inputs via
  `id` prop on `AuDateInput`/`AuDateTimeInput`; 22 controls with no visible
  label (filter bars, table-cell inputs, placeholder-only add-forms) got an
  honest `aria-label` from text already in the UI.
- 13 apparent misses were false positives: `OperationsPage` wraps controls in
  a `<Field>` component that renders a real `<label>` at runtime.
- No copy, behaviour, styling, or logic changed. No duplicate `id`s, no
  dangling `htmlFor`.

## Verification
- Tests: **593/593 passed, 54 files** (includes 2 new guard tests in
  `tests/seo.test.ts`: every prerender + SPA public title ≤60 chars, and the
  `/calculator` rewrite target is `/calculator/index.html`).
- `npx tsc --noEmit`: clean. Build + prerender pass.
- Vercel prod deployed; live verified `/`, `/calculator`, guide pages 200,
  `/api/health` ok / DB connected.

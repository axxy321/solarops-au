# FIXED — Round 24: related guides, Jan 2027 larger-battery examples, landing tab a11y (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new claims — every new figure is arithmetic on the existing CER
reference data, verified against `calculatePublicBatteryStcs`.

## Live verification (before changes, 2026-12-08 ~09:12 IST)

- `https://www.ausolarops.website/` 200; `/api/health` 200
  (`ok:true`, `db:connected`, battery factor today 6.8, next step-down
  2027-01-01 at 5.7); apex `https://ausolarops.website/` 200;
  `https://solarops-au.vercel.app/` 200.
- All 15 sitemap URLs return 200; `/no-such-page` and
  `/guides/no-such-guide` correctly return 404 (no soft-404).
- Sitemap lists 15 URLs, all `lastmod 2026-12-08` for guides/calculator/
  STC Trust; `robots.txt` blocks private routes, sitemap declared.
- No broken internal links found: every link target in the prerender
  script resolves to a known SPA route (now locked by test, see below).

## What changed

### 1. Related guides on every guide page (SEO / internal linking)

Guide pages previously linked out only to `/manual` — no guide-to-guide
links at all, in React or in prerendered HTML.

- `src/shared/guides.ts` — `Guide` gains `related: string[]`; all 9
  guides list exactly 2 curated related slugs (no self-links):
  evidence-checklist ↔ photo-labelling, DNSP ↔ NSW CSIP-AUS,
  Jan-2027 ↔ worked-examples/Victoria stacking, pre-lodgement ↔
  agent-handoff, and so on.
- `src/pages/GuidesPage.tsx` — `GuidePage` renders a `Related guides`
  section (`aria-labelledby="related-guides"`) above the manual CTA,
  each link with the related guide's title + description.
- `scripts/prerender-public.mjs` — all 9 guide bodies gain the same
  `Related guides` link section, so crawlers see the links without JS.

### 2. Jan 2027 step-down guide: larger-battery worked examples

The thinnest time-sensitive guide (`jan-2027-battery-rebate-step-down`)
only showed 13.5/20 kWh. Added, in `src/shared/guides.ts` and in the
prerender copy (guide body + calculator worked-examples section):

- 40 kWh usable: 164 STCs in December 2026, 137 in January 2027,
  27 STCs at risk.
- 50 kWh usable: 174 STCs in December 2026, 146 in January 2027,
  28 STCs at risk.
- "Larger batteries lose more STCs in absolute terms when the factor
  steps down, because the same 1.1 factor drop applies to every
  usable kWh."

All four counts verified against `calculatePublicBatteryStcs`
(40 kWh: 164/137; 50 kWh: 174/146) and match the figures already in
the evidence-checklist and worked-examples guides.

### 3. Landing page accessibility: workflow tabs wired to their panel

`src/pages/LandingPage.tsx` — the job-lifecycle `role="tablist"` had
`role="tab"` buttons with `aria-selected` but no link to the panel.
Each tab now has `id="workflow-tab-<id>"` +
`aria-controls="workflow-panel-<id>"`, and the active-stage panel is
`role="tabpanel"` with matching `id` +
`aria-labelledby="workflow-tab-<id>"` (WCAG 4.1.2 / ARIA tab pattern).

## Bug found and fixed during this round (prerender structure)

The first Related-guides insert put the new section *inside* the last
content section (`['Last', [points], ['Related guides', ...]]`) instead
of as its own section — `page()` destructures sections as `[h, pts]`,
so the third element was silently dropped and the built HTML had no
Related links even though the source contained them. Fixed by closing
the last section (`'],` → `']],`) before the Related section and
removing the extra bracket after it, in all 9 guide bodies. Verified
in the built output, not just the source: every
`dist/guides/*/index.html` now contains `Related guides` exactly once
with working `href="/guides/..."` links.

## Tests

- New `tests/round24_related_guides.test.ts` (8 tests): related slugs
  valid/exactly-2/no-self/no-duplicates; `GuidePage` renders the
  section; prerender mirrors the links for all 9 guides **plus a
  structural guard** (`']],` before `['Related guides'`) that fails on
  the dropped-section bug above; every prerender link target resolves
  via `isKnownSpaRoute`; 40/50 kWh counts match the calculator and
  appear in the jan-2027 + calculator prerender bodies; tab/tabpanel
  wiring present in `LandingPage.tsx`.
- **Result: 734/734 tests pass (68 files), `tsc --noEmit` clean.**
  Was 726 before this round (+8 new).
- `npm run build` passes; all 15 routes prerendered. Verified in
  `dist/`: Related guides on all 9 guide pages, 40/50 kWh examples on
  the jan-2027 and calculator pages, `tabpanel` in the JS bundle.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check
  `/guides/jan-2027-battery-rebate-step-down` (Related guides +
  40/50 kWh lines in the HTML) and any other guide page.
- Still open from Round 23: Supabase migration `006` (zone ratings
  2020-01-01, Ausgrid 10/30) still to be applied in the Supabase SQL
  Editor; `ReferenceAdminPage` new-zone form still defaults
  `effective_from` to 2026-01-01 (prefill only, left as-is); NT leads
  gap (no NT prospect with a public email yet).

## Files changed

- `src/shared/guides.ts` — `related` field + 9 mappings; jan-2027
  40/50 kWh worked examples.
- `src/pages/GuidesPage.tsx` — Related guides section on `GuidePage`.
- `scripts/prerender-public.mjs` — Related guides in all 9 guide
  bodies; 40/50 kWh examples in jan-2027 + calculator bodies.
- `src/pages/LandingPage.tsx` — tab `id`/`aria-controls`, panel
  `role="tabpanel"`/`id`/`aria-labelledby`.
- `tests/round24_related_guides.test.ts` — new, 8 tests.
- `FIXED-ROUND-24.md` — this note.

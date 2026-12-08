# FIXED — Round 25: zone prefill, SEO parity lock, Settings tab a11y (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new claims — no new figures at all in this round.

## Known open items from Rounds 23–24 — checked first

### (a) Supabase migration 006 — verified correct, still to be applied

`supabase/migrations/006_reference_corrections.sql` was re-checked
against both seed copies and is correct as written: it updates only
zone rows with `effective_from = '2026-01-01'` to `'2020-01-01'` and
sets Ausgrid to 10.0 / 30.0 kW. Seed parity confirmed: 20 zone rows at
2020-01-01 in both `server/referenceSeed.ts` and
`supabase/seed_reference_data.sql`, Ausgrid 10/30 in both. The other
2026-01-01 dates in the seed are genuinely 2026-dated (2026 deeming,
Jan–Apr 2026 battery factor 8.4, state schemes) and are not touched by
the migration. **Status unchanged: still to be applied in the Supabase
SQL Editor (project "Solaaarrrr")** — it cannot be applied from this
VM. A test now pins the migration contents + seed parity so a future
edit cannot silently change it.

### (b) ReferenceAdminPage new-zone prefill — FIXED this round

### (c) Quote-time exact-date calc — already implemented, no change needed

Checked before touching anything: `resolveQuotePricingDate` in
`src/shared/compliance.ts` already resolves an expected install /
certification date to the exact as-of date (and the install year
follows the date), and both call sites already use it —
`src/components/job/JobDesignQuoteTab.tsx` (live calc) and
`server/routes.ts` POST `/jobs/:id/quotes` (server calc + 422 when
reference data does not cover the priced date). It is covered by
`tests/round17_quote_expected_date.test.ts`, including the cross-year
cases: Feb 2026 prices at the 8.4 factor, Jan 2027 at 5.7 with 2027
deeming. The "install YEAR only" description in the Round 25 brief is
out of date; nothing further was needed here.

## What changed

### 1. Zone form prefill is today, not 2026-01-01 (product / accuracy)

`src/pages/ReferenceAdminPage.tsx` — the new-zone form defaulted
`effective_from` to `'2026-01-01'` in both the initial state and the
reset after adding a row. That implied the CER zone ratings started in
2026; the ratings in force are effective 2020-01-01 (unchanged since,
migration 006). Both spots now default to today
(`new Date().toISOString().slice(0, 10)`) — a new rule takes effect
from the day it is entered, and it matches the default the
battery-factor form on the same page already uses. A comment on the
form records why 2026-01-01 was wrong so it is not "fixed" back.
Deliberately NOT changed: the deeming form's `2031-01-01` default,
which is a genuinely future-dated new deeming year, not a statement
about the zone ratings (guarded by test).

### 2. SEO parity lock: sitemap = prerender = seo.ts (SEO)

Verified by hand first: the sitemap holds **16 URLs, not 15** — the
"15 URLs" count in the Round 24 note was a miscount (7 base pages
incl. `/guides` + 9 guides = 16). All 16 match the prerender route
list exactly, all 16 have dedicated `seo.ts` entries with canonicals,
all 9 guide lastmods (2026-12-08) match the prerender `dateModified`
and `seoForPath` `dateModified`, and `robots.txt` declares the sitemap
while blocking the private routes. No source change was needed — the
fix is the lock: new `tests/round25_product_seo_a11y.test.ts` asserts
all of the above, so adding a guide or public route that updates only
two of the three files now fails the suite instead of drifting
silently. (The existing `calculator.test.ts` sitemap checks pin the
calculator + guides only; the new tests cover the full set.)

### 3. Settings tabs use the tab/tabpanel pattern (accessibility)

`src/pages/SettingsPage.tsx` — the 8-section tab bar used bare
`aria-pressed` toggle buttons with no link to the panels (same gap
Round 24 fixed on the landing workflow tabs). Now: the container is
`role="tablist"` with `aria-label="Settings sections"`; each tab has
`id="settings-tab-<key>"`, `role="tab"`, `aria-selected`, and
`aria-controls="settings-panel-<key>"`; each of the 8 panels (profile,
security, team, accreditations, equipment, pricebook, integrations,
billing) is `role="tabpanel"` with matching `id` +
`aria-labelledby`. No `aria-pressed` remains on the page. No visual or
behaviour change — same buttons, same panels. Arrow-key navigation
between tabs is still not implemented (same as the landing tabs);
noted under "left" below.

## Tests

- New `tests/round25_product_seo_a11y.test.ts` (13 tests): no
  2026-01-01 prefill in ReferenceAdminPage; zone prefill is today in
  both spots; deeming default untouched; migration 006 contents +
  seed parity; public route set is 7 + 9; sitemap URLs exactly the
  public routes, no duplicates, all `isKnownSpaRoute`; prerender
  covers exactly the public routes; every route has a dedicated
  seo.ts entry (no fallback title) with canonical + index robots;
  guide lastmods match prerender + seo dates; non-guide lastmods are
  valid dates; robots declares the sitemap and blocks private routes;
  Settings tablist/tabs/panels wiring, 8 tabpanels, no aria-pressed.
- **Result: 747/747 tests pass (69 files), `tsc --noEmit` clean.**
  Was 734/734 (68 files) before this round (+13 new).
- `npm run build` passes; all 16 routes prerendered. Verified in
  `dist/`: all 8 `settings-panel-*` ids present in the built
  `SettingsPage-*.js` chunk.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check `/settings` (tab
  buttons carry `role="tab"` / `aria-selected` in the page) and the
  Reference admin zone form (prefill shows today's date).
- Still open: Supabase migration `006` still to be applied in the
  Supabase SQL Editor (see above); NT leads gap (no NT prospect with
  a public email yet); Settings + landing tabs still lack arrow-key
  navigation (ARIA tab pattern, optional follow-up).

## Files changed

- `src/pages/ReferenceAdminPage.tsx` — zone form `effective_from`
  prefill 2026-01-01 → today (initial state + post-add reset) with
  explanatory comment.
- `src/pages/SettingsPage.tsx` — tablist/tab/tabpanel wiring for all
  8 Settings tabs and panels; `aria-pressed` removed.
- `tests/round25_product_seo_a11y.test.ts` — new, 13 tests.
- `FIXED-ROUND-25.md` — this note.

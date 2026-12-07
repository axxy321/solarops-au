# SolarOps AU — Fix Round 8 (product polish)

Date: 2026-12-07 (IST, late evening)
Scope: local code only. No deploy, push, email, post, payment, secret, or live-data change.

## Baseline

- `npm test` at start of this round: 517/519 passed. The 2–4 failures seen
  across repeated baseline runs were stale guide-count assertions (tests
  expecting 3 / 6 guides after the hub grew to 7) and the CalculatorPage
  native `type="date"` input. While this round was running, a parallel agent
  fixed both of those in `src/pages/CalculatorPage.tsx` (AuDateInput +
  invalid-date message) and `tests/top_improvements.test.ts` /
  `tests/calculator.test.ts`; by the time the targeted files were re-run
  they passed without any change from this round. Those fixes are NOT
  claimed here.

## Fixes made in this round

### 1. Calculator default date no longer hardcoded — `src/pages/CalculatorPage.tsx`

- Was `const TODAY = '2026-12-08'`: the public calculator would default to a
  stale date from 9 Dec onward (wrong factor period shown first, e.g. a
  January visitor would still see the December default).
- Now `new Date().toLocaleDateString('en-CA')` — the visitor's local today
  as `yyyy-mm-dd`.

### 2. Calculator date field label/help re-associated — `src/components/AuDateInput.tsx`, `src/pages/CalculatorPage.tsx`

- The parallel AuDateInput swap had dropped the `<label htmlFor>` link and
  the `aria-describedby="date-help"` association (AuDateInput accepted
  neither `id` nor `aria-describedby`).
- `AuDateInput` and `AuDateTimeInput` now accept optional `id` and
  `aria-describedby` props and forward them to the underlying `<input>`.
- CalculatorPage now passes `id="install-date"` and
  `aria-describedby="date-help"` and restores `htmlFor="install-date"` on
  the label, so screen readers announce the label and the
  "factor is set by the install date" help text.

### 3. Regression tests — `tests/polish.test.ts` (+2 tests)

- Calculator default date is dynamic (`toLocaleDateString('en-CA')`, no
  hardcoded `2026-12-08`).
- Calculator date field keeps `htmlFor` / `id` / `aria-describedby` wired,
  and AuDateInput forwards `id` / `aria-describedby`.

## Audit notes (checked, no change needed)

- Live homepage (fetched 2026-12-07 ~22:37 UTC) renders honest copy, no
  placeholder/lorem text, pricing and guides present. It listed only 3
  guides because the checked-in `dist/` predated the 7th guide — see below.
- No `lorem` / `TODO` / `FIXME` / `coming soon` copy in `src/` or `server/`.
- Empty states exist on dashboard, customers, jobs, quotes, DNSP, STC,
  handovers, invoices, service, complaints, installer PWA, Growth and
  Settings pages; loading skeletons / `role="status"` on app shell and
  lazy-page Suspense fallback; 404 page is real with a home link; unknown
  guide slugs get a "Guide not found" page with a link back to the hub.
- Mobile: 16px field font (no iOS focus zoom), safe-area insets on modals
  and bottom nav, `100dvh` modal sizing; focus-visible styling in
  `src/index.css`; landing images carry width/height or a
  failed-image fallback (`MediaFrame`).
- Icon-only buttons: none found without a text label; 78 `aria-label`
  usages across the app.

## Verification

- `npm test`: **534/534 passed (51 files)** — up from the 519-test baseline
  because parallel agents added tests during the round as well as the 2 new
  polish tests here.
- `npx tsc --noEmit`: clean.
- `npm run build`: passed; regenerated local `dist/` now prerenders all
  7 guides, including `stc-calculator-worked-examples` (previously missing
  from `dist/` and therefore from the live homepage guide list). The live
  site still serves the older build until the coordinator deploys.

## Files changed (this round)

- `src/pages/CalculatorPage.tsx`
- `src/components/AuDateInput.tsx`
- `tests/polish.test.ts`
- `FIXED-ROUND-8.md` (this file)
- `dist/` regenerated locally by the build (not deployed)

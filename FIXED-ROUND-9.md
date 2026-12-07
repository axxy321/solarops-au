# SolarOps AU — Fix Round 9 (top-1 product round: pre-lodgement checks, serial reuse, Jan 2027 banner)

Date: 2026-12-08 (IST, early morning)
Scope: local code + deploy + GitHub push. No emails, posts, payments, or live-data changes. No fake claims: checks that cannot be verified from system data report NOT_CHECKED, never a fake PASS.

## Baseline

- Remote head verified before work: `e3153f70` (content round) — the parallel agent's `3be58ac6` is its parent, not a newer head. Local sync record matched the remote head exactly, so no divergence to reconcile.
- `npm test` at start: 534/534 passed (51 files).

## What shipped

### 1. Pre-lodgement 26-check panel — `src/shared/preLodgement.ts` (new), `server/routes.ts`, `src/components/job/PreLodgementPanel.tsx` (new), `JobInstallStcTab.tsx`, `JobDetailPage.tsx`

- `evaluatePreLodgementChecks()` returns exactly 26 checks with status PASS / FAIL / NOT_CHECKED / WARN, plus passed/failed/not-checked/warning counts and `readyToLodge` (true only when zero FAILs).
- Reuses the existing 9-item STC evidence-pack validation where a check already exists (design, contract, DNSP, installer accreditation, serial counts, commissioning, installer signature); the other checks are computed from the job bundle + reference rows.
- New checks: accreditation current on the install date; install date recorded / not in the future / within the 12-month window (always labelled "verify in REC Registry", never presented as a CER guarantee); serials unique within the job; serials not reused on another job in the same company (WARN only, never blocks); serial-label photos; required photo categories present; photos geotagged per category; photos timestamped per category; battery labelling photos; the four CER documents split into separate statement checks (designer/installer statement, retailer statement, electrical safety certificate + WA notice, assignment form / owner rights); NMI (survey meter number) present; site address complete; solar STC count matches the formula; battery STC count matches the formula (both recomputed from the reference tables as of 1 June of the install year — the same as-of date the quote calculation uses — and compared with the accepted quote, which is what the claim total is copied from).
- Missing data is NOT_CHECKED, not PASS: no install date, no reference rows, no quote, no other-job serial data, and no install record all produce explicit NOT_CHECKED items.
- Panel shows `x/26`, failures first, then not-checked, then warnings, then passes, with the "passing these checks does not guarantee CER approval" disclaimer.
- Human sign-off required: the panel has a sign-off checkbox ("I have reviewed all 26 checks… verified every item marked 'not checked' outside SolarOps…"). Marking a claim Ready / Submitted / Approved is blocked server-side (PUT `/jobs/:id/stc` returns 422) unless there are zero failed pre-lodgement checks AND a sign-off exists — either ticked in the request (`pre_lodgement_signoff: true`, new optional field on `stcUpdateSchema`) or recorded earlier. A sign-off is written to the audit log as `PRE_LODGEMENT_SIGNOFF` under the signing user's name (no schema migration; the latest entry is returned as `preLodgement.signoff` from GET `/jobs/:id`). The claim form disables Ready/Submitted/Approved until the sign-off is ticked or already recorded. NOT_READY / FAILED are never gated.
- GET `/jobs/:id` now also returns `preLodgement` (computed server-side so the formula checks use the real reference rows and the reuse check sees other jobs' serials). The JobDetail sidebar now shows the pre-lodgement `x/26` count.

### 2. Serial duplicate-across-jobs warning — `server/routes.ts`, `src/pages/InstallerPwaPage.tsx`

- POST `/jobs/:id/serials` now checks the serial against other jobs in the same company (case-insensitive) and returns `reuseWarning: { serialNumber, otherJobId, otherJobNumber }` in the 201 response. It never blocks the save. The within-job duplicate still returns 409 as before.
- New GET `/jobs/:id/serials/check?serial=…` returns `{ serial, reusedOn: [{ jobId, jobNumber }] }` for a live warning while entering.
- Field App: the serial field checks on blur (and after a barcode scan) and shows an amber warning with the other job's reference; the post-save notice also carries the warning. Offline-queued serials cannot be checked at entry (no data offline); the server still checks when the queued serial syncs, and the 26-check panel flags reuse afterwards.

### 3. Jan 2027 deadline banner — `src/shared/batteryStc.ts`, `src/components/Jan2027DeadlineBanner.tsx`, `DashboardPage.tsx`, `GrowthPage.tsx`, `JobDesignQuoteTab.tsx`, `src/shared/growth.ts`, `server/growthRoutes.ts`

- `jan2027DeadlineAtRisk()` in `batteryStc.ts` reuses `compareBatteryStepDown()` (the existing CER schedule): 13.5 kWh in December 2026 is 91 STCs, 76 from 1 January 2027 — 15 at risk. It returns a result only when the install/certification date is blank or in December 2026 and the job has a battery.
- Banner copy states the at-risk STCs, prompts the installer to confirm the install date in writing with the customer, and says quoted prices are not changed automatically. The banner never mutates a price.
- Dashboard + Growth: one banner per rebate alert whose step-down is 2027-01-01, using the alert's install date (new `installDate` field on `RebateAlert`, loaded from the installs table in both `loadGrowthRebateAlerts` and the `/growth` handler). An install date that is unknown (stale cached payload) renders no banner rather than a wrong "blank" one.
- Open battery quotes (JobDetail → Design & Quote tab): banner above the quote versions when the latest open (DRAFT/SENT) quote has battery STCs, using the confirmed install date or the scheduled date (labelled as scheduled).

## Tests

- New `tests/pre_lodgement.test.ts`: 18 tests — exactly 26 checks, all-pass fixture, NOT_CHECKED for missing install date / missing reference rows / unloaded cross-job serials, FAIL for future install date, install older than 12 months (REC Registry label), accreditation expired before install date, duplicate serials in-job, per-category photo geotag/timestamp failures, solar + battery formula mismatches (44 vs 45, 76 vs 91), split statement checks, not-applicable battery checks, cross-job reuse WARN with job ref (and `findCrossJobSerialReuse` dedupe/case-insensitivity), banner math (13.5 kWh 91→76/15 at risk; 10 kWh 68→57/11; null for Nov 2026, Jan 2027, no battery), and rebate alerts carrying `installDate`.
- Full suite after the round: 552/552 passed (52 files), `tsc --noEmit` clean, `npm run build` + prerender pass (all public pages incl. 7 guides).

## Not verified / limitations

- Live verification of the panel, banner and serial warning against the production database was not possible from the VM (no signed-in session; the checks are server-computed, so they need a real job). The pure logic is covered by the 18 new tests; the deployed pages were verified for 200 + `/api/health` ok only (see deploy notes below).
- Offline-queued serials surface the reuse warning only after sync (see §2).
- The sign-off gate is a behaviour change: any existing flow that marks a claim Ready/Submitted/Approved without a sign-off now gets a 422. No existing test does this (checked: no test PUTs `/jobs/:id/stc` with those statuses).
- The evidence-pack PDF/ZIP still embed the 9-item validation only; the 26-check panel is app UI, not yet in the exported pack.

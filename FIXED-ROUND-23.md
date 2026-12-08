# FIXED — Round 23: seed / STC Trust / Calculator match Round 22 corrections + 15 new leads (2026-12-08)

## What changed

### Zone ratings effective 2020-01-01 (Round 22 B3, now in seed + STC Trust)

- `server/referenceSeed.ts` — all 20 `ZONE_ROWS` now `effective_from:
  '2020-01-01'` (was `2026-01-01`). Ratings unchanged: 1.622 / 1.536 /
  1.382 / 1.185.
- `supabase/seed_reference_data.sql` — same 20 zone rows, 2020-01-01.
- `src/pages/StcTrustPage.tsx` — `STC_TRUST_REFERENCE.zoneRatings` all
  `effectiveFrom: '2020-01-01'`; rule-log first entry now 2020-01-01 with
  detail "effective 2020-01-01 (unchanged since)"; body copy now reads
  "effective from 2020-01-01 (unchanged since)".
- Deliberately NOT changed: deeming schedule (2026 = 5 years, genuinely
  2026-dated), battery factor schedule (8.4 Jan–Apr 2026, 6.8 May–Dec 2026,
  etc.), state-scheme rows. New tests guard against over-correction.
- `ZONE_ROWS` / `DNSP_ROWS` in `server/referenceSeed.ts` are now exported
  so tests can assert seed parity directly.

### Ausgrid 10 kW single / 30 kW three phase (Round 22 B1, now in seed)

- `server/referenceSeed.ts` + `supabase/seed_reference_data.sql` — Ausgrid
  `standard_export_limit_single_kw: 10.0`,
  `standard_export_limit_three_kw: 30.0` (was 5.0 / 15.0). All other 13
  networks stay at 5 / 15 as seeded, including Essential Energy.
- `src/shared/compliance.ts` reads the limit from the reference table, so
  in-app DNSP checks pick the corrected value up automatically.

### Live-database migration — 006 (needs applying)

- New `supabase/migrations/006_reference_corrections.sql` (idempotent):
  `UPDATE reference_zone_ratings SET effective_from = '2020-01-01'
  WHERE effective_from = '2026-01-01'` and Ausgrid 10.0 / 30.0. It does
  not touch deeming or battery-factor rows.
- Why a migration is required: `seedOfficialReferenceDataIfEmpty` only
  inserts zone rows when `reference_zone_ratings` is empty, so correcting
  the seed values in code does not fix rows already in the live database.
  (The DNSP upsert would fix Ausgrid on the next seed run; the migration
  fixes both tables explicitly.)
- **Apply in the Supabase SQL Editor (project "Solaaarrrr")** — verification
  queries are in the file header. Until 006 is applied, the live DB still
  shows zone ratings effective 2026-01-01 and Ausgrid at 5/15, even though
  the deployed code and public pages are corrected.

### Calculator matches Round 22 B5 + B6

- `src/pages/CalculatorPage.tsx` — factor wording is now "installation
  date (the date the battery is certified for compliance)" everywhere it
  appeared (FAQ, intro, warning note, label, aria-label, date help). No
  "installation / certification date" or "install / certification date"
  remains on the page.
- All 3 "$40 clearing-house cap" mentions now read "$40 clearing-house
  cap (excluding GST)" (header comment, dollar-figure FAQ, at-risk card).
- `scripts/prerender-public.mjs` and `src/lib/seo.ts` calculator copy were
  already corrected in Round 22 — verified, no change needed.

### Tests updated

- `tests/wedge_landing.test.ts` — zone ratings now pinned to 2020-01-01.
- `tests/round7_security.test.ts` — zone fixture 2020-01-01; both Ausgrid
  fixtures (reference mock + PUT payload) now 10/30.
- `tests/calculator.test.ts` — factor-lookup test renamed to the corrected
  wording.
- New `tests/round23_reference_corrections.test.ts` (9 tests): seed zone
  rows, SQL-seed mirror, STC Trust parity, deeming/battery untouched,
  Ausgrid 10/30 in seed + SQL, migration 006 contents, Calculator wording
  + ex-GST.
- **Result: 726/726 tests pass (67 files), `tsc --noEmit` clean.**

### Leads

- 15 Round 23 leads appended to
  `~/workspace/proactivity/solarops-lead-tracker-2026-12-06.csv` as
  `not_contacted` (0 duplicates on business/email/domain): Jesse Kerin
  Electrical, Mega Watt Power, Daylight Solar, Solar NQ, Daytime Solar,
  Source Energy Group (NETCC Signatory), Renew Energy Solutions, Southwest
  Solar & Offgrid, Hybrid Solar Group, Green Ultimate, Astra Solar,
  4Front Services, Castle Solar, MyEnergy, Energy Reset. Tracker 244 →
  259 rows. State spread QLD 6, NSW 2, ACT 2, TAS 2, WA 1, SA 1, VIC 1,
  **NT 0** — NT remains the gap for Round 24 (Sunoxi already in prior
  files; Hills Electrical & Solar NT has no public email; SolarCity NT
  email Cloudflare-obfuscated). Flags recorded in the tracker notes:
  Jesse Kerin Gmail inbox, Southwest email domain differs from website,
  4Front email via TAS Govt list only, Green Ultimate multi-state/larger,
  MyEnergy commercial/off-grid focus. Nothing sent.

## Deploy + live verification (2026-12-08)

- Staging build: `python3 ~/workspace/solarops-scripts/build-staging.py` —
  staging ready, 239 files.
- Vercel prod deploy: `https://solarops-au.vercel.app`
  (deployment `solarops-hw76xbqpe-clashroyale816063-6899s-projects.vercel.app`).
- Live checks (all 200): `/`, `/api/health` (`ok:true`, `db:connected`),
  `/calculator` (ex-GST + corrected factor wording in prerendered HTML
  and live chunk, 0× old "installation / certification date"),
  `/stc-trust` (live chunk `StcTrustPage-ByKO9ldR.js` contains
  2020-01-01 and "unchanged since"; the single remaining 2026-01-01 in
  that chunk is the deeming-2026 row, which is correct), sitemap 15 URLs,
  `/guides/dnsp-tracking-guide` 200.

## GitHub

- Snapshot-push to `axxy321/solarops-au` (main) with message "Round 23:
  seed/STC Trust/Calculator match Round 22 corrections (Ausgrid 10/30,
  zone ratings 2020-01-01, $40 ex GST), migration 006, 15 new leads".
  Commit `74c9442699d946bbb9a1c5cc0607836c3a09451b`.

## Known follow-ups (not in this round's scope)

- Migration 006 still to be applied in the Supabase SQL Editor (see above).
- `src/pages/ReferenceAdminPage.tsx` new-zone form still defaults
  `effective_from` to 2026-01-01 — a form prefill for new rows, not a
  statement about the seeded ratings; left as-is.
- NT leads gap for Round 24.

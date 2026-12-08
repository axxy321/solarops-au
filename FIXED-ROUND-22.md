# FIXED — Round 22: guide corrections + 15 new leads (2026-12-08)

## What changed

### Guide corrections — `src/shared/guides.ts` (B1–B6, C1–C3)

- **B1 Ausgrid export limit 10 kW single-phase / 30 kW three-phase** (was 5/15) in
  `dnsp-tracking-guide` and `nsw-cer-installer-portal-csip-aus`. The
  "every network lists same 5/15 kW" claim is deleted; the DNSP guide now says
  limits differ by network, Ausgrid is 10/30, other seeded networks list 5/15.
  **Endeavour Energy limit is no longer asserted** (contested) — the guide says
  to confirm the current limit with Endeavour Energy. Essential Energy stays
  5/15 as seeded.
- **B2 Victoria zones**: "most of Victoria is Zone 4" removed. Melbourne,
  Geelong and Gippsland are Zone 4; Ballarat, Bendigo and Mildura are Zone 3;
  verify-postcode note added.
- **B3 Zone ratings effective 2020-01-01** (unchanged since), not 2026-01-01,
  in the worked-examples guide intro and formula line.
- **B4 Ausgrid portal**: embedded-generation applications via Ausgrid Connect
  since 23 Nov 2026. Timeframes: auto-approved within 15 min;
  multi-NMI / embedded-network / no-internet 5 business days; site export
  >30 kW 10 business days.
- **B5 "$40 clearing-house cap" now reads "$40 … (excluding GST)"** on every
  mention in every guide (6 mentions).
- **B6 Factor trigger wording** is now "installation date (the date the
  battery is certified for compliance)" / "install date (the date the battery
  is certified for compliance)" everywhere it appeared.
- **C1 CSIP-AUS + CER Installer Portal verified**: NOT VERIFIED removed from
  the NSW guide. Title is now "NSW CER (Consumer Energy Resources): CSIP-AUS"
  (45 chars; SEO title 59 chars, within the 60-char rule) and the intro states
  CER here is the NSW Government Consumer Energy Resources program, NOT the
  Clean Energy Regulator. Verified content added: CSIP-AUS = Common Smart
  Inverter Profile–Australia (IEEE 2030.5), DNSPs dynamically adjust export,
  emergency backstop = last-resort remote curtailment on AEMO direction only,
  NSW backstop for new/upgraded systems up to 200 kW, inverter on CEC Approved
  Inverters list with approved Software Communication Client, capability test
  via CER Installer Portal, free NSW training 20 CPD points. Dates: Endeavour
  2 Nov 2026, Ausgrid + Essential 23 Nov 2026, all new/upgraded
  registered/backstop-enabled from 22 Feb 2027, systems approved before
  23 Nov 2026 but not commissioned by 22 May 2027 must reapply.
- **C2 STC agent handoff**: CER validation usually 4–6 weeks, registered-person
  account verification 6 weeks or longer. Agent price/payment timing stays
  NOT VERIFIED.
- **C3 Combined assignment form**: CER permits a combined form if it explicitly
  covers PV + batteries; only the ask-your-agent acceptance caveat remains.
- **D1–D5 kept as-is**: agent prices, non-NSW DNSP timeframes, Endeavour limit
  (unasserted), portal URLs/doc lists, NSW flexible-exports detail.

### Mirrors kept in sync

- `src/lib/seo.ts` and `scripts/prerender-public.mjs` updated for the same
  corrections (title, description, Ausgrid 10/30, Endeavour unasserted, CSIP-AUS
  verified content, zone date 2020, $40 ex GST, factor wording, Victoria zones,
  CER 4–6 weeks, combined form). The NSW guide description was trimmed to
  153 chars to stay within the 160-char SEO rule and matches across
  guides.ts / seo.ts / prerender (Round 19 tests enforce this).

### Leads

- 15 Round 22 leads appended to
  `~/workspace/proactivity/solarops-lead-tracker-2026-12-06.csv` as
  `not_contacted`: LV Solar & Renewable Energy, Elecmation, JHB Electrical &
  Solar, SPB Energy Solutions, JFK Energy, Green Sun Solutions, Albany Solar,
  Lite Force, Clever Connections, Lenergy, Solar Partners, Avery Solar &
  Electrical, ModTech Electrical Services, Energenic Solar, Sunstainable.
  Tracker went from 229 rows to 244 rows (230 → 245 lines incl. header).
  Dedupe re-checked before appending: all 15 domains absent (the one
  `lenergy` grep hit was Halcol Energy, a false positive). Four flagged leads
  (JHB, Green Sun, Lite Force, Sunstainable) carry a re-confirm-email note.
  Nothing sent.

## Tests

- New `tests/round22_guide_corrections.test.ts` (13 tests: B1–B6, C1–C3,
  prerender parity).
- Updated `tests/calculator.test.ts` (step-down wording, NSW guide now verified),
  `tests/guides_worked_examples.test.ts` (DNSP 10/30, CER 4–6 weeks, combined-form
  wording), `tests/round20_vic_stacking_guide.test.ts` (new NSW title).
- **Result: 717/717 tests pass, `tsc --noEmit` clean.**

## Deploy + live verification (2026-12-08)

- Staging build: `python3 ~/workspace/solarops-scripts/build-staging.py` —
  staging ready, 236 files.
- Vercel prod deploy: `https://solarops-au.vercel.app`
  (deployment `solarops-oe6u0zw9l-clashroyale816063-6899s-projects.vercel.app`).
- Live checks (all 200): `/`, `/api/health` (`ok:true`, `db:connected`),
  `/guides/nsw-cer-installer-portal-csip-aus` (10/30, CSIP-AUS verified text,
  0× NOT VERIFIED, CER clarification), `/guides/dnsp-tracking-guide` (10/30),
  `/guides/victoria-solar-battery-rebate-stacking` (Zone 3 cities, 0× "most of
  Victoria"), `/guides/stc-calculator-worked-examples` (2020-01-01, $40 ex GST),
  `/guides/stc-agent-handoff-deep-dive` (4–6 weeks, combined form permitted).

## GitHub

- Snapshot-push to `axxy321/solarops-au` (main) with message "Round 22: 15 new
  leads, guide corrections (Ausgrid 10/30kW, zone date, $40 ex GST,
  CSIP-AUS/portal verified), product/SEO tests". Commit SHA recorded in the
  run report (see parent handoff).

## Known follow-ups (not in this round's scope)

- `server/referenceSeed.ts` and `src/pages/StcTrustPage.tsx` still seed/display
  zone ratings as effective 2026-01-01 and Ausgrid at 5/15 kW. The B1/B3
  corrections in this round cover the guides only; the seed + STC-trust page
  need the same corrections in a later round (tests `wedge_landing.test.ts`
  and `round7_security.test.ts` currently pin the 2026-01-01 seed values).
- `src/pages/CalculatorPage.tsx` still uses "installation / certification date"
  and "$40 clearing-house cap" without "(excluding GST)" — same follow-up.

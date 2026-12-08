# FIXED — Round 21 (2026-12-08)

Scope: Victoria guide verification fixes + leads. No sends/posts/payments.
No pricing, billing, auth, trial/ABN guard or Paddle changes.

## 1. Victoria guide — 5 NOT VERIFIED claims checked against primary sources

Research (primary sources only, fetched live 2026-12-08):
`~/workspace/proactivity/solarops-vic-guide-verification-2026-12-08.md`

| # | Claim | Verdict | Fix |
|---|---|---|---|
| 1 | Battery loan closed "earlier in 2026" | CONTRADICTED on date | Now: closed to new applications in **May 2025** (Solar Victoria news 2025-06-26; Notice to Market 2026–27 §1.3.2) |
| 2 | Rebates released monthly; loan chosen at application since 1 May 2026 | VERIFIED (Solar Panel Rebate page) | Label dropped; wording now matches the source ("released each month", "must select it when you apply"); "limited numbers" was not the site's wording and is gone |
| 3 | Rental/landlord pathway on renters' income | VERIFIED (solar.vic.gov.au rental page, updated 7 Jul 2026) | Label dropped; now states up to $1,400, up to two rental properties per financial year, renters' combined household taxable income under $150,000 (from 1 Jul 2026) |
| 4 | CEC approved battery list, 5–100 kWh nominal, no income/means test | PARTIALLY VERIFIED (CER "Solar batteries" page) | List + 5–100 kWh confirmed verbatim; income point reworded to "the CER eligibility list states no income criterion" — CER never states it explicitly, so it is not presented as a CER quote |
| 5 | Solar Homes closes 30 Jun 2027, support moves to VEU 1 Jul 2027 | VERIFIED (Solar Victoria news 2026-10-21) | Label dropped; wording now matches the source |

Changes in `src/shared/guides.ts` (all 5 claims) and
`scripts/prerender-public.mjs` (claims 4–5 were there; claims 1–3 were
missing from the abbreviated prerender copy entirely and are now added,
so the crawler copy carries the same verified facts).

## 2. Leads

- Round 20 NSW/QLD leads appended: 15/15, 0 duplicates. Tracker 199 → **214 rows**.
- Round 21 SA/WA/TAS/ACT/NT leads researched (15, all own-site verified):
  `~/workspace/proactivity/solarops-leads-research-2026-12-08-round21-sa-wa.md`
  — SA 3, WA 5, TAS 4, ACT 2, NT 1. Top pilot candidates: Bond Energy
  Solutions (SA), ECG Electrical (ACT), In Series (TAS), Sunlands Solar
  (SA), Smart House Solar (WA), MJM Solar (WA). Reserves held: Stuckey
  Electrical (Mount Gambier), Inghams Electrical (Bunbury).
- Round 21 leads appended: 15/15, 0 duplicates. Tracker 214 → **229 rows**
  (NSW 49, VIC 46, QLD 42, WA 26, SA 25, TAS 18, ACT 12, NT 10, QLD/NSW 1;
  30 sent, 199 not contacted).
- Tracker-count note: the tracker held 214 rows at Round 21 start, not
  the 199 cited in the Round 20 header — Round 19 append + Round 20
  append account for it; baselines now use the counted file.

## Tests

- New `tests/round21_vic_verified_claims.test.ts` (7 tests): zero
  NOT VERIFIED in the Victoria guide, May 2025 wording, monthly release
  + 1 May 2026 loan wording, rental limits/income, CEC list + 5–100 kWh
  + "states no income criterion", 30 Jun 2027 / VEU wording, prerender
  parity (same verified facts, no NOT VERIFIED, May 2025 present).
- Updated `tests/round20_vic_stacking_guide.test.ts`: the old
  NOT VERIFIED-count test replaced with the verified-claims assertions.
- `npm test`: **700 passed, 64 files** (was 693/693, 63 files: +7 new).
  `npx tsc --noEmit` clean. `npm run build` succeeds; all 16 public
  routes prerendered.

## Still open / deliberately left

- Live verification after deploy is owed (Victoria guide live copy).
- The 2 verified reserves (Stuckey, Inghams) are held for a later round.
- NSX Electrical (Hobart) still unverified — own-site fetch failed in
  the research round; re-check later, do not count as verified.
- No live signed-in E2E proof of quote-with-date → PDF (Rounds 17/20).

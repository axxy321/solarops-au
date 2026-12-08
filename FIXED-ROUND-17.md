# FIXED — Round 17: quote-time exact install date + missing-reference quote guard (code only, no deploy)

Date: 2026-12-08. No deploy, no push, no emails/posts/payments, no secrets touched, no `.env` changes.

## 0. Open items checked first — two were already closed (verified, not re-done)

- **(c) In-app STC readiness display vs STC pack agreement**: verified, NOT a gap. Both render the same `PreLodgementResult` from the same server function `computePreLodgementForJob` (`server/routes.ts`): the job-detail endpoint, the claim-marking endpoint, and both pack endpoints (`pack.pdf`, `pack.zip`) all call it. The PDF embeds the full 26 checks, the passed/failed/not-checked/warning counts, the Ready To Lodge verdict and the human sign-off line (Round 14); the in-app `PreLodgementPanel` renders the same counts and gates sign-off on `failed === 0`, the same condition as `readyToLodge`. The only way they can differ is time passing between viewing the panel and downloading the pack (data changed in between) — inherent, not a bug.
- **Broken links / stale copy / SEO holes**: audited, none found. Every internal link in the 15 prerendered public pages resolves to an existing prerendered file or a known SPA route (checked in `dist/` after build); the only external links are Google Fonts and the site itself. All 15 sitemap URLs return 200 live, as do `/sitemap.xml`, `/robots.txt` and `/og-image.jpg`. Sitemap lists exactly the 8 guides in `src/shared/guides.ts`. The public calculator already handles dates outside the CER schedule honestly ("No CER factor is scheduled for that date…").

## 1. Quote-time STC calc now uses an exact expected install date (was install year only)

The gap was real and measurable. A quote only asked for an install *year* and priced STCs as of 1 June of that year, while the battery factor steps down on fixed dates (8.4 Jan–Apr 2026, 6.8 May–Dec 2026, 5.7 from 1 Jan 2027). A 13.5 kWh battery installed 15 Feb 2026 is 113 STCs at the 8.4 factor; the quote priced it at 91 (6.8) — 22 STCs under-counted, and the pre-lodgement re-check (checks 25–26, exact-date since Round 14) would then FAIL a correct quote. A December 2026 quote for a January 2027 install over-counted by 15 STCs the other way.

What changed:

- `src/shared/compliance.ts` — new pure `resolveQuotePricingDate(installYear, expectedInstallDate)`: an expected date, when given, sets both the as-of date and the install year (the date is the precise fact; the year field is only the fallback). Without a date it returns 1 June of the install year, the same fallback the pre-lodgement re-check uses. `calculateQuote` already accepted `asOfDate` — nothing passes it until now — and its output now also carries `asOfDate` plus `missingReference` (see §2).
- `src/shared/validators.ts` — `createQuoteSchema` gains optional nullable `expected_install_date` (YYYY-MM-DD, year 2026–2035, same range as `install_year`). A quote is priced before the install date exists, so the field is explicitly *expected*, not confirmed.
- `server/routes.ts` — quote creation resolves the pricing date, passes `asOfDate` into `calculateQuote`, and stores `expectedInstallDate` + `asOfDate` in `calculation_breakdown_json` alongside the existing `installYear`. The install year recorded is the one the date implies.
- `src/components/job/JobDesignQuoteTab.tsx` — new "Expected Install / Certification Date (optional)" field (Australian dd/mm/yyyy input, same component as Quote Valid Until). Picking a date sets the install year from it and disables the year field; clearing it re-enables the year. The live breakdown now shows "Priced as of <date> — expected install date / 1 June of install year", and the Jan 2027 step-down banner now also falls back to the open quote's expected date when there is no confirmed install date or scheduled date.
- `server/pdf.ts` — the customer quote PDF now shows "Expected Install Date" (or "Not specified") and "STCs Priced As Of" in the STC breakdown, so the formulas on the PDF are reproducible. Quotes created before this field existed render honestly ("Not specified", "1 June <year>").
- `src/shared/types.ts` — `QuoteCalculationBreakdown` gains optional `expectedInstallDate` / `asOfDate` (optional because stored breakdowns from earlier quotes lack them).

Deliberately unchanged: the pre-lodgement re-check still recomputes from the *recorded* install date, so a quote priced on an expected date that later slips still fails checks 25–26 with "Do not lodge until they agree" — that safety net is the point, and it is now pinned by a test in both directions (see §3).

## 2. A quote can no longer be saved when CER reference data does not cover the priced date

The gap was real. `calculateQuote` with no matching zone/deeming/battery rows silently returned 0 STCs (the formula text said "Missing CER zone or deeming reference data" / "Battery reference factor not configured"), and the server saved the quote anyway. The schema allows `install_year` up to 2035 while the seeded reference schedule ends in 2030, so a 2031 quote would have been created and sent to a customer with 0 STCs and no discount. The live preview showed the "Missing…" formula, but nothing stopped the save.

What changed:

- `calculateQuote` now reports `missingReference: string[]` — "CER zone rating", "CER deeming years", and/or "battery STC factor" (the battery entry only when a battery is actually priced).
- `server/routes.ts` — quote creation returns 422 naming the missing reference and the priced date when `missingReference` is non-empty, next to the existing 422s for a missing design and a $0 price: "Cannot create quote: … reference data is not configured for …. Add the reference rows in Settings, or pick a date within the configured CER schedule."
- `JobDesignQuoteTab.tsx` — the same refusal shows live in the form and disables Create Quote, so the installer fixes the date before submitting instead of hitting the server error.

No billing or pricing logic changed: this only refuses to save a quote whose STC counts would be silently zero. The $5/job, $99/$249/$499 AUD prices are untouched.

## 3. Also fixed in passing

- The quote form's Install Year input capped at 2030 while the schema allows 2035; aligned to 2035 (reference data is admin-editable, so a year beyond the seeded schedule is legitimate once rows exist — and §2 now blocks the save until they do).

## Verification

- `npm test`: **653 passed, 59 files** (was 637/58; +16 new tests in `tests/round17_quote_expected_date.test.ts`). New coverage: pricing-date resolution (incl. the date overriding a mismatched year), exact-date battery pricing (Feb 2026: 113 vs June: 91; Jan 2027: 76 with 2027 deeming), `missingReference` for each missing row and for an uncovered year (2031), schema acceptance/rejection of the new field, pre-lodgement agreement in both directions (install on the priced date passes check 26; install slipped to December fails it, citing 91), and quote-PDF rows for both a dated quote and a pre-existing quote without the fields.
- `npx tsc --noEmit`: exit 0.
- `npm run build`: succeeds; all 15 public routes prerendered; the new form copy is present in the built `JobDetailPage` chunk.
- Live site re-checked before the work (code-only, not deployed): home, `/calculator`, `/login`, `/settings`, `/stc-trust`, `/manual`, `/guides`, `/privacy`, `/terms`, all 8 guide pages, `/sitemap.xml`, `/robots.txt`, `/og-image.jpg` and `/api/health` all 200; `/guides/no-such-guide` and `/definitely-not-a-page-xyz` still real 404s.

## Files changed

- `src/shared/compliance.ts` (`resolveQuotePricingDate`, `QuoteCalcOutput.asOfDate` + `missingReference`)
- `src/shared/validators.ts` (`createQuoteSchema.expected_install_date`)
- `src/shared/types.ts` (`QuoteCalculationBreakdown.expectedInstallDate` / `asOfDate`)
- `server/routes.ts` (quote creation: pricing-date resolution, 422 missing-reference guard, breakdown fields)
- `server/pdf.ts` (quote PDF: Expected Install Date + STCs Priced As Of rows)
- `src/components/job/JobDesignQuoteTab.tsx` (date field, live priced-as-of line, reference blocker, banner fallback)
- `tests/round17_quote_expected_date.test.ts` (new)
- `FIXED-ROUND-17.md` (this note)
- `dist/` regenerated by the local build only (build artifact, not deployed)

## Honest limits / still open

- **Soft-404 on noindex app routes** (`/jobs/<unknown-id>`, `/settings` etc. return the 200 SPA shell with a client-side Not Found): verified live again this round (`/jobs/does-not-exist` → 200). Still accepted, as in Round 14 — only fixable with a DB-aware edge check, and the routes are noindex (X-Robots-Tag) plus robots-disallowed. Unknown *public* URLs still return real Vercel 404s.
- **No live end-to-end proof**: creating a quote with an expected date and downloading its PDF was not exercised against production — it needs a signed-in tenant job and a deploy, and this round is code-only. The flow is covered by unit + source-level tests on the same code paths the browser and server run.
- **Expected date is not the install date**: if the install slips past a step-down, the quote's STC counts are stale by design — the pre-lodgement re-check (checks 25–26) catches it and blocks lodgement until the quote is repriced. The quote PDF does not auto-update.
- **Reference data still ends in 2030** in the seed: quotes for 2031+ are now refused with a clear message instead of silently pricing 0 STCs, until a platform admin adds the rows. That is the intended behaviour, not a bug.
- No fake claims, testimonials, ratings, CER-acceptance guarantee, or mock data added. No personal name in copy. No Paddle/billing changes.

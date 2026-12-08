# FIXED-ROUND-14 — STC pack embeds the full 26-check panel, exact install-date battery factor, health reference freshness, soft-404 guard

Date: 2026-12-08. No emails, posts, or payments sent. No pricing changes ($5/job, $99/$249/$499 AUD untouched). No personal name in product copy.

## 0. Open items checked first — several were already done (verified, not re-done)

- **Soft-404s**: verified live — `/definitely-not-a-page-xyz` and `/guides/no-such-guide` both return a real Vercel 404 (79-byte `NOT_FOUND`), not a 200 home shell. The only remaining soft-404 is inside noindex app routes (`/jobs/:id` etc. serve the SPA shell with a client-side Not Found page); that cannot be fixed server-side without knowing whether the id exists, and those routes are noindex. Guard test added instead (see §4).
- **OG image**: verified — `public/og-image.jpg` is a real 1200×630 JPEG, 241,386 bytes; meta tags already carry width/height. No change.
- **Home title length**: "SolarOps AU — Battery-Job Evidence Packs for Installers" is 55 chars (≤60). No change.
- **Guide depth**: guides are 600–1,400 words each (raw word counts: battery checklist ~633, photo labelling ~691, DNSP ~735, Jan-2027 step-down ~660, NSW portal ~805, pre-lodgement ~606, worked examples ~1,081, handoff deep-dive ~1,392) — the "~170 words" premise was stale. No expansion, no invented CER/DNSP claims added.
- **Acceptance raw JSON/hash**: already done — `AcceptancePage` shows the exact JSON snapshot that was hashed plus the hash. No change.
- **Onboarding setup-SQL gating**: already done — `/setup/sql` is `requireAuth` (signed-in users only). No change.

## 1. STC pack PDF + ZIP now embed the full 26-check pre-lodgement panel (was 9 checks only)

- `server/pdf.ts` — `generateStcPackPdf(..., preLodgement?)` gains a "Pre-Lodgement Checks (26)" section: summary counts, ready-to-lodge verdict, human sign-off line, then every check rendered as a wrapped paragraph (`STATUS — label: detail`) so full detail survives (the 9-item table above truncates). When no panel is passed it says honestly "Pre-lodgement panel was not evaluated for this export" — never fakes checks.
- `server/evidencePack.ts` — `buildEvidencePack({ preLodgement? })` adds `pre-lodgement-checks.json` to the ZIP, `preLodgement` to the manifest, and a note stating the embedded counts plus "Passing all 26 does NOT guarantee CER acceptance." Without a panel the manifest records `preLodgement: null` and a note saying so.
- `server/routes.ts` — both export endpoints (`GET /jobs/:id/stc/pack.pdf` and `pack.zip`) now compute `computePreLodgementForJob` and pass it through. The agent receiving the pack now sees the same 26 checks the installer sees on the job.

## 2. Exact install/certification-date battery factor in pre-lodgement formula checks

- `src/shared/preLodgement.ts` — checks 25–26 recomputed STC counts as of **1 June of the install year** (`asOf = ${installYear}-06-01`). The battery factor steps down on fixed dates (6.8 → 5.7 on 1 Jan 2027; 8.4 Jan–Apr 2026 → 6.8 from May 2026), so a mid-year date gives the wrong factor for February or December/January installs. Now `asOf = installDate ?? ${installYear}-06-01`: the recorded install/certification date when present, mid-year fallback only when no date is recorded (a quote is priced before the install date exists, so quote-time calc keeps its install-year behaviour).
- Pinned by tests: a 13.5 kWh battery installed 2026-02-15 is 113 STCs at the 8.4 factor (old code said 91 and would have wrongly failed a correct quote); a quote priced at 91 STCs passes for a 2026-12-31 install and fails for a 2027-01-01 install (76 STCs expected).

## 3. /api/health now reports reference-data freshness

- `src/shared/compliance.ts` — new pure `summarizeReferenceHealth(zoneRows, deemingRows, batteryFactorRows, today)`: row counts, the battery factor in force today, and the next step-down date. Nulls outside the schedule — never invented.
- `server/routes.ts` — `/api/health` gains a `reference` block from the live reference tables. A failed load reports `reference: null` and never changes the ok/degraded verdict (the companies-table probe remains the readiness signal).

## 4. Soft-404 regression guard

- `tests/seo.test.ts` — new test: no rewrite source may be a root catch-all (`(.*)`, `/*`, `/:path*`); the only `(.*)` source is the `/api/` prefix, which cannot match a public page URL. Also asserts the `/guides/:slug` rewrite targets a per-slug prerendered file, so unknown slugs keep 404ing instead of falling back to the shell.

## Verification

- Tests: **603/603 passed, 55 files** (was 593/593, 54 files — +9 new in `tests/round14_stc_pack.test.ts`, +1 SEO guard in `tests/seo.test.ts`).
- `npx tsc --noEmit`: clean. Build + prerender pass.
- Vercel prod deployed; live verified `/`, `/calculator`, guide pages 200, unknown URLs still real 404, `/api/health` ok / DB connected with the new `reference` block.

## Left open (not in this round)

- Quote-time STC calc still uses install *year* only (no exact date exists at quote time by design); the exact-date correction lives in the pre-lodgement re-check, which is the last gate before lodging.
- `/jobs/<unknown-id>` and other noindex app routes still return the 200 SPA shell with a client-side Not Found page — accepted (see §0); only fixable with a DB-aware edge check, not worth it for noindex routes.
- No live end-to-end STC pack download was exercised against production (needs a signed-in tenant job); the PDF/ZIP embedding is covered by unit tests on the same builders the endpoints call.

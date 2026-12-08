# FIXED — Round 28: official sources on every guide + NSW backstop dates scoped to Ausgrid (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new figures — the only changed numbers are the removal of an
over-broad date claim (see §2). Every outbound URL below was verified
live against the official site it names on 2026-12-08; no guessed paths.

## Audit before fixing — checked first, found NOT broken

- **(1) Prerender / sitemap / seo parity:** sitemap is still exactly
  the 16 public routes, prerender covers exactly the same 16, every
  route has a dedicated `seo.ts` entry. No mismatch, no fix.
- **(2) Guide thin content / broken links / cross-links:** thinnest
  guide is 530 words (pre-lodgement checklist); all 9 guides have 2
  related guides each, all resolving; every internal `to="..."` target
  resolves. No fix.
- **(3) Landing/pricing copy:** no stale $19/$129/$299/$599 anywhere
  in `src`; only the live $5/job + $99/$249/$499 AUD. No rival-price
  claims — the only OpenSolar/Pylon mentions are CSV-import header
  mapping ("use a Pylon/OpenSolar-style export"), not claims. No fix.
- **(4) Accessibility / mobile spot-check:** all `<img>` have `alt`;
  both `target="_blank"` links already carry `rel="noreferrer"`; the
  two `min-w-[520px]` tables already sit in `overflow-x-auto`
  wrappers. No fix.
- **(5) Honest status / empty states:** Xero is shown connected only
  when encrypted tokens exist; every list page (Jobs, Customers,
  Quotes, DNSP, STC, Handovers, Invoices, Service, Dashboard) already
  renders an `EmptyState` with a call to action. No fix.
- **Migration 006:** unchanged, still to be applied by the owner in
  the Supabase SQL Editor (Round 27 test still re-pins it).

## The real gaps found

### 1. Guides told readers to verify the rules — and linked nowhere

All 9 guides cite CER, the REC Registry, Solar Victoria or the NSW
Government and repeatedly say "verify the current rules" / "verify in
the REC Registry" — but linked to zero official sources. A reader had
nowhere to go.

### 2. NSW backstop dates were stated NSW-wide; they are Ausgrid dates

The NSW guide said "All new and upgraded systems must be
registered and backstop-enabled from 22 February 2027" and "Systems
approved before 23 November 2026 but not commissioned by 22 May 2027
must reapply", under a heading claiming the content was "verified
against current NSW Government and DNSP publications". Neither date
appears on the current NSW CER Installer Portal page or in the June
2026 NSW backstop factsheet, and multiple independent summaries of
Ausgrid's published dates show both dates are Ausgrid-network dates
(rollout completion / transitional-exemption deadline) — Endeavour
Energy and Essential Energy phase in by postcode on their own dates.

## What changed

### 1. `sources` on every guide — `src/shared/guides.ts`

- `Guide` interface gains required `sources: Array<{label, url}>`
  (required, so a future guide cannot ship without sources).
- New `GUIDE_SOURCES` map: the 7 official URLs, each verified live
  2026-12-08 — CER SRES page, CER "Calculate STC entitlements"
  (factor + taper table), CER "Create small-scale technology
  certificates", REC Registry "About the Registry", Solar Victoria
  "Solar panel (PV) rebate", NSW "NSW CER Installer Portal", NSW
  "Preparing for the NSW Emergency Backstop Mechanism" (fact sheet,
  PDF). Comment in the file requires the same live check before any
  new URL is added.
- Per-guide assignment (2–3 each, 21 links total): evidence
  checklist CER-create + REC Registry + CER-calc; photo guide
  CER-create + REC Registry; DNSP guide CER SRES + NSW portal; jan-2027
  CER-calc + CER SRES; NSW guide NSW portal + NSW factsheet;
  pre-lodgement CER-create + REC Registry + CER-calc; worked examples
  CER-calc + REC Registry; handoff CER-create + REC Registry;
  Victoria Solar Victoria + CER-calc.

### 2. NSW dates scoped to Ausgrid — `src/shared/guides.ts`

- "The 22 February 2027 date is Ausgrid’s published
  rollout-completion date: all new and upgraded systems on the
  Ausgrid network must be registered and backstop-enabled from
  22 February 2027. Endeavour Energy and Essential Energy phase the
  backstop in by postcode on their own dates — check the network’s
  own page before relying on a date."
- "Systems approved on the Ausgrid network before 23 November 2026
  but not commissioned by 22 May 2027 must reapply."
- The verified network-start dates (Endeavour 2 Nov 2026; Ausgrid
  and Essential 23 Nov 2026) and the 20 CPD-points training line are
  unchanged. Round 22 pins on the date substrings still hold verbatim.

### 3. Rendering — React + prerender stay in lockstep

- `src/pages/GuidesPage.tsx` — new "Official sources" section
  (`aria-labelledby="official-sources"`) between the content sections
  and Related guides, links with `target="_blank" rel="noreferrer"`.
- `scripts/prerender-public.mjs` — `guideEntry` pushes the same
  "Official sources" section before Related guides, so Related stays
  the final section (Round 24 structural guard, unchanged); `page()`
  now adds `target="_blank" rel="noreferrer"` to any `http(s)` link
  (no other prerender body has external links, so nothing else
  changes). Crawlers see the sources without JS, same as readers.
- `GUIDE_DATE_MODIFIED` stays `2026-12-08` (today) and the sitemap
  guide lastmods already read `2026-12-08` — no date bump needed.

## Tests

- New `tests/round28_guide_sources.test.ts` (5 tests): every guide
  has 2–3 sources, each URL exactly one of the 7 verified official
  URLs with its pinned label, all `https://`, no duplicates;
  GuidePage renders the section (with `target="_blank"` +
  `rel="noreferrer"`) before Related guides; prerender mirrors every
  source label + link in static HTML, after the last content section
  and before Related; the old NSW-wide phrasing is gone and the
  Ausgrid-scoped wording is present in both `guides.ts` and the
  prerendered NSW body.
- **Result: 790/790 tests pass (72 files), `npx tsc --noEmit`
  clean.** Was 785/785 (71 files) before this round (+5 new, +1 file).
- `npm run build` passes; all 16 routes prerendered. Verified in
  `dist/`: "Official sources" in all 9 guide pages with the expected
  link counts (3, 2, 2, 2, 2, 2, 2, 3, 2), each link
  `target="_blank" rel="noreferrer"`; NSW page carries the Ausgrid
  attribution and the NSW portal URL.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check
  `/guides/nsw-cer-installer-portal-csip-aus` (Official sources
  section with the NSW portal + factsheet links, and the Ausgrid
  wording on the 22 Feb / 22 May 2027 dates) and one other guide,
  e.g. `/guides/victoria-solar-battery-rebate-stacking` (Solar
  Victoria + CER calculator links).
- Still open: Supabase migration `006` still to be applied in the
  Supabase SQL Editor.
- Deliberately unchanged: sitemap, seo titles/descriptions, pricing
  copy, guide body copy other than the two NSW sentences.

## Files changed

- `src/shared/guides.ts` — `Guide.sources` (required), `GUIDE_SOURCES`
  (7 verified official URLs), sources on all 9 guides, NSW backstop
  dates scoped to Ausgrid.
- `src/pages/GuidesPage.tsx` — "Official sources" section on
  `GuidePage`.
- `scripts/prerender-public.mjs` — `guideEntry` sources section;
  `page()` adds `target="_blank" rel="noreferrer"` to external links.
- `tests/round28_guide_sources.test.ts` — new, 5 tests.
- `FIXED-ROUND-28.md` — this note.

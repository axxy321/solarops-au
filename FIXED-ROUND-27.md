# FIXED — Round 27: prerendered public HTML is generated from the React sources (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new claims — no new figures at all: every number in the new
prerender bodies is either copied from the React source or recomputed
from the repo STC calculators.

## Known open items from Rounds 23–26 — checked first

### Supabase migration 006 — verified unchanged and correct, still to be applied

`supabase/migrations/006_reference_corrections.sql` was re-checked
before touching anything: md5 `c9f19a55656374b6d4bd74c1c183b6c0`,
identical to the start of this round. It updates only zone rows with
`effective_from = '2026-01-01'` to `'2020-01-01'` and sets Ausgrid to
10.0 / 30.0 kW, and touches no deeming or battery-factor rows. Seed
parity confirmed (20 zone rows at 2020-01-01 in both
`server/referenceSeed.ts` and `supabase/seed_reference_data.sql`,
Ausgrid 10/30 in both). **Status unchanged: still to be applied in the
Supabase SQL Editor (project "Solaaarrrr")** — it cannot be applied
from this VM. A test now re-pins the migration statements so a future
edit cannot silently change them.

### Everything else from Rounds 23–26 — done, verified, not re-done

- Zone prefill (Round 25), quote-time exact-date calc (already
  implemented, Round 25), Settings/landing/job tab keyboard + roving
  tabindex (Round 26), related guides (Round 24), SEO parity lock
  (Round 25): all present in the code and covered by the suite.
- NT leads gap: out of scope for this round (no emails sent).

## Audit before fixing — what was checked and found NOT broken

The brief's four example areas were each audited against the code
before anything was changed; three of them turned out to be fine,
which is why all three fixes below are the same root cause (the
prerender drift) instead of four unrelated patches:

- **(a) Internal links / dead anchors:** all `#workflow`,
  `#compliance`, `#field-app`, `#pricing`, `#what-we-provide`,
  `#main-content` anchors resolve to a matching `id` on the page;
  every `to="..."` target resolves via `isKnownSpaRoute`; no broken
  internal link found. (The link-target check is now asserted on the
  rendered prerender bodies, not the script source — see below.)
- **(b) SEO meta / OG / JSON-LD / sitemap:** all 16 meta
  descriptions are 123–156 chars; `og-image.jpg` is genuinely
  1200×630 as declared; home and calculator FAQPage JSON-LD match the
  visible FAQs question-for-question; sitemap is still exactly the 16
  public routes with matching lastmods; `robots.txt` still declares
  the sitemap and blocks the private routes. What WAS broken is the
  prerender body content (the three fixes below).
- **(c) Accessibility beyond tab keyboard:** a scan of all 155
  `<input>`/`<select>` elements and every icon-only button found no
  unlabeled control — the flagged candidates are all wrapped in a
  `<label>`, use the shared `<Field label>` component, or carry an
  `aria-label`; all `<img>` elements carry `alt`. No fix needed.
- **(d) Signed-in UX:** calculator validation already shows explicit
  errors for a bad capacity/date and for a date outside the factor
  schedule; Jobs/Customers/Dashboard empty states already carry a
  call-to-action. No fix needed.

## The real gap found: prerendered HTML was an abridged second copy

The React pages render the full content, but
`scripts/prerender-public.mjs` carried hand-written condensed bodies
for the same routes — so crawlers and first paint saw roughly half the
words and were missing whole sections:

| Page | Crawler words before | Crawler words after |
| --- | --- | --- |
| `/guides/battery-stc-evidence-checklist` | 368 | 737 |
| `/guides/cer-photo-labelling-guide` | 425 | 772 |
| `/guides/dnsp-tracking-guide` | 462 | 860 |
| `/guides/jan-2027-battery-rebate-step-down` | 515 | 791 |
| `/guides/nsw-cer-installer-portal-csip-aus` | 558 | 1012 |
| `/guides/stc-agent-handoff-deep-dive` | 803 | 1474 |
| `/guides/stc-calculator-worked-examples` | 579 | 1136 |
| `/guides/stc-claim-pre-lodgement-checklist` | 511 | 679 |
| `/guides/victoria-solar-battery-rebate-stacking` | 928 | 1161 |
| `/manual` | 218 | 1269 |
| `/stc-trust` | 239 | 640 |

(Visible words in built `dist/**/index.html`, same measurement
before/after. `/` and `/calculator` are unchanged at 477 / 455.)

Concrete sections crawlers were missing: the evidence checklist's
"Before install day" and full worked-STC section; the DNSP guide's
"Standard export limits and reference timeframes" section (arguably
its most valuable section); the photo guide's "Retake before you
leave site" section; the jan-2027 guide's quote-wording section;
the NSW guide's "What this guide is" section; all 15 manual sections
(the prerender had a 7-bullet workflow summary); and the whole STC
Trust zone/deeming tables plus the rule log.

## What changed

### 1. Guide prerender bodies are generated from `guides.ts` (SEO)

- `scripts/prerender-public.mjs` — new `guideEntry(g)`: title,
  description and `dateModified` come from `seoForPath`, and the body
  is built from the guide's own `intro`, every section (heading +
  all points) and its Related guides links. The 9 hand-written guide
  entries are replaced by `...GUIDES.map((g) => guideEntry(g))`.
- `src/shared/guides.ts` — new `GUIDE_DATE_MODIFIED = '2026-12-08'`,
  the single source for the guide date.
- `src/lib/seo.ts` — `seoForPath` now uses `GUIDE_DATE_MODIFIED`
  instead of a hardcoded `'2026-12-08'` (it previously pointed at
  the prerender script for the date; the direction is now reversed).
- Plain `node` can import the `.ts` data files (erasable syntax
  only, Node >= 22.18 type stripping; verified with `node -e
  import('./src/shared/guides.ts')` before the change). The build
  command is unchanged (`npm run build` still runs
  `node scripts/prerender-public.mjs`).

### 2. `/manual` prerender is generated from the manual sections (SEO)

- New `src/shared/manualSections.ts` — `MANUAL_SECTIONS` moved out
  of `ManualPage.tsx` verbatim (no content change).
- `src/pages/ManualPage.tsx` — imports it (and re-exports it so
  existing imports keep working).
- `scripts/prerender-public.mjs` — new `manualEntry()`: a Contents
  section linking to every section anchor, then all 15 sections with
  their steps. `page()` gained an optional section `id` (third tuple
  element) so the prerendered TOC anchors (`#signup`, …) resolve
  before hydration, exactly as on the React page.

### 3. `/stc-trust` prerender is generated from the reference data (SEO)

- New `src/shared/stcTrustReference.ts` —
  `STC_TRUST_REFERENCE` and `STC_RULE_CHANGE_LOG` moved out of
  `StcTrustPage.tsx` verbatim (no value change).
- `src/pages/StcTrustPage.tsx` — imports them (and re-exports them
  so existing imports keep working). The worked-example arrays stay
  on the page (they need the calculator functions).
- `scripts/prerender-public.mjs` — new `stcTrustEntry()`: all four
  zone ratings with effective dates, the 2026–2030 deeming schedule,
  the battery factor with tiers and seed note, the full rule log, and
  solar worked examples computed with `Math.floor` from the reference
  ratings plus battery examples (13.5 kWh → 91 STCs, 40 kWh → 164
  STCs) computed with a small tier function. Both are verified
  against `calculateSolarStcs` / `calculatePublicBatteryStcs` in the
  new tests.

## Tests

- New `tests/round27_prerender_parity.test.ts` (8 tests): every
  guide body contains its full intro, every section heading and every
  point, plus related links after the last section; every guide
  crawler copy is ≥ 500 visible words; guide meta/date agree across
  seo.ts, prerender and sitemap via the single constant; every manual
  section title/step/anchor/TOC link is in `/manual` (≥ 600 words);
  every zone rating, deeming row, battery tier, seed note and rule-log
  entry is in `/stc-trust` (≥ 500 words) with worked examples equal
  to the repo calculators; migration 006 contents re-pinned;
  prerender imports the three shared data modules.
- Older tests that pinned the hand-written prerender copy as script
  source text were updated to assert on the generated
  `PRERENDER_PAGES` instead (stronger — they test what ships):
  `round12` (thinnest-guide sections), `round18` (guide
  dateModified, title lengths), `round19` (battery/solar worked
  examples, now in guides.ts wording), `round22` (guide corrections:
  the DNSP line is now the guides.ts phrasing "Ausgrid (NSW) is 10
  kW single phase, 30 kW three phase"; product/SEO slug sync and the
  manual pricing surface, which now lives in `manualSections.ts`),
  `round24` (related links, link targets, jan-2027 figures — the
  Round 24 structural guard is now a generated-body property:
  exactly one Related section, after the last content section),
  `round25` / `round26` (SEO parity lock, now read from the generated
  pages), `calculator` (prerender coverage), `guides_worked_examples`
  (indexing), `top_improvements` (route coverage),
  `manual_what_we_provide` (section copy now in the shared module),
  `ai_assist` and `growth` (manual copy assertions now read the
  shared module too). No test was weakened: every updated assertion
  checks the same property on the shipped output.
- **Result: 785/785 tests pass (71 files), `npx tsc --noEmit`
  clean.** Was 777/777 (70 files) before this round (+8 new, +1 file).
- `npm run build` passes; all 16 routes prerendered. Verified in
  `dist/`: every guide body carries its full sections and Related
  guides, `/manual` has all 15 `id="..."` sections with TOC anchors,
  `/stc-trust` has the zone/deeming/battery tables and rule log,
  `article:modified_time` is still `2026-12-08` on guide pages.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check
  `/guides/dnsp-tracking-guide` (the "Standard export limits and
  reference timeframes" section is in the HTML),
  `/guides/battery-stc-evidence-checklist` ("Before install day"),
  `/manual` (all 15 sections, TOC links jump to anchors) and
  `/stc-trust` (zone ratings table + reference-data log in the HTML).
- Still open: Supabase migration `006` still to be applied in the
  Supabase SQL Editor (see above); NT leads gap (no NT prospect with
  a public email yet).
- Deliberately unchanged: `/` and `/calculator` prerender bodies
  (summaries/FAQ, already in sync with their React pages), `/privacy`
  and `/terms` (short pages, already complete), the guides hub
  (renders from `GUIDES` already).

## Files changed

- `src/shared/guides.ts` — `GUIDE_DATE_MODIFIED` constant.
- `src/lib/seo.ts` — guide `dateModified` from the constant.
- `src/shared/manualSections.ts` — new: `MANUAL_SECTIONS` moved
  from `ManualPage.tsx`.
- `src/pages/ManualPage.tsx` — imports (and re-exports)
  `MANUAL_SECTIONS`.
- `src/shared/stcTrustReference.ts` — new: `STC_TRUST_REFERENCE` +
  `STC_RULE_CHANGE_LOG` moved from `StcTrustPage.tsx`.
- `src/pages/StcTrustPage.tsx` — imports (and re-exports) both.
- `scripts/prerender-public.mjs` — `guideEntry` / `manualEntry` /
  `stcTrustEntry` generators replace the hand-written guide, manual
  and STC Trust entries; `page()` supports section ids.
- `tests/round27_prerender_parity.test.ts` — new, 8 tests.
- `tests/round12_product_fixes.test.ts`,
  `tests/round18_seo_a11y.test.ts`,
  `tests/round19_seo_descriptions.test.ts`,
  `tests/round22_guide_corrections.test.ts`,
  `tests/round22_product_seo.test.ts`,
  `tests/round24_related_guides.test.ts`,
  `tests/round25_product_seo_a11y.test.ts`,
  `tests/round26_tab_keyboard.test.ts`,
  `tests/calculator.test.ts`, `tests/guides_worked_examples.test.ts`,
  `tests/manual_what_we_provide.test.ts`,
  `tests/top_improvements.test.ts`, `tests/ai_assist.test.ts`,
  `tests/growth.test.ts` — updated from script-text assertions to
  generated-page assertions (see Tests).
- `FIXED-ROUND-27.md` — this note.

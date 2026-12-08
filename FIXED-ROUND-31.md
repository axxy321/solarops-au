# FIXED — Round 31: generated sitemap (stale /manual lastmod), 15 new leads (2026-12-08)

No emails, posts, DMs, or payments. No pricing change ($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake data, no new claims. Migration 006 (`supabase/migrations/006_reference_corrections.sql`) still owner-only to apply in Supabase SQL Editor — not attempted.

## 1. The gap: sitemap.xml lastmod drifted after Round 27

`sitemap.xml` was the last hand-maintained SEO artifact: guides were already pinned to the single `GUIDE_DATE_MODIFIED` constant (Rounds 18/27), but the other pages' lastmods were edited by hand — and nobody bumped `/manual` when Round 27 (2026-12-08) rewrote the manual from `manualSections.ts` + `ManualPage.tsx`. Live sitemap still said `<lastmod>2026-12-06</lastmod>` for `/manual` while the page content was from 2026-12-08. Verified live before fixing: every other non-guide entry was correct (`/` 2026-12-08 after Round 28's landing change, `/calculator` and `/stc-trust` 2026-12-08, `/guides` 2026-12-08, guides all 2026-12-08). `/privacy` and `/terms` at 2026-12-06 are honest and deliberately unchanged: Round 18 only added a skip link to `LegalPage`, no legal text changed — lastmod tracks content, not chrome.

## 2. The fix: the sitemap is now generated, not hand-edited

- `src/lib/seo.ts` — new `SITEMAP_META` record: per-route `{ lastmod, changefreq, priority }` for the 7 non-guide public pages, with `/manual` corrected to `2026-12-08`. The comment records the rule (bump the date in the same round that changes the page) and why `/privacy`/`/terms` stay 2026-12-06.
- `scripts/prerender-public.mjs` — new exported pure `buildSitemapXml()`: builds the sitemap from the same `PRERENDER_PAGES` list the HTML comes from (guides use `GUIDE_DATE_MODIFIED` / monthly / 0.7), throws if a public route has no `SITEMAP_META` entry, and writes `dist/sitemap.xml` in the main flow (Vite copies the committed `public/sitemap.xml` into `dist` first; the prerender overwrites it, so the served file is always the generated one). The committed `public/sitemap.xml` is the repo copy of the generated output (copy `dist/sitemap.xml` over it when a lastmod changes).
- `public/sitemap.xml` — regenerated. Diff vs the old file is exactly two things: `/manual` lastmod 2026-12-06 → 2026-12-08, and the `/calculator` and `/stc-trust` entries swap order to match `PRERENDER_PAGES` order (same content; sitemaps are unordered).
- `tests/round31_sitemap.test.ts` (5 tests) — committed sitemap is byte-identical to `buildSitemapXml()` (file read at module top, before the dynamic script import, so the check is honest); `/manual` lastmod is 2026-12-08; `/privacy`/`/terms` stay 2026-12-06; sitemap `<loc>`s are exactly the prerendered routes (none missing, no extras, no private routes), each with en-AU + x-default hreflang; every lastmod matches its single source of truth; `SITEMAP_META` covers every non-guide public route.

## 3. Leads: 15 new verified installers → tracker 379 rows

Research: `~/workspace/proactivity/solarops-leads-research-2026-12-08-round31.md`. Tracker `~/workspace/proactivity/solarops-lead-tracker-2026-12-06.csv`: 364 → **379 rows** (30 sent, 349 not_contacted), 0 duplicate emails/businesses. All 15 emails read on each business's own website; deduped against the tracker, the 4 pilots, 15 partners, and all prior leads files. New: Sunny Boys Solar (Cambridge TAS), MaxSolar (Vasse WA), Sonalux (Cottesloe WA), Esteem Energy (Girraween NSW), Core Energy Solutions (Sydney NSW), Rockhampton Solar (Rockhampton QLD), Stinson Air & Solar (Osborne Park WA), Rainbow Power Company (Nimbin NSW), AllPhase Electrical & Solar (Batemans Bay NSW — Round 22 recorded "no public email"; own contact page now publishes sales@allphased.com.au), Coastal Spark (North Nowra NSW), Greenfield Energy (Cairns QLD), GoRun Solar (Browns Plains QLD), Limitless Energy Solutions (Croydon VIC), Yass Valley Solar (Yass NSW), MY AI ENERGY (Sydney NSW). Nothing sent.

## 4. Verification

- `npm test`: **804 passed, 75 files** (799 baseline + 5 new). `npx tsc --noEmit`: clean.
- `npm run build`: succeeds; `dist/sitemap.xml` byte-identical to `public/sitemap.xml`.
- Deploy: staging via `~/workspace/solarops-scripts/build-staging.py` (259 files), production via `npx -y vercel@latest deploy --prod --yes` from `~/workspace/solarops-deploy` — note: `/opt/hatch/bin/vercel` is the connector wrapper (no `deploy` subcommand); the real CLI came from npx and authenticates via `~/.local/share/com.vercel.cli/auth.json`. Deployment `solarops-ekk6bpum7-clashroyale816063-6899s-projects.vercel.app`, aliased to https://solarops-au.vercel.app, ready in 26s.
- Live verification (2026-12-08 ~19:54 IST): home 200 (correct title), `/api/health` 200 (`ok`, `db: connected`), `/sitemap.xml` 200 and byte-identical to the repo copy (live `/manual` lastmod 2026-12-08), `/manual` 200, `/llms.txt` 200, unknown URL returns a real 404 with the branded "Page not found — SolarOps AU" title.

## 5. Open items (unchanged)

- Migration 006 still to be applied in the Supabase SQL Editor (owner-only).
- GitHub push for Round 31 (this file + `src/lib/seo.ts`, `scripts/prerender-public.mjs`, `public/sitemap.xml`, `tests/round31_sitemap.test.ts`) — see §6.
- No live end-to-end browser proof (no live browser in this stream); live checks above are curl-based.

## 6. GitHub push — Round 31 (manifest)

Paths: `src/lib/seo.ts`, `scripts/prerender-public.mjs`, `public/sitemap.xml`, `tests/round31_sitemap.test.ts`, `FIXED-ROUND-31.md`. Message: "Round 31: generated sitemap.xml from prerender (fixes stale /manual lastmod), 15 new leads to tracker notes". Verify remote head is `e6ff439e2e281d9515d0a611963a55758cd3b4a7` (post-Round-30) before pushing, per-path sync-base blob SHA checks, snapshot-push procedure, update sync record only after confirmed success.

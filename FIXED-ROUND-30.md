# FIXED — Round 30: 15 new leads + public llms.txt (2026-12-08)

No emails/posts/DMs/payments. No pricing change ($5/job, $99/$249/$499 AUD
untouched), no personal name, no mock/fake data, no new figures, no claim
changes. Two pieces of work: leads and one real SEO gap. Deployed live and
verified on https://www.ausolarops.website. Push NOT attempted — Round 29's
GitHub write approval expired; snapshot manifest prepared, sync record
unchanged (see §4).

## 1. Leads — 15 new, appended to the tracker

Tracker `~/workspace/proactivity/solarops-lead-tracker-2026-12-06.csv`:
349 rows → 364 rows, all 15 `not_contacted`. Research file:
`~/workspace/proactivity/solarops-leads-research-2026-12-08-round30.md`.

| # | Business | City, State | Email |
|---|----------|-------------|-------|
| 1 | LBE Solar & Electrical | Coffs Harbour, NSW | admin@lbesolarandelectrical.com |
| 2 | Next Door Electrical | Bundaberg, QLD | admin@nextdoorelectrical.com.au |
| 3 | DSMQ | Gladstone, QLD | admin@dsmq.com.au |
| 4 | VV Electrical & Solar | Horsham, VIC | vvelectricalandsolar@gmail.com |
| 5 | Easther Electrical | Oak Flats (Wollongong), NSW | reception@eastherelectrical.com |
| 6 | DJL Electrical & Air Conditioning | Albany, WA | albany@djlelectrical.com.au |
| 7 | Carter Electrical | Kalgoorlie, WA | enquiries@cartelec.com.au |
| 8 | Certified Energy Solutions | Gympie, QLD | davina@certifiedenergysolutions.com.au |
| 9 | Jones Electrical | Sale, VIC | enquiries@joneselect.com.au |
| 10 | AMG Electrical Solutions | Kingaroy, QLD | admin@amgelectricalsolutions.com.au |
| 11 | 42 Energy Street | Glenorchy (Hobart), TAS | sales@42energystreet.com.au |
| 12 | East Coast Electrical and Solar | Tinana (Maryborough), QLD | admin@eastcoast-electrical.com.au |
| 13 | Clean Energy Solutions (CES) | Wodonga, VIC | info@cesolutions.com.au |
| 14 | PowerPlus Data + Electrical | Newcastle, NSW | office@powerplusnewcastle.com.au |
| 15 | ABS Electrical | Morningside (Brisbane), QLD | admin@abs.net.au |

Dedupe: every candidate grepped against the FULL tracker (349 rows) by
domain/email before counting as new. That caught Des Mullins Electrical &
Solar and SolarWise Wagga (both Round 28), Ballarat Solar Panels (Round 15),
SEBSS, DMS Energy, Tones, JFK Electrical, S.P.B. Energy, Sun City Solar and
LENERGY — all already tracked, not re-added. Narooma Solar is a division of
Global Solar Brokers at the same 102 Hume St, Goulburn address as tracked
Goulburn Solar — same group, not added. Flags live in the tracker notes and
the research file: DSMQ (email from own-site search crawl, direct fetch
failed), VV (Gmail inbox), Certified Energy (email from the business's own
Medium posts, own-site contact page fetch failed), AMG (directory lists the
old Pound St address as permanently closed; live site lists 8 Queen St),
PowerPlus (Canberra HQ, Newcastle office email on own site). Reserves not
added: Scholz Electrical (own site masks the email; `info@` corroborated by
Crunchbase) and OzEnergi (own site masks the email; `accounts@` from the
SolaX installer map).

## 2. Product/SEO — audit first, then the one real gap

Audited before touching anything: `vercel.json` already carries the
conservative security headers (nosniff, referrer-policy, permissions-policy)
— that candidate gap was already done. `public/robots.txt` already blocks
the app routes and points at the sitemap; the sitemap is exactly the 16
public routes; Round 29's 404, 26-check panel, calculator, guides, referral
and titles all hold. The real gap: **the site had robots.txt and
sitemap.xml but no `llms.txt`** — LLM crawlers had no machine-readable
summary of what SolarOps AU is, what it costs, and what it does not do.

### What changed — `public/llms.txt` (new, 3,042 bytes)

Follows the llms.txt convention (`# SolarOps AU`, summary blockquote,
sections with absolute markdown links) and repeats only facts already
published on the prerendered pages: pricing $5 / $99 / $249 / $499 AUD,
one 14-day free trial per ABN and owner account, Paddle billing, manual
DNSP/STC submission, no NETCC/CER approval claim, no CER/DNSP approval
guarantee, contact sales@ausolarops.website. Links every public route
(home, calculator, manual, STC trust, guides index, privacy, terms) and
all 9 guides by exact title. Links nothing private (no /login, /dashboard,
/admin, /api, /jobs, /settings) and makes no ratings/testimonials/guarantee
claims. Deliberately NOT added to the sitemap (indexable HTML pages only)
and robots.txt needed no change (`Allow: /` already covers LLM crawlers).

## 3. Tests — and a pre-existing race this round exposed

- New `tests/round30_llms_txt.test.ts` (5 tests): honest scope copy;
  exact pricing + trial; every sitemap route linked as an absolute site
  URL; every guide linked by slug with its exact title; nothing private
  linked; no fake-claim strings; no personal name.
- **Result: 799/799 tests pass (74 files), `npx tsc --noEmit` clean.**
  Was 794/794 (73 files) before this round (+5 new, +1 file).
  `npm run build` passes; all 16 routes prerendered + `404.html`;
  `dist/llms.txt` is served from the build output.
- **Incident — concurrent-import race in `scripts/prerender-public.mjs`
  (pre-existing, not caused by this round's change, but this round
  triggered it):** the module reads its shell from `dist/index.html` and
  rewrites every dist HTML file at import time, and ~20 test files import
  it. In the first full-suite run of this round, one worker read
  `dist/index.html` after another had truncated it, rendered empty pages
  and wrote 17 empty dist HTML files — Round 29's two dist-reading tests
  then failed (797/799). My first draft of the Round 30 test imported the
  module too, adding a 21st concurrent importer. Fix: the Round 30 test
  now derives the route list from `public/sitemap.xml` (the pinned list
  of public routes) instead of importing the module, and `dist/` was
  rebuilt with `npm run build`. The suite then passed 799/799 twice in a
  row with dist intact. The latent race remains: any future test that
  imports `prerender-public.mjs` in parallel with the existing ~20
  importers risks re-poisoning dist/ the same way. Do not add another
  importer; the durable fix (make the module side-effect-free on import)
  is a separate, small refactor, not done here.

## 4. Deploy — live, verified 2026-12-08

- Staging: `python3 ~/workspace/solarops-scripts/build-staging.py` →
  staging ready, 257 files in `~/workspace/solarops-deploy`.
- Deploy: Vercel CLI `--prod --yes` → Production
  https://solarops-az0f4e2df-clashroyale816063-6899s-projects.vercel.app,
  aliased to https://solarops-au.vercel.app (25s).
- Live checks on https://www.ausolarops.website (curl, 2026-12-08 ~11:58 UTC):
  `/api/health` → 200, `{"ok":true,"db":"connected"}`, battery factor 6.8
  today, next step-down 5.7 from 2027-01-01; `/` → 200, 13,592 bytes,
  title "SolarOps AU — Battery-Job Evidence Packs for Installers";
  **`/llms.txt` → 200, 3,042 bytes, `text/plain`, starts "# SolarOps AU"
  with the pricing lines**; `/calculator` → 200, correct title.

## 5. Push — NOT attempted (blocked, same as Round 29)

The Round 29 push is blocked on an expired GitHub write approval; per the
round brief it was not retried. Snapshot manifest prepared at
`~/workspace/solarops-round30-paths.txt` (NUL-delimited, UTF-8 text files
only; excludes sync metadata, `.env`, `.cron-secret`, binaries). Remote
head and per-path sync bases verified from
`~/workspace/solarops-au.muse-github-snapshot-sync.json` with the `github`
read tools; the sync record was left unchanged. Push from the Mac repo (or
the agent that owns pushes) when a fresh write approval is available.

## Still open

- Supabase migration `006` still to be applied by the owner in the
  Supabase SQL Editor.
- Pilot reply checks 10 and 14 Dec 2026 ~09:40 AM Sydney; follow-ups only
  with approval. No payment ever tested.
- Latent dist-poisoning race in the test suite (see §3) — do not add
  another `prerender-public.mjs` importer.

## Files changed

- `public/llms.txt` — new, 3,042 bytes.
- `tests/round30_llms_txt.test.ts` — new, 5 tests.
- `FIXED-ROUND-30.md` — this note.

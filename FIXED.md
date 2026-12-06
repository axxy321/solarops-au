# FIXED.md — SolarOps AU 7-Phase Fix Program

Completed 2026-12-05. Worked in place on the existing codebase — nothing was
rebuilt from scratch, no feature was deleted to hide a bug. Full audit in
`AUDIT.md` (Phase 1). Test suite: **25/25 before → 57/57 after**. `tsc
--noEmit` clean, `vite build` passes.

## What the fix prompt got wrong (verified, not assumed)

- **Deploy was NOT broken.** Live site returned 200 on landing /login /jobs
  before any fix. `api/index.ts` is a thin Vercel adapter, not duplicate
  routes — one router, one entry (`server.ts`), one route table
  (`server/routes.ts`, ~80 routes).
- **No mock data existed.** Grep for lorem / John Doe / Acme / fake / dummy /
  TODO / FIXME across `src/` + `server/` returns 0 hits (re-run in Phase 7:
  only 2 hits, both comments *about* never faking). The only `placeholder=`
  strings are legitimate HTML input attributes.
- **RLS is on all 28 tables** (README said 24 — corrected), seed inserts only
  into 5 reference tables, STC/state-machine/DNSP/serial/business-day/GST/PDF
  tests already existed and passed.

## Phase 1 — Audit (`89710e7d`)

`AUDIT.md`: file tree, duplicate-route table, mock-data grep, test/build
results, top 15 bugs (B1–B15).

## Phase 2 — Structure (`a112aada`, bun.lock delete `6e52b5b2`)

- `package.json`: name `react-example` → `solarops-au`, version `0.1.0`.
- Removed unused `@google/genai` and devDep `autoprefixer` (41 packages).
- Removed one unused `Company` import in `server/routes.ts`.
- Deleted `bun.lock` (npm only; `package-lock.json` kept).
- `.env.example`: added `OTP_HMAC_SECRET` (with generation note), `PORT=3000`,
  legacy Supabase key aliases as comments.
- `README.md`: 24 → 28 tables; added Folder Structure section. `src/` has no
  `hooks/` or `stores/` dirs — not needed (state lives in `authContext` +
  `lib/api`).

## Phase 3 — Deploy (`080932b6`, redeployed + live-verified)

- `/api/health` is truthful now: real DB probe (3s timeout), 200 only when the
  DB answers, else 503 with `db: 'connected' | 'error' | 'not_configured'`.
  Live `/api/health` returns 503 until the user applies the SQL — correct
  behaviour, not a regression.
- `vite.config.ts`: `__dirname` → `import.meta.dirname` (3 sites).
- `package.json`: `tsx` moved devDeps → dependencies; `start` is now
  `tsx server.ts` (works on Node 20/22/24).
- `vercel.json`: `installCommand` `npm install --legacy-peer-deps` → plain
  `npm install` (esbuild peer conflict already fixed).
- Verified `npm start` smoke test on PORT 3101 (production): landing/jobs/
  dashboard 200, health 503 degraded (truthful — schema not applied).

## Phase 4 — Security / RLS (`3e8dacae`)

- **B1 OTP secret**: `server/authOtp.ts` no longer falls back to a random
  per-boot secret (which silently invalidated every issued OTP on restart).
  New lazy `getOtpHmacSecret()`: configured secret, throws in production if
  unset, fixed labelled dev-only secret otherwise. `server.ts` fails fast at
  startup in production without it. All 4 OTP endpoints return 503
  `otpNotConfigured` when unconfigured.
- **B2**: `GET /api/setup/sql` now requires auth (OnboardingPage fetches it
  post-login, so bootstrap still works).
- **B3**: `GET /api/setup/status` is read-only — the auto-seed-on-GET block was
  removed (seeding belongs in `POST /setup/seed-reference`).
- **B14**: `POST /api/setup/seed-reference` now requires `requireCompany` +
  `requirePerm('reference:edit')`.
- `OTP_HMAC_SECRET` generated 2026-12-05, set in local `.env` and in Vercel
  (Production + Preview, Secret type). Value never printed or committed.

## Phase 5 — Business logic (`e0f4f63e`)

- **B5 invoice-number race**: new `InvoiceStore` interface +
  `insertInvoiceWithRetry` in `server/routes.ts`. Each attempt re-reads
  `next_invoice_seq` fresh and retries on unique-violation `23505` (up to 5
  attempts). Gaps in numbering are possible; duplicates are not. The invoice
  create route now uses it.
- **B6 Xero callback**: `exchangeXeroCodeForTenant(code)` in
  `server/integrations.ts` exchanges the code at
  `identity.xero.com/connect/token` and reads the tenant from
  `api.xero.com/connections`. New `GET /api/integrations/xero/callback` in
  `server/routes.ts` validates `code` + `state` (company id), verifies the
  company exists, persists `xero_connected` + `xero_tenant_id`, audit-logs
  `XERO_CONNECTED`, and redirects to `/settings?xero=connected|denied|error`.
  SettingsPage now surfaces that result as a notice and switches to the
  Integrations tab. Settings copy corrected: it no longer promises "Push
  approved job tax invoices to Xero" — invoice push does NOT exist.
- Re-verified (tests already existed and pass): STC 45/39/55, quote total,
  DNSP warning, all 7 state-machine gates, serial duplicates, business days,
  GST (total/1.1, `INV-${seq}`).

## Phase 6 — PDFs, PWA offline, empty states (`d2fcb12d`)

- **PDF content assertions**: `tests/pdf.test.ts` now extracts visible text
  from the generated PDFs (pdf-lib writes text as hex in Flate streams) and
  asserts real data in each: company name + ABN + job number in all 5; quote
  customer/spec/STC formula; contract signer + terms version; STC pack REC ref
  + serial; handover warranty/monitoring/manual/serial; invoice number + GST
  line + `$5,822.50` total. Fixture bundle now includes a real serial so the
  serial-table path is exercised.
- **Reference admin empty states**: all 5 tables (zones, deeming, battery
  factors, DNSPs, state schemes) now show a real empty message pointing at the
  reference seed when empty, instead of a blank table.
- Verified, not changed (already correct): offline queue (real IndexedDB —
  photos/serials/installs, sync-on-online, 409 dedup, GPS capture with
  missing-GPS warning); installer PWA bottom nav (Today/Job/Photos/Serials,
  fixed, content cleared with `pb-24`); viewport meta; Zod forms (6 files
  validate client-side with shared schemas); empty states + skeletons on all
  list pages; loading/error states on 9/12 pages (Auth/Landing/Onboarding have
  no lists to load).
- Mobile 375px visual spot-check: NOT done — needs a live browser pass
  (static checks pass; see Remaining work).

## Phase 7 — Tests + cleanup (this commit)

- **RBAC cross-company** (`tests/rbac.test.ts`, 6 tests): real middleware +
  real router over an ephemeral Express server, Supabase client faked only at
  the module boundary. Proves: 401 without/invalid token; 403 `NO_COMPANY`
  when a Company A user requests Company B via `x-company-id`; job list
  returns only Company A jobs and the route filtered by `company_id =
  'company-a'`; INSTALLER is denied `reference:edit` on seed-reference.
- **SAA expiry** (`tests/saa_expiry.test.ts`, 5 tests): found + fixed a real
  bug in `getAccreditationExpiryStatus` — `Math.ceil(-0.5)` is `-0`, which is
  NOT `< 0`, so an accreditation that expired yesterday reported
  `EXPIRING_SOON`. Status now derives from `diffMs < 0`; `daysRemaining`
  floors for past dates (expired yesterday → `-1`).
- **Photo GPS** (`tests/photo_gps.test.ts`, 7 tests): GPS parsing extracted
  into exported `parsePhotoGps()` in `server/routes.ts` and hardened — a
  photo claims GPS only when both coordinates are present, numeric, and in
  range (lat ±90, lng ±180). Half-coordinates, non-numeric values, and
  out-of-range values store as "GPS missing".
- **Offline queue** (`tests/offline_queue.test.ts`, 5 tests): real IndexedDB
  via `fake-indexeddb` (new test-only devDependency) with the API transport
  stubbed. Proves enqueue + per-job counts, sync removes items, GPS survives
  the queue into the upload body, 409 duplicate serials are dropped (not
  retried forever), failed photos stay queued, and nothing uploads while
  offline.
- **Mock grep re-run**: 0 mock/fake/placeholder data in `src/` + `server/`
  (2 hits are comments about never faking).
- **New devDependency**: `fake-indexeddb ^6.2.9` (test-only).

## Files changed (all phases)

| Phase | Files |
|---|---|
| 1 | `AUDIT.md` |
| 2 | `package.json`, `package-lock.json`, `bun.lock` (deleted), `.env.example`, `README.md`, `server/routes.ts` |
| 3 | `server/routes.ts`, `server.ts`, `vite.config.ts`, `vercel.json`, `package.json`, `tests/e2e_api.test.ts` |
| 4 | `server/authOtp.ts`, `server.ts`, `server/routes.ts`, `tests/auth_otp.test.ts`, `tests/e2e_api.test.ts`, `.env` (local only, never committed), Vercel env vars |
| 5 | `server/routes.ts`, `server/integrations.ts`, `src/pages/SettingsPage.tsx`, `tests/invoice_xero.test.ts` |
| 6 | `tests/pdf.test.ts`, `src/pages/ReferenceAdminPage.tsx` |
| 7 | `src/shared/compliance.ts`, `server/routes.ts`, `tests/rbac.test.ts`, `tests/saa_expiry.test.ts`, `tests/photo_gps.test.ts`, `tests/offline_queue.test.ts`, `package.json`, `package-lock.json`, `FIXED.md` |

## Test results

| Suite | Before | After |
|---|---|---|
| Total | 25/25 | **57/57** (10 files) |
| `tsc --noEmit` | clean | clean |
| `vite build` | passes | passes |

New tests by phase: Phase 4 +3 (OTP), Phase 5 +5 (invoice retry ×3,
Xero exchange ×2), Phase 6 +1 (PDF content), Phase 7 +23 (RBAC 6, SAA 5,
GPS 7, offline queue 5).

## Remaining work / limitations (honest)

**Blocked on the operator:**
1. **Run the migration + seed SQL** in the Supabase SQL Editor
   (`supabase/migrations/001_initial_schema.sql`, then
   `supabase/seed_reference_data.sql`). Until then `schemaReady:false`, live
   signup/RLS/end-to-end verification is impossible, and live `/api/health`
   correctly reports 503 degraded. This blocks nothing in code — it blocks
   live proof.
2. **Rotate the exposed Supabase secret key** once setup is proven (key was
   pasted in chat earlier; treated as exposed).
3. **Add the 7 binary files to GitHub from his Mac** (3 JPGs in
   `src/assets/images/` + 4 PNGs in `public/`): the GitHub connector cannot
   push binary files, so they are in every deployment but not in the repo.
   A fresh clone will lack hero images and PWA icons.
4. **Mobile 375px visual spot-check** of the installer PWA + main app in a
   real browser (static checks pass; no live-browser pass was possible in
   this session).

**Known limitations (by design or future work, not bugs fixed here):**
- **OTP store is in-memory** — on Vercel serverless, issue and verify may land
  on different instances. DB-backed OTP storage is future work.
- **Rate limiter is in-memory** (per-instance on serverless) — accepted
  limitation; a shared store (Upstash/Redis) is future work.
- **Xero tokens are exchanged and discarded** — no encrypted token storage
  exists yet, so only the tenant link is persisted and **invoice push to
  Xero is NOT implemented** (the Settings copy now says so honestly).
- **Xero callback `state` binding is weak** — `state` is the raw company id
  with no signature/nonce. Acceptable for linking (the callback verifies the
  company exists and the code is exchanged with Xero), but a signed state
  would be stronger.
- **Reference-table RLS `SELECT USING (TRUE)` is by design** — CER zone
  ratings, DNSP limits, deeming years and state schemes are global reference
  data, not per-company secrets.
- **No CORS middleware** — same-origin app; not a bug.
- **Invoice-number gaps are possible** under contention (a bumped sequence
  whose insert then fails leaves a gap). Duplicates are prevented; gaps are
  not.

## GitHub

Repo `axxy321/solarops-au`, branch `main`. One snapshot commit per phase
(see table above). Sync record:
`~/workspace/solarops-au.muse-github-snapshot-sync.json`.

# SolarOps AU — Phase 1 Audit Report

Date: 2026-12-05. Auditor: agent (VM). Scope: repo at `~/workspace/solarops-au`, live site https://solarops-au.vercel.app, Supabase project cogwrcwhgfugnexbfdnm (schema NOT yet applied — live-DB behaviour could not be verified; see Blockers).

## 1. Verdict up front

The codebase is in **far better shape than the fix prompt assumes**. Most of the prompt's claims are wrong on the evidence: the Vercel deploy works, there are no duplicate routes, there is no mock data, RLS is enabled on all tables with a uniform tenant-isolation macro, and the STC / state-machine / DNSP / serial / business-day / GST / PDF tests the prompt demands **already exist and pass**. The real work is ~6 genuine bugs (one high-severity auth bug), a handful of hygiene fixes, and test gaps for RBAC/offline/SAA. No rebuild needed. Do not delete working modules.

## 2. File tree (66 files, excl. node_modules/dist)

```
solarops-au/
├── server.ts                    # single Express entry (dev: Vite middleware; prod: dist/ static + SPA fallback)
├── api/index.ts                 # THIN Vercel serverless adapter — mounts the same Express router, no routes of its own
├── package.json  package-lock.json  bun.lock   # <-- TWO lockfiles (Bug B8)
├── vercel.json  vite.config.ts  tsconfig.json  index.html  README.md  .env.example  .gitignore
├── server/ (8 files)
│   ├── routes.ts (2,546 lines, ~80 routes — the ONLY route table)
│   ├── middleware.ts (requireAuth / requireCompany / requirePerm / rateLimit / writeAuditLog)
│   ├── supabase.ts (admin client, JWKS verify, public config, bucket ensure)
│   ├── authOtp.ts (OTP issue/verify — Bug B1)
│   ├── integrations.ts (Paddle HMAC verify, Xero OAuth URL, Resend)
│   ├── pdf.ts (pdf-lib: Quote/Contract/STC Pack/Handover/Invoice)
│   ├── emailTemplates.ts  referenceSeed.ts
├── src/ (32 files)
│   ├── App.tsx (routes: / /login /onboarding /dashboard /jobs /jobs/:id /customers /quotes
│   │            /dnsps /installs /stc /handovers /invoices /service /complaints /settings
│   │            /admin/reference — no duplicates, no dead routes)
│   ├── pages/ (13)  components/ (3 + 5 job tabs)  lib/ (api, authContext, offlineQueue)
│   ├── shared/ (compliance.ts — STC/state machine/DNSP/serials/business days/GST/RBAC,
│   │            types.ts, validators.ts)  assets/images/ (3 JPGs)
├── supabase/migrations/001_initial_schema.sql  supabase/seed_reference_data.sql
├── tests/ (6 files, Playwright e2e excluded from `npm test`)
└── public/ (PWA icons: 4 PNG + icon.svg)
```

Counts: `src/` 32, `server/` 8, `api/` 1, `supabase/` 2, `tests/` 6, `public/` 5.

## 3. Config inventory

| Item | Value |
|---|---|
| package.json name / version | `react-example` / `0.0.0` (Bug B7 — wrong name) |
| Scripts | dev `tsx server.ts`, start `node server.ts`, build `vite build`, test `vitest run --exclude tests/e2e/**`, lint `tsc --noEmit`, preview, clean |
| Dependencies | react 19, express 4, @supabase/supabase-js 2, zod 4, pdf-lib, resend, multer, jose, vite 8, tailwind v4, vite-plugin-pwa, vitest 5. Unused: `@google/genai` (never imported), devDep `autoprefixer` (Tailwind v4 doesn't use it) (Bug B9) |
| esbuild | `^0.28.0` (already fixed 2026-12-05; plain `npm install` works) |
| vercel.json | build `npm run build`, install `npm install --legacy-peer-deps`, output `dist`, rewrites `/api/(.*)` → `/api/index`, `/(.*)` → `/index.html`, function `api/index.ts` includeFiles `supabase/**` |
| vite.config.ts | outDir default `dist`, base `/`, PWA manifest OK, uses `__dirname` (Vite 8 native-loader warning, Bug B11) |
| tsconfig | strict true, types [vite/client, vite-plugin-pwa/client, node], noEmit |
| server.ts | PORT from `process.env.PORT` else 3000, `trust proxy`, JSON 4 MB except Paddle webhook (raw), prod serves `dist/` + SPA fallback `app.get('*')` |
| Node on VM | v24 (type stripping on — `node server.ts` works here; fragile on Node 22, Bug B12) |

## 4. Database: migration + seed (static audit — live DB not migrated)

- **28 tables** (README claims 24 — wrong, Bug B7): companies, users, team_invites, accreditations, equipment_library, price_book_items, customers, jobs, site_surveys, designs, quotes, contracts, dnsps_applications, installs, equipment_items, evidence_photos, stc_claims, state_schemes, handovers, invoices, services, complaints, audit_logs + 5 reference tables (zone_ratings, deeming, battery_factors, dnsps, state_schemes).
- **RLS enabled on all 28 tables.** No `USING (true)` on tenant tables. Tenant isolation is a DO-loop macro creating `"<table>_tenant_isolation" FOR ALL USING (company_id IN (SELECT current_user_company_ids())) WITH CHECK (...)` for all 20 tenant tables; companies/users have member/admin policies via `current_user_company_ids()` / `is_company_admin()`.
- `company_id` present on all 21 business tables (companies itself is the tenant root, so no column — correct). All 5 reference tables correctly have no `company_id` (global data).
- Reference tables: `SELECT TO authenticated USING (TRUE)` + OWNER/ADMIN-only write. Read-all is by design (global CER/DNSP data), recorded as accepted, not a bug.
- Storage: bucket `solarops-private`, `public=false`, 20 MB limit, MIME allowlist JPEG/PNG/WEBP/HEIC/PDF; `storage.objects` policy restricts to `foldername(name)[1]` = caller's company UUID.
- Unique constraints present: (company_id, job_number), (company_id, invoice_number), (job_id, serial_number), (job_id, version) quotes, one-row-per-job tables.
- Seed file inserts ONLY into the 5 reference tables (zone ratings, deeming 2026–2030, battery factor, 14 DNSPs, state schemes). Zero companies/users/customers/jobs. **Verified clean.**
- Zone ratings in seed match CER: 1.622 / 1.536 / 1.382 / 1.185. Deeming 2026=5 … 2030=1. **Verified.**

## 5. Duplicate-route table — NONE FOUND

| Location | Routes defined | Verdict |
|---|---|---|
| `server/routes.ts` `createApiRouter()` | all ~80 API routes (`/health`, `/auth/*`, `/webhooks/paddle`, `/me`, `/companies`, `/dashboard`, `/settings/*`, `/billing/*`, `/reference/*`, `/customers`, `/jobs`, `/jobs/:id/*`, `/quotes`, `/dnsps`, `/stc`, `/handovers`, `/invoices`, `/services`, `/complaints`, `/setup/*`) | **Single route table** |
| `api/index.ts` | 0 routes — mounts `createApiRouter()` at `/api` for Vercel serverless | Thin adapter, NOT duplication |
| `server.ts` | 0 API routes — mounts router at `/api`, serves Vite in dev, `dist/` + SPA fallback in prod | Single entry point |

Prompt assumption "three backend locations with duplicate routes" is **false**. Do not delete `api/`; it is the Vercel entrypoint. Do not split `server/routes.ts` without cause.

## 6. Mock-data grep — CLEAN

`grep -r -i "lorem|John Doe|Acme|Sample Job|123 Main|fake|dummy|TODO|FIXME|Coming Soon" src/ server/ api/` → **0 hits**.
`placeholder` hits (40) are all legitimate HTML input `placeholder="…"` attributes (e.g. "11-digit ABN", "Panel model"). No fake data, no demo login, no seeded fake jobs. `console.log` in server code: 1 hit (server-listen line only, no PII). No hardcoded secrets in code (one false positive: `pdl_live_` prefix check in `supabase.ts`).

## 7. Test / build results (this audit, 2026-12-05)

| Command | Result |
|---|---|
| `npm install` | PASS (4 added, 2 removed, 2 changed — lockfile had been regenerated for esbuild 0.28) |
| `npm test` | **25/25 PASS** (5 files: compliance 14, pdf 1, auth_otp 4, workflow_flows 2, e2e_api 4) |
| `npm run lint` (`tsc --noEmit`) | PASS, 0 errors |
| `npm run build` (`vite build`) | PASS (1.80 s; PWA precache 15 entries) |

Already-tested and passing (prompt Phase 5/7 items): STC 6.6 kW Z3 2026=45, Z4 2026=39, 10 kW Z3 2027=55; quote total incl. STC/battery/scheme discounts; DNSP 5 kW single-phase warning + 15 kW three-phase allow; state-machine blocks (skip-stage, survey→quote, evidence→STC_READY, handover→INVOICED); serial duplicate case-insensitive; NETCC +15 business days skipping weekends; RBAC role permissions; 5 PDFs generate; OTP issue/verify/replay/cooldown/expiry; HTTP API auth + validation + Paddle HMAC rejection; full Lead→…→GST-invoice workflow test.

## 8. Auth / security spot-checks (code-level)

- `requireAuth`: Bearer JWT verified via Supabase Auth REST then JWKS fallback; 401 without/invalid token. `requireCompany`: membership lookup by `auth_id` + `is_active`, honours `x-company-id` header only if caller is a member; attaches `companyId`. `requirePerm`: role matrix in `compliance.ts`.
- All business routes observed filter by `req.companyId` (97 `company_id` references in `routes.ts`; `loadJobBundle` scopes every child query by company).
- Audit logging: 33 `writeAuditLog` call sites (status changes, quote accept, contract sign, deposit, DNSP, STC, handover, invoice pay/send, reference edits, invites, deletes).
- Photo upload: multer memory storage, 20 MB limit, MIME allowlist enforced server-side, path `company_id/job_id/category_timestamp_rand.ext`, signed URL 3600 s, GPS stored with `has_gps` flag (no fake GPS).
- Paddle webhook: HMAC-SHA256 signature verified before parsing; 401 on bad signature (test-covered).
- CORS: no CORS middleware — API is same-origin via Vercel rewrites in prod and Vite middleware in dev. No `*` anywhere. No `localhost` hardcoded. No `process.env` in frontend; no `import.meta.env` in backend.
- `.gitignore` covers `.env*` (except `.env.example`); `.env` is not in the repo.
- Frontend uses `/api/config/public` for publishable config; no secrets in client bundle.

## 9. Top 15 bugs (priority order)

| # | Severity | Bug | Evidence | Phase |
|---|---|---|---|---|
| B1 | **HIGH** | OTP HMAC secret falls back to `crypto.randomBytes(32)` per process start (`server/authOtp.ts:19`). OTPs issued before a restart — or on a different Vercel serverless instance — can never verify. `OTP_HMAC_SECRET` is missing from `.env.example` and from Vercel env vars, so live OTP is effectively broken. | authOtp.ts:19; env grep | 2/3 |
| B2 | HIGH | `GET /api/setup/sql` is unauthenticated and un-rate-limited: serves the full schema + seed SQL to anyone. | routes.ts:235; OnboardingPage fetches it post-login, so `requireAuth` can gate it without breaking bootstrap | 4 |
| B3 | MED | `GET /api/setup/status` auto-seeds reference data when empty — a write side-effect on an unauthenticated GET. | routes.ts:245–301 | 4 |
| B4 | MED | `GET /api/health` returns `{ok:true}` without touching the DB — fake-ok if Supabase is down. | routes.ts:227 | 3 |
| B5 | MED | Invoice number race: `next_invoice_seq` is read then updated in two statements; concurrent creates can collide on `UNIQUE(company_id, invoice_number)` and 500 instead of retrying. | routes.ts:2295–2300 | 5 |
| B6 | MED | Xero OAuth is half-built: connect URL points at `/api/integrations/xero/callback`, but no such route exists — the OAuth flow dead-ends. Status itself is truthful (`xero_connected` from DB). | integrations.ts:217; no route in routes.ts | 5 |
| B7 | LOW | Wrong identifiers: `package.json` name `react-example` v0.0.0; README claims 24 tables, actual 28. | package.json; README:50 | 2 |
| B8 | LOW | Two lockfiles: `bun.lock` (171 KB) + `package-lock.json`. | file tree | 2 |
| B9 | LOW | Unused deps: `@google/genai` (never imported), devDep `autoprefixer` (Tailwind v4 doesn't use it). `motion` IS used (App/Layout) — keep. | grep | 7 |
| B10 | LOW | `.env.example` missing `OTP_HMAC_SECRET` and `PORT` (both read by code). | env grep | 2 |
| B11 | LOW | `vite.config.ts` uses `__dirname` — Vite 8 native config-loader warning on every build (non-fatal). | build log | 3 |
| B12 | LOW | `npm start` = `node server.ts` relies on Node ≥23.6 type stripping; fails on Node 22. Vercel doesn't use it (serverless), local dev uses `tsx`. | package.json; node v24 on VM | 3 |
| B13 | LOW | In-memory rate limiter is per-process; on Vercel serverless each instance has its own bucket. Acceptable; record as limitation. | middleware.ts | 4 |
| B14 | LOW | `POST /api/setup/seed-reference` is `requireAuth`-only — any authed user can trigger it, no company/permission check (idempotent reference seeding; low risk). | routes.ts:303 | 4 |
| B15 | MED | Test gaps: no cross-company RBAC test (middleware + route filtering with mocked Supabase client), no SAA-expiry unit test, no photo-GPS test, no offline-queue test. | tests/ inventory | 7 |

## 10. Prompt assumptions corrected (evidence above)

- "Vercel deployment unreliable / fails to load" — **FALSE this audit**: live `https://solarops-au.vercel.app` returns landing 200, `/login` 200, `/api/health` `ok:true, supabaseConfigured:true`, `/jobs` refresh 200 (verified 2026-12-05 13:1x IST). Phase 3 is hardening, not rescue.
- "Three backend locations, likely duplicate routes" — **FALSE**: one router, one entry, one thin adapter.
- "README claims unverified" — table count wrong (24 vs 28); RLS/STC/state-machine/PDF claims check out in code + tests. Live-DB behaviour still unverified (Blockers).
- "Built in 1 day, assume 10–20 hidden bugs" — audit found 6 real bugs + hygiene items, not 10–20. No hidden mock data, no dead features found; all listed pages exist and are wired.

## 11. Blockers (not fixable from VM — owner: operator)

1. **Supabase schema not applied.** `/api/setup/status` reports `schemaReady:false`. Live signup, RLS behaviour, and end-to-end flows cannot be verified until the operator runs `supabase/migrations/001_initial_schema.sql` then `supabase/seed_reference_data.sql` in the Supabase SQL Editor. All live-DB checks in Phases 4–6 are marked BLOCKED on this.
2. **OTP_HMAC_SECRET value** must be set in Vercel env vars (and local `.env`) once B1 is fixed — needs a generated secret; the VM cannot set Vercel env vars via the MCP connector, but the CLI (already logged in) can.
3. Binary assets (3 JPGs + 4 PNGs) cannot be pushed via the GitHub connector — excluded from every snapshot push; add from Mac if needed.

## 12. Phase plan

- P2 structure: B7, B8, B9, B10 (+ rename package, delete bun.lock, complete .env.example, README 28 tables).
- P3 deploy: B4 (truthful /api/health), B11, B12 (`npm start` via tsx or Node-version guard), verify live + redeploy.
- P4 security: B2 (auth-gate /setup/sql), B3 (remove GET auto-seed), B14 (perm-gate seed-reference), B1 (OTP secret required), B13 note.
- P5 logic: B5 (invoice-seq retry), B6 (Xero callback route), re-verify state machine/DNSP/serials/GST tests.
- P6 UI: verify empty/loading/error states (already present in all pages checked), PWA offline queue, mobile 375 px spot-check.
- P7 tests: B15 (RBAC cross-company, SAA expiry, photo GPS, offline queue tests), mock grep re-run, FIXED.md.

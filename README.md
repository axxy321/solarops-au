# SolarOps AU — Compliance-First Solar & Battery OS for Australia

**One job record from lead to handover, with Australian compliance built in.**

SolarOps AU is a production multi-tenant SaaS + offline Installer PWA engineered for Australian residential solar and battery installation businesses (2–15 staff). Every compliance gate—Site Survey, CER STC calculation, Contract & Deposit, DNSP Export Limits, Forced GPS Install Photos, Serial Registers, SAA Accreditations, STC Evidence Packs, NSW PDRS / VIC Solar Homes, Handover Packs, Tax Invoicing, and NETCC Complaints—is enforced on the backend and recorded in an audit log (not tamper-proof or immutable).

---

## Tech Stack

- **Frontend**: React 19, TypeScript (strict), Tailwind CSS v4, React Router, Vite + `vite-plugin-pwa` (offline Service Worker & IndexedDB via `idb`)
- **Backend**: Express (`server.ts`), Zod validation on frontend & backend, `pdf-lib` real server-side PDF generation
- **Database, Auth & Private Storage**: Supabase PostgreSQL (strict `company_id` Row Level Security), Supabase Auth, Supabase Storage (`solarops-private` bucket with signed URLs only)
- **Billing**: Paddle Billing API (sandbox by default, HMAC-SHA256 webhook verification)
- **Email**: SMTP transactional emails (GoDaddy Professional Email/Titan; Resend fallback only) (Handover Packs & Team Invites)
- **Accounting**: Xero OAuth with signed state + AES-256-GCM encrypted token storage; invoice/payment sync only reports success when Xero returns an ID (truthful `Not connected` until configured)
- **Testing**: Vitest unit & PDF test suite

---

## 1. Local Setup Steps

### Prerequisites
- Node.js 22+
- A Supabase project (`https://supabase.com`)

### Step A — Install Dependencies
```bash
npm install
```

### Step B — Configure Environment Variables
Copy `.env.example` to `.env` and fill in your real credentials:
```bash
cp .env.example .env
```
Required Supabase variables:
- `SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY`
- `SUPABASE_JWKS_URL`

Optional production integrations (app works truthfully without them and displays `Not connected`):
- `PADDLE_ENVIRONMENT=sandbox` (or `production`), `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_ID_SOLO`, `PADDLE_PRICE_ID_TEAM`, `PADDLE_PRICE_ID_BUSINESS`, `PADDLE_PRICE_ID_PAY_PER_JOB`
- `RESEND_API_KEY`, `RESEND_FROM_EMAIL`
- `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`, `INTEGRATION_TOKEN_ENCRYPTION_KEY` (64 hex chars or base64 32-byte key), `OAUTH_STATE_SECRET` (32+ bytes); `XERO_SALES_ACCOUNT_CODE`/`XERO_BANK_ACCOUNT_CODE` are only a fallback — per-company codes are saved in Settings > Integrations
- `OTP_HMAC_SECRET` — required in production for OTP sign-in / password reset codes (generate with `openssl rand -hex 32`); `PORT` (default 3000)

## Folder Structure

- `server.ts` — single Express entry point (dev: Vite middleware; production: serves `dist/` + SPA fallback)
- `server/` — API routes (`routes.ts` + `gapRoutes.ts`), auth middleware, Supabase client, OTP, PDFs, integrations, email templates
- `api/index.ts` — thin Vercel serverless adapter that mounts the same Express router; it defines no routes of its own
- `src/pages/`, `src/components/`, `src/lib/`, `src/shared/` — React pages, UI, API/auth/offline helpers, shared compliance logic (STC, state machine, DNSP, RBAC)
- `supabase/` — migration + reference-data seed (run in the Supabase SQL Editor, see Step C)
- `tests/` — Vitest unit + API tests (Playwright e2e in `tests/e2e/`, excluded from `npm test`)

### Step C — Initialize Supabase Schema & Reference Data
In your Supabase Dashboard -> **SQL Editor**, run in order:
1. `supabase/migrations/001_initial_schema.sql` (creates all 28 tables, strict `company_id` RLS policies, and the private `solarops-private` storage bucket)
2. `supabase/migrations/002_gap_closure.sql` (money lifecycle, acceptance links, encrypted integration tokens, operations/inventory tables; safe to re-run). Core reads and legacy final invoicing tolerate pre-migration, but payments/credits/acceptance links/operations require it.
3. `supabase/migrations/003_xero_account_codes.sql` (per-company Xero sales/bank account codes, no defaults; safe to re-run). Pre-migration, Xero sync falls back to env account codes and Settings saves report migrationRequired for these fields.
4. `supabase/seed_reference_data.sql` (seeds **only** real CER zone ratings, 2026–2030 deeming schedule, editable battery factor, Australian DNSP limits, and state schemes — **zero** mock companies, users, customers, or jobs)

### Step D — Run Locally
```bash
npm run dev
```
Open `http://localhost:3000`.

### Step E — Create Your First Admin Account (No Demo Login)
1. Click **Create Account** on `/login` and sign up with your real email and password.
2. Complete **Company Onboarding** with your real Australian Business Name, 11-digit ABN, address, and optional NETCC number.
3. In **Settings**, enter your real STC trader price (AUD), add your SAA Accredited Designers and Installers, and invite team members by email.

---

## 2. Testing & Build Verification

```bash
# Run unit tests (CER STC math, Quote totals, DNSP warnings, State Machine gates, Serial duplicate check, RBAC, and all 5 real PDFs)
npm test

# TypeScript strict check
npm run lint

# Production build
npm run build
```

---

## 3. Deployment & Supabase Backups

- **Hosting**: Deploy to Cloud Run, Render, Fly.io, Railway, or Vercel Node runtime with `npm run build` and `npm start` (`node server.ts` on port `3000` / `process.env.PORT`). Set all `.env.example` secrets in your hosting provider's secret manager.
- **Paddle Webhook**: Point Paddle Billing webhooks to `https://<your-domain>/api/webhooks/paddle` and set `PADDLE_WEBHOOK_SECRET`.
- **Supabase Backups**: Enable Daily Automated Backups and Point-in-Time Recovery (PITR) under **Supabase Dashboard -> Database -> Backups**. Export `audit_logs` and `solarops-private` evidence packs periodically for CER 5-year compliance retention.
- **File Security**: Uploads are validated server-side for MIME type (`JPEG/PNG/WEBP/HEIC/PDF`) and max `20MB` size, stored in a private bucket scoped by `company_id/`, and served exclusively via short-lived signed URLs. For high-volume production, attach a Supabase Edge Function / ClamAV scanner webhook on `storage.objects` inserts.


## Global reference data and monitoring secrets

CER, DNSP, and state-scheme reference tables are platform-owned. Tenant
OWNER/ADMIN accounts can view them but cannot create, update, toggle, or
seed them. Only a platform operator explicitly allowlisted with
`PLATFORM_ADMIN_AUTH_IDS` (preferred) or `PLATFORM_ADMIN_EMAILS` can edit
or seed global reference data. Leave both unset for read-only reference
data through the API.

Monitoring passwords are never stored, printed, or emailed. Handover
records may contain only the monitoring platform/portal and optional
username; the customer sets or receives their password separately.


## Gap-closure features

See `IMPLEMENTATION-GAPS.md` for the exact done/partial/blocked list,
migration order and operator steps. In short: deposit/progress/final
invoices capped at the accepted quote with partial payments, credits,
refunds, balances, overdue reminders and bank/payment details; immutable
quote/contract snapshots with single-use customer acceptance links
(staff-recorded acceptance is labelled as such); Xero signed-state OAuth
with encrypted tokens and invoice/payment sync; Paddle subscription
lifecycle with trial/seat/job enforcement (pre-existing workspaces without
trial dates are grandfathered); privacy/terms pages; owner data export and
delete-request workflow; operations tasks/communications/crew schedule/
inventory/deadline queues/design checks/reporting; member role/deactivate/
remove. Backup verification: `docs/BACKUP-RESTORE-RUNBOOK.md` and
`scripts/verify-backup.mjs` (read-only; no live restore is performed).

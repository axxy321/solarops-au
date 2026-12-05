# SolarOps AU — Compliance-First Solar & Battery OS for Australia

**One job record from lead to handover, with Australian compliance built in.**

SolarOps AU is a production multi-tenant SaaS + offline Installer PWA engineered for Australian residential solar and battery installation businesses (2–15 staff). Every compliance gate—Site Survey, CER STC calculation, Contract & Deposit, DNSP Export Limits, Forced GPS Install Photos, Serial Registers, SAA Accreditations, STC Evidence Packs, NSW PDRS / VIC Solar Homes, Handover Packs, Tax Invoicing, and NETCC Complaints—is enforced on the backend and logged to an immutable audit trail.

---

## Tech Stack

- **Frontend**: React 19, TypeScript (strict), Tailwind CSS v4, React Router, Vite + `vite-plugin-pwa` (offline Service Worker & IndexedDB via `idb`)
- **Backend**: Express (`server.ts`), Zod validation on frontend & backend, `pdf-lib` real server-side PDF generation
- **Database, Auth & Private Storage**: Supabase PostgreSQL (strict `company_id` Row Level Security), Supabase Auth, Supabase Storage (`solarops-private` bucket with signed URLs only)
- **Billing**: Paddle Billing API (sandbox by default, HMAC-SHA256 webhook verification)
- **Email**: Resend transactional emails (Handover Packs & Team Invites)
- **Accounting**: Xero OAuth integration (displays truthful `Not connected` state until configured)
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
- `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`
- `OTP_HMAC_SECRET` — required in production for OTP sign-in / password reset codes (generate with `openssl rand -hex 32`); `PORT` (default 3000)

## Folder Structure

- `server.ts` — single Express entry point (dev: Vite middleware; production: serves `dist/` + SPA fallback)
- `server/` — API routes (`routes.ts`, the only route table), auth middleware, Supabase client, OTP, PDFs, integrations, email templates
- `api/index.ts` — thin Vercel serverless adapter that mounts the same Express router; it defines no routes of its own
- `src/pages/`, `src/components/`, `src/lib/`, `src/shared/` — React pages, UI, API/auth/offline helpers, shared compliance logic (STC, state machine, DNSP, RBAC)
- `supabase/` — migration + reference-data seed (run in the Supabase SQL Editor, see Step C)
- `tests/` — Vitest unit + API tests (Playwright e2e in `tests/e2e/`, excluded from `npm test`)

### Step C — Initialize Supabase Schema & Reference Data
In your Supabase Dashboard -> **SQL Editor**, run in order:
1. `supabase/migrations/001_initial_schema.sql` (creates all 28 tables, strict `company_id` RLS policies, and the private `solarops-private` storage bucket)
2. `supabase/seed_reference_data.sql` (seeds **only** real CER zone ratings, 2026–2030 deeming schedule, editable battery factor, Australian DNSP limits, and state schemes — **zero** mock companies, users, customers, or jobs)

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

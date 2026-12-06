# SolarOps AU — Gap-Closure Implementation

Date: 2026-12-06. Baseline before this round: 137/137 tests.
Scope honoured: **no deploy, no GitHub push, no `.env`/credential changes,
no live database changes.** Migration 002 is a file only until an operator
applies it. Nothing here fakes an integration: Xero/Paddle/Resend report
truthful unconfigured states, DNSP/STC/scheme submission is still manual,
SMS is log-only, and customer card payments are not taken (an optional
external payment-link URL can be printed on invoices).

## Migration / apply order (operator)

Apply in the Supabase SQL Editor, in this exact order:

1. `supabase/migrations/001_initial_schema.sql` (already applied live)
2. `supabase/seed_reference_data.sql` (already applied live)
3. `supabase/migrations/002_gap_closure.sql` (safe to re-run)
4. `supabase/migrations/003_xero_account_codes.sql` (per-company Xero sales/bank account codes; safe to re-run)

Then set server environment variables (names only; values are operator
secrets, never commit them):

- `INTEGRATION_TOKEN_ENCRYPTION_KEY` — 32-byte key as 64 hex chars or base64
- `OAUTH_STATE_SECRET` — at least 32 bytes
- `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `XERO_REDIRECT_URI`
  (or `APP_URL`); `XERO_SALES_ACCOUNT_CODE`/`XERO_BANK_ACCOUNT_CODE` are
  only a legacy fallback — each company should save codes from its own
  Xero chart of accounts in Settings > Integrations (migration 003)
- Paddle: `PADDLE_ENVIRONMENT`, `PADDLE_API_KEY`, `PADDLE_CLIENT_TOKEN`,
  `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_ID_SOLO/TEAM/BUSINESS/PAY_PER_JOB`
- Resend: `RESEND_API_KEY`, `RESEND_FROM_EMAIL` (separate setup task)

Pre-migration behaviour: core reads, legacy final invoicing, full payment,
quote/contract staff recording, settings profile (without payment fields),
service creation (without assignment/cost fields) and the Operations page
(deadlines/design/reports from existing tables) keep working and report
`migrationRequired` where relevant. Deposit/progress invoices, partial
payments, credits/refunds, acceptance links, Xero token storage, data
requests and P1 tables return `503 MIGRATION_REQUIRED` and save nothing
rather than pretending to work.

Existing companies created before billing enforcement (plan `FREE_TRIAL`,
status `INACTIVE`, no trial dates, no Paddle IDs) are **grandfathered**:
access, seats and jobs are not blocked. New companies start a 14-day
`TRIALING` trial once migration 002 is present. To put an existing company
on a trial deliberately, an operator can set `trial_started_at`,
`trial_ends_at` and `subscription_status='TRIALING'` for that company row.

## P0 — done

### Money lifecycle
- Deposit / progress / final invoices (`POST /jobs/:id/invoices` with
  `kind`, optional `gross_amount`, `apply_deposit`). Final requires the
  handover pack; deposit/progress can be issued earlier.
- Integer-cents domain (`src/shared/money.ts`): total gross invoiced can
  never exceed the accepted quote (double-charge prevention), deposit
  invoice allocated exactly once, credits capped at invoiced amount,
  refunds capped at payments received.
- Paid deposit deducted exactly once on a later invoice when it was paid
  outside a deposit invoice; never deducted twice.
- Partial payments (`PATCH /invoices/:id/pay` with optional `amount`),
  overpayment rejected, `PARTIALLY_PAID`/`OVERDUE` derivation, balance due,
  payment rows in `invoice_payments`.
- Credit/refund records (`POST /jobs/:id/credits`), job money summary
  (`GET /jobs/:id/money`).
- Overdue reminder (`POST /invoices/:id/remind`): reminder count only
  increments when the email provider actually sends; otherwise the
  truthful email result is returned.
- Bank/payment details on the company (Settings → Company Profile),
  printed on invoice PDF, invoice email and reminder email.
- Job UI: invoice type/amount/deposit toggle, balance/paid display,
  partial payment, reminder, Xero sync, credit/refund form.

### Immutable snapshots + customer acceptance
- Canonical-JSON snapshot + SHA-256 hash + version stored on accepted
  quotes/contracts (`server/acceptance.ts`).
- Customer acceptance links: opaque single-use token (only its hash is
  stored), 14-day default expiry, no account required
  (`POST /jobs/:id/acceptance-links`, `GET/POST /public/accept/:token`,
  `/accept/:token` page). Records signer name/email, time, IP and
  user-agent; consumption is an atomic conditional update.
- Staff-recorded acceptance is labelled `STAFF_RECORDED` everywhere;
  customer-link acceptance is `CUSTOMER_LINK`. A second accepted quote
  version on a job is rejected (409).

### Xero
- Signed, expiring OAuth `state` (HMAC, company-bound); unsigned/company-id
  state is no longer accepted.
- Tokens stored AES-256-GCM encrypted in `integration_tokens`
  (service-role only, RLS with no authenticated policy), with refresh.
- Connect URL is only offered when OAuth + encryption key + state secret
  are configured; otherwise Settings shows exactly what is missing.
  A legacy tenant link without stored tokens reports **not connected**.
- Invoice + payment sync (`POST /invoices/:id/xero-sync`) with idempotency
  keys; success only when Xero returns an ID. Missing sales/bank account
  codes fail truthfully and send nothing. Mocked-fetch tests cover the
  sync mapping; no live Xero call was made in this task.

### SaaS billing
- Paddle webhook reducer: trialing/active/past_due (7-day grace)/
  paused/canceled/resumed, duplicate/stale/foreign events ignored,
  price-ID → plan mapping, completed-transaction activation.
- Trial/plan/seat/job enforcement on job creation, invite creation,
  invite acceptance and member reactivation. Legacy workspaces
  grandfathered (see above). Settings billing tab shows the real access
  decision and truthful Paddle configured/sandbox state.

### Privacy, export/delete, backup
- `/privacy` and `/terms` pages (`src/pages/LegalPage.tsx`) identify Ankur
  Vishwakarma, an individual based in India, trading as SolarOps AU. No
  Australian entity, ABN or postal address is claimed; optional details are
  omitted unless configured. Legal review is still recommended.
- Owner-only tenant JSON export (`GET /settings/data-export`, secrets
  stripped: auth IDs, invite tokens, acceptance token hashes, Paddle IDs;
  integration tokens never exported).
- Delete/export request workflow (`POST/GET /settings/data-requests`);
  deletion is a verified request, never an immediate destructive action.
- Backup/restore runbook (`docs/BACKUP-RESTORE-RUNBOOK.md`) and read-only
  verification script (`scripts/verify-backup.mjs`): manifest, existence,
  size and SHA-256 checks; no writes, no DB, no live restore.

## P1 — done / partial

- Lead tasks/follow-ups + communication log: tables, API, Operations page.
  Communication entries are **logged only** — no SMS/email is sent by the
  log endpoint, and the UI says so.
- Calendar/crew scheduling: schedule events with crew conflict detection
  (409 on overlap), crew must belong to the company. Partial: the
  Operations form does not yet pick crew members (API accepts
  `crew_user_ids`); no drag/drop calendar.
- Inventory/reservations/costing: items, availability, reservations with
  stock checks, release/consume, valuation in reports. Partial: no
  purchasing/delivery workflow, reservation UI is API + list only.
- DNSP/STC/scheme deadline queues: combined urgency queue on Operations
  (explicit due dates where present, otherwise a labelled operational
  follow-up SLA — not a regulatory deadline).
- Design checks: array/DC-AC/export checks from recorded design data on
  Operations. Partial: string-voltage/CEC checks exist in the domain
  module but design rows do not record Voc/MPPT/CEC inputs, so those
  checks are not invented in the UI.
- Service/warranty: assignee, scheduled visit, estimated/actual cost,
  warranty claim ref, status flow (OPEN/SCHEDULED/IN_PROGRESS/DONE/
  CANCELLED) in API + Service page. Partial: assignee picker UI not wired
  (API validates company membership).
- Reporting aggregates: pipeline, receivables ageing, STC ageing, margin,
  inventory valuation, task summary, service costs on Operations.
- Member management: role change, deactivate/reactivate, remove
  (deactivate-first), last-owner/self/admin-peer protections, seat check
  on reactivation; Settings → Team controls.

## P2 — partial

- Customer portal basics: the public acceptance page is the customer
  surface. No logged-in customer portal, document library or payment
  portal.
- Barcode hook: camera barcode scanning via `BarcodeDetector` where the
  browser supports it, truthful unsupported message otherwise
  (`src/lib/barcode.ts`, installer serial tab). OCR is **not** implemented.

## Blocked / operator-only

- Applying migration 002 to the live Supabase project.
- Resend setup + live email verification (separate browser task).
- Real Paddle/Xero credentials, account codes, webhook configuration and
  live integration verification.
- Legal review of the operator terms/privacy presentation.
- Backup/PITR enablement and a real restore drill in a safe environment.
- Secret rotations still owed from earlier rounds (Supabase secret pasted
  in chat; legacy monitoring-secret scrub; platform-admin allowlist if
  global reference editing is required).
- Deploy and GitHub push (explicitly out of scope for this task).

## Known limitations / hardening still owed

- Payment recording, inventory reservation/release/consume, and related
  cached totals use sequential API/database writes rather than one database
  transaction/RPC. Normal sequential use is capped and validated, but truly
  concurrent requests against the same invoice or stock item could race.
  A transactional RPC should be added before relying on high-concurrency
  payment or stock operations.
- If another quote version is accepted after a customer acceptance link was
  issued, submitting that link consumes it and returns 409 without changing
  the newly accepted quote. The attempt is recorded on the link, but staff
  must issue a fresh link if a different document still needs acceptance.
- Member removal enforces role/self/last-owner/deactivate-first policy, but
  the API does not yet count every possible open assignment before removal.
  Operators should reassign open work before removing a deactivated member.
- Operations and service APIs support some fields that are not yet fully
  exposed in the UI (crew picker, reservation actions, task completion,
  communication customer/job linking, and service assignee picker).
- Invoice numbering can leave a gap if an insert fails after a sequence
  value is allocated; duplicate numbers are still prevented.
- GST on an invoice with a deposit deduction is calculated on the amount
  due after that deduction, on the basis that the deposit portion belongs
  to the deposit invoice/receipt side. An accountant should confirm this
  treatment for the operator's exact invoicing process.

## Verification

Run from `~/workspace/solarops-au` on 2026-12-06:

```bash
npm test
npx tsc --noEmit
npm run build
node scripts/verify-backup.mjs --help
```

Results:

- `npm test`: **307/307 tests passed across 26 test files** (baseline was
  137/137; gap tests include money 61, integrations 33, operations 25,
  acceptance 19, routes/helpers 17, and legal/backup 15).
- `npx tsc --noEmit`: **passed with no errors**.
- `npm run build`: **passed**; Vite transformed 2,246 modules and generated
  the PWA service worker. The only warning was the existing large main
  JavaScript chunk (about 1,075 kB before gzip, 286 kB gzip).
- `node scripts/verify-backup.mjs --help`: **passed** and confirmed the
  script is read-only.
- No live/browser verification was performed because deploy, credentials,
  live database changes, and GitHub push were explicitly out of scope.

## Remaining-gap clarity round (2026-12-06)

Software-side only: no deploy, push, credentials, or live DB writes.

- **India/Australia transparency:** landing, Privacy, Terms and Settings
  plainly state SolarOps AU is built and operated from India for Australian
  solar/battery installers, support is from India, subscription pricing is
  AUD, and DNSP/STC/state-scheme features are tracking/record tools —
  submissions remain with the relevant Australian DNSP, Clean Energy
  Regulator, scheme administrator or trader.
- **Operator legal config:** optional public details come from `OPERATOR_*`
  env vars via `/api/config/public` (`src/shared/readiness.ts`). The known
  operator identity is shown by default; absent ABN, postal address and
  other optional details are omitted rather than shown as placeholders or
  configuration warnings. Privacy discloses India operator/support access
  plus provider cross-border processing. Legal review is still recommended;
  NETCC obligations remain with the retailer/Approved Seller.
- **Backup/export:** tenant export now carries `exportFormat`, `version`
  and `tableCounts`. `scripts/verify-export.mjs` read-only verifies tenant
  exports (secret-field and cross-company rejection) or a platform backup
  directory/manifest. `scripts/restore-drill.mjs` runs a local
  fixture/export-only drill into a new/empty directory with count checks;
  no live data or database connection. Runbook section 10 lists exact
  Supabase daily-backup/PITR/storage/auth/access checks the operator must
  enable and evidence in the dashboard.
- **Xero readiness:** Settings and public config show missing/invalid
  `XERO_*`, encryption/state items, sales/bank account-code status,
  sync-ready vs connect-ready, and the exact redirect URI to register
  (`APP_URL + /api/integrations/xero/callback`, currently
  `https://solarops-au.vercel.app/api/integrations/xero/callback` when
  APP_URL is the production URL). No fake connected state.
- **Email domain readiness:** Settings/health expose sender, domain,
  validity, owner-only and customer-email-ready status.
  `onboarding@resend.dev` is explicitly owner-only; a verified owned
  domain in Resend plus `RESEND_FROM_EMAIL` on that domain is required
  before customer email. A custom-domain sender shape does not by itself
  prove DNS verification.

### Still blocked on user/operator accounts or decisions

- Optional operator contacts, governing law, retention, provider
  list/locations, liability cap and plan terms if the operator chooses to
  publish them, plus legal review.
- Xero app credentials, registered redirect URI, organisation connection,
  and real sales/bank account codes.
- Owned email domain, Resend domain verification/DNS, and sender change.
- Supabase backup/PITR enablement and a real isolated provider restore
  drill with storage; local fixture drill is not a substitute.
- Secret rotation, GitHub push, deployment and real payment test remain
  separate operator-approved actions.

# SolarOps AU — Fix Round 7 (P0 security)

Date: 2026-12-06  
Scope: local code only. No deploy, GitHub push, `.env` change, credential change, or database change was performed.

## Baseline and final verification

Baseline verified before changes:

- `npm test`: **131/131 passed (19 files)**
- `npx tsc --noEmit`: clean
- `npm run build`: passed

Final verification is recorded at the end of this document after the last full run.

## 1. Tenant isolation and RBAC — fixed in API layer

### Root causes found

Several job-child writes trusted `job_id` from the URL/body while only
stamping the caller's `company_id` onto the child row. The dangerous
pattern was upsert-by-`job_id`: a tenant could target another tenant's
job and overwrite/reassign its survey, design, contract, DNSP record,
install record, STC claim, or handover. Other routes could create
cross-tenant children or upload evidence against a foreign job.

Affected areas included survey, design, contract sign/deposit, DNSP,
schedule/install, serials, photos, state schemes, handover, and
service/complaint creation. Some reads/PDFs were already company-scoped
through the job bundle, but installer direct access was not limited to
assigned jobs. The installer job list also fell back to all company
jobs when the installer had no accreditation record.

Role gaps included viewer/installer writes through survey, deposit,
install, serials, photos, state schemes, and most job-status
transitions. Company-wide list endpoints were also available to
installers despite the installer role being intended as mobile/assigned
only.

### Fix

- Added a central accessible-job guard in `server/routes.ts`:
  - job must belong to caller's company;
  - `INSTALLER` must also be assigned through an accreditation record
    belonging to the same company and linked to that installer user;
  - foreign or unassigned jobs return `404`, without confirming another
    tenant's job exists.
- Applied the guard before job-child reads, writes, PDFs, email sends,
  storage upload, and service/complaint creation.
- Quote/invoice/service/complaint child mutations now also verify the
  parent job, not only the child row's company.
- Contract signing verifies the quote belongs to the same company and
  job. Design verifies designer accreditation belongs to the company.
  Scheduling already verified installer accreditation and now verifies
  the job first. Accreditation creation verifies any linked user belongs
  to the same company.
- Installer job list returns only assigned jobs; an installer with no
  accreditation record receives an empty list.
- Installer job bundle is redacted: quotes, contract, STC claim, state
  schemes, handover, invoices, services, complaints, and audit logs are
  removed. Assigned job/customer/design/install/equipment/photo context
  remains available for field work.
- Company-wide dashboard, settings, customers, reference, quotes,
  DNSPs, STC, handovers, invoices, services, and complaints lists now
  require `read:all`, which installers do not have.
- Added explicit permissions:
  - `survey:edit` — OWNER, ADMIN, SALES, DESIGNER, OFFICE
  - `contract:manage` — OWNER, ADMIN, SALES, OFFICE
  - `schemes:manage` — OWNER, ADMIN, SALES, OFFICE
  - install/serial/photo writes require `install:upload_evidence`
- Added a job-status transition policy:
  - OWNER/ADMIN/OFFICE: all stages
  - SALES: LEAD, SURVEY, QUOTE, CONTRACT
  - DESIGNER: SURVEY, QUOTE
  - INSTALLER: EVIDENCE_REVIEW only, and only for an assigned job
  - VIEWER: no transitions

### Evidence

`tests/round7_security.test.ts` runs the real Express router and auth /
company / permission middleware against a mutation-capable fake
Supabase transport. It attempts cross-tenant access from Company A to
Company B for:

- job read/delete/status
- survey and design
- quote create/status/PDF/send
- contract sign/deposit/PDF
- DNSP
- schedule and install
- serial create/delete and photo upload
- STC update/PDF
- state schemes
- handover update/PDF/send/mark-sent
- invoice create/pay/PDF/send
- service create/done
- complaint create/patch

Every attempt returns `404`, no storage upload occurs, and the complete
fake database is byte-for-byte unchanged afterwards. Installer assigned
vs unassigned access, installer list restrictions, bundle redaction,
viewer/sales/designer write denial, and assigned installer
install/serial/photo/evidence-review success are also covered.

## 2. Global reference data — tenant read-only, platform allowlist

### Root cause

CER zone/deeming/battery data, DNSP reference data, and state-scheme
reference data are global tables, but tenant OWNER and ADMIN both had
`reference:edit`. Any tenant admin could therefore change compliance
reference data for every tenant. A tenant reference read could also
trigger global seeding when tables were empty.

### Fix

- Removed `reference:edit` from tenant OWNER and ADMIN role matrices.
- Added platform-admin middleware in `server/middleware.ts`.
- Global reference create/update and seed endpoints now require an
  explicitly allowlisted platform operator:
  - `PLATFORM_ADMIN_AUTH_IDS` — comma-separated Supabase auth user UUIDs
    (preferred)
  - `PLATFORM_ADMIN_EMAILS` — comma-separated emails (supported fallback)
- If neither variable is set, nobody can edit or seed global reference
  data through the API.
- Tenant reference viewing remains available to `read:all` roles.
  `GET /reference` returns `canEditReference` so the UI can render
  read-only controls for tenants and editing controls only for a
  platform operator.
- Removed tenant-triggered auto-seeding from `GET /reference`; reads no
  longer mutate global data.
- Reference UI now hides add forms and scheme toggles for tenants and
  disables DNSP inputs/save buttons. Company-specific settings remain
  editable through the existing settings permissions.

### Required operator step before relying on reference editing

No credentials were invented and no env file was changed. Before a
future deploy, the operator must set one of these in the deployment
environment if platform editing/seeding is required:

```dotenv
PLATFORM_ADMIN_AUTH_IDS=<supabase-auth-user-uuid>
# or, less preferred:
PLATFORM_ADMIN_EMAILS=<platform-operator-email>
```

The allowlisted operator must currently also be an active member of a
company because reference writes are audit-logged in a company context.
If the variables are left unset, the safe default is read-only global
reference data and no API seeding.

### Evidence

Tests prove tenant OWNER/ADMIN from two companies receive `403` for
reference create, update, and seed; reference viewing still succeeds
with `canEditReference: false`. With a test-only auth-ID allowlist, the
allowlisted operator can view with `canEditReference: true`, create,
update, and seed, while another tenant admin remains denied.

## 3. Monitoring passwords — no longer accepted, returned, printed, or emailed

### Root cause

Handover used a free-text `monitoring_login_details` field. The UI
invited “Portal URL & customer login instructions”, the API stored and
returned the raw value, and the handover PDF printed it. A password
entered there would therefore persist in plaintext and be exposed in
job bundles, handover lists, PDFs, and emailed handover packs.

### Fix

- Replaced the UI/API contract with non-secret fields only:
  - `monitoring_platform`
  - `monitoring_username`
- The handover validator rejects password/secret-like text in those
  fields. The legacy `monitoring_login_details` request field is no
  longer accepted as a stored field; if an old client sends it, it is
  stripped and not persisted.
- Added `src/shared/monitoring.ts`:
  - legacy free-text values are treated as potentially secret and
    redacted;
  - only the exact non-secret JSON shape written by round 7 is parsed;
  - handover API responses remove `monitoring_login_details` entirely.
- Job bundle and handover list responses are sanitized.
- Handover PDF prints platform and username only, plus:
  “Monitoring Password: Not stored in SolarOps — customer
  sets/receives it separately”.
- Handover email remains generic and attaches the sanitized PDF.
- UI now has separate platform and username inputs with an explicit
  warning never to enter a monitoring password.
- Until a schema migration is coordinated, new non-secret
  platform/username values are encoded as JSON in the existing legacy
  column. Saving a handover overwrites any legacy free text for that
  job with the non-secret JSON or an empty string.

### Evidence

Tests seed a legacy handover containing a fake monitoring secret and
prove it does not appear in the job bundle, handover list, saved
response, stored value after save, or handover PDF response. Unit tests
also prove legacy free text parses to empty platform/username and
password-like platform input is rejected.

### Migration still required — documented, not applied

Existing historical values may still exist at rest in
`handovers.monitoring_login_details`. Round 7 stops further exposure
through API/PDF/email, but it does not scrub the live database.

Do **not** apply the SQL below until code is changed to read/write the
new columns; current round-7 code still uses the legacy column for the
non-secret JSON encoding.

Coordinated migration sequence:

1. Add dedicated columns:

   ```sql
   alter table public.handovers
     add column if not exists monitoring_platform text not null default '',
     add column if not exists monitoring_username text not null default '';
   ```

2. Deploy code that reads/writes only `monitoring_platform` and
   `monitoring_username`.
3. Do not automatically backfill the legacy free-text column; it may
   contain passwords. Manually re-enter only verified non-secret
   platform/username values where needed.
4. Scrub and drop the legacy column:

   ```sql
   update public.handovers
   set monitoring_login_details = ''
   where monitoring_login_details <> '';

   alter table public.handovers
     drop column monitoring_login_details;
   ```

5. Rotate any monitoring password that was ever entered into the old
   field, because scrubbing the current row does not erase backups,
   logs, PDFs, or emails that may already contain it.

## 4. Audit claim honesty

README previously claimed an “immutable audit trail”. Audit rows are
ordinary database records written through the service-role API; they
are not hash-chained, append-only at the database layer, or otherwise
tamper-proof. README now says the audit log is **not tamper-proof or
immutable**. A regression test guards that wording.

## Files changed

- `server/middleware.ts`
- `server/routes.ts`
- `server/pdf.ts`
- `src/shared/compliance.ts`
- `src/shared/monitoring.ts` (new)
- `src/shared/types.ts`
- `src/shared/validators.ts`
- `src/components/job/JobSchemesHandoverInvoiceTab.tsx`
- `src/pages/ReferenceAdminPage.tsx`
- `src/pages/ModuleListPages.tsx`
- `.env.example`
- `README.md`
- `tests/round7_security.test.ts` (new)
- `tests/pdf.test.ts`
- `tests/workflow_flows.test.ts`
- `FIXED-ROUND-7.md` (new)

## Remaining P0 / operator items

1. **Legacy monitoring secrets at rest:** historical plaintext may
   remain in the live database/backups/PDFs/emails until the coordinated
   migration, scrub, and password rotation above are completed.
2. **Platform-admin env:** set `PLATFORM_ADMIN_AUTH_IDS` or
   `PLATFORM_ADMIN_EMAILS` before deploy if global reference editing or
   seeding is required; otherwise reference data is intentionally
   read-only through the API.
3. **Database defence in depth:** the API uses a service-role client, so
   application guards are critical. A future DB review should add
   composite tenant/job foreign keys or equivalent constraints and
   verify RLS policies so a future route mistake cannot recreate
   cross-tenant child rows.
4. **Audit integrity:** audit logs are not immutable. Do not market
   them as tamper-proof unless append-only database controls/hash
   chaining are implemented.
5. **Pre-existing Xero callback state:** not changed in this round; the
   unsigned company-id `state` design remains a separate security item
   to address before relying on Xero connection integrity.

## Final verification

- `npm test`: **137/137 passed (20 files)**
- `npx tsc --noEmit`: clean
- `npm run build`: passed

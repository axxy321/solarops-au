# Backup & Restore Runbook — SolarOps AU

Operator runbook for backing up SolarOps AU, verifying a backup, and
proving that a restore works. It deliberately separates three things:

1. **Taking** a backup (operator tooling / provider features).
2. **Verifying** a backup (`scripts/verify-backup.mjs` — read-only,
   checksum verification of local files; it never restores anything).
3. **Restoring** (a deliberate, manual procedure into an isolated
   environment first — never straight over production).

> A backup that has never been restore-tested is an assumption, not a
> backup. Checksum verification proves files match the manifest; only a
> restore drill proves the data is usable.

## 1. Operator-configured values

Nothing in this runbook asserts the operator's real infrastructure.
Fill these in (and keep them current) before relying on the runbook:

| Item | Value |
| --- | --- |
| Backup owner (person/role) | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Backup schedule | `[TO BE CONFIGURED — e.g. daily at a stated time/timezone]` |
| Retention (daily / weekly / monthly) | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Backup storage location(s) | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Off-site / second copy location | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Encryption at rest / in transit | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Who can access backups | `[TO BE CONFIGURED BY THE OPERATOR]` |
| Recovery point objective (RPO) | `[TO BE CONFIGURED — max acceptable data loss]` |
| Recovery time objective (RTO) | `[TO BE CONFIGURED — max acceptable downtime]` |
| Restore-drill cadence | `[TO BE CONFIGURED — e.g. monthly]` |
| Alerting when a backup fails | `[TO BE CONFIGURED BY THE OPERATOR]` |

Keep at least one copy that production credentials alone cannot delete
or encrypt (separate account/bucket with its own access controls), so a
compromised production account or ransomware cannot destroy every copy.

## 2. What a complete backup contains

A restorable backup set for this app should contain all of the
following. If any item is missing, record that gap explicitly — do not
call the set complete.

- [ ] **Database dump** — a consistent logical dump (or provider
      snapshot export) of the application database, taken with the
      provider's supported tooling. Record the tool and version used.
- [ ] **Schema / migration state** — the migration version the dump
      corresponds to, so the restored database is paired with compatible
      application code.
- [ ] **Uploaded files / object storage** — an export or copy of the
      storage bucket(s) holding job photos and documents. A database
      dump alone does not contain these files.
- [ ] **Configuration inventory (no secret values)** — the list of
      environment variable *names* and non-secret settings needed to run
      the app, plus where each secret is stored in the operator's secret
      manager. **Never put secret values in the backup set or manifest.**
- [ ] **Manifest** — `manifest.json` describing the set (section 3).
- [ ] **Application version** — the release/commit the backup was taken
      against, recorded in the manifest `source` field or the drill log.

## 3. Manifest format

Each backup directory contains a `manifest.json`:

```json
{
  "version": 1,
  "createdAt": "2026-12-06T00:00:00.000Z",
  "source": "Example only — describe the environment and app version",
  "files": [
    {
      "path": "database.dump",
      "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "size": 12345
    },
    {
      "path": "storage/objects.tar",
      "sha256": "0000000000000000000000000000000000000000000000000000000000000000",
      "size": 67890
    }
  ]
}
```

Rules:

- The hashes and sizes above are **illustrative placeholders**, not real
  values. Generate the manifest at backup time from the actual files.
- `path` is relative to the backup directory. Absolute paths and `..`
  traversal are rejected by the verifier; symlinks are refused.
- `sha256` is the lowercase hex SHA-256 of the file contents.
- `size` is the file size in bytes.
- `createdAt` is the UTC time the backup set was completed.
- The manifest itself is not listed in `files`.

Generate checksums with the platform tooling at backup time, for
example `sha256sum <file>` (Linux) or `shasum -a 256 <file>` (macOS),
and record the byte size from the filesystem.

## 4. Verify a backup (read-only)

Run after every backup, and again before any restore:

```bash
node scripts/verify-backup.mjs --dir /path/to/backup-dir
```

Options:

```bash
# Machine-readable output for automation
node scripts/verify-backup.mjs --dir /path/to/backup-dir --json

# Fail if the backup is older than 26 hours (freshness check)
node scripts/verify-backup.mjs --dir /path/to/backup-dir --max-age-hours 26

# Non-default manifest location (relative paths resolve inside the backup dir)
node scripts/verify-backup.mjs --dir /path/to/backup-dir --manifest checksums.json
```

What it checks:

- the backup directory and manifest exist and the manifest is valid;
- every listed file exists inside the directory, is a regular file and
  is not a symlink;
- each file's size matches the manifest (when recorded);
- each file's SHA-256 matches the manifest;
- optionally, the manifest `createdAt` is within `--max-age-hours`.

Exit codes: `0` verified, `1` verification failed, `2` usage error.
Wire a non-zero exit into alerting — a silent backup failure is the
common case.

The verifier is **read-only**: it does not write, delete, restore,
connect to a database, or contact any live service. Passing
verification means "these files are intact copies of what the manifest
recorded", not "a restore will succeed".

## 5. Restore drill (do this on the configured cadence)

Always drill into an **isolated** environment (separate database,
storage bucket and credentials) that cannot affect production.

1. Pick a recent backup set. Record its directory and `createdAt`.
2. Verify it: `node scripts/verify-backup.mjs --dir <backup-dir>`.
   Stop if verification fails; investigate before proceeding.
3. Provision the isolated target: fresh database and storage bucket,
   with credentials that have no access to production.
4. Restore the database dump using the database provider's supported
   restore tooling for the tool/version recorded in section 2.
5. Restore the uploaded-files export into the isolated bucket.
6. Deploy the application version recorded with the backup (or a
   version known to be compatible with the restored migration state),
   pointed only at the isolated database and bucket. Supply secrets
   from the secret manager — never from the backup set.
7. Run the validation checklist (section 6).
8. Record the drill in the log (section 8), including how long each
   stage took. Compare against the configured RTO/RPO.
9. Tear the isolated environment down, or keep it access-controlled if
   it contains real customer data. Treat restored data with the same
   privacy and security controls as production.

## 6. Validation checklist after a restore

- [ ] Application starts and reports healthy against the restored
      database.
- [ ] An operator test account can sign in.
- [ ] Company/workspace records are present and counts look sane
      against the backup time (spot-check recent jobs/customers).
- [ ] A job detail page loads, including its photos/documents from the
      restored storage.
- [ ] Tenant separation holds: a user from one workspace cannot see
      another workspace's records.
- [ ] Creating a new record works (write path) in the isolated
      environment.
- [ ] Audit/log records are present up to approximately the backup
      time.
- [ ] No production credentials, URLs or webhooks are active in the
      restored environment (no emails, payments or callbacks sent to
      real customers from a drill).

## 7. Real incident restore

1. **Decide first.** Confirm a restore is the right action, who
   authorised it, and the target point in time. A restore discards
   everything after the backup; consider whether a partial recovery
   (single table/tenant) loses less data.
2. **Preserve evidence.** If the cause is unknown or malicious, snapshot
   the current state before overwriting anything, and involve the
   operator's security/legal contacts as needed.
3. **Verify the chosen backup** with `scripts/verify-backup.mjs`
   (section 4). Do not restore from an unverified set.
4. **Restore to isolated infrastructure first** and run section 6,
   unless the incident commander explicitly accepts the risk of
   restoring in place to meet the RTO — record that decision.
5. **Cut over deliberately:** point the application at the restored
   database/storage, re-issue or rotate any credentials that may have
   been exposed, and re-check integrations (email, payments, webhooks)
   before re-enabling them.
6. **Communicate:** tell affected customer businesses what happened,
   what data (if any) was lost between the backup time and the
   incident, and what happens next. If personal information may have
   been accessed or lost, assess notification obligations under the
   Privacy Act 1988 (Cth) (Notifiable Data Breaches scheme) promptly.
7. **Write it up** in the drill/incident log (section 8) and fix the
   root cause before closing the incident.

## 8. Drill / incident log template

Keep one entry per drill or incident:

```text
Date/time (with timezone):
Type: drill | incident
Backup set (directory/identifier):
Backup createdAt:
Verification result (exit code):
Restored app version / migration state:
Target environment (must be isolated for drills):
Restore started / finished:
Validation checklist result:
Data-loss window (backup time → incident time), if any:
Problems found and follow-ups:
Operator:
```

## 9. Limitations

- `scripts/verify-backup.mjs` verifies local files against a manifest
  only. It does not create backups, test database integrity beyond the
  recorded checksum, restore data, or check provider-side snapshots.
- A manifest generated from already-corrupt files will verify
  "successfully". Checksums detect change after the manifest was made;
  the restore drill detects unusable backups.
- Provider point-in-time recovery, if enabled by the operator, is a
  separate mechanism with its own retention — record its settings in
  section 1 rather than assuming it covers this runbook.

## 10. Supabase backup / PITR operator checks (must be enabled by operator)

Software cannot enable these from the app. The operator must check and
record each item in the Supabase dashboard for the production project:

- [ ] **Plan and backup type:** confirm the project plan, whether daily
      backups are included, the retention period shown, and the time of
      the most recent successful backup (Database → Backups).
- [ ] **Point-in-time recovery (PITR):** if the required RPO is shorter
      than the daily-backup interval, enable the PITR add-on, confirm the
      retention window shown, and record the earliest recoverable time.
      Do not claim PITR exists until the dashboard shows it enabled.
- [ ] **Restore target:** confirm restores go to a new project/branch or
      other isolated target first; never test a restore over production.
- [ ] **Storage:** database backups/PITR do not by themselves prove job
      photos/documents are recoverable. Confirm how the private storage
      bucket is copied/exported and include it in the backup set.
- [ ] **Auth and secrets:** record how Auth users, RLS policies,
      extensions, migration state and environment-variable names are
      recreated. Secret values stay in the secret manager, never in the
      backup set.
- [ ] **Access control:** confirm who can view/download/restore backups,
      enable MFA for those accounts, and keep one copy production
      credentials alone cannot delete.
- [ ] **Alerting:** wire backup/PITR failure and stale-backup checks to
      an alert the operator actually reads.
- [ ] **Drill evidence:** run the isolated restore drill on the configured
      cadence and log RPO/RTO actually achieved, not the target.

## 11. Tenant export verification and local restore drill

Verify a downloaded tenant export (read-only; rejects secret fields and
cross-company rows):

```bash
node scripts/verify-export.mjs --file /path/to/solarops-export.json
node scripts/verify-export.mjs --backup-dir /path/to/backup-dir
```

Run a local drill with synthetic fixture data only (no live data, no
database connection), or against a downloaded export file, into a new or
empty local directory:

```bash
node scripts/restore-drill.mjs --fixture --target-dir /tmp/solarops-drill
node scripts/restore-drill.mjs --export /path/to/solarops-export.json --target-dir /tmp/solarops-drill
```

The drill writes one JSON file per table plus `drill-report.json` and
checks restored row counts. It proves the export file is readable and
internally consistent; it does not prove a Supabase database/storage
restore — that still requires the isolated provider restore in section 5.

## 12. Free platform backup script (operator-run)

`scripts/platform-backup.mjs` exports every public table via PostgREST
(paginated) plus the private storage bucket into a timestamped
directory with a `manifest.json` that `scripts/verify-backup.mjs`
accepts. Credentials come from `SUPABASE_URL` +
`SUPABASE_SECRET_KEY` (or legacy `SUPABASE_SERVICE_ROLE_KEY`) in the
environment or `.env`; secret values are never printed or written to
the backup.

```bash
# Plan only — no network, writes, or deletes
node scripts/platform-backup.mjs --out /path/to/backups --dry-run

# Real backup, pruning complete backups older than 30 days afterwards
node scripts/platform-backup.mjs --out /path/to/backups --retention-days 30

# Always verify the result
node scripts/verify-backup.mjs --dir /path/to/backups/solarops-backup-<timestamp>
```

Limits, stated plainly: this is a logical export, not a provider
snapshot. It does not include Supabase Auth users/passwords, RLS
policies, extensions, or schema DDL (schema is in
`supabase/migrations`), and a restore means re-importing rows/files
into a schema that already exists. It complements Supabase daily
backups/PITR (section 10); it does not replace them. The backup
contains sensitive platform data for all tenants — keep it encrypted,
access-controlled, and in a location production credentials alone
cannot delete. Retention pruning only runs after a complete backup
and only removes `solarops-backup-*` directories with a readable
manifest older than the retention window.

## 13. Server-side daily backup endpoint

`GET` or `POST /api/cron/backup` runs the backup on the server, where the
current Supabase secret key lives (the operator machine no longer needs
one). It is guarded by `Authorization: Bearer <CRON_SECRET>` and fails
closed with 503 when `CRON_SECRET` is unset on the server.

Each run exports every public table (paginated) to
`backups/<UTC timestamp>/tables/<table>.json` in the private
`solarops-private` bucket, uploads `manifest.json` last (row counts and
SHA-256 per file, same shape as section 12), and — only after a complete
backup — prunes `backups/<timestamp>/` folders older than 30 days. The
response is a counts/paths summary only; it never contains row data or
secrets. A non-200 response means the backup is incomplete
(`complete:false` in the manifest) and must not be relied on.

Schedule it daily from Vercel Cron or an external scheduler that can send
the Bearer header. Same limits as section 12: logical table export only —
no Auth users, RLS, DDL, or storage objects — and the backups live in the
same Supabase project, so they do not protect against project/account
loss. Keep an off-account copy (section 12) and provider backups/PITR
(section 10) for that.

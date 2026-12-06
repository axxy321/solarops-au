#!/usr/bin/env node
/**
 * platform-backup.mjs — free, operator-run platform backup for SolarOps AU.
 *
 * Exports every public application table through Supabase PostgREST
 * (paginated, ordered by id) and downloads the private storage bucket,
 * into a new timestamped directory:
 *
 *   <out>/solarops-backup-<UTC timestamp>/
 *     manifest.json            (compatible with scripts/verify-backup.mjs)
 *     tables/<table>.json      (JSON array of rows, one file per table)
 *     storage/<bucket>/<path>  (original object bytes)
 *
 * Credentials come from the environment or a local .env file:
 *   SUPABASE_URL
 *   SUPABASE_SECRET_KEY        (preferred)
 *   SUPABASE_SERVICE_ROLE_KEY  (legacy fallback)
 * Secret values are never printed, logged, or written to the backup.
 * The backup itself DOES contain sensitive platform data (all tenants,
 * token hashes, encrypted integration payloads, customer photos), so
 * directories are created 0700 and files 0600 where the OS allows.
 * Store backups encrypted, access-controlled, and off the production
 * account — see docs/BACKUP-RESTORE-RUNBOOK.md.
 *
 * This is a logical export, not a provider snapshot: it does not include
 * Supabase Auth users/passwords, RLS policies, extensions, or schema DDL
 * (schema lives in supabase/migrations). It complements, and does not
 * replace, Supabase daily backups/PITR.
 *
 * Usage:
 *   node scripts/platform-backup.mjs --out <parent-dir> [options]
 *
 * Options:
 *   --out <dir>            Parent directory; a solarops-backup-<ts>
 *                          subdirectory is created inside it. (Required,
 *                          or pass it as the positional argument.)
 *   --retention-days <n>   After a COMPLETE backup, delete older
 *                          solarops-backup-* directories in <out> whose
 *                          manifest createdAt is more than n days old.
 *                          Never deletes the backup just taken, symlinks,
 *                          or directories without a manifest.json.
 *   --page-size <n>        PostgREST page size (default 1000, max 10000).
 *   --bucket <name>        Storage bucket (default solarops-private).
 *   --no-storage           Skip the storage bucket download.
 *   --tables <a,b,c>       Only export these tables (default: all public
 *                          tables from supabase/migrations).
 *   --env-file <path>      .env file to read (default: ./.env, then the
 *                          repo-root .env next to this script).
 *   --dry-run              Print the plan (tables, target, retention
 *                          candidates). No network, no writes, no deletes.
 *   --fixture              Write a synthetic fixture backup locally.
 *                          No network and no credentials needed; for
 *                          testing verify/restore tooling only.
 *   --json                 Machine-readable result.
 *   --help                 Show this help.
 *
 * Exit codes: 0 = complete backup (or dry-run), 1 = backup incomplete
 * (manifest written with complete:false), 2 = usage/config error.
 *
 * Verify afterwards:
 *   node scripts/verify-backup.mjs --dir <out>/solarops-backup-<ts>
 */
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/**
 * Every public table created by supabase/migrations 001 + 002 + 005
 * (003/004 only add columns/rows). Keep in sync when a migration adds a table;
 * tests/platform_backup.test.ts cross-checks this list against the SQL.
 */
export const PUBLIC_TABLES = [
  // 001_initial_schema.sql
  'companies',
  'users',
  'team_invites',
  'accreditations',
  'equipment_library',
  'price_book_items',
  'customers',
  'jobs',
  'site_surveys',
  'designs',
  'quotes',
  'contracts',
  'dnsps_applications',
  'installs',
  'equipment_items',
  'evidence_photos',
  'stc_claims',
  'state_schemes',
  'handovers',
  'invoices',
  'services',
  'complaints',
  'audit_logs',
  'reference_zone_ratings',
  'reference_deeming',
  'reference_battery_factors',
  'reference_dnsps',
  'reference_state_schemes',
  // 002_gap_closure.sql
  'invoice_payments',
  'invoice_credits',
  'acceptance_links',
  'integration_tokens',
  'data_requests',
  'lead_tasks',
  'communication_logs',
  'schedule_events',
  'inventory_items',
  'inventory_reservations',
  // 005_abn_trial_guard.sql
  'trial_claims',
];

export const DEFAULT_BUCKET = 'solarops-private';
export const BACKUP_DIR_PREFIX = 'solarops-backup-';

export const USAGE = `Usage:
  node scripts/platform-backup.mjs --out <parent-dir> [options]

Options:
  --out <dir>            Parent directory for solarops-backup-<timestamp>/.
  --retention-days <n>   After a complete backup, prune older backups in --out.
  --page-size <n>        PostgREST page size (default 1000, max 10000).
  --bucket <name>        Storage bucket (default ${DEFAULT_BUCKET}).
  --no-storage           Skip storage download.
  --tables <a,b,c>       Export only these tables.
  --env-file <path>      .env file (default ./.env, then repo-root .env).
  --dry-run              Print plan only; no network, writes, or deletes.
  --fixture              Synthetic local fixture backup; no network/credentials.
  --json                 Machine-readable result.
  --help                 Show this help.

Credentials: SUPABASE_URL + SUPABASE_SECRET_KEY (or legacy
SUPABASE_SERVICE_ROLE_KEY) from the environment or .env. Secret values
are never printed. Exit codes: 0 complete, 1 incomplete, 2 usage/config.`;

export function parseArgs(argv) {
  const options = {
    out: null,
    retentionDays: null,
    pageSize: 1000,
    bucket: DEFAULT_BUCKET,
    includeStorage: true,
    tables: null,
    envFile: null,
    dryRun: false,
    fixture: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const takeValue = (flag) => {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`${flag} requires a value`);
      }
      i += 1;
      return value;
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--fixture') options.fixture = true;
    else if (arg === '--no-storage') options.includeStorage = false;
    else if (arg === '--out') options.out = takeValue('--out');
    else if (arg.startsWith('--out=')) options.out = arg.slice('--out='.length);
    else if (arg === '--retention-days') options.retentionDays = Number(takeValue('--retention-days'));
    else if (arg.startsWith('--retention-days=')) options.retentionDays = Number(arg.slice('--retention-days='.length));
    else if (arg === '--page-size') options.pageSize = Number(takeValue('--page-size'));
    else if (arg.startsWith('--page-size=')) options.pageSize = Number(arg.slice('--page-size='.length));
    else if (arg === '--bucket') options.bucket = takeValue('--bucket');
    else if (arg.startsWith('--bucket=')) options.bucket = arg.slice('--bucket='.length);
    else if (arg === '--tables') options.tables = takeValue('--tables').split(',').map((t) => t.trim()).filter(Boolean);
    else if (arg.startsWith('--tables=')) options.tables = arg.slice('--tables='.length).split(',').map((t) => t.trim()).filter(Boolean);
    else if (arg === '--env-file') options.envFile = takeValue('--env-file');
    else if (arg.startsWith('--env-file=')) options.envFile = arg.slice('--env-file='.length);
    else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else if (options.out === null) options.out = arg;
    else throw new Error(`unexpected argument: ${arg}`);
  }
  if (!options.help && !options.out) {
    throw new Error('an output parent directory is required (--out <dir>)');
  }
  if (
    options.retentionDays !== null &&
    (!Number.isFinite(options.retentionDays) || options.retentionDays < 0)
  ) {
    throw new Error('--retention-days must be a non-negative number');
  }
  if (!Number.isInteger(options.pageSize) || options.pageSize < 1 || options.pageSize > 10000) {
    throw new Error('--page-size must be an integer between 1 and 10000');
  }
  if (!/^[A-Za-z0-9._-]+$/.test(options.bucket)) {
    throw new Error('--bucket must be a plain bucket name');
  }
  if (options.tables !== null) {
    if (options.tables.length === 0) throw new Error('--tables must name at least one table');
    for (const table of options.tables) {
      if (!PUBLIC_TABLES.includes(table)) {
        throw new Error(`unknown table: ${table} (not in the migration table list)`);
      }
    }
  }
  return options;
}

/** Parse .env text into a plain object. Values are never logged. */
export function parseEnvText(text) {
  const values = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    values[match[1]] = value;
  }
  return values;
}

/**
 * Resolve Supabase credentials from an env-like object (process.env merged
 * over .env file values by the caller). Returns names only in errors —
 * never secret values.
 */
export function resolveCredentials(env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const secretKey = String(
    env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '',
  ).trim();
  const missing = [];
  if (!url) missing.push('SUPABASE_URL');
  if (!secretKey) missing.push('SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)');
  if (missing.length > 0) {
    throw new Error(`missing required configuration: ${missing.join(', ')}`);
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('SUPABASE_URL is not a valid URL');
  }
  const isLocal = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(isLocal && parsed.protocol === 'http:')) {
    throw new Error('SUPABASE_URL must be https (http only for localhost)');
  }
  return { url, secretKey };
}

function authHeaders(secretKey, extra = {}) {
  return {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    ...extra,
  };
}

async function readErrorDetail(response) {
  try {
    const text = await response.text();
    // PostgREST/Storage errors are JSON with message/hint; keep it short
    // and never echo request headers or credentials.
    const parsed = JSON.parse(text);
    const detail = parsed.message || parsed.error || parsed.hint || '';
    return detail ? `: ${String(detail).slice(0, 200)}` : '';
  } catch {
    return '';
  }
}

/**
 * Fetch all rows of one table via PostgREST Range pagination, ordered by
 * id for a stable page sequence. Throws with the HTTP status on failure.
 */
export async function fetchTableRows({ url, secretKey, table, pageSize, fetchImpl }) {
  const rows = [];
  let total = null;
  for (let offset = 0; ; offset += pageSize) {
    const endpoint = `${url}/rest/v1/${encodeURIComponent(table)}?select=*&order=id.asc`;
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: authHeaders(secretKey, {
        Accept: 'application/json',
        'Range-Unit': 'items',
        Range: `${offset}-${offset + pageSize - 1}`,
        Prefer: 'count=exact',
      }),
    });
    if (!response.ok) {
      throw new Error(
        `table ${table}: PostgREST returned HTTP ${response.status}${await readErrorDetail(response)}`,
      );
    }
    const page = await response.json();
    if (!Array.isArray(page)) {
      throw new Error(`table ${table}: PostgREST response was not a JSON array`);
    }
    const contentRange = response.headers?.get?.('content-range') || '';
    const totalMatch = contentRange.match(/\/(\d+|\*)$/);
    if (totalMatch && totalMatch[1] !== '*') total = Number(totalMatch[1]);
    rows.push(...page);
    if (page.length < pageSize) break;
    if (total !== null && rows.length >= total) break;
  }
  if (total !== null && rows.length !== total) {
    throw new Error(
      `table ${table}: expected ${total} rows from Content-Range but received ${rows.length}`,
    );
  }
  return rows;
}

/**
 * Recursively list a storage bucket via the Storage API.
 * Returns [{ path, size }] for files only (folders have a null id).
 */
export async function listStorageFiles({ url, secretKey, bucket, fetchImpl }) {
  const files = [];
  const walk = async (prefix) => {
    const limit = 1000;
    for (let offset = 0; ; offset += limit) {
      const response = await fetchImpl(
        `${url}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
        {
          method: 'POST',
          headers: authHeaders(secretKey, { 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            prefix,
            limit,
            offset,
            sortBy: { column: 'name', order: 'asc' },
          }),
        },
      );
      if (!response.ok) {
        throw new Error(
          `storage bucket ${bucket}: list returned HTTP ${response.status}${await readErrorDetail(response)}`,
        );
      }
      const entries = await response.json();
      if (!Array.isArray(entries)) {
        throw new Error(`storage bucket ${bucket}: list response was not a JSON array`);
      }
      for (const entry of entries) {
        if (!entry || typeof entry.name !== 'string' || entry.name === '') continue;
        const childPath = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.id === null || entry.id === undefined) {
          await walk(childPath);
        } else {
          files.push({
            path: childPath,
            size:
              entry.metadata && Number.isInteger(entry.metadata.size)
                ? entry.metadata.size
                : null,
          });
        }
      }
      if (entries.length < limit) break;
    }
  };
  await walk('');
  return files;
}

export async function downloadStorageFile({ url, secretKey, bucket, objectPath, fetchImpl }) {
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const response = await fetchImpl(
    `${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encoded}`,
    { method: 'GET', headers: authHeaders(secretKey) },
  );
  if (!response.ok) {
    throw new Error(
      `storage object ${objectPath}: download returned HTTP ${response.status}${await readErrorDetail(response)}`,
    );
  }
  return Buffer.from(await response.arrayBuffer());
}

/** Refuse storage object paths that could escape the backup directory. */
export function safeStorageRelativePath(objectPath) {
  const segments = String(objectPath).split('/');
  if (
    segments.length === 0 ||
    segments.some((s) => s === '' || s === '.' || s === '..' || s.includes('\\') || s.includes('\0'))
  ) {
    return null;
  }
  return segments.join('/');
}

export function backupDirName(now) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  return `${BACKUP_DIR_PREFIX}${stamp}`;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function writePrivateFile(filePath, data) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await writeFile(filePath, data, { mode: 0o600 });
  try {
    await chmod(filePath, 0o600);
  } catch {
    // Filesystems without POSIX modes: best effort only.
  }
}

/**
 * Find retention-prune candidates: solarops-backup-* directories directly
 * inside outDir (never symlinks, never keepDir) with a manifest.json whose
 * createdAt is older than retentionDays. Read-only.
 */
export async function findRetentionCandidates({ outDir, retentionDays, keepDir = null, now = new Date() }) {
  const candidates = [];
  let entries;
  try {
    entries = await readdir(outDir, { withFileTypes: true });
  } catch {
    return candidates;
  }
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  for (const entry of entries) {
    if (!entry.name.startsWith(BACKUP_DIR_PREFIX)) continue;
    const dirPath = path.join(outDir, entry.name);
    if (keepDir && path.resolve(dirPath) === path.resolve(keepDir)) continue;
    const stat = await lstat(dirPath).catch(() => null);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    let createdAtMs = null;
    try {
      const manifest = JSON.parse(await readFile(path.join(dirPath, 'manifest.json'), 'utf8'));
      if (typeof manifest.createdAt === 'string') {
        const parsed = Date.parse(manifest.createdAt);
        if (!Number.isNaN(parsed)) createdAtMs = parsed;
      }
    } catch {
      continue; // No readable manifest: not provably one of ours; keep it.
    }
    if (createdAtMs === null) continue;
    if (createdAtMs < cutoff) {
      candidates.push({ dir: dirPath, createdAt: new Date(createdAtMs).toISOString() });
    }
  }
  return candidates.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Synthetic rows/files for --fixture. Clearly fake; no live data. */
export function fixtureData(tables, bucket) {
  const tableRows = {};
  for (const table of tables) {
    tableRows[table] = [
      { id: `fixture-${table}-1`, fixture: true, note: 'Synthetic fixture row — not live data.' },
    ];
  }
  const storageFiles = [
    {
      path: 'fixture/example-photo.txt',
      data: Buffer.from('Synthetic fixture storage object — not a real customer file.\n'),
    },
  ];
  return { tableRows, storageFiles, bucket };
}

/**
 * Run a platform backup.
 * @param {object} options
 * @param {string} options.out Parent directory for the backup.
 * @param {number|null} [options.retentionDays]
 * @param {number} [options.pageSize]
 * @param {string} [options.bucket]
 * @param {boolean} [options.includeStorage]
 * @param {string[]|null} [options.tables]
 * @param {Record<string,string|undefined>} [options.env]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.fixture]
 * @param {Date} [options.now]
 * @returns {Promise<any>} result object; result.ok false means incomplete
 *          (exit 1), result.dryRun true means nothing was written/fetched.
 */
export async function runPlatformBackup({
  out,
  retentionDays = null,
  pageSize = 1000,
  bucket = DEFAULT_BUCKET,
  includeStorage = true,
  tables = null,
  env = {},
  fetchImpl = globalThis.fetch,
  dryRun = false,
  fixture = false,
  now = new Date(),
} = {}) {
  if (!out) throw new Error('runPlatformBackup requires an out directory');
  const outDir = path.resolve(out);
  const tableList = tables ?? PUBLIC_TABLES;
  const backupName = backupDirName(now);
  const finalDir = path.join(outDir, backupName);

  if (dryRun) {
    const candidates =
      retentionDays === null
        ? []
        : await findRetentionCandidates({ outDir, retentionDays, keepDir: finalDir, now });
    return {
      ok: true,
      dryRun: true,
      fixture,
      outDir,
      backupDir: finalDir,
      tables: tableList,
      bucket: includeStorage ? bucket : null,
      retentionDays,
      retentionCandidates: candidates,
      credentialsConfigured: fixture
        ? null
        : Boolean(
            String(env.SUPABASE_URL || '').trim() &&
              String(env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
          ),
    };
  }

  const credentials = fixture ? null : resolveCredentials(env);
  const errors = [];
  const warnings = [];
  const tableCounts = {};
  const tableFiles = {};
  const manifestFiles = [];
  let storageSummary = includeStorage
    ? { bucket, files: 0, bytes: 0, errors: [] }
    : { bucket: null, files: 0, bytes: 0, errors: [], skipped: true };

  await mkdir(outDir, { recursive: true, mode: 0o700 });
  const existing = await lstat(finalDir).catch(() => null);
  if (existing) {
    throw new Error(`backup directory already exists: ${finalDir} (wait a second and retry)`);
  }
  const tmpDir = path.join(outDir, `.${backupName}.tmp-${process.pid}`);
  await rm(tmpDir, { recursive: true, force: true });
  await mkdir(tmpDir, { recursive: true, mode: 0o700 });

  try {
    const fixturePayload = fixture ? fixtureData(tableList, bucket) : null;

    for (const table of tableList) {
      try {
        const rows = fixture
          ? fixturePayload.tableRows[table]
          : await fetchTableRows({
              ...credentials,
              table,
              pageSize,
              fetchImpl,
            });
        const relative = `tables/${table}.json`;
        const data = Buffer.from(`${JSON.stringify(rows, null, 2)}\n`);
        await writePrivateFile(path.join(tmpDir, relative), data);
        tableCounts[table] = rows.length;
        tableFiles[table] = relative;
        manifestFiles.push({ path: relative, sha256: sha256(data), size: data.length });
      } catch (error) {
        errors.push(error.message);
        tableCounts[table] = null;
      }
    }

    if (includeStorage) {
      try {
        const objects = fixture
          ? fixturePayload.storageFiles.map((f) => ({ path: f.path, size: f.data.length, data: f.data }))
          : await listStorageFiles({ ...credentials, bucket, fetchImpl });
        for (const object of objects) {
          const safeRelative = safeStorageRelativePath(object.path);
          if (safeRelative === null) {
            storageSummary.errors.push(`skipped unsafe storage path: ${object.path}`);
            continue;
          }
          try {
            const data = fixture
              ? object.data
              : await downloadStorageFile({
                  ...credentials,
                  bucket,
                  objectPath: object.path,
                  fetchImpl,
                });
            const relative = `storage/${bucket}/${safeRelative}`;
            await writePrivateFile(path.join(tmpDir, relative), data);
            manifestFiles.push({ path: relative, sha256: sha256(data), size: data.length });
            storageSummary.files += 1;
            storageSummary.bytes += data.length;
            if (object.size !== null && object.size !== undefined && object.size !== data.length) {
              storageSummary.errors.push(
                `storage object ${object.path}: listed size ${object.size} but downloaded ${data.length} bytes`,
              );
            }
          } catch (error) {
            storageSummary.errors.push(error.message);
          }
        }
      } catch (error) {
        storageSummary.errors.push(error.message);
      }
      if (storageSummary.errors.length > 0) {
        errors.push(...storageSummary.errors);
      }
    } else {
      warnings.push('storage download skipped (--no-storage); backup has no uploaded files');
    }

    if (manifestFiles.length === 0) {
      // verify-backup requires a non-empty files list; an empty backup is
      // a failure, so record it explicitly instead of a hollow manifest.
      const relative = 'tables/.empty';
      const data = Buffer.from('No files were exported. See manifest errors.\n');
      await writePrivateFile(path.join(tmpDir, relative), data);
      manifestFiles.push({ path: relative, sha256: sha256(data), size: data.length });
    }

    manifestFiles.sort((a, b) => a.path.localeCompare(b.path));
    const complete = errors.length === 0;
    const manifest = {
      version: 1,
      format: 'solarops-platform-backup',
      createdAt: now.toISOString(),
      source: fixture
        ? 'SolarOps AU platform-backup FIXTURE (synthetic data, not a live backup)'
        : 'SolarOps AU platform-backup (PostgREST table export + storage download)',
      complete,
      tables: Object.fromEntries(
        tableList.map((table) => [
          table,
          { rows: tableCounts[table], file: tableFiles[table] ?? null },
        ]),
      ),
      tableCounts,
      storage: storageSummary,
      counts: {
        tables: tableList.length,
        tablesExported: Object.values(tableFiles).length,
        rows: Object.values(tableCounts).reduce((sum, n) => sum + (n ?? 0), 0),
        storageFiles: storageSummary.files,
        files: manifestFiles.length,
        bytes: manifestFiles.reduce((sum, f) => sum + f.size, 0),
      },
      warnings,
      errors,
      files: manifestFiles,
    };
    await writePrivateFile(
      path.join(tmpDir, 'manifest.json'),
      Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`),
    );
    await rename(tmpDir, finalDir);

    let pruned = [];
    if (complete && retentionDays !== null) {
      const candidates = await findRetentionCandidates({
        outDir,
        retentionDays,
        keepDir: finalDir,
        now,
      });
      for (const candidate of candidates) {
        await rm(candidate.dir, { recursive: true, force: false });
        pruned.push(candidate);
      }
    } else if (!complete && retentionDays !== null) {
      warnings.push('retention prune skipped because the backup is incomplete');
    }

    return {
      ok: complete,
      dryRun: false,
      fixture,
      backupDir: finalDir,
      manifestPath: path.join(finalDir, 'manifest.json'),
      createdAt: manifest.createdAt,
      counts: manifest.counts,
      tableCounts,
      storage: storageSummary,
      warnings,
      errors,
      pruned,
    };
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function loadEnv({ envFile, processEnv }) {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = envFile
    ? [path.resolve(envFile)]
    : [path.resolve('.env'), path.join(scriptDir, '..', '.env')];
  let fileValues = {};
  for (const candidate of candidates) {
    try {
      fileValues = parseEnvText(await readFile(candidate, 'utf8'));
      break;
    } catch {
      if (envFile) throw new Error(`env file not readable: ${candidate}`);
    }
  }
  // Real environment wins over the file, matching dotenv conventions.
  return { ...fileValues, ...processEnv };
}

function formatResult(result) {
  if (result.dryRun) {
    const lines = [
      'DRY RUN — no network, no writes, no deletes.',
      `Would create: ${result.backupDir}`,
      `Tables (${result.tables.length}): ${result.tables.join(', ')}`,
      result.bucket
        ? `Storage bucket: ${result.bucket}`
        : 'Storage: skipped (--no-storage)',
    ];
    if (!result.fixture) {
      lines.push(
        result.credentialsConfigured
          ? 'Credentials: SUPABASE_URL and secret key are configured (values not shown).'
          : 'Credentials: NOT configured — set SUPABASE_URL and SUPABASE_SECRET_KEY.',
      );
    }
    if (result.retentionDays !== null) {
      lines.push(
        `Retention: ${result.retentionDays} days; ${result.retentionCandidates.length} older backup(s) would be pruned after a complete backup:`,
      );
      for (const candidate of result.retentionCandidates) {
        lines.push(`  would prune ${candidate.dir} (created ${candidate.createdAt})`);
      }
    }
    return lines.join('\n');
  }
  const lines = [
    `Backup directory: ${result.backupDir}`,
    `Created at: ${result.createdAt}`,
    `Tables exported: ${result.counts.tablesExported}/${result.counts.tables} (${result.counts.rows} rows)`,
    `Storage files: ${result.storage.files} (${result.storage.bytes} bytes)`,
    `Total files: ${result.counts.files} (${result.counts.bytes} bytes)`,
  ];
  for (const pruned of result.pruned) lines.push(`Pruned old backup: ${pruned.dir}`);
  for (const warning of result.warnings) lines.push(`Warning: ${warning}`);
  for (const error of result.errors) lines.push(`Error: ${error}`);
  lines.push(
    result.ok
      ? `RESULT: PASS — complete backup. Verify with: node scripts/verify-backup.mjs --dir ${result.backupDir}`
      : 'RESULT: FAIL — backup is INCOMPLETE (manifest complete:false). Do not prune or rely on it.',
  );
  return lines.join('\n');
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`Error: ${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const env = options.fixture
      ? {}
      : await loadEnv({ envFile: options.envFile, processEnv: process.env });
    const result = await runPlatformBackup({ ...options, env });
    console.log(options.json ? JSON.stringify(result, null, 2) : formatResult(result));
    return result.ok ? 0 : 1;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    return 2;
  }
}

const invokedAsScript =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`Error: ${error.message}`);
      process.exitCode = 2;
    },
  );
}

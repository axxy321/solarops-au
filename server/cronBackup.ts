import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import { ensurePrivateStorageBucket, getAdminClient, PRIVATE_BUCKET } from './supabase.ts';

/**
 * Every public table created by supabase/migrations 001 + 002 + 005
 * (003/004 only add columns/rows). This mirrors PUBLIC_TABLES in
 * scripts/platform-backup.mjs; tests/cron_backup.test.ts cross-checks
 * both lists against the migration SQL so they cannot silently drift.
 */
export const PUBLIC_BACKUP_TABLES = [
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
] as const;

export const BACKUP_RETENTION_DAYS = 30;
const DEFAULT_PAGE_SIZE = 1000;
const STORAGE_LIST_LIMIT = 1000;
const STORAGE_REMOVE_BATCH = 100;

interface TableQueryResult {
  data: unknown[] | null;
  error: unknown;
  count: number | null;
}

interface StorageEntry {
  name: string;
  id: string | null;
}

interface StorageResult<T> {
  data: T | null;
  error: unknown;
}

/** Minimal structural slice of the Supabase admin client used here. */
export interface CronBackupClient {
  from(table: string): {
    select(
      columns: string,
      options: { count: 'exact' },
    ): {
      order(
        column: string,
        options: { ascending: boolean },
      ): {
        range(from: number, to: number): Promise<TableQueryResult>;
      };
    };
  };
  storage: {
    from(bucket: string): {
      upload(
        path: string,
        body: Buffer,
        options: { contentType: string; upsert: boolean },
      ): Promise<StorageResult<unknown>>;
      list(
        prefix: string,
        options: {
          limit: number;
          offset: number;
          sortBy: { column: string; order: string };
        },
      ): Promise<StorageResult<StorageEntry[]>>;
      remove(paths: string[]): Promise<StorageResult<unknown>>;
    };
  };
}

export interface CronBackupSummary {
  ok: boolean;
  complete: boolean;
  backupPath: string;
  createdAt: string;
  tablesExported: number;
  tablesTotal: number;
  rows: number;
  files: number;
  bytes: number;
  tableCounts: Record<string, number | null>;
  pruned: string[];
  warnings: string[];
  errors: string[];
}

/**
 * Constant-time Bearer check. Fails closed: an unset/blank CRON_SECRET
 * authorizes nobody, including a request that sends an empty token.
 */
export function isAuthorizedCronRequest(
  authorizationHeader: string | undefined,
  cronSecret: string | undefined,
): boolean {
  const secret = (cronSecret || '').trim();
  if (!secret) return false;
  const header = authorizationHeader || '';
  if (!header.startsWith('Bearer ')) return false;
  const presented = Buffer.from(header.slice('Bearer '.length).trim());
  const expected = Buffer.from(secret);
  if (presented.length !== expected.length) return false;
  return timingSafeEqual(presented, expected);
}

export function backupTimestamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function parseBackupTimestamp(name: string): number | null {
  const match = name.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const parsed = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  // Reject impossible dates Date.UTC would silently roll over.
  return backupTimestamp(new Date(parsed)) === name ? parsed : null;
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

async function fetchAllRows(
  client: CronBackupClient,
  table: string,
  pageSize: number,
): Promise<unknown[]> {
  const rows: unknown[] = [];
  let total: number | null = null;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error, count } = await client
      .from(table)
      .select('*', { count: 'exact' })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error || !Array.isArray(data)) {
      throw new Error(`table ${table}: export failed`);
    }
    if (typeof count === 'number') total = count;
    rows.push(...data);
    if (data.length < pageSize) break;
    if (total !== null && rows.length >= total) break;
  }
  if (total !== null && rows.length !== total) {
    throw new Error(`table ${table}: row count mismatch during export`);
  }
  return rows;
}

async function listAllEntries(
  client: CronBackupClient,
  bucket: string,
  prefix: string,
): Promise<StorageEntry[]> {
  const entries: StorageEntry[] = [];
  for (let offset = 0; ; offset += STORAGE_LIST_LIMIT) {
    const { data, error } = await client.storage.from(bucket).list(prefix, {
      limit: STORAGE_LIST_LIMIT,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error || !Array.isArray(data)) {
      throw new Error(`storage list failed for ${prefix || '(root)'}`);
    }
    entries.push(...data);
    if (data.length < STORAGE_LIST_LIMIT) break;
  }
  return entries;
}

async function listObjectPaths(
  client: CronBackupClient,
  bucket: string,
  prefix: string,
): Promise<string[]> {
  const paths: string[] = [];
  for (const entry of await listAllEntries(client, bucket, prefix)) {
    if (!entry || typeof entry.name !== 'string' || entry.name === '') continue;
    const child = `${prefix}/${entry.name}`;
    if (entry.id === null || entry.id === undefined) {
      paths.push(...(await listObjectPaths(client, bucket, child)));
    } else {
      paths.push(child);
    }
  }
  return paths;
}

/**
 * Delete backups/<timestamp>/ folders older than the retention window.
 * Only strict timestamp folder names are eligible; anything else under
 * backups/ is left untouched. Never prunes the backup just taken.
 */
async function pruneOldBackups({
  client,
  bucket,
  currentTimestamp,
  retentionDays,
  now,
}: {
  client: CronBackupClient;
  bucket: string;
  currentTimestamp: string;
  retentionDays: number;
  now: Date;
}): Promise<{ pruned: string[]; warnings: string[] }> {
  const pruned: string[] = [];
  const warnings: string[] = [];
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  let folders: StorageEntry[];
  try {
    folders = await listAllEntries(client, bucket, 'backups');
  } catch {
    return { pruned, warnings: ['retention prune skipped: could not list existing backups'] };
  }
  for (const folder of folders) {
    if (!folder || folder.id !== null && folder.id !== undefined) continue;
    if (folder.name === currentTimestamp) continue;
    const createdAtMs = parseBackupTimestamp(folder.name);
    if (createdAtMs === null || createdAtMs >= cutoff) continue;
    try {
      const paths = await listObjectPaths(client, bucket, `backups/${folder.name}`);
      for (let i = 0; i < paths.length; i += STORAGE_REMOVE_BATCH) {
        const { error } = await client.storage
          .from(bucket)
          .remove(paths.slice(i, i + STORAGE_REMOVE_BATCH));
        if (error) throw new Error('remove failed');
      }
      pruned.push(folder.name);
    } catch {
      warnings.push(`retention prune failed for backups/${folder.name}`);
    }
  }
  return { pruned, warnings };
}

/**
 * Export every public table to backups/<timestamp>/tables/<table>.json in
 * the private bucket, then upload manifest.json last (counts + SHA-256 per
 * file, verify-backup compatible shape). The returned summary contains
 * counts and paths only — never row data or secrets.
 *
 * Logical export only: no Auth users, RLS, DDL, or storage objects. It
 * complements provider backups/PITR; it does not replace them.
 */
export async function runCronBackup({
  client,
  now = new Date(),
  tables = PUBLIC_BACKUP_TABLES,
  pageSize = DEFAULT_PAGE_SIZE,
  bucket = PRIVATE_BUCKET,
  retentionDays = BACKUP_RETENTION_DAYS,
}: {
  client: CronBackupClient;
  now?: Date;
  tables?: readonly string[];
  pageSize?: number;
  bucket?: string;
  retentionDays?: number;
}): Promise<CronBackupSummary> {
  const timestamp = backupTimestamp(now);
  const backupPath = `backups/${timestamp}`;
  const errors: string[] = [];
  const warnings: string[] = [];
  const tableCounts: Record<string, number | null> = {};
  const tableFiles: Record<string, string | null> = {};
  const manifestFiles: Array<{ path: string; sha256: string; size: number }> = [];

  for (const table of tables) {
    try {
      const rows = await fetchAllRows(client, table, pageSize);
      const relative = `tables/${table}.json`;
      const data = Buffer.from(`${JSON.stringify(rows, null, 2)}\n`);
      const { error } = await client.storage.from(bucket).upload(`${backupPath}/${relative}`, data, {
        contentType: 'application/json',
        upsert: false,
      });
      if (error) throw new Error(`table ${table}: upload failed`);
      tableCounts[table] = rows.length;
      tableFiles[table] = relative;
      manifestFiles.push({ path: relative, sha256: sha256(data), size: data.length });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : `table ${table}: export failed`);
      tableCounts[table] = null;
      tableFiles[table] = null;
    }
  }

  manifestFiles.sort((a, b) => a.path.localeCompare(b.path));
  const complete = errors.length === 0;
  const counts = {
    tables: tables.length,
    tablesExported: manifestFiles.length,
    rows: Object.values(tableCounts).reduce<number>((sum, n) => sum + (n ?? 0), 0),
    files: manifestFiles.length,
    bytes: manifestFiles.reduce((sum, file) => sum + file.size, 0),
  };
  const manifest = {
    version: 1,
    format: 'solarops-platform-backup',
    createdAt: now.toISOString(),
    source: 'SolarOps AU server cron backup (table export to private storage)',
    complete,
    tables: Object.fromEntries(
      tables.map((table) => [table, { rows: tableCounts[table], file: tableFiles[table] }]),
    ),
    tableCounts,
    counts,
    warnings,
    errors,
    files: manifestFiles,
  };

  // Manifest goes up last: its presence marks the backup folder as a
  // finished attempt, and complete:false marks it unusable for restore.
  const { error: manifestError } = await client.storage
    .from(bucket)
    .upload(`${backupPath}/manifest.json`, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`), {
      contentType: 'application/json',
      upsert: false,
    });
  if (manifestError) {
    errors.push('manifest upload failed');
  }

  let pruned: string[] = [];
  if (complete && !manifestError) {
    const pruneResult = await pruneOldBackups({
      client,
      bucket,
      currentTimestamp: timestamp,
      retentionDays,
      now,
    });
    pruned = pruneResult.pruned;
    warnings.push(...pruneResult.warnings);
  } else if (!complete) {
    warnings.push('retention prune skipped because the backup is incomplete');
  }

  return {
    ok: complete && !manifestError,
    complete,
    backupPath,
    createdAt: manifest.createdAt,
    tablesExported: counts.tablesExported,
    tablesTotal: counts.tables,
    rows: counts.rows,
    files: counts.files,
    bytes: counts.bytes,
    tableCounts,
    pruned,
    warnings,
    errors,
  };
}

export function createCronBackupHandler({
  getClient = () => getAdminClient() as unknown as CronBackupClient,
  env = process.env,
  now = () => new Date(),
  ensureBucket = ensurePrivateStorageBucket,
}: {
  getClient?: () => CronBackupClient;
  env?: Record<string, string | undefined>;
  now?: () => Date;
  ensureBucket?: () => Promise<void>;
} = {}) {
  return async (req: Request, res: Response) => {
    const cronSecret = (env.CRON_SECRET || '').trim();
    if (!cronSecret) {
      // Fail closed and say so: a cron endpoint that runs unauthenticated
      // because a secret was never set would export every tenant's data.
      return res.status(503).json({
        ok: false,
        code: 'CRON_NOT_CONFIGURED',
        error: 'Daily backup is not configured. Set CRON_SECRET on the server.',
      });
    }
    if (!isAuthorizedCronRequest(req.headers.authorization, cronSecret)) {
      return res.status(401).json({ ok: false, code: 'UNAUTHORIZED', error: 'Unauthorized.' });
    }
    try {
      await ensureBucket();
      const summary = await runCronBackup({ client: getClient(), now: now() });
      return res.status(summary.ok ? 200 : 500).json(summary);
    } catch {
      // No internals, row data, or secret material in the response.
      return res.status(500).json({
        ok: false,
        code: 'BACKUP_FAILED',
        error: 'Daily backup failed. Check server logs and Supabase configuration.',
      });
    }
  };
}

/** GET for Vercel Cron / external schedulers, POST for manual triggers. */
export function registerCronBackupRoute(router: Router): void {
  const handler = createCronBackupHandler();
  router.get('/cron/backup', handler);
  router.post('/cron/backup', handler);
}

import { mkdtemp, readFile, readdir, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// Plain-JS CLI modules with exported logic for testing. No live DB is
// contacted: network paths use an injected fake fetch, and the fixture
// mode is fully local synthetic data.
import {
  PUBLIC_TABLES,
  findRetentionCandidates,
  parseArgs,
  parseEnvText,
  resolveCredentials,
  runPlatformBackup,
  safeStorageRelativePath,
} from '../scripts/platform-backup.mjs';
import { verifyBackup } from '../scripts/verify-backup.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tempDirs: string[] = [];

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), 'solarops-platform-backup-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('platform-backup table list', () => {
  it('matches every public table created by the migrations', async () => {
    const sql = (
      await Promise.all(
        ['001_initial_schema.sql', '002_gap_closure.sql', '003_xero_account_codes.sql', '004_stc_accuracy.sql', '005_abn_trial_guard.sql'].map(
          (file) => readFile(path.join(root, 'supabase/migrations', file), 'utf8'),
        ),
      )
    ).join('\n');
    const created = [...sql.matchAll(/create table if not exists public\.([a-z_]+)/gi)].map(
      (match) => match[1],
    );
    expect(new Set(created).size).toBe(created.length);
    expect([...PUBLIC_TABLES].sort()).toEqual([...created].sort());
  });
});

describe('platform-backup args and credentials', () => {
  it('parses options and rejects unknown tables/options', () => {
    const options = parseArgs(['--out', '/tmp/backups', '--retention-days', '30', '--no-storage']);
    expect(options.out).toBe('/tmp/backups');
    expect(options.retentionDays).toBe(30);
    expect(options.includeStorage).toBe(false);
    expect(() => parseArgs(['--out', '/tmp/x', '--tables', 'not_a_table'])).toThrow(/unknown table/);
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown option/);
    expect(() => parseArgs([])).toThrow(/output parent directory/);
  });

  it('parses .env text and resolves credentials without exposing values', () => {
    const env = parseEnvText(
      '# comment\nSUPABASE_URL=https://example.supabase.co/\nexport SUPABASE_SECRET_KEY="sekret-value"\n',
    );
    const credentials = resolveCredentials(env);
    expect(credentials.url).toBe('https://example.supabase.co');
    expect(credentials.secretKey).toBe('sekret-value');
    // Legacy service-role name still works as a fallback.
    expect(
      resolveCredentials({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'legacy',
      }).secretKey,
    ).toBe('legacy');
    expect(() => resolveCredentials({})).toThrow(/SUPABASE_URL/);
    expect(() => resolveCredentials({ SUPABASE_URL: 'http://example.com', SUPABASE_SECRET_KEY: 'x' })).toThrow(
      /must be https/,
    );
  });

  it('refuses unsafe storage paths', () => {
    expect(safeStorageRelativePath('company/job/photo.jpg')).toBe('company/job/photo.jpg');
    expect(safeStorageRelativePath('../escape.jpg')).toBeNull();
    expect(safeStorageRelativePath('a//b.jpg')).toBeNull();
    expect(safeStorageRelativePath('a\\b.jpg')).toBeNull();
  });
});

describe('platform-backup fixture mode (no network, no live data)', () => {
  it('writes a manifest that verify-backup accepts, with counts and hashes', async () => {
    const out = await tempDir();
    const result = await runPlatformBackup({
      out,
      fixture: true,
      now: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(result.ok).toBe(true);
    expect(result.backupDir).toContain('solarops-backup-20261206T000000Z');
    expect(result.counts.tables).toBe(PUBLIC_TABLES.length);
    expect(result.counts.tablesExported).toBe(PUBLIC_TABLES.length);
    expect(result.counts.rows).toBe(PUBLIC_TABLES.length);
    expect(result.storage.files).toBe(1);

    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
    expect(manifest.version).toBe(1);
    expect(manifest.createdAt).toBe('2026-12-06T00:00:00.000Z');
    expect(manifest.complete).toBe(true);
    expect(manifest.source).toContain('FIXTURE');
    expect(manifest.tableCounts.jobs).toBe(1);
    for (const file of manifest.files) {
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size).toBeGreaterThan(0);
    }

    const verified = await verifyBackup({ dir: result.backupDir });
    expect(verified.ok).toBe(true);
    expect(verified.checked).toBe(manifest.files.length);
  });

  it('dry-run writes nothing and reports the plan', async () => {
    const out = await tempDir();
    const result = await runPlatformBackup({
      out,
      dryRun: true,
      env: {},
      now: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(result.dryRun).toBe(true);
    expect(result.tables).toEqual(PUBLIC_TABLES);
    expect(result.credentialsConfigured).toBe(false);
    expect(await readdir(out)).toEqual([]);
  });
});

describe('platform-backup PostgREST + storage export (fake fetch)', () => {
  function fakeFetch({ failTable = null }: { failTable?: string | null } = {}) {
    const calls: Array<{ url: string; init: any }> = [];
    const fetchImpl = async (url: string, init: any = {}) => {
      calls.push({ url, init });
      const headers = new Headers();
      if (url.includes('/rest/v1/')) {
        const table = decodeURIComponent(url.split('/rest/v1/')[1].split('?')[0]);
        if (table === failTable) {
          return new Response(JSON.stringify({ message: 'boom' }), { status: 500, headers });
        }
        // jobs has 3 rows to prove pagination with pageSize 2.
        const all =
          table === 'jobs'
            ? [{ id: '1' }, { id: '2' }, { id: '3' }]
            : [{ id: `${table}-1` }];
        const range = init.headers.Range as string;
        const [start, end] = range.split('-').map(Number);
        headers.set('content-range', `${start}-${Math.min(end, all.length - 1)}/${all.length}`);
        return new Response(JSON.stringify(all.slice(start, end + 1)), { status: 200, headers });
      }
      if (url.includes('/storage/v1/object/list/')) {
        const body = JSON.parse(init.body);
        const entries =
          body.prefix === ''
            ? [
                { name: 'company-1', id: null, metadata: null },
                { name: 'root.txt', id: 'obj-root', metadata: { size: 4 } },
              ]
            : [{ name: 'photo.jpg', id: 'obj-photo', metadata: { size: 5 } }];
        return new Response(JSON.stringify(entries), { status: 200, headers });
      }
      if (url.includes('/storage/v1/object/')) {
        const bytes = url.endsWith('root.txt') ? 'root' : 'photo';
        return new Response(bytes, { status: 200, headers });
      }
      return new Response('not found', { status: 404, headers });
    };
    return { fetchImpl: fetchImpl as typeof fetch, calls };
  }

  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-secret-never-printed',
  };

  it('paginates tables, recurses storage, and never writes the secret', async () => {
    const out = await tempDir();
    const { fetchImpl, calls } = fakeFetch();
    const result = await runPlatformBackup({
      out,
      env,
      fetchImpl,
      pageSize: 2,
      tables: ['jobs', 'customers'],
      now: new Date('2026-12-06T01:00:00.000Z'),
    });
    expect(result.ok).toBe(true);
    expect(result.tableCounts).toEqual({ jobs: 3, customers: 1 });
    expect(result.storage.files).toBe(2);

    const jobs = JSON.parse(
      await readFile(path.join(result.backupDir, 'tables/jobs.json'), 'utf8'),
    );
    expect(jobs).toHaveLength(3);
    const photo = await readFile(
      path.join(result.backupDir, 'storage/solarops-private/company-1/photo.jpg'),
      'utf8',
    );
    expect(photo).toBe('photo');

    // Auth header is sent to the API but the secret appears in no file.
    expect(calls[0].init.headers.Authorization).toBe('Bearer test-secret-never-printed');
    const manifestText = await readFile(result.manifestPath, 'utf8');
    expect(manifestText).not.toContain('test-secret-never-printed');

    const verified = await verifyBackup({ dir: result.backupDir });
    expect(verified.ok).toBe(true);
  });

  it('marks the backup incomplete and skips retention prune when a table fails', async () => {
    const out = await tempDir();
    // An old backup that must survive because the new one is incomplete.
    const oldDir = path.join(out, 'solarops-backup-20260101T000000Z');
    await mkdir(oldDir, { recursive: true });
    await writeFile(
      path.join(oldDir, 'manifest.json'),
      JSON.stringify({ version: 1, createdAt: '2026-01-01T00:00:00.000Z', files: [] }),
    );

    const { fetchImpl } = fakeFetch({ failTable: 'customers' });
    const result = await runPlatformBackup({
      out,
      env,
      fetchImpl,
      tables: ['jobs', 'customers'],
      includeStorage: false,
      retentionDays: 30,
      now: new Date('2026-12-06T02:00:00.000Z'),
    });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('customers');
    expect(result.pruned).toEqual([]);
    expect((await stat(oldDir)).isDirectory()).toBe(true);

    const manifest = JSON.parse(await readFile(result.manifestPath, 'utf8'));
    expect(manifest.complete).toBe(false);
    expect(manifest.tableCounts.customers).toBeNull();
    // Files that did export still verify against the manifest.
    expect((await verifyBackup({ dir: result.backupDir })).ok).toBe(true);
  });
});

describe('platform-backup retention pruning', () => {
  it('only prunes old solarops-backup dirs with a manifest, after a complete backup', async () => {
    const out = await tempDir();
    const makeBackup = async (name: string, createdAt: string | null) => {
      const dir = path.join(out, name);
      await mkdir(dir, { recursive: true });
      if (createdAt) {
        await writeFile(
          path.join(dir, 'manifest.json'),
          JSON.stringify({ version: 1, createdAt, files: [] }),
        );
      }
      return dir;
    };
    const old = await makeBackup('solarops-backup-20260101T000000Z', '2026-01-01T00:00:00.000Z');
    const recent = await makeBackup('solarops-backup-20261201T000000Z', '2026-12-01T00:00:00.000Z');
    const noManifest = await makeBackup('solarops-backup-20250101T000000Z', null);
    const unrelated = await makeBackup('someone-elses-dir', '2025-01-01T00:00:00.000Z');

    const candidates = await findRetentionCandidates({
      outDir: out,
      retentionDays: 30,
      now: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(candidates.map((c: any) => c.dir)).toEqual([old]);

    const result = await runPlatformBackup({
      out,
      fixture: true,
      tables: ['jobs'],
      includeStorage: false,
      retentionDays: 30,
      now: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(result.ok).toBe(true);
    expect(result.pruned.map((p: any) => p.dir)).toEqual([old]);
    await expect(stat(old)).rejects.toThrow();
    for (const kept of [recent, noManifest, unrelated, result.backupDir]) {
      expect((await stat(kept)).isDirectory()).toBe(true);
    }
  });
});

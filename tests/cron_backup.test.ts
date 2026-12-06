import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PUBLIC_BACKUP_TABLES,
  createCronBackupHandler,
  isAuthorizedCronRequest,
  runCronBackup,
  type CronBackupClient,
} from '../server/cronBackup.ts';
import { PUBLIC_TABLES } from '../scripts/platform-backup.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

describe('cron backup table list', () => {
  it('matches the migrations and the platform-backup script list', async () => {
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
    expect([...PUBLIC_BACKUP_TABLES].sort()).toEqual([...created].sort());
    expect([...PUBLIC_BACKUP_TABLES].sort()).toEqual([...PUBLIC_TABLES].sort());
  });

  it('is wired into the API router for GET and POST', async () => {
    const routes = await readFile(path.join(root, 'server/routes.ts'), 'utf8');
    const cronBackup = await readFile(path.join(root, 'server/cronBackup.ts'), 'utf8');
    expect(routes).toContain('registerCronBackupRoute(router)');
    expect(cronBackup).toContain("router.get('/cron/backup', handler)");
    expect(cronBackup).toContain("router.post('/cron/backup', handler)");
  });
});

describe('cron backup authorization', () => {
  it('fails closed when CRON_SECRET is unset or blank', () => {
    expect(isAuthorizedCronRequest('Bearer anything', undefined)).toBe(false);
    expect(isAuthorizedCronRequest('Bearer ', '')).toBe(false);
    expect(isAuthorizedCronRequest(undefined, undefined)).toBe(false);
  });

  it('accepts only the exact Bearer secret', () => {
    expect(isAuthorizedCronRequest('Bearer s3cret-value', 's3cret-value')).toBe(true);
    expect(isAuthorizedCronRequest('Bearer s3cret-valuf', 's3cret-value')).toBe(false);
    expect(isAuthorizedCronRequest('Bearer short', 's3cret-value')).toBe(false);
    expect(isAuthorizedCronRequest('s3cret-value', 's3cret-value')).toBe(false);
    expect(isAuthorizedCronRequest(undefined, 's3cret-value')).toBe(false);
  });
});

interface FakeOptions {
  failTable?: string;
  failUploadPath?: string;
  existingBackups?: Record<string, string[]>;
}

function fakeClient({ failTable, failUploadPath, existingBackups = {} }: FakeOptions = {}) {
  const uploads = new Map<string, Buffer>();
  const removed: string[] = [];
  const tableData: Record<string, unknown[]> = {
    jobs: [{ id: '1', secret_note: 'row-data-must-not-leak' }, { id: '2' }, { id: '3' }],
    customers: [{ id: 'c1' }],
  };

  const client: CronBackupClient = {
    from(table: string) {
      return {
        select() {
          return {
            order() {
              return {
                async range(from: number, to: number) {
                  if (table === failTable) {
                    return { data: null, error: { message: 'boom' }, count: null };
                  }
                  const all = tableData[table] ?? [];
                  return { data: all.slice(from, to + 1), error: null, count: all.length };
                },
              };
            },
          };
        },
      };
    },
    storage: {
      from() {
        return {
          async upload(uploadPath: string, body: Buffer) {
            if (uploadPath === failUploadPath) {
              return { data: null, error: { message: 'upload boom' } };
            }
            uploads.set(uploadPath, Buffer.from(body));
            return { data: { path: uploadPath }, error: null };
          },
          async list(prefix: string) {
            if (prefix === 'backups') {
              return {
                data: Object.keys(existingBackups).map((name) => ({ name, id: null })),
                error: null,
              };
            }
            const folder = prefix.replace(/^backups\//, '');
            const files = existingBackups[folder] ?? [];
            return {
              data: files.map((name) => ({ name, id: `obj-${folder}-${name}` })),
              error: null,
            };
          },
          async remove(paths: string[]) {
            removed.push(...paths);
            return { data: paths, error: null };
          },
        };
      },
    },
  };
  return { client, uploads, removed };
}

describe('runCronBackup', () => {
  it('paginates tables, uploads manifest last with counts and sha256, prunes >30d', async () => {
    const { client, uploads, removed } = fakeClient({
      existingBackups: {
        '20260101T000000Z': ['manifest.json', 'tables/jobs.json'],
        '20261201T000000Z': ['manifest.json'],
        'not-a-backup': ['manifest.json'],
      },
    });
    const summary = await runCronBackup({
      client,
      tables: ['jobs', 'customers'],
      pageSize: 2,
      now: new Date('2026-12-06T00:00:00.000Z'),
    });

    expect(summary.ok).toBe(true);
    expect(summary.backupPath).toBe('backups/20261206T000000Z');
    expect(summary.tableCounts).toEqual({ jobs: 3, customers: 1 });
    expect(summary.rows).toBe(4);
    expect([...uploads.keys()]).toEqual([
      'backups/20261206T000000Z/tables/jobs.json',
      'backups/20261206T000000Z/tables/customers.json',
      'backups/20261206T000000Z/manifest.json',
    ]);

    const manifest = JSON.parse(
      uploads.get('backups/20261206T000000Z/manifest.json')!.toString('utf8'),
    );
    expect(manifest.complete).toBe(true);
    expect(manifest.createdAt).toBe('2026-12-06T00:00:00.000Z');
    for (const file of manifest.files) {
      const body = uploads.get(`backups/20261206T000000Z/${file.path}`)!;
      expect(file.size).toBe(body.length);
      expect(file.sha256).toBe(createHash('sha256').update(body).digest('hex'));
    }

    // Only the >30-day timestamp folder is pruned; recent and
    // non-timestamp folders survive, and the new backup is never pruned.
    expect(summary.pruned).toEqual(['20260101T000000Z']);
    expect(removed.sort()).toEqual([
      'backups/20260101T000000Z/manifest.json',
      'backups/20260101T000000Z/tables/jobs.json',
    ]);

    // Summary carries counts/paths only — no row data.
    expect(JSON.stringify(summary)).not.toContain('row-data-must-not-leak');
  });

  it('marks incomplete, returns not-ok, and skips pruning when a table fails', async () => {
    const { client, uploads, removed } = fakeClient({
      failTable: 'customers',
      existingBackups: { '20260101T000000Z': ['manifest.json'] },
    });
    const summary = await runCronBackup({
      client,
      tables: ['jobs', 'customers'],
      now: new Date('2026-12-06T00:00:00.000Z'),
    });
    expect(summary.ok).toBe(false);
    expect(summary.complete).toBe(false);
    expect(summary.tableCounts.customers).toBeNull();
    expect(summary.pruned).toEqual([]);
    expect(removed).toEqual([]);
    const manifest = JSON.parse(
      uploads.get('backups/20261206T000000Z/manifest.json')!.toString('utf8'),
    );
    expect(manifest.complete).toBe(false);
    expect(manifest.errors.join(' ')).toContain('customers');
  });
});

function fakeRes() {
  const res: any = {
    statusCode: 0,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('cron backup handler', () => {
  it('returns 503 without touching the client when CRON_SECRET is unset', async () => {
    let clientTouched = false;
    const handler = createCronBackupHandler({
      env: {},
      getClient: () => {
        clientTouched = true;
        throw new Error('must not be called');
      },
      ensureBucket: async () => {},
    });
    const res = fakeRes();
    await handler({ headers: { authorization: 'Bearer anything' } } as any, res);
    expect(res.statusCode).toBe(503);
    expect(res.body.code).toBe('CRON_NOT_CONFIGURED');
    expect(clientTouched).toBe(false);
  });

  it('returns 401 for a wrong secret and 200 summary for the right one', async () => {
    const { client } = fakeClient();
    const handler = createCronBackupHandler({
      env: { CRON_SECRET: 'cron-secret-value' },
      getClient: () => client,
      ensureBucket: async () => {},
      now: () => new Date('2026-12-06T00:00:00.000Z'),
    });

    const denied = fakeRes();
    await handler({ headers: { authorization: 'Bearer wrong' } } as any, denied);
    expect(denied.statusCode).toBe(401);

    const allowed = fakeRes();
    await handler({ headers: { authorization: 'Bearer cron-secret-value' } } as any, allowed);
    // Full table list runs against the fake (empty tables export as []).
    expect(allowed.statusCode).toBe(200);
    expect(allowed.body.ok).toBe(true);
    expect(allowed.body.tablesTotal).toBe(PUBLIC_BACKUP_TABLES.length);
    expect(JSON.stringify(allowed.body)).not.toContain('cron-secret-value');
    expect(JSON.stringify(allowed.body)).not.toContain('row-data-must-not-leak');
  });
});

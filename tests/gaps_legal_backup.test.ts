import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Plain-JS CLI module with exported logic for testing.
import { parseArgs, resolveInsideDir, validateManifest, verifyBackup } from '../scripts/verify-backup.mjs';

/**
 * Gaps round: legal pages + backup verification.
 * - LegalPage identifies the India-based individual operator without
 *   inventing an Australian entity/ABN/address or showing placeholders.
 * - verify-backup is read-only checksum verification of a local backup
 *   directory + manifest. It must pass intact sets and fail tampered,
 *   missing, escaping, or stale ones.
 */

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

describe('LegalPage content', () => {
  it('exports clean Privacy/Terms pages with no placeholder or env text', async () => {
    const source = await readFile(path.join(root, 'src/pages/LegalPage.tsx'), 'utf8');
    expect(source).toContain('export function PrivacyPage()');
    expect(source).toContain('export function TermsPage()');
    expect(source).toContain('Ankur Vishwakarma');
    expect(source).toContain('individual based in India');
    expect(source).toContain('does not claim NETCC approval');
    expect(source).not.toContain('not yet published');
    expect(source).not.toMatch(/OPERATOR_[A-Z_]+/);
    expect(source).not.toMatch(/\[[A-Z][^\]]*(?:OPERATOR|ABN|ADDRESS|EMAIL)[^\]]*\]/);
    // No invented 11-digit ABN anywhere in the page.
    expect(source).not.toMatch(/\b\d{2} \d{3} \d{3} \d{3}\b/);
    expect(source).not.toMatch(/ABN \d/);
  });

  it('privacy page explains export/deletion requests and AU complaint path', async () => {
    const source = await readFile(path.join(root, 'src/pages/LegalPage.tsx'), 'utf8');
    expect(source).toContain('Access, correction, export and deletion requests');
    expect(source).toContain('Verification:');
    expect(source).toContain('Privacy Act 1988 (Cth)');
    expect(source).toContain('Office of the');
    expect(source).toContain('Australian Information Commissioner (OAIC)');
    expect(source).toContain('Australian Consumer Law');
  });
});

describe('backup runbook content', () => {
  it('documents read-only verification, isolated restore drills, and placeholders', async () => {
    const runbook = await readFile(
      path.join(root, 'docs/BACKUP-RESTORE-RUNBOOK.md'),
      'utf8',
    );
    expect(runbook).toContain('node scripts/verify-backup.mjs --dir');
    expect(runbook).toContain('read-only');
    expect(runbook).toContain('isolated');
    expect(runbook).toContain('[TO BE CONFIGURED BY THE OPERATOR]');
    expect(runbook).toContain('never');
    expect(runbook).toMatch(/does not.*restore|never restores/i);
  });

  it('verify script contains no write/delete/database operations', async () => {
    const script = await readFile(path.join(root, 'scripts/verify-backup.mjs'), 'utf8');
    for (const forbidden of [
      'writeFile',
      'appendFile',
      'createWriteStream',
      'unlink',
      'rm(',
      'mkdir',
      'rename(',
      'supabase',
      'fetch(',
    ]) {
      expect(script).not.toContain(forbidden);
    }
  });
});

describe('verify-backup argument and manifest validation', () => {
  it('parseArgs accepts --dir, positional dir, --json and --max-age-hours', () => {
    expect(parseArgs(['--dir', '/tmp/b', '--json'])).toMatchObject({
      dir: '/tmp/b',
      json: true,
    });
    expect(parseArgs(['/tmp/b', '--max-age-hours=26'])).toMatchObject({
      dir: '/tmp/b',
      maxAgeHours: 26,
    });
    expect(parseArgs(['--help']).help).toBe(true);
  });

  it('parseArgs rejects missing dir, unknown flags and bad ages', () => {
    expect(() => parseArgs([])).toThrow(/backup directory is required/);
    expect(() => parseArgs(['--nope'])).toThrow(/unknown option/);
    expect(() => parseArgs(['--dir', '/tmp/b', '--max-age-hours', '-1'])).toThrow(
      /non-negative/,
    );
  });

  it('validateManifest rejects empty files, bad hashes and duplicates', () => {
    expect(validateManifest({ version: 1, files: [] })).not.toEqual([]);
    expect(
      validateManifest({ files: [{ path: 'a.dump', sha256: 'not-a-hash' }] }),
    ).toEqual([expect.stringContaining('sha256')]);
    const good = { path: 'a.dump', sha256: sha256('x'), size: 1 };
    expect(validateManifest({ version: 1, files: [good, good] })).toEqual([
      expect.stringContaining('duplicates'),
    ]);
    expect(validateManifest({ version: 1, files: [good] })).toEqual([]);
  });

  it('resolveInsideDir refuses absolute and traversing paths', () => {
    expect(resolveInsideDir('/tmp/backup', 'db.dump')).toBe('/tmp/backup/db.dump');
    expect(resolveInsideDir('/tmp/backup', '../secret')).toBeNull();
    expect(resolveInsideDir('/tmp/backup', '/etc/passwd')).toBeNull();
  });
});

describe('verifyBackup against a local backup directory', () => {
  let dir: string;

  async function writeBackup(
    files: Record<string, string>,
    manifestOverrides: Record<string, unknown> = {},
  ) {
    const entries = [];
    for (const [name, content] of Object.entries(files)) {
      const target = path.join(dir, name);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
      entries.push({
        path: name,
        sha256: sha256(content),
        size: Buffer.byteLength(content),
      });
    }
    const manifest = {
      version: 1,
      createdAt: new Date().toISOString(),
      source: 'test fixture',
      files: entries,
      ...manifestOverrides,
    };
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    return manifest;
  }

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'solarops-backup-test-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('passes an intact backup set, including nested files', async () => {
    await writeBackup({
      'database.dump': 'fake dump contents',
      'storage/objects.tar': 'fake archive contents',
    });
    const result = await verifyBackup({ dir });
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(2);
    expect(result.errors).toEqual([]);
    expect(result.files.every((f: { ok: boolean }) => f.ok)).toBe(true);
  });

  it('fails when a file is tampered with after the manifest was made', async () => {
    await writeBackup({ 'database.dump': 'original' });
    await writeFile(path.join(dir, 'database.dump'), 'tampered!');
    const result = await verifyBackup({ dir });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toMatch(/size mismatch|checksum mismatch/);
  });

  it('fails on checksum mismatch even when size is unchanged', async () => {
    await writeBackup({ 'database.dump': 'aaaa' });
    await writeFile(path.join(dir, 'database.dump'), 'bbbb');
    const result = await verifyBackup({ dir });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('SHA-256 checksum mismatch');
  });

  it('fails when a listed file is missing or escapes the directory', async () => {
    await writeBackup(
      { 'database.dump': 'present' },
      {
        files: [
          { path: 'database.dump', sha256: sha256('present'), size: 7 },
          { path: 'missing.dump', sha256: sha256('gone'), size: 4 },
          { path: '../outside.txt', sha256: sha256('x'), size: 1 },
        ],
      },
    );
    const result = await verifyBackup({ dir });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('missing.dump: file is missing');
    expect(result.errors.join(' ')).toContain('escapes the backup directory');
  });

  it('refuses to follow symlinks', async () => {
    await writeBackup({ 'real.dump': 'data' });
    await symlink(path.join(dir, 'real.dump'), path.join(dir, 'link.dump'));
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify({
        version: 1,
        createdAt: new Date().toISOString(),
        files: [{ path: 'link.dump', sha256: sha256('data'), size: 4 }],
      }),
    );
    const result = await verifyBackup({ dir });
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('symlink');
  });

  it('fails a stale backup when --max-age-hours is enforced', async () => {
    await writeBackup(
      { 'database.dump': 'old' },
      { createdAt: new Date(Date.now() - 72 * 3_600_000).toISOString() },
    );
    const fresh = await verifyBackup({ dir });
    expect(fresh.ok).toBe(true);
    const stale = await verifyBackup({ dir, maxAgeHours: 26 });
    expect(stale.ok).toBe(false);
    expect(stale.errors.join(' ')).toContain('exceeding --max-age-hours');
  });

  it('fails cleanly when the directory or manifest does not exist', async () => {
    const noDir = await verifyBackup({ dir: path.join(dir, 'nope') });
    expect(noDir.ok).toBe(false);
    expect(noDir.errors.join(' ')).toContain('does not exist');

    const noManifest = await verifyBackup({ dir });
    expect(noManifest.ok).toBe(false);
    expect(noManifest.errors.join(' ')).toContain('manifest not found');
  });
});

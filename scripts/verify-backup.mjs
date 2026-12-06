#!/usr/bin/env node
/**
 * verify-backup.mjs — read-only verification of a local backup directory.
 *
 * It reads a JSON manifest inside (or alongside) the backup directory and,
 * for every listed file, checks that the file exists inside the backup
 * directory, is a regular file (not a symlink), has the recorded size
 * (when recorded), and matches the recorded SHA-256 checksum.
 *
 * It NEVER writes, deletes, restores, connects to a database, or contacts
 * any live service. Verifying checksums proves the files match the
 * manifest; it does not by itself prove a restore will succeed — see
 * docs/BACKUP-RESTORE-RUNBOOK.md for restore drills.
 *
 * Manifest format (manifest.json in the backup directory by default):
 * {
 *   "version": 1,
 *   "createdAt": "2026-12-06T00:00:00.000Z",
 *   "source": "operator description of what was backed up",
 *   "files": [
 *     { "path": "database.dump", "sha256": "<64 hex chars>", "size": 12345 },
 *     { "path": "storage/objects.tar", "sha256": "<64 hex chars>", "size": 67890 }
 *   ]
 * }
 *
 * Usage:
 *   node scripts/verify-backup.mjs --dir <backup-dir> [--manifest <file>]
 *                                  [--max-age-hours <n>] [--json]
 *   node scripts/verify-backup.mjs <backup-dir> [--json]
 *
 * Exit codes: 0 = verified, 1 = verification failed, 2 = usage error.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const USAGE = `Usage:
  node scripts/verify-backup.mjs --dir <backup-dir> [--manifest <file>]
                                 [--max-age-hours <n>] [--json]
  node scripts/verify-backup.mjs <backup-dir> [--json]

Options:
  --dir <path>           Backup directory to verify (or positional argument).
  --manifest <path>      Manifest file. Default: <backup-dir>/manifest.json.
                         A relative path is resolved inside the backup dir.
  --max-age-hours <n>    Fail if the manifest createdAt is older than n hours
                         (or missing/invalid).
  --json                 Print a machine-readable JSON result.
  --help                 Show this help.

Read-only: this script never writes, deletes, restores, or connects to a
database or live service. Exit codes: 0 verified, 1 failed, 2 usage error.`;

export function parseArgs(argv) {
  const options = {
    dir: null,
    manifest: null,
    maxAgeHours: null,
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

    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--dir') {
      options.dir = takeValue('--dir');
    } else if (arg.startsWith('--dir=')) {
      options.dir = arg.slice('--dir='.length);
    } else if (arg === '--manifest') {
      options.manifest = takeValue('--manifest');
    } else if (arg.startsWith('--manifest=')) {
      options.manifest = arg.slice('--manifest='.length);
    } else if (arg === '--max-age-hours') {
      options.maxAgeHours = Number(takeValue('--max-age-hours'));
    } else if (arg.startsWith('--max-age-hours=')) {
      options.maxAgeHours = Number(arg.slice('--max-age-hours='.length));
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`);
    } else if (options.dir === null) {
      options.dir = arg;
    } else {
      throw new Error(`unexpected argument: ${arg}`);
    }
  }

  if (
    options.maxAgeHours !== null &&
    (!Number.isFinite(options.maxAgeHours) || options.maxAgeHours < 0)
  ) {
    throw new Error('--max-age-hours must be a non-negative number');
  }
  if (!options.help && !options.dir) {
    throw new Error('a backup directory is required (--dir <path>)');
  }
  return options;
}

/**
 * Validate the parsed manifest shape. Returns a list of error strings;
 * an empty list means the manifest is structurally usable.
 */
export function validateManifest(manifest) {
  const errors = [];
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be a JSON object'];
  }
  if (manifest.version !== undefined && manifest.version !== 1) {
    errors.push(`unsupported manifest version: ${String(manifest.version)}`);
  }
  if (manifest.createdAt !== undefined) {
    if (
      typeof manifest.createdAt !== 'string' ||
      Number.isNaN(Date.parse(manifest.createdAt))
    ) {
      errors.push('manifest createdAt must be a valid ISO date-time string');
    }
  }
  if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
    errors.push('manifest files must be a non-empty array');
    return errors;
  }

  const seen = new Set();
  manifest.files.forEach((entry, index) => {
    const label = `files[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${label} must be an object`);
      return;
    }
    if (typeof entry.path !== 'string' || entry.path.trim() === '') {
      errors.push(`${label}.path must be a non-empty string`);
    } else if (seen.has(entry.path)) {
      errors.push(`${label}.path duplicates an earlier entry: ${entry.path}`);
    } else {
      seen.add(entry.path);
    }
    if (
      typeof entry.sha256 !== 'string' ||
      !/^[0-9a-fA-F]{64}$/.test(entry.sha256)
    ) {
      errors.push(`${label}.sha256 must be a 64-character hex SHA-256 digest`);
    }
    if (
      entry.size !== undefined &&
      (!Number.isInteger(entry.size) || entry.size < 0)
    ) {
      errors.push(`${label}.size must be a non-negative integer when present`);
    }
  });
  return errors;
}

/**
 * Resolve a manifest-relative path and refuse anything that escapes the
 * backup directory (absolute paths, ".." traversal). Returns the absolute
 * path, or null when the entry is unsafe.
 */
export function resolveInsideDir(dir, entryPath) {
  if (typeof entryPath !== 'string' || path.isAbsolute(entryPath)) return null;
  const resolvedDir = path.resolve(dir);
  const resolved = path.resolve(resolvedDir, entryPath);
  if (resolved !== resolvedDir && !resolved.startsWith(resolvedDir + path.sep)) {
    return null;
  }
  return resolved;
}

export function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Verify a backup directory against its manifest. Read-only.
 * @param {{dir:string, manifest?:string|null, maxAgeHours?:number|null, now?:Date}} options
 * @returns {Promise<{ok:boolean, dir:string, manifestPath:string,
 *   createdAt:string|null, checked:number, totalBytes:number,
 *   errors:string[], warnings:string[],
 *   files:Array<{path:string, ok:boolean, size:number|null,
 *     sha256:string|null, expectedSha256:string|null, error:string|null}>}>}
 */
export async function verifyBackup({ dir, manifest = null, maxAgeHours = null, now = new Date() } = {}) {
  if (!dir) throw new Error('verifyBackup requires a dir');
  const resolvedDir = path.resolve(dir);
  const manifestPath = manifest
    ? path.isAbsolute(manifest)
      ? manifest
      : path.resolve(resolvedDir, manifest)
    : path.join(resolvedDir, 'manifest.json');

  const result = {
    ok: false,
    dir: resolvedDir,
    manifestPath,
    createdAt: null,
    checked: 0,
    totalBytes: 0,
    errors: [],
    warnings: [],
    files: [],
  };

  let dirStat;
  try {
    dirStat = await lstat(resolvedDir);
  } catch {
    result.errors.push(`backup directory does not exist or is not readable: ${resolvedDir}`);
    return result;
  }
  if (!dirStat.isDirectory()) {
    result.errors.push(`backup path is not a directory: ${resolvedDir}`);
    return result;
  }
  // Resolve symlinks in the directory itself once, so per-file realpath
  // comparisons below are against the real location.
  const realDir = await realpath(resolvedDir);

  let rawManifest;
  try {
    rawManifest = await readFile(manifestPath, 'utf8');
  } catch {
    result.errors.push(`manifest not found or not readable: ${manifestPath}`);
    return result;
  }

  let parsed;
  try {
    parsed = JSON.parse(rawManifest);
  } catch (error) {
    result.errors.push(`manifest is not valid JSON: ${error.message}`);
    return result;
  }

  const manifestErrors = validateManifest(parsed);
  if (manifestErrors.length > 0) {
    result.errors.push(...manifestErrors);
    return result;
  }

  result.createdAt = parsed.createdAt ?? null;
  if (result.createdAt === null) {
    result.warnings.push('manifest has no createdAt timestamp');
  } else if (Date.parse(result.createdAt) > now.getTime()) {
    result.warnings.push('manifest createdAt is in the future');
  }
  if (maxAgeHours !== null) {
    if (result.createdAt === null) {
      result.errors.push('manifest has no createdAt, so --max-age-hours cannot pass');
    } else {
      const ageHours = (now.getTime() - Date.parse(result.createdAt)) / 3_600_000;
      if (ageHours > maxAgeHours) {
        result.errors.push(
          `backup is ${ageHours.toFixed(1)}h old, exceeding --max-age-hours ${maxAgeHours}`,
        );
      }
    }
  }

  for (const entry of parsed.files) {
    const fileResult = {
      path: entry.path,
      ok: false,
      size: null,
      sha256: null,
      expectedSha256: entry.sha256.toLowerCase(),
      error: null,
    };
    result.files.push(fileResult);

    const resolved = resolveInsideDir(realDir, entry.path);
    if (resolved === null || resolved === realDir) {
      fileResult.error = 'path escapes the backup directory or is not a file path';
      result.errors.push(`${entry.path}: ${fileResult.error}`);
      continue;
    }

    let stat;
    try {
      stat = await lstat(resolved);
    } catch {
      fileResult.error = 'file is missing';
      result.errors.push(`${entry.path}: file is missing`);
      continue;
    }
    if (stat.isSymbolicLink()) {
      fileResult.error = 'file is a symlink; refusing to follow it';
      result.errors.push(`${entry.path}: ${fileResult.error}`);
      continue;
    }
    if (!stat.isFile()) {
      fileResult.error = 'path is not a regular file';
      result.errors.push(`${entry.path}: ${fileResult.error}`);
      continue;
    }

    fileResult.size = stat.size;
    result.totalBytes += stat.size;
    if (entry.size !== undefined && entry.size !== stat.size) {
      fileResult.error = `size mismatch: manifest ${entry.size} bytes, actual ${stat.size} bytes`;
      result.errors.push(`${entry.path}: ${fileResult.error}`);
      continue;
    }

    try {
      fileResult.sha256 = await sha256File(resolved);
    } catch (error) {
      fileResult.error = `could not read file: ${error.message}`;
      result.errors.push(`${entry.path}: ${fileResult.error}`);
      continue;
    }
    result.checked += 1;

    if (fileResult.sha256 !== fileResult.expectedSha256) {
      fileResult.error = 'SHA-256 checksum mismatch';
      result.errors.push(`${entry.path}: SHA-256 checksum mismatch`);
      continue;
    }
    fileResult.ok = true;
  }

  result.ok =
    result.errors.length === 0 &&
    result.files.length > 0 &&
    result.files.every((file) => file.ok);
  return result;
}

export function formatResult(result) {
  const lines = [
    `Backup directory: ${result.dir}`,
    `Manifest: ${result.manifestPath}`,
    `Created at: ${result.createdAt ?? '(not recorded)'}`,
    `Files checked: ${result.checked}/${result.files.length} (${result.totalBytes} bytes)`,
  ];
  for (const file of result.files) {
    lines.push(
      file.ok
        ? `  OK    ${file.path} (${file.size} bytes)`
        : `  FAIL  ${file.path} — ${file.error ?? 'verification failed'}`,
    );
  }
  for (const warning of result.warnings) lines.push(`Warning: ${warning}`);
  for (const error of result.errors) lines.push(`Error: ${error}`);
  lines.push(
    result.ok
      ? 'RESULT: PASS — every manifest file matches its recorded size and SHA-256 checksum.'
      : 'RESULT: FAIL — do not rely on this backup until the errors above are resolved.',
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
  const result = await verifyBackup(options);
  console.log(options.json ? JSON.stringify(result, null, 2) : formatResult(result));
  return result.ok ? 0 : 1;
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

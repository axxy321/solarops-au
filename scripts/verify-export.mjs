#!/usr/bin/env node
/**
 * verify-export.mjs — read-only verification of a SolarOps AU tenant export
 * or platform backup manifest. It never writes, deletes, restores, connects
 * to a database, or contacts a live service.
 *
 * Usage:
 *   node scripts/verify-export.mjs --file <tenant-export.json> [--json]
 *   node scripts/verify-export.mjs --backup-dir <dir> [--json]
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyBackup } from './verify-backup.mjs';

export const FORBIDDEN_EXPORT_FIELDS = new Set([
  'auth_id',
  'token',
  'token_hash',
  'paddle_customer_id',
  'paddle_subscription_id',
  'encrypted_payload',
  'password',
  'secret',
  'api_key',
  'access_token',
  'refresh_token',
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function scanForbidden(value, trail, errors) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanForbidden(item, `${trail}[${index}]`, errors));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_FIELDS.has(key)) {
      errors.push(`forbidden secret field present at ${trail}.${key}`);
    }
    scanForbidden(child, `${trail}.${key}`, errors);
  }
}

/** Validate a parsed tenant export. Pure and read-only. */
export function validateTenantExport(payload) {
  const errors = [];
  const warnings = [];
  const tableCounts = {};
  if (!isObject(payload)) return { ok: false, errors: ['export must be a JSON object'], warnings, tableCounts };
  if (payload.exportFormat !== undefined && payload.exportFormat !== 'solarops-tenant-export') {
    errors.push(`unsupported exportFormat: ${String(payload.exportFormat)}`);
  }
  if (!payload.exportedAt || Number.isNaN(Date.parse(payload.exportedAt))) {
    errors.push('exportedAt must be a valid ISO date-time string');
  }
  if (!isObject(payload.company) || !payload.company.id) {
    errors.push('company with an id is required');
  }
  if (!isObject(payload.tables)) {
    errors.push('tables must be an object of table name to row arrays');
  } else {
    for (const [table, rows] of Object.entries(payload.tables)) {
      if (!Array.isArray(rows)) {
        errors.push(`tables.${table} must be an array`);
        continue;
      }
      tableCounts[table] = rows.length;
      rows.forEach((row, index) => {
        if (!isObject(row)) {
          errors.push(`tables.${table}[${index}] must be an object`);
          return;
        }
        if (
          payload.company?.id &&
          row.company_id !== undefined &&
          row.company_id !== null &&
          String(row.company_id) !== String(payload.company.id)
        ) {
          errors.push(`tables.${table}[${index}] belongs to a different company_id`);
        }
      });
      if (payload.tableCounts && payload.tableCounts[table] !== rows.length) {
        errors.push(`tableCounts.${table} does not match the exported row count`);
      }
    }
  }
  if (payload.unavailableTables !== undefined && !Array.isArray(payload.unavailableTables)) {
    errors.push('unavailableTables must be an array when present');
  } else if (Array.isArray(payload.unavailableTables) && payload.unavailableTables.length) {
    warnings.push(`export is partial; unavailable tables: ${payload.unavailableTables.join(', ')}`);
  }
  scanForbidden(payload, 'export', errors);
  return { ok: errors.length === 0, errors, warnings, tableCounts };
}

export async function verifyExportFile(file) {
  let payload;
  try {
    payload = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    return { ok: false, file: path.resolve(file), errors: [`could not read/parse export: ${error.message}`], warnings: [], tableCounts: {} };
  }
  return { file: path.resolve(file), ...validateTenantExport(payload) };
}

export function parseVerifyExportArgs(argv) {
  const options = { file: null, backupDir: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const take = (flag) => {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`${flag} requires a value`);
      i += 1;
      return value;
    };
    if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--file') options.file = take('--file');
    else if (arg.startsWith('--file=')) options.file = arg.slice(7);
    else if (arg === '--backup-dir') options.backupDir = take('--backup-dir');
    else if (arg.startsWith('--backup-dir=')) options.backupDir = arg.slice(13);
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!options.help && !options.file && !options.backupDir) {
    throw new Error('provide --file <tenant-export.json> or --backup-dir <dir>');
  }
  if (options.file && options.backupDir) throw new Error('provide only one of --file or --backup-dir');
  return options;
}

const USAGE = `Usage:
  node scripts/verify-export.mjs --file <tenant-export.json> [--json]
  node scripts/verify-export.mjs --backup-dir <dir> [--json]

Read-only verification. Exit codes: 0 verified, 1 failed, 2 usage error.`;

async function main() {
  let options;
  try {
    options = parseVerifyExportArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(USAGE);
    return;
  }
  const result = options.file
    ? await verifyExportFile(options.file)
    : await verifyBackup({ dir: options.backupDir });
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log('Verified OK.');
  else {
    console.error('Verification failed:');
    for (const error of result.errors || []) console.error(`- ${error}`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

#!/usr/bin/env node
/**
 * restore-drill.mjs — local, fixture/export-only restore drill.
 *
 * It verifies a tenant export (or generates synthetic fixture data), then
 * writes the tables as JSON files into an explicit new/empty local target
 * directory and verifies row counts. It never connects to Supabase, a
 * database, or any live service, and it refuses unsafe targets.
 *
 * Usage:
 *   node scripts/restore-drill.mjs --fixture --target-dir <new-dir> [--json]
 *   node scripts/restore-drill.mjs --export <tenant-export.json> --target-dir <new-dir> [--json]
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateTenantExport } from './verify-export.mjs';

export function fixtureTenantExport() {
  const companyId = 'fixture-company-1';
  const tables = {
    customers: [{ id: 'fixture-customer-1', company_id: companyId, name: 'Fixture Customer' }],
    jobs: [{ id: 'fixture-job-1', company_id: companyId, job_number: 'FIX-1001', customer_id: 'fixture-customer-1' }],
    invoices: [{ id: 'fixture-invoice-1', company_id: companyId, job_id: 'fixture-job-1', total: 1100 }],
    users: [{ id: 'fixture-user-1', company_id: companyId, email: 'fixture@example.invalid', role: 'OWNER' }],
  };
  return {
    exportFormat: 'solarops-tenant-export',
    version: 1,
    exportedAt: new Date().toISOString(),
    company: { id: companyId, name: 'Fixture Solar Co' },
    tables,
    tableCounts: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])),
    unavailableTables: [],
    note: 'Synthetic fixture data only. No live data.',
  };
}

export function assertSafeTargetDir(targetDir) {
  if (!targetDir) throw new Error('--target-dir is required');
  const resolved = path.resolve(targetDir);
  const unsafe = new Set([
    path.parse(resolved).root,
    os.homedir(),
    path.resolve(process.cwd()),
    path.resolve(process.cwd(), '..'),
  ]);
  if (unsafe.has(resolved)) throw new Error(`refusing unsafe restore-drill target: ${resolved}`);
  return resolved;
}

export async function runRestoreDrill({ payload, targetDir }) {
  const resolved = assertSafeTargetDir(targetDir);
  const validation = validateTenantExport(payload);
  if (!validation.ok) {
    return { ok: false, targetDir: resolved, errors: validation.errors, warnings: validation.warnings, tableCounts: validation.tableCounts };
  }
  try {
    const existing = await stat(resolved);
    if (!existing.isDirectory()) throw new Error('target exists and is not a directory');
    const entries = await readdir(resolved);
    if (entries.length) throw new Error('target directory must be new or empty');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await mkdir(resolved, { recursive: true });
  }

  const restoredCounts = {};
  for (const [table, rows] of Object.entries(payload.tables)) {
    if (!/^[a-z0-9_]+$/i.test(table)) throw new Error(`unsafe table name in export: ${table}`);
    await writeFile(path.join(resolved, `${table}.json`), `${JSON.stringify(rows, null, 2)}\n`, { flag: 'wx' });
    const restored = JSON.parse(await readFile(path.join(resolved, `${table}.json`), 'utf8'));
    restoredCounts[table] = restored.length;
    if (restored.length !== rows.length) throw new Error(`restored count mismatch for ${table}`);
  }
  const report = {
    ok: true,
    drill: 'local-fixture-export-restore',
    liveDataUsed: false,
    databaseConnected: false,
    targetDir: resolved,
    exportedAt: payload.exportedAt,
    tableCounts: validation.tableCounts,
    restoredCounts,
    warnings: validation.warnings,
    completedAt: new Date().toISOString(),
  };
  await writeFile(path.join(resolved, 'drill-report.json'), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  return { ...report, errors: [] };
}

export function parseRestoreDrillArgs(argv) {
  const options = { fixture: false, exportFile: null, targetDir: null, json: false, help: false };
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
    else if (arg === '--fixture') options.fixture = true;
    else if (arg === '--export') options.exportFile = take('--export');
    else if (arg.startsWith('--export=')) options.exportFile = arg.slice(9);
    else if (arg === '--target-dir') options.targetDir = take('--target-dir');
    else if (arg.startsWith('--target-dir=')) options.targetDir = arg.slice(13);
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!options.help) {
    if (options.fixture === Boolean(options.exportFile)) throw new Error('provide exactly one of --fixture or --export <file>');
    if (!options.targetDir) throw new Error('--target-dir is required');
  }
  return options;
}

const USAGE = `Usage:
  node scripts/restore-drill.mjs --fixture --target-dir <new-dir> [--json]
  node scripts/restore-drill.mjs --export <tenant-export.json> --target-dir <new-dir> [--json]

Local drill only: no database or live service is contacted.`;

async function main() {
  let options;
  try {
    options = parseRestoreDrillArgs(process.argv.slice(2));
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
  const payload = options.fixture
    ? fixtureTenantExport()
    : JSON.parse(await readFile(options.exportFile, 'utf8'));
  const result = await runRestoreDrill({ payload, targetDir: options.targetDir });
  if (options.json) console.log(JSON.stringify(result, null, 2));
  else if (result.ok) console.log(`Restore drill OK in ${result.targetDir}`);
  else {
    console.error('Restore drill failed:');
    for (const error of result.errors) console.error(`- ${error}`);
  }
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

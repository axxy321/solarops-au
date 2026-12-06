import type { Router } from 'express';
import {
  jobDuplicateKey,
  normalizeEmail,
  validateCustomerCsv,
  validateJobCsv,
  type CsvImportResult,
  type CsvRowIssue,
} from '../src/shared/csvImport.ts';
import { jobDecisionForCompany, type Row } from './gapClosure.ts';
import {
  AuthedRequest,
  rateLimit,
  requireAuth,
  requireCompany,
  requirePerm,
  writeAuditLog,
} from './middleware.ts';
import { getAdminClient } from './supabase.ts';

/**
 * CSV import routes (wedge part C) — NOT wired yet; the parent wires
 * these into server/routes.ts. Exact wiring needed:
 *
 *   import { registerCsvImportRoutes } from './csvImport.ts';
 *   // inside createApiRouter(), next to registerGapRoutes(...):
 *   registerCsvImportRoutes(router);
 *
 * No deps are required: auth/company/RBAC come from ./middleware.ts
 * (requireAuth + requireCompany + requirePerm('jobs:create'), the same
 * gate as POST /customers and POST /jobs), the tenant-scoped admin
 * client from ./supabase.ts, and the plan job-limit decision from
 * ./gapClosure.ts (jobDecisionForCompany, same as POST /jobs).
 * `deps` exists only so tests can inject a fake admin client / audit
 * writer / job-limit decision.
 *
 * Endpoints (mounted under /api by the existing router):
 *   POST /api/import/customers   body: { csv: string }
 *   POST /api/import/jobs        body: { csv: string }
 * The server re-parses and re-validates the CSV text with the shared
 * logic in src/shared/csvImport.ts; client preview results are never
 * trusted. Templates are generated client-side from the same shared
 * module, so no template endpoint is needed.
 *
 * Response: CsvImportResult (200 even for partial success; 400 only
 * when the file itself is unusable — empty/missing headers/too large).
 * Duplicates are skipped and reported, never merged or overwritten.
 * Every insert is scoped to req.companyId from the verified membership,
 * never to anything in the CSV.
 */

export interface CsvImportRouteDeps {
  getAdminClient?: typeof getAdminClient;
  writeAuditLog?: typeof writeAuditLog;
  jobDecisionForCompany?: typeof jobDecisionForCompany;
}

function csvBody(req: AuthedRequest): string | null {
  const csv = (req.body as { csv?: unknown } | undefined)?.csv;
  return typeof csv === 'string' && csv.trim() !== '' ? csv : null;
}

function countIssues(issues: CsvRowIssue[]): { duplicates: number; rejectedRows: number } {
  const duplicateRows = new Set(issues.filter((i) => i.kind === 'duplicate').map((i) => i.row));
  const errorRows = new Set(issues.filter((i) => i.kind === 'error').map((i) => i.row));
  return { duplicates: duplicateRows.size, rejectedRows: errorRows.size };
}

type ImportHandler = (req: AuthedRequest, res: import('express').Response) => Promise<unknown>;

/** POST /import/customers handler (auth/company/RBAC applied by register). */
export function createCustomerImportHandler(deps: CsvImportRouteDeps = {}): ImportHandler {
  const adminClient = deps.getAdminClient ?? getAdminClient;
  const audit = deps.writeAuditLog ?? writeAuditLog;
  return async (req: AuthedRequest, res) => {
      const csv = csvBody(req);
      if (!csv) return res.status(400).json({ error: 'Send the CSV file contents as { "csv": "..." }.' });
      const admin = adminClient();
      const companyId = req.companyId!;

      const { data: existing, error: existingErr } = await admin
        .from('customers')
        .select('email')
        .eq('company_id', companyId)
        .is('deleted_at', null);
      if (existingErr) return res.status(500).json({ error: existingErr.message });

      const preview = validateCustomerCsv(csv, {
        existingEmails: (existing ?? []).map((c: Row) => String(c.email ?? '')),
      });
      if (preview.headerErrors.length > 0) {
        return res.status(400).json({ error: preview.headerErrors[0], headerErrors: preview.headerErrors });
      }

      const issues = [...preview.issues];
      const createdIds: string[] = [];
      for (const { row, data } of preview.valid) {
        const { data: inserted, error } = await admin
          .from('customers')
          .insert({ ...data, company_id: companyId })
          .select('id')
          .single();
        if (error || !inserted) {
          issues.push({
            row, kind: 'error',
            message: `Could not create customer: ${(error as { message?: string } | null)?.message || 'insert failed'}`,
          });
          continue;
        }
        createdIds.push(String(inserted.id));
      }

      const { duplicates, rejectedRows } = countIssues(issues);
      const result: CsvImportResult = {
        totalRows: preview.totalRows,
        created: createdIds.length,
        skippedDuplicates: duplicates,
        rejected: rejectedRows,
        issues: issues.sort((a, b) => a.row - b.row),
        createdIds,
      };
      await audit({
        companyId,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'CUSTOMERS_CSV_IMPORTED',
        newValue: {
          totalRows: result.totalRows,
          created: result.created,
          skippedDuplicates: result.skippedDuplicates,
          rejected: result.rejected,
        },
      });
      return res.json(result);
  };
}

/** POST /import/jobs handler (auth/company/RBAC applied by register). */
export function createJobImportHandler(deps: CsvImportRouteDeps = {}): ImportHandler {
  const adminClient = deps.getAdminClient ?? getAdminClient;
  const audit = deps.writeAuditLog ?? writeAuditLog;
  const jobDecision = deps.jobDecisionForCompany ?? jobDecisionForCompany;
  return async (req: AuthedRequest, res) => {
      const csv = csvBody(req);
      if (!csv) return res.status(400).json({ error: 'Send the CSV file contents as { "csv": "..." }.' });
      const admin = adminClient();
      const companyId = req.companyId!;

      const [customersRes, jobsRes] = await Promise.all([
        admin
          .from('customers')
          .select('id, email')
          .eq('company_id', companyId)
          .is('deleted_at', null),
        admin
          .from('jobs')
          .select('customer_id, site_address, postcode')
          .eq('company_id', companyId)
          .is('archived_at', null),
      ]);
      if (customersRes.error) return res.status(500).json({ error: customersRes.error.message });
      if (jobsRes.error) return res.status(500).json({ error: jobsRes.error.message });

      const customers = (customersRes.data ?? []) as Row[];
      const byEmail = new Map(customers.map((c) => [normalizeEmail(String(c.email ?? '')), String(c.id)]));
      const byId = new Map(customers.map((c) => [String(c.id), normalizeEmail(String(c.email ?? ''))]));

      // Existing-duplicate keys under BOTH customer references, so a row
      // keyed by email matches a job stored by id and vice versa.
      const existingJobKeys: string[] = [];
      for (const job of (jobsRes.data ?? []) as Row[]) {
        existingJobKeys.push(jobDuplicateKey(String(job.customer_id), String(job.site_address), String(job.postcode)));
        const email = byId.get(String(job.customer_id));
        if (email) existingJobKeys.push(jobDuplicateKey(email, String(job.site_address), String(job.postcode)));
      }

      const preview = validateJobCsv(csv, {
        knownCustomerEmails: byEmail.keys(),
        knownCustomerIds: byId.keys(),
        existingJobKeys,
      });
      if (preview.headerErrors.length > 0) {
        return res.status(400).json({ error: preview.headerErrors[0], headerErrors: preview.headerErrors });
      }

      // Same monthly plan gate as POST /jobs, re-checked as rows are
      // created so an import cannot blow past the plan limit.
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      const { count: jobsThisMonth, error: countErr } = await admin
        .from('jobs')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', companyId)
        .gte('created_at', monthStart.toISOString());
      if (countErr) return res.status(500).json({ error: countErr.message });
      let usedThisMonth = jobsThisMonth ?? 0;

      const issues = [...preview.issues];
      const createdJobNumbers: string[] = [];
      let nextSeq = req.company!.next_job_seq || 1001;

      for (const { row, data } of preview.valid) {
        const customerId = data.customer_id || byEmail.get(data.customer_email);
        if (!customerId || !byId.has(customerId)) {
          // Preview already checks this; kept as a hard tenant guard so a
          // customer_id from another company can never be linked.
          issues.push({
            row, field: 'customer_email', kind: 'error',
            message: 'No existing customer in your company matches this row. Import the customer first.',
          });
          continue;
        }
        const decision = jobDecision(req.company as Row, usedThisMonth);
        if (!decision.allowed) {
          issues.push({ row, kind: 'error', message: decision.reason });
          continue;
        }

        const { customer_email: _email, customer_id: _cid, ...jobFields } = data;
        let inserted: Row | null = null;
        let insertError: { message?: string; code?: string } | null = null;
        // UNIQUE(company_id, job_number): a concurrent create/import can
        // take the next number first; step forward and retry a few times
        // instead of failing the row.
        for (let attempt = 0; attempt < 5 && !inserted; attempt++) {
          const jobNumber = `SO-${nextSeq}`;
          const { data: rowData, error } = await admin
            .from('jobs')
            .insert({
              ...jobFields,
              customer_id: customerId,
              company_id: companyId,
              job_number: jobNumber,
              status: 'LEAD',
              created_by: req.companyUser!.id,
            })
            .select('id, job_number')
            .single();
          if (!error && rowData) {
            inserted = rowData as Row;
            nextSeq += 1;
          } else {
            insertError = error as { message?: string; code?: string } | null;
            if (insertError?.code === '23505') {
              nextSeq += 1;
              continue;
            }
            break;
          }
        }
        if (!inserted) {
          issues.push({
            row, kind: 'error',
            message: `Could not create job: ${insertError?.message || 'insert failed'}`,
          });
          continue;
        }
        usedThisMonth += 1;
        createdJobNumbers.push(String(inserted.job_number));
      }

      if (createdJobNumbers.length > 0) {
        await admin.from('companies').update({ next_job_seq: nextSeq }).eq('id', companyId);
      }

      const { duplicates, rejectedRows } = countIssues(issues);
      const result: CsvImportResult = {
        totalRows: preview.totalRows,
        created: createdJobNumbers.length,
        skippedDuplicates: duplicates,
        rejected: rejectedRows,
        issues: issues.sort((a, b) => a.row - b.row),
        createdJobNumbers,
      };
      await audit({
        companyId,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'JOBS_CSV_IMPORTED',
        newValue: {
          totalRows: result.totalRows,
          created: result.created,
          skippedDuplicates: result.skippedDuplicates,
          rejected: result.rejected,
        },
      });
      return res.json(result);
  };
}

export function registerCsvImportRoutes(router: Router, deps: CsvImportRouteDeps = {}): void {
  router.post(
    '/import/customers',
    requireAuth,
    requireCompany,
    requirePerm('jobs:create'),
    rateLimit(10, 60_000),
    createCustomerImportHandler(deps)
  );
  router.post(
    '/import/jobs',
    requireAuth,
    requireCompany,
    requirePerm('jobs:create'),
    rateLimit(10, 60_000),
    createJobImportHandler(deps)
  );
}

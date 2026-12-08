// SolarOps AU growth routes: rebate alerts, follow-up queue/tasks,
// battery-retrofit candidates, referral/review profiles, draft outreach
// and customer portal links.
//
// No migration: state is stored in communication_logs (channel NOTE /
// PORTAL, [growth:*] subject markers, JSON body) and lead_tasks. See
// src/shared/growth.ts for the pure logic and storage markers.
//
// RBAC: reads need read:all; VIEWER can never mutate; growth settings need
// settings:edit. Every mutation goes through requireCompany, so the
// billing blocker (read-only workspace) applies. All tenant queries are
// scoped by company_id; the only unscoped read is the global
// reference_battery_factors table and the public portal token lookup
// (by token hash, then re-scoped to the link's company).

import crypto from 'node:crypto';
import type { Response, Router } from 'express';
import { z } from 'zod';
import {
  AuthedRequest,
  rateLimit,
  requireAuth,
  requireCompany,
  requirePerm,
  writeAuditLog,
} from './middleware.ts';
import { getAdminClient } from './supabase.ts';
import { MIGRATION_REQUIRED_MESSAGE, isMissingSchemaError, type Row } from './gapClosure.ts';
import { aiConfigured, mercuryChat } from './ai.ts';
import {
  DEFAULT_CUSTOMER_GROWTH_PROFILE,
  GROWTH_CUSTOMER_PROFILE_SUBJECT,
  GROWTH_DRAFT_KINDS,
  GROWTH_PORTAL_LINK_SUBJECT,
  GROWTH_SETTINGS_SUBJECT,
  GROWTH_SUBJECTS,
  REFERRAL_STATUSES,
  RETROFIT_STATUSES,
  REVIEW_STATUSES,
  batteryFactorRowsOrFallback,
  buildGrowthDraft,
  buildPortalTimeline,
  computeFollowUpQueue,
  computeRebateAlerts,
  computeRetrofitCandidates,
  followUpMarkerFromNotes,
  followUpTaskSpecs,
  growthDraftPrompt,
  parseCustomerGrowthProfile,
  parseGrowthSettings,
  parsePortalLinkRecord,
  portalLinkExpiresAt,
  portalLinkStatus,
  referralCodeForCustomer,
  type CustomerGrowthProfile,
  type GrowthSettings,
  type RebateAlert,
} from '../src/shared/growth.ts';
import { buildInstallerReferralMe } from '../src/shared/installerReferral.ts';

export interface GrowthRouteDeps {
  requireAccessibleJob: (
    req: AuthedRequest,
    res: Response,
    jobId: string
  ) => Promise<Row | null>;
}

type AdminClient = ReturnType<typeof getAdminClient>;

function migrationRequired(res: Response) {
  return res.status(503).json({ code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE });
}

/** VIEWER holds read:all but must never mutate growth state. */
function blockViewer(req: AuthedRequest, res: Response): boolean {
  if (req.companyUser!.role === 'VIEWER') {
    res.status(403).json({ error: 'Viewer role cannot make changes.' });
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// communication_logs growth-state loading
// ---------------------------------------------------------------------------

interface GrowthLogState {
  settings: GrowthSettings;
  settingsRow: Row | null;
  profilesByCustomerId: Record<string, CustomerGrowthProfile>;
  profileRowByCustomerId: Record<string, Row>;
  portalRows: Row[];
}

async function loadGrowthLogs(
  admin: AdminClient,
  companyId: string
): Promise<{ state: GrowthLogState | null; error: unknown }> {
  const { data, error } = await admin
    .from('communication_logs')
    .select('*')
    .eq('company_id', companyId)
    .in('subject', [...GROWTH_SUBJECTS])
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) return { state: null, error };

  const state: GrowthLogState = {
    settings: { googleReviewUrl: null },
    settingsRow: null,
    profilesByCustomerId: {},
    profileRowByCustomerId: {},
    portalRows: [],
  };
  // Rows arrive newest-first; the first row per key wins.
  for (const row of (data as Row[]) || []) {
    if (row.subject === GROWTH_SETTINGS_SUBJECT && !state.settingsRow) {
      state.settingsRow = row;
      state.settings = parseGrowthSettings(row.body);
    } else if (
      row.subject === GROWTH_CUSTOMER_PROFILE_SUBJECT &&
      row.customer_id &&
      !state.profileRowByCustomerId[row.customer_id]
    ) {
      state.profileRowByCustomerId[row.customer_id] = row;
      state.profilesByCustomerId[row.customer_id] = parseCustomerGrowthProfile(row.body);
    } else if (row.subject === GROWTH_PORTAL_LINK_SUBJECT) {
      state.portalRows.push(row);
    }
  }
  return { state, error: null };
}

async function upsertGrowthLog(
  admin: AdminClient,
  companyId: string,
  existingRow: Row | null,
  values: Row
): Promise<{ row: Row | null; error: unknown }> {
  if (existingRow) {
    const { data, error } = await admin
      .from('communication_logs')
      .update(values)
      .eq('company_id', companyId)
      .eq('id', existingRow.id)
      .select('*')
      .single();
    return { row: (data as Row) || null, error };
  }
  const { data, error } = await admin
    .from('communication_logs')
    .insert({ ...values, company_id: companyId })
    .select('*')
    .single();
  return { row: (data as Row) || null, error };
}

function customerShape(customer: Row, profile: CustomerGrowthProfile) {
  return {
    id: customer.id,
    firstName: customer.first_name || '',
    lastName: customer.last_name || '',
    name: `${customer.first_name || ''} ${customer.last_name || ''}`.trim(),
    email: customer.email || '',
    phone: customer.phone || '',
    suburb: customer.suburb || '',
    state: customer.state || '',
    referralCode: referralCodeForCustomer(String(customer.id)),
    profile,
  };
}

function portalLinkMetadata(row: Row, jobNumberById: Map<string, string>) {
  const record = parsePortalLinkRecord(row.body);
  return {
    id: row.id,
    jobId: row.job_id,
    customerId: row.customer_id,
    jobNumber: row.job_id ? jobNumberById.get(String(row.job_id)) || null : null,
    // Derived from the stored record; the token hash is never exposed.
    status: record ? portalLinkStatus(record) : 'EXPIRED',
    expiresAt: record?.expiresAt || null,
    revokedAt: record?.revokedAt || null,
    createdAt: row.created_at,
  };
}

/**
 * Rebate alerts for the dashboard, reusing its already-loaded jobs.
 * Designs/quotes are tenant-scoped; reference_battery_factors is global
 * and falls back to the built-in schedule when empty/unavailable.
 */
export async function loadGrowthRebateAlerts(
  admin: AdminClient,
  companyId: string,
  stcPriceAud: number | null,
  jobs: Row[]
): Promise<RebateAlert[]> {
  const [designsRes, quotesRes, referenceRes, installsRes] = await Promise.all([
    admin.from('designs').select('*').eq('company_id', companyId),
    admin.from('quotes').select('*').eq('company_id', companyId),
    admin.from('reference_battery_factors').select('*'),
    admin.from('installs').select('job_id, install_date').eq('company_id', companyId),
  ]);
  if (designsRes.error) throw designsRes.error;
  if (quotesRes.error) throw quotesRes.error;
  const customers = jobs
    .filter((job) => job.customer_id)
    .map((job) => ({ id: job.customer_id, ...((job.customer as Row) || {}) }));
  const installDatesByJobId: Record<string, string | null> = {};
  for (const row of ((installsRes.data as Row[]) || [])) {
    installDatesByJobId[String(row.job_id)] = row.install_date ? String(row.install_date).slice(0, 10) : null;
  }
  return computeRebateAlerts({
    jobs,
    designs: (designsRes.data as Row[]) || [],
    quotes: (quotesRes.data as Row[]) || [],
    customers,
    batteryFactorRows: referenceRes.error ? [] : ((referenceRes.data as Row[]) || []),
    stcPriceAud,
    installDatesByJobId,
  });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const settingsSchema = z.object({
  googleReviewUrl: z
    .string()
    .trim()
    .max(500)
    .nullable()
    .optional()
    .refine(
      (value) => {
        if (!value) return true;
        try {
          const url = new URL(value);
          return url.protocol === 'https:' || url.protocol === 'http:';
        } catch {
          return false;
        }
      },
      { message: 'googleReviewUrl must be a valid http(s) URL.' }
    ),
  google_review_url: z.string().trim().max(500).nullable().optional(),
});

const profileSchema = z.object({
  referralSource: z.string().trim().max(120).nullable().optional(),
  referralStatus: z.enum(REFERRAL_STATUSES as [string, ...string[]]).optional(),
  reviewStatus: z.enum(REVIEW_STATUSES as [string, ...string[]]).optional(),
  optOut: z.boolean().optional(),
  retrofitStatus: z.enum(RETROFIT_STATUSES as [string, ...string[]]).optional(),
});

const draftSchema = z.object({
  kind: z.enum(GROWTH_DRAFT_KINDS as [string, ...string[]]),
  jobId: z.string().uuid().optional(),
  job_id: z.string().uuid().optional(),
});

export function registerGrowthRoutes(router: Router, deps: GrowthRouteDeps): void {
  const { requireAccessibleJob } = deps;

  // =========================================================================
  // GET /referral/me — installer (workspace) referral code/link.
  // Read-only: the code is derived deterministically from the company id
  // (see src/shared/installerReferral.ts), so no DB column, no write and
  // no billing touch. The reward is NOT an automatic Paddle credit — it
  // is honoured manually once the referred workspace has paid; the
  // response says so. No referral counts or earnings are tracked or
  // returned here (there is no referral table to count from).
  // =========================================================================
  router.get(
    '/referral/me',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      const me = buildInstallerReferralMe({
        companyId: req.companyId!,
        companyName: (req.company as Row | undefined)?.name
          ? String((req.company as Row).name)
          : null,
      });
      if (!me) return res.status(500).json({ error: 'Could not derive this workspace referral code.' });
      return res.json(me);
    }
  );

  // =========================================================================
  // GET /growth — aggregate
  // =========================================================================
  router.get(
    '/growth',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const cid = req.companyId!;
      const [jobsRes, designsRes, quotesRes, customersRes, referenceRes, logs, handoversRes, installsRes] =
        await Promise.all([
          admin.from('jobs').select('*').eq('company_id', cid).is('archived_at', null),
          admin.from('designs').select('*').eq('company_id', cid),
          admin.from('quotes').select('*').eq('company_id', cid),
          admin
            .from('customers')
            .select('*')
            .eq('company_id', cid)
            .is('deleted_at', null)
            .order('created_at', { ascending: false }),
          admin.from('reference_battery_factors').select('*'),
          loadGrowthLogs(admin, cid),
          admin.from('handovers').select('job_id').eq('company_id', cid),
          admin.from('installs').select('job_id, install_date').eq('company_id', cid),
        ]);

      for (const result of [jobsRes, designsRes, quotesRes, customersRes]) {
        if (result.error) {
          if (isMissingSchemaError(result.error)) return migrationRequired(res);
          return res.status(500).json({ error: result.error.message });
        }
      }
      if (logs.error || !logs.state) {
        if (isMissingSchemaError(logs.error)) return migrationRequired(res);
        return res
          .status(500)
          .json({ error: (logs.error as { message?: string })?.message || 'Growth data failed to load.' });
      }

      const jobs = (jobsRes.data as Row[]) || [];
      const designs = (designsRes.data as Row[]) || [];
      const quotes = (quotesRes.data as Row[]) || [];
      const customers = (customersRes.data as Row[]) || [];
      const referenceRows = referenceRes.error ? [] : ((referenceRes.data as Row[]) || []);
      const { source: batteryScheduleSource } = batteryFactorRowsOrFallback(referenceRows);
      const stcPriceAud =
        req.company!.stc_price_aud !== null && req.company!.stc_price_aud !== undefined
          ? Number(req.company!.stc_price_aud)
          : null;
      const profiles = logs.state.profilesByCustomerId;

      const installDatesByJobId: Record<string, string | null> = {};
      for (const row of ((installsRes.data as Row[]) || [])) {
        installDatesByJobId[String(row.job_id)] = row.install_date
          ? String(row.install_date).slice(0, 10)
          : null;
      }
      const rebateAlerts = computeRebateAlerts({
        jobs,
        designs,
        quotes,
        customers,
        batteryFactorRows: referenceRows,
        stcPriceAud,
        installDatesByJobId,
      });
      const followUpQueue = computeFollowUpQueue({
        jobs,
        quotes,
        customers,
        profilesByCustomerId: profiles,
      });
      const retrofitCandidates = computeRetrofitCandidates({
        jobs,
        designs,
        customers,
        profilesByCustomerId: profiles,
      });
      const jobNumberById = new Map(jobs.map((job) => [String(job.id), String(job.job_number || '')]));
      const portalLinks = logs.state.portalRows.map((row) => portalLinkMetadata(row, jobNumberById));

      const handoverJobIds = new Set(
        ((handoversRes.data as Row[]) || []).map((h) => String(h.job_id))
      );
      const customerNameById = new Map(
        customers.map((c) => [String(c.id), `${c.first_name || ''} ${c.last_name || ''}`.trim()])
      );
      return res.json({
        settings: logs.state.settings,
        rebateAlerts,
        followUpQueue: followUpQueue.map((item) => ({
          ...item,
          key: item.id,
          day: item.dayOffset,
          status: item.daysOverdue > 0 ? 'OVERDUE' : 'DUE',
        })),
        retrofitCandidates: retrofitCandidates.map((c) => ({
          ...c,
          lastJobNumber: c.jobNumber,
          existingSystemKw: c.existingSystemKw ?? c.systemKw,
        })),
        customers: customers.map((customer) => {
          const profile = profiles[customer.id] || { ...DEFAULT_CUSTOMER_GROWTH_PROFILE };
          return {
            ...customerShape(customer, profile),
            ...profile,
            hasHandover: jobs.some(
              (job) => String(job.customer_id) === String(customer.id) && handoverJobIds.has(String(job.id))
            ),
          };
        }),
        jobs: jobs.map((job) => ({
          id: job.id,
          jobNumber: job.job_number || '',
          customerName: customerNameById.get(String(job.customer_id)) || '',
          status: job.status,
        })),
        portalLinks,
        aiConfigured: aiConfigured(),
        summary: {
          rebateAlertCount: rebateAlerts.length,
          rebateValueAtRiskAud:
            stcPriceAud === null
              ? null
              : Math.round(
                  rebateAlerts.reduce((sum, alert) => sum + (alert.valueAtRiskAud || 0), 0) * 100
                ) / 100,
          followUpDueCount: followUpQueue.length,
          retrofitCandidateCount: retrofitCandidates.length,
          customerCount: customers.length,
          activePortalLinkCount: portalLinks.filter((link) => link.status === 'ACTIVE').length,
          stcPriceAud,
          batteryScheduleSource,
          googleReviewUrlConfigured: Boolean(logs.state.settings.googleReviewUrl),
        },
        generatedAt: new Date().toISOString(),
      });
    }
  );

  // =========================================================================
  // POST /growth/settings — settings:edit
  // =========================================================================
  router.post(
    '/growth/settings',
    requireAuth,
    requireCompany,
    requirePerm('settings:edit'),
    rateLimit(30, 60_000),
    async (req: AuthedRequest, res) => {
      const parsed = settingsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message });
      }
      const rawUrl = parsed.data.googleReviewUrl ?? parsed.data.google_review_url ?? null;
      const googleReviewUrl = rawUrl && rawUrl.trim() ? rawUrl.trim() : null;
      if (googleReviewUrl) {
        // Re-validate the snake_case alias with the same rule.
        try {
          const url = new URL(googleReviewUrl);
          if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('protocol');
        } catch {
          return res.status(400).json({ error: 'googleReviewUrl must be a valid http(s) URL.' });
        }
      }

      const admin = getAdminClient();
      const logs = await loadGrowthLogs(admin, req.companyId!);
      if (logs.error || !logs.state) {
        if (isMissingSchemaError(logs.error)) return migrationRequired(res);
        return res.status(500).json({ error: 'Growth settings failed to load.' });
      }
      const { error } = await upsertGrowthLog(admin, req.companyId!, logs.state.settingsRow, {
        customer_id: null,
        job_id: null,
        channel: 'NOTE',
        direction: 'INTERNAL',
        subject: GROWTH_SETTINGS_SUBJECT,
        body: JSON.stringify({
          v: 1,
          googleReviewUrl,
          updatedAt: new Date().toISOString(),
          updatedBy: req.companyUser!.id,
        }),
        recipient: '',
        status: 'LOGGED',
        created_by: req.companyUser!.id,
      });
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: (error as { message: string }).message });
      }
      await writeAuditLog({
        companyId: req.companyId!,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'GROWTH_SETTINGS_UPDATED',
        newValue: { googleReviewUrlConfigured: Boolean(googleReviewUrl) },
      });
      return res.json({ settings: { googleReviewUrl } satisfies GrowthSettings });
    }
  );

  // =========================================================================
  // POST /growth/follow-ups/generate — day 1/3/7 lead_tasks, deduped
  // =========================================================================
  router.post(
    '/growth/follow-ups/generate',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(10, 60_000),
    async (req: AuthedRequest, res) => {
      if (blockViewer(req, res)) return;
      const admin = getAdminClient();
      const cid = req.companyId!;
      const [jobsRes, quotesRes, customersRes, tasksRes, logs] = await Promise.all([
        admin.from('jobs').select('*').eq('company_id', cid).is('archived_at', null),
        admin.from('quotes').select('*').eq('company_id', cid),
        admin.from('customers').select('*').eq('company_id', cid).is('deleted_at', null),
        admin.from('lead_tasks').select('id, notes, status').eq('company_id', cid).limit(5000),
        loadGrowthLogs(admin, cid),
      ]);
      for (const result of [jobsRes, quotesRes, customersRes, tasksRes]) {
        if (result.error) {
          if (isMissingSchemaError(result.error)) return migrationRequired(res);
          return res.status(500).json({ error: result.error.message });
        }
      }
      if (logs.error || !logs.state) {
        if (isMissingSchemaError(logs.error)) return migrationRequired(res);
        return res.status(500).json({ error: 'Growth data failed to load.' });
      }

      const specs = followUpTaskSpecs({
        jobs: (jobsRes.data as Row[]) || [],
        quotes: (quotesRes.data as Row[]) || [],
        customers: (customersRes.data as Row[]) || [],
        profilesByCustomerId: logs.state.profilesByCustomerId,
      });
      const existingMarkers = new Set(
        ((tasksRes.data as Row[]) || [])
          .map((task) => followUpMarkerFromNotes(task.notes))
          .filter((marker): marker is string => Boolean(marker))
      );

      const skippedOptOut = specs.filter((spec) => spec.optOut);
      const eligible = specs.filter((spec) => !spec.optOut);
      const toCreate = eligible.filter((spec) => !existingMarkers.has(spec.marker));
      const skippedExistingCount = eligible.length - toCreate.length;

      let created: Row[] = [];
      if (toCreate.length > 0) {
        const { data, error } = await admin
          .from('lead_tasks')
          .insert(
            toCreate.map((spec) => ({
              company_id: cid,
              customer_id: spec.customerId,
              job_id: spec.jobId,
              assigned_user_id: null,
              title: spec.title,
              due_at: spec.dueAt,
              status: 'OPEN',
              notes:
                `${spec.marker} Auto-generated day ${spec.dayOffset} ${spec.kind.toLowerCase()} ` +
                'follow-up. Nothing has been sent to the customer.',
            }))
          )
          .select('*');
        if (error) {
          if (isMissingSchemaError(error)) return migrationRequired(res);
          return res.status(500).json({ error: error.message });
        }
        created = (data as Row[]) || [];
      }

      await writeAuditLog({
        companyId: cid,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'GROWTH_FOLLOW_UPS_GENERATED',
        newValue: {
          createdCount: created.length,
          skippedExistingCount,
          skippedOptOutCount: skippedOptOut.length,
        },
      });
      return res.json({
        created,
        createdCount: created.length,
        skippedExistingCount,
        skippedOptOutCount: skippedOptOut.length,
        consideredCount: specs.length,
      });
    }
  );

  // =========================================================================
  // PATCH /growth/customers/:id/profile
  // =========================================================================
  router.patch(
    '/growth/customers/:id/profile',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(30, 60_000),
    async (req: AuthedRequest, res) => {
      if (blockViewer(req, res)) return;
      const parsed = profileSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message });
      }
      if (Object.keys(parsed.data).length === 0) {
        return res.status(400).json({
          error:
            'Provide at least one of referralSource, referralStatus, reviewStatus, optOut, retrofitStatus.',
        });
      }
      const admin = getAdminClient();
      const cid = req.companyId!;
      const { data: customer } = await admin
        .from('customers')
        .select('*')
        .eq('company_id', cid)
        .eq('id', req.params.id)
        .is('deleted_at', null)
        .maybeSingle();
      if (!customer) return res.status(404).json({ error: 'Customer not found.' });

      const logs = await loadGrowthLogs(admin, cid);
      if (logs.error || !logs.state) {
        if (isMissingSchemaError(logs.error)) return migrationRequired(res);
        return res.status(500).json({ error: 'Growth data failed to load.' });
      }
      const existing =
        logs.state.profilesByCustomerId[customer.id] || { ...DEFAULT_CUSTOMER_GROWTH_PROFILE };
      const profile: CustomerGrowthProfile = {
        referralSource:
          parsed.data.referralSource !== undefined
            ? parsed.data.referralSource?.trim() || null
            : existing.referralSource,
        referralStatus:
          (parsed.data.referralStatus as CustomerGrowthProfile['referralStatus']) ??
          existing.referralStatus,
        reviewStatus:
          (parsed.data.reviewStatus as CustomerGrowthProfile['reviewStatus']) ??
          existing.reviewStatus,
        optOut: parsed.data.optOut ?? existing.optOut,
        retrofitStatus:
          (parsed.data.retrofitStatus as CustomerGrowthProfile['retrofitStatus']) ??
          existing.retrofitStatus,
      };

      const { error } = await upsertGrowthLog(
        admin,
        cid,
        logs.state.profileRowByCustomerId[customer.id] || null,
        {
          customer_id: customer.id,
          job_id: null,
          channel: 'NOTE',
          direction: 'INTERNAL',
          subject: GROWTH_CUSTOMER_PROFILE_SUBJECT,
          body: JSON.stringify({
            v: 1,
            ...profile,
            updatedAt: new Date().toISOString(),
            updatedBy: req.companyUser!.id,
          }),
          recipient: '',
          status: 'LOGGED',
          created_by: req.companyUser!.id,
        }
      );
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: (error as { message: string }).message });
      }
      await writeAuditLog({
        companyId: cid,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'GROWTH_CUSTOMER_PROFILE_UPDATED',
        newValue: { customerId: customer.id, ...profile },
      });
      const shaped = customerShape(customer as Row, profile);
      return res.json({ customer: shaped, profile, referralCode: shaped.referralCode });
    }
  );

  // =========================================================================
  // POST /growth/customers/:id/draft — template + optional AI, never sent
  // =========================================================================
  router.post(
    '/growth/customers/:id/draft',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(10, 60_000),
    async (req: AuthedRequest, res) => {
      if (blockViewer(req, res)) return;
      const parsed = draftSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'kind must be review, referral, retrofit or followup.',
        });
      }
      const kind = parsed.data.kind as (typeof GROWTH_DRAFT_KINDS)[number];
      const admin = getAdminClient();
      const cid = req.companyId!;
      const { data: customer } = await admin
        .from('customers')
        .select('*')
        .eq('company_id', cid)
        .eq('id', req.params.id)
        .is('deleted_at', null)
        .maybeSingle();
      if (!customer) return res.status(404).json({ error: 'Customer not found.' });

      const logs = await loadGrowthLogs(admin, cid);
      if (logs.error || !logs.state) {
        if (isMissingSchemaError(logs.error)) return migrationRequired(res);
        return res.status(500).json({ error: 'Growth data failed to load.' });
      }
      const profile =
        logs.state.profilesByCustomerId[customer.id] || { ...DEFAULT_CUSTOMER_GROWTH_PROFILE };
      if (profile.optOut) {
        return res.status(409).json({
          code: 'CUSTOMER_OPTED_OUT',
          error: 'This customer has opted out of growth outreach. No draft was created.',
        });
      }

      // Optional job context; otherwise the customer's most recent job.
      let job: Row | null = null;
      const requestedJobId = parsed.data.jobId || parsed.data.job_id;
      if (requestedJobId) {
        job = await requireAccessibleJob(req, res, requestedJobId);
        if (!job) return;
        if (job.customer_id !== customer.id) {
          return res.status(404).json({ error: 'Job not found for this customer.' });
        }
      } else {
        const { data } = await admin
          .from('jobs')
          .select('*')
          .eq('company_id', cid)
          .eq('customer_id', customer.id)
          .is('archived_at', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        job = (data as Row) || null;
      }
      let systemKw: number | null = null;
      if (job) {
        const { data: design } = await admin
          .from('designs')
          .select('system_kw')
          .eq('company_id', cid)
          .eq('job_id', job.id)
          .maybeSingle();
        systemKw = design ? Number(design.system_kw) || null : null;
      }

      const context = {
        customerFirstName: customer.first_name || null,
        companyName: req.company!.name,
        googleReviewUrl: logs.state.settings.googleReviewUrl,
        referralCode: referralCodeForCustomer(String(customer.id)),
        suburb: job?.suburb || customer.suburb || null,
        systemKw,
      };
      const template = buildGrowthDraft(kind, context);
      let body = template.body;
      let source: 'AI' | 'TEMPLATE' = 'TEMPLATE';
      const configured = aiConfigured();
      if (configured) {
        try {
          const aiBody = await mercuryChat(
            'You write short, honest customer outreach drafts for Australian solar installers. Never invent facts.',
            growthDraftPrompt(kind, context)
          );
          if (aiBody.trim()) {
            body = aiBody.trim();
            source = 'AI';
            // The exact link/code must survive the rewrite.
            if (kind === 'review' && context.googleReviewUrl && !body.includes(context.googleReviewUrl)) {
              body += `\n\n${context.googleReviewUrl}`;
            }
            if (kind === 'referral' && !body.includes(context.referralCode)) {
              body += `\n\nYour referral code is ${context.referralCode}.`;
            }
          }
        } catch {
          // AI unavailable/unconfigured upstream: fall back to the template.
          body = template.body;
          source = 'TEMPLATE';
        }
      }

      return res.json({
        kind,
        customerId: customer.id,
        subject: template.subject,
        draft: body,
        body,
        source,
        aiUsed: source === 'AI',
        aiConfigured: configured,
        autoSent: false,
        note: 'Draft only — review and edit before sending manually. Nothing has been sent.',
      });
    }
  );

  // =========================================================================
  // POST /jobs/:id/portal-link — raw token returned once, hash stored
  // =========================================================================
  router.post(
    '/jobs/:id/portal-link',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(20, 60_000),
    async (req: AuthedRequest, res) => {
      if (blockViewer(req, res)) return;
      const job = await requireAccessibleJob(req, res, req.params.id);
      if (!job) return;
      const admin = getAdminClient();
      const token = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const expiresAt = portalLinkExpiresAt();
      const { data, error } = await admin
        .from('communication_logs')
        .insert({
          company_id: req.companyId!,
          customer_id: job.customer_id || null,
          job_id: job.id,
          channel: 'PORTAL',
          direction: 'INTERNAL',
          subject: GROWTH_PORTAL_LINK_SUBJECT,
          body: JSON.stringify({
            v: 1,
            tokenHash,
            expiresAt,
            revokedAt: null,
            createdBy: req.companyUser!.id,
          }),
          recipient: '',
          status: 'ACTIVE',
          created_by: req.companyUser!.id,
        })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: job.id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'GROWTH_PORTAL_LINK_CREATED',
        newValue: { expiresAt },
      });
      const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
      const portalUrl = `${appUrl}/portal/${token}`;
      return res.status(201).json({
        portalLink: portalLinkMetadata(
          data as Row,
          new Map([[String(job.id), String(job.job_number || '')]])
        ),
        // Raw token returned once to the staff member who created it; only
        // its SHA-256 hash is stored.
        token,
        portalUrl,
        url: portalUrl,
        expiresAt,
      });
    }
  );

  // =========================================================================
  // PATCH /growth/portal-links/:id/revoke
  // =========================================================================
  router.patch(
    '/growth/portal-links/:id/revoke',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(30, 60_000),
    async (req: AuthedRequest, res) => {
      if (blockViewer(req, res)) return;
      const admin = getAdminClient();
      const cid = req.companyId!;
      const { data: row, error: loadError } = await admin
        .from('communication_logs')
        .select('*')
        .eq('company_id', cid)
        .eq('id', req.params.id)
        .eq('channel', 'PORTAL')
        .eq('subject', GROWTH_PORTAL_LINK_SUBJECT)
        .maybeSingle();
      if (loadError && isMissingSchemaError(loadError)) return migrationRequired(res);
      const record = row ? parsePortalLinkRecord((row as Row).body) : null;
      if (!row || !record) return res.status(404).json({ error: 'Portal link not found.' });

      let current = row as Row;
      if (!record.revokedAt) {
        const revokedAt = new Date().toISOString();
        const { data, error } = await admin
          .from('communication_logs')
          .update({
            body: JSON.stringify({ v: 1, ...record, revokedAt }),
            status: 'REVOKED',
          })
          .eq('company_id', cid)
          .eq('id', row.id)
          .select('*')
          .single();
        if (error) {
          if (isMissingSchemaError(error)) return migrationRequired(res);
          return res.status(500).json({ error: error.message });
        }
        current = data as Row;
        await writeAuditLog({
          companyId: cid,
          jobId: current.job_id || null,
          userId: req.companyUser!.id,
          userName: req.companyUser!.full_name,
          action: 'GROWTH_PORTAL_LINK_REVOKED',
          newValue: { portalLinkId: current.id },
        });
      }
      const jobNumberById = new Map<string, string>();
      if (current.job_id) {
        const { data: job } = await admin
          .from('jobs')
          .select('id, job_number')
          .eq('company_id', cid)
          .eq('id', current.job_id)
          .maybeSingle();
        if (job) jobNumberById.set(String(job.id), String(job.job_number || ''));
      }
      return res.json({ portalLink: portalLinkMetadata(current, jobNumberById) });
    }
  );

  // =========================================================================
  // GET /public/portal/:token — rate-limited, no sensitive data
  // =========================================================================
  router.get('/public/portal/:token', rateLimit(30, 60_000), async (req, res) => {
    const unavailable = () =>
      res.status(404).json({ error: 'This portal link is not available.' });
    const token = String(req.params.token || '');
    if (token.length < 20 || token.length > 200) return unavailable();
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

    const admin = getAdminClient();
    const { data: rows, error } = await admin
      .from('communication_logs')
      .select('*')
      .eq('channel', 'PORTAL')
      .eq('subject', GROWTH_PORTAL_LINK_SUBJECT)
      .ilike('body', `%${tokenHash}%`)
      .limit(5);
    if (error) {
      if (isMissingSchemaError(error)) return migrationRequired(res);
      return unavailable();
    }
    const row = ((rows as Row[]) || []).find((candidate) => {
      const record = parsePortalLinkRecord(candidate.body);
      if (!record) return false;
      const stored = Buffer.from(record.tokenHash);
      const presented = Buffer.from(tokenHash);
      return stored.length === presented.length && crypto.timingSafeEqual(stored, presented);
    });
    if (!row) return unavailable();
    const record = parsePortalLinkRecord(row.body)!;
    if (portalLinkStatus(record) !== 'ACTIVE') return unavailable();

    const companyId = String(row.company_id);
    const jobId = String(row.job_id || '');
    const [companyRes, jobRes] = await Promise.all([
      admin.from('companies').select('id, name').eq('id', companyId).maybeSingle(),
      admin
        .from('jobs')
        .select('id, job_number, status, suburb, state, scheduled_date, created_at')
        .eq('company_id', companyId)
        .eq('id', jobId)
        .maybeSingle(),
    ]);
    if (!companyRes.data || !jobRes.data) return unavailable();
    const job = jobRes.data as Row;

    const [designRes, quoteRes, contractRes, dnspRes, installRes, handoverRes] =
      await Promise.all([
        admin
          .from('designs')
          .select('system_kw, battery_kwh')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .maybeSingle(),
        admin
          .from('quotes')
          .select('status, accepted_at, version')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .order('version', { ascending: false })
          .limit(1)
          .maybeSingle(),
        admin
          .from('contracts')
          .select('signed_at')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .maybeSingle(),
        admin
          .from('dnsps_applications')
          .select('status')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .maybeSingle(),
        admin
          .from('installs')
          .select('install_date, is_complete')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .maybeSingle(),
        admin
          .from('handovers')
          .select('generated_at, sent_at')
          .eq('company_id', companyId)
          .eq('job_id', jobId)
          .maybeSingle(),
      ]);

    const design = designRes.data as Row | null;
    const quote = quoteRes.data as Row | null;
    const timeline = buildPortalTimeline({
      jobStatus: String(job.status),
      createdAt: job.created_at || null,
      scheduledDate: job.scheduled_date || null,
      quoteStatus: quote?.status || null,
      quoteAcceptedAt: quote?.accepted_at || null,
      contractSignedAt: (contractRes.data as Row | null)?.signed_at || null,
      dnspStatus: (dnspRes.data as Row | null)?.status || null,
      installDate: (installRes.data as Row | null)?.install_date || null,
      installComplete: Boolean((installRes.data as Row | null)?.is_complete),
      handoverAt:
        (handoverRes.data as Row | null)?.sent_at ||
        (handoverRes.data as Row | null)?.generated_at ||
        null,
    });

    const { data: portalCustomer } = await admin
      .from('customers')
      .select('first_name')
      .eq('company_id', companyId)
      .eq('id', String(row.customer_id || ''))
      .maybeSingle();
    const portalPayload = {
        companyName: companyRes.data.name,
        customerFirstName: (portalCustomer as Row | null)?.first_name || 'there',
        jobNumber: job.job_number,
        stage: job.status,
        status: job.status,
        suburb: job.suburb || null,
        state: job.state || null,
        systemKw: design ? Number(design.system_kw) || null : null,
        batteryKwh: design ? Number(design.battery_kwh) || null : null,
        scheduledDate: job.scheduled_date || null,
        timeline: timeline.map((stage) => ({ ...stage, date: stage.at })),
        expiresAt: record.expiresAt,
    };
    return res.json({ ...portalPayload, portal: portalPayload });
  });
}

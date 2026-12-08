import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express, { Router, type Response } from 'express';
import multer from 'multer';
import {
  addBusinessDays,
  calculateQuote,
  canTransitionJobStatus,
  evaluateDnspExportLimit,
  evaluateStcEvidencePack,
  getQuotePriceBlocker,
  getAccreditationExpiryStatus,
  isDuplicateSerial,
  resolveQuotePricingDate,
  round2,
  summarizeReferenceHealth,
  validateJobStageTransition,
} from '../src/shared/compliance.ts';
import type {
  Accreditation,
  CompanyUser,
  JobBundle,
  JobStatus,
  PhotoCategory,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceDnsp,
  ReferenceZoneRating,
} from '../src/shared/types.ts';
import {
  evaluatePreLodgementChecks,
  findCrossJobSerialReuse,
  type CrossJobSerial,
  type PreLodgementResult,
  type PreLodgementSignoff,
} from '../src/shared/preLodgement.ts';
import {
  accreditationSchema,
  complaintCreateSchema,
  createCompanySchema,
  createJobSchema,
  createQuoteSchema,
  customerSchema,
  designSchema,
  dnspSchema,
  equipmentLibrarySchema,
  handoverSchema,
  installUpdateSchema,
  inviteMemberSchema,
  normalizeAbn,
  invoiceCreateSchema,
  invoicePaySchema,
  priceBookSchema,
  referenceBatterySchema,
  referenceDeemingSchema,
  referenceDnspSchema,
  referenceStateSchemeSchema,
  referenceZoneSchema,
  scheduleInstallSchema,
  serialItemSchema,
  serviceCreateSchema,
  signContractSchema,
  siteSurveySchema,
  surveyCompletionBlockers,
  stateSchemeUpsertSchema,
  stcUpdateSchema,
  updateCompanySchema,
  updateCustomerSchema,
  updateDepositSchema,
} from '../src/shared/validators.ts';
import {
  createPaddleTransaction,
  exchangeXeroCodeForTokens,
  getPaddlePlans,
  getXeroOAuthConnectUrl,
  sendTransactionalEmail,
  verifyPaddleWebhookSignature,
} from './integrations.ts';
import { createAcceptanceSnapshot } from './acceptance.ts';
import {
  encryptTokenPayload,
  reducePaddleSubscriptionEvent,
  serializeEncryptedTokenPayload,
  verifyOAuthState,
} from './integrationLifecycle.ts';
import { registerGapRoutes } from './gapRoutes.ts';
import { loadGrowthRebateAlerts, registerGrowthRoutes } from './growthRoutes.ts';
import { registerCsvImportRoutes } from './csvImport.ts';
import { registerCronBackupRoute } from './cronBackup.ts';
import { registerMarketingSendRoute } from './marketingSend.ts';
import { registerPlatformAdminRoutes } from './platformAdmin.ts';
import {
  ABN_ALREADY_REGISTERED_MESSAGE,
  findDuplicateAbnCompany,
  normalizeTrialEmail,
  trialEligibility,
  type TrialClaimRow,
  type TrialCompanyRow,
  type TrialOwnerRow,
} from './trialGuard.ts';
import {
  MIGRATION_REQUIRED_MESSAGE,
  billingAccessForCompany,
  contractSnapshot,
  deriveInvoiceState,
  encryptionKeyMaterial,
  isMissingSchemaError,
  jobDecisionForCompany,
  ledgerFromRows,
  paddleCompanyPatch,
  priceIdToPlanFromEnv,
  quoteSnapshot,
  roundAud,
  seatDecisionForCompany,
  subscriptionStateFromCompany,
  xeroConfiguration,
  type Row,
} from './gapClosure.ts';
import { audToCents, centsToAud, planInvoice, MoneyError } from '../src/shared/money.ts';
import { xeroReadiness } from '../src/shared/readiness.ts';
import { AuthedRequest, isPlatformAdmin, rateLimit, requireAuth, requireCompany, requirePerm, requirePlatformAdmin, writeAuditLog } from './middleware.ts';
import {
  generateContractPdf,
  generateHandoverPdf,
  generateInvoicePdf,
  generateQuotePdf,
  generateStcPackPdf,
} from './pdf.ts';
import { z } from 'zod';
import {
  ensurePrivateStorageBucket,
  formatDbError,
  getAdminClient,
  getPublicAppConfig,
  PRIVATE_BUCKET,
} from './supabase.ts';
import { seedOfficialReferenceDataIfEmpty } from './referenceSeed.ts';
import { sanitizeHandoverRecord, serializeMonitoringPortalDetails } from '../src/shared/monitoring.ts';
import { parseJpegExif } from '../src/shared/exif.ts';
import { resolvePhotoUploadEvidence } from '../src/shared/evidence.ts';
import {
  INSTALLER_REFERRAL_USER_METADATA_KEY,
  parseInstallerReferralCode,
} from '../src/shared/installerReferral.ts';
import {
  PLAN_INTENT_USER_METADATA_KEY,
  parsePlanIntent,
} from '../src/shared/planIntent.ts';
import {
  AI_DISCLAIMER,
  AiNotConfiguredError,
  AiUpstreamError,
  followUpPrompt,
  mercuryChat,
  nextActionsPrompt,
  runPhotoQc,
  type FollowUpKind,
} from './ai.ts';
import { buildEvidencePack, type PackPhotoFile } from './evidencePack.ts';
import { clearOtp, getOtpHmacSecret, issueOtp, verifyOtp } from './authOtp.ts';
import {
  buildHandoverEmail,
  buildInvoiceEmail,
  buildOtpLoginEmail,
  buildPasswordResetEmail,
  buildQuoteEmail,
  buildTeamInviteEmail,
  buildTestEmail,
  buildWelcomeEmail,
} from './emailTemplates.ts';

function formatAudAmount(value: number): string {
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(
    Number.isFinite(value) ? value : 0
  );
}

type AdminClient = ReturnType<typeof getAdminClient>;

function escapeIlikeExact(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function isAbnUniqueViolation(error: unknown): boolean {
  const err = error as { code?: string; message?: string; details?: string } | null;
  return (
    err?.code === '23505' &&
    `${err.message || ''} ${err.details || ''}`.toLowerCase().includes('abn')
  );
}

/**
 * Companies with this normalized ABN. Uses the generated
 * abn_normalized column + unique index from migration 005 when present;
 * before that migration, falls back to normalizing stored ABNs in JS
 * (bounded scan — the unique index is the scalable path).
 */
async function findCompaniesByNormalizedAbn(
  admin: AdminClient,
  abn: string,
  excludeCompanyId?: string | null
): Promise<TrialCompanyRow[]> {
  const normalized = normalizeAbn(abn);
  const indexed = await admin
    .from('companies')
    .select('id, abn, email')
    .eq('abn_normalized', normalized);
  if (!indexed.error) {
    return findDuplicateAbnCompany(indexed.data || [], normalized, excludeCompanyId)
      ? (indexed.data || []).filter(
          (row: TrialCompanyRow) => String(row.id ?? '') !== String(excludeCompanyId ?? '')
        )
      : [];
  }
  if (!isMissingSchemaError(indexed.error)) throw indexed.error;
  const { data, error } = await admin
    .from('companies')
    .select('id, abn, email')
    .range(0, 9999);
  if (error) throw error;
  return (data || []).filter(
    (row: TrialCompanyRow) =>
      normalizeAbn(row.abn) === normalized &&
      String(row.id ?? '') !== String(excludeCompanyId ?? '')
  );
}

async function loadTrialPriorRows(
  admin: AdminClient,
  input: { abn: string; ownerAuthId: string; emails: string[] }
): Promise<{
  duplicateCompanies: TrialCompanyRow[];
  priorCompanies: TrialCompanyRow[];
  priorOwners: TrialOwnerRow[];
  priorClaims: TrialClaimRow[];
}> {
  const emails = [...new Set(input.emails.map(normalizeTrialEmail).filter(Boolean))];
  const claimQuery = async (
    column: string,
    value: string
  ): Promise<TrialClaimRow[]> => {
    const { data, error } = await admin
      .from('trial_claims')
      .select('normalized_abn, owner_auth_id, owner_email, business_email')
      .eq(column, value);
    if (error) {
      // Pre-migration-005: companies/users checks below still apply.
      if (isMissingSchemaError(error)) return [];
      throw error;
    }
    return data || [];
  };

  const [
    duplicateCompanies,
    companiesByEmail,
    ownersByAuth,
    ownersByEmail,
    claims,
  ] = await Promise.all([
    findCompaniesByNormalizedAbn(admin, input.abn),
    Promise.all(
      emails.map(async (email) => {
        const { data, error } = await admin
          .from('companies')
          .select('id, abn, email')
          .ilike('email', escapeIlikeExact(email));
        if (error) throw error;
        return data || [];
      })
    ).then((rows) => rows.flat()),
    admin
      .from('users')
      .select('company_id, auth_id, email, role')
      .eq('role', 'OWNER')
      .eq('auth_id', input.ownerAuthId)
      .then(({ data, error }) => {
        if (error) throw error;
        return data || [];
      }),
    Promise.all(
      emails.map(async (email) => {
        const { data, error } = await admin
          .from('users')
          .select('company_id, auth_id, email, role')
          .eq('role', 'OWNER')
          .ilike('email', escapeIlikeExact(email));
        if (error) throw error;
        return data || [];
      })
    ).then((rows) => rows.flat()),
    Promise.all([
      claimQuery('normalized_abn', normalizeAbn(input.abn)),
      claimQuery('owner_auth_id', input.ownerAuthId),
      ...emails.flatMap((email) => [
        claimQuery('owner_email', email),
        claimQuery('business_email', email),
      ]),
    ]).then((rows) => rows.flat()),
  ]);

  const priorCompanies = [
    ...new Map(
      [...duplicateCompanies, ...companiesByEmail].map((row) => [String(row.id), row])
    ).values(),
  ];
  return {
    duplicateCompanies,
    priorCompanies,
    priorOwners: [...ownersByAuth, ...ownersByEmail],
    priorClaims: claims,
  };
}

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'application/pdf',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_UPLOAD_MIMES.has(file.mimetype)) {
      return cb(new Error('Unsupported file type. Allowed: JPEG, PNG, WEBP, HEIC, PDF (max 20MB).'));
    }
    cb(null, true);
  },
});

async function loadJobBundle(companyId: string, jobId: string): Promise<JobBundle | null> {
  const admin = getAdminClient();
  const { data: job, error: jobErr } = await admin
    .from('jobs')
    .select('*')
    .eq('company_id', companyId)
    .eq('id', jobId)
    .single();
  if (jobErr || !job) return null;

  const [
    custRes,
    surveyRes,
    designRes,
    quotesRes,
    contractRes,
    dnspRes,
    installRes,
    equipRes,
    photosRes,
    stcRes,
    schemesRes,
    handoverRes,
    invRes,
    servRes,
    compRes,
    auditRes,
    accRes,
  ] = await Promise.all([
    admin.from('customers').select('*').eq('company_id', companyId).eq('id', job.customer_id).maybeSingle(),
    admin.from('site_surveys').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('designs').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('quotes').select('*').eq('company_id', companyId).eq('job_id', jobId).order('version', { ascending: false }),
    admin.from('contracts').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('dnsps_applications').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('installs').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('equipment_items').select('*').eq('company_id', companyId).eq('job_id', jobId).order('scanned_at', { ascending: true }),
    admin.from('evidence_photos').select('*').eq('company_id', companyId).eq('job_id', jobId).order('created_at', { ascending: true }),
    admin.from('stc_claims').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('state_schemes').select('*').eq('company_id', companyId).eq('job_id', jobId),
    admin.from('handovers').select('*').eq('company_id', companyId).eq('job_id', jobId).maybeSingle(),
    admin.from('invoices').select('*').eq('company_id', companyId).eq('job_id', jobId).order('created_at', { ascending: false }),
    admin.from('services').select('*').eq('company_id', companyId).eq('job_id', jobId).order('due_date', { ascending: true }),
    admin.from('complaints').select('*').eq('company_id', companyId).eq('job_id', jobId).order('raised_at', { ascending: false }),
    admin.from('audit_logs').select('*').eq('company_id', companyId).eq('job_id', jobId).order('created_at', { ascending: false }).limit(100),
    admin.from('accreditations').select('*').eq('company_id', companyId),
  ]);

  const accList = (accRes.data || []) as Accreditation[];
  const installerAccreditation = job.assigned_installer_id
    ? accList.find((a) => a.id === job.assigned_installer_id) ?? null
    : null;
  const designerAccreditation = job.assigned_designer_id
    ? accList.find((a) => a.id === job.assigned_designer_id) ?? null
    : null;

  // Generate signed URLs for private evidence photos
  const rawPhotos = (photosRes.data || []) as Array<Record<string, unknown>>;
  const photos = await Promise.all(
    rawPhotos.map(async (p) => {
      const storagePath = String(p.storage_path || '');
      let signed_url: string | undefined;
      if (storagePath) {
        const { data: signed } = await admin.storage.from(PRIVATE_BUCKET).createSignedUrl(storagePath, 3600);
        signed_url = signed?.signedUrl;
      }
      return { ...p, signed_url };
    })
  );

  return {
    job,
    customer: custRes.data || null,
    survey: surveyRes.data || null,
    design: designRes.data || null,
    quotes: quotesRes.data || [],
    contract: contractRes.data || null,
    dnsp: dnspRes.data || null,
    install: installRes.data || null,
    equipment: equipRes.data || [],
    photos: photos as JobBundle['photos'],
    stcClaim: stcRes.data || null,
    stateSchemes: schemesRes.data || [],
    handover: handoverRes.data ? (sanitizeHandoverRecord(handoverRes.data) as JobBundle['handover']) : null,
    invoices: invRes.data || [],
    services: servRes.data || [],
    complaints: compRes.data || [],
    auditLogs: auditRes.data || [],
    installerAccreditation,
    designerAccreditation,
  };
}


/**
 * Central job-access guard. Company membership alone is not enough for a
 * job-child route: the job itself must belong to the caller's company.
 * INSTALLER users are additionally limited to jobs assigned to one of
 * their own accreditation records. Returning 404 for foreign/unassigned
 * jobs avoids confirming that another tenant's job exists.
 */
async function findAccessibleJob(req: AuthedRequest, jobId: string) {
  const admin = getAdminClient();
  const { data: job } = await admin
    .from('jobs')
    .select('*')
    .eq('company_id', req.companyId!)
    .eq('id', jobId)
    .maybeSingle();
  if (!job) return null;
  if (req.companyUser!.role === 'INSTALLER') {
    if (!job.assigned_installer_id) return null;
    const { data: accreditation } = await admin
      .from('accreditations')
      .select('id')
      .eq('company_id', req.companyId!)
      .eq('id', job.assigned_installer_id)
      .eq('user_id', req.companyUser!.id)
      .maybeSingle();
    if (!accreditation) return null;
  }
  return job;
}

async function requireAccessibleJob(req: AuthedRequest, res: Response, jobId: string) {
  const job = await findAccessibleJob(req, jobId);
  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return null;
  }
  return job;
}

async function loadAuthorizedJobBundle(req: AuthedRequest, res: Response, jobId: string): Promise<JobBundle | null> {
  const job = await requireAccessibleJob(req, res, jobId);
  if (!job) return null;
  const bundle = await loadJobBundle(req.companyId!, jobId);
  if (!bundle) {
    res.status(404).json({ error: 'Job not found.' });
    return null;
  }
  if (req.companyUser!.role === 'INSTALLER') {
    // Field users need the assigned job, design, install evidence and
    // customer/site context — not company financials or office records.
    return {
      ...bundle,
      quotes: [],
      contract: null,
      stcClaim: null,
      stateSchemes: [],
      handover: null,
      invoices: [],
      services: [],
      complaints: [],
      auditLogs: [],
    };
  }
  return bundle;
}

const PRE_LODGEMENT_SIGNOFF_ACTION = 'PRE_LODGEMENT_SIGNOFF';

/** Latest human pre-lodgement sign-off recorded for this job (audit log), if any. */
function latestPreLodgementSignoff(bundle: JobBundle): PreLodgementSignoff | null {
  const entry = bundle.auditLogs.find((log) => log.action === PRE_LODGEMENT_SIGNOFF_ACTION);
  if (!entry) return null;
  const value = entry.new_value_json as { passed?: number; failed?: number } | null;
  return {
    signedBy: entry.user_name,
    signedAt: entry.created_at,
    passed: typeof value?.passed === 'number' ? value.passed : 0,
    failed: typeof value?.failed === 'number' ? value.failed : 0,
  };
}

/**
 * Server-side pre-lodgement evaluation: reference rows for the STC formula
 * checks, other-job serials in this company for the reuse check, and the
 * latest human sign-off from the audit log. A reference/serial load failure
 * degrades those checks to NOT_CHECKED (never a fake PASS) rather than
 * failing the job load.
 */
async function computePreLodgementForJob(
  admin: AdminClient,
  companyId: string,
  bundle: JobBundle,
): Promise<PreLodgementResult> {
  const baseValidation = evaluateStcEvidencePack(bundle);
  let zoneRows: ReferenceZoneRating[] = [];
  let deemingRows: ReferenceDeeming[] = [];
  let batteryFactorRows: ReferenceBatteryFactor[] = [];
  let crossJobSerials: CrossJobSerial[] | null = null;
  try {
    const [zoneRes, deemRes, batRes] = await Promise.all([
      admin.from('reference_zone_ratings').select('*'),
      admin.from('reference_deeming').select('*'),
      admin.from('reference_battery_factors').select('*'),
    ]);
    zoneRows = (zoneRes.data || []) as ReferenceZoneRating[];
    deemingRows = (deemRes.data || []) as ReferenceDeeming[];
    batteryFactorRows = (batRes.data || []) as ReferenceBatteryFactor[];
  } catch {
    // Reference rows stay empty: the STC formula checks report NOT_CHECKED.
  }
  const serials = bundle.equipment.map((eq) => eq.serial_number);
  try {
    if (serials.length === 0) {
      crossJobSerials = [];
    } else {
      const { data: others } = await admin
        .from('equipment_items')
        .select('serial_number, job_id')
        .eq('company_id', companyId)
        .neq('job_id', bundle.job.id)
        .in(
          'serial_number',
          serials.map((s) => s.trim().toUpperCase()),
        );
      const otherList = (others || []) as Array<{ serial_number: string; job_id: string }>;
      const jobIds = [...new Set(otherList.map((o) => o.job_id))];
      const { data: jobs } = jobIds.length
        ? await admin.from('jobs').select('id, job_number').in('id', jobIds)
        : { data: [] as Array<{ id: string; job_number: string }> };
      const numberById = new Map(
        ((jobs || []) as Array<{ id: string; job_number: string }>).map((j) => [j.id, j.job_number]),
      );
      crossJobSerials = otherList.map((o) => ({
        serial_number: o.serial_number,
        job_id: o.job_id,
        job_number: numberById.get(o.job_id) || o.job_id,
      }));
    }
  } catch {
    crossJobSerials = null; // Not loaded: the reuse check reports NOT_CHECKED.
  }
  return evaluatePreLodgementChecks({
    bundle,
    baseValidation,
    zoneRows,
    deemingRows,
    batteryFactorRows,
    crossJobSerials,
    signoff: latestPreLodgementSignoff(bundle),
  });
}

// --- Invoice number allocation with collision retry (B5) ---
// next_invoice_seq is a plain counter: two concurrent invoice creates can
// read the same value before either bumps it. The UNIQUE(company_id,
// invoice_number) constraint then rejects the loser. Retrying with a fresh
// sequence read closes the race; gaps in numbering are possible,
// duplicates are not.
export interface InvoiceStore {
  getNextInvoiceSeq(companyId: string): Promise<number | null>;
  bumpInvoiceSeq(companyId: string, nextSeq: number): Promise<void>;
  insertInvoice(
    row: Record<string, unknown>
  ): Promise<{ data: unknown; error: { code?: string; message: string } | null }>;
}

export function createSupabaseInvoiceStore(admin: ReturnType<typeof getAdminClient>): InvoiceStore {
  return {
    async getNextInvoiceSeq(companyId: string) {
      const { data } = await admin
        .from('companies')
        .select('next_invoice_seq')
        .eq('id', companyId)
        .single();
      return (data as { next_invoice_seq?: number } | null)?.next_invoice_seq ?? null;
    },
    async bumpInvoiceSeq(companyId: string, nextSeq: number) {
      await admin.from('companies').update({ next_invoice_seq: nextSeq }).eq('id', companyId);
    },
    async insertInvoice(row: Record<string, unknown>) {
      const { data, error } = await admin.from('invoices').insert(row).select('*').single();
      return {
        data,
        error: error ? { code: (error as { code?: string }).code, message: error.message } : null,
      };
    },
  };
}

export async function insertInvoiceWithRetry(
  store: InvoiceStore,
  companyId: string,
  row: Record<string, unknown>,
  maxAttempts = 5
): Promise<{ invoice: unknown; invoiceNumber: string }> {
  let lastError: string | null = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const seq = (await store.getNextInvoiceSeq(companyId)) ?? 1001;
    const invoiceNumber = `INV-${seq}`;
    await store.bumpInvoiceSeq(companyId, seq + 1);
    const { data, error } = await store.insertInvoice({
      ...row,
      company_id: companyId,
      invoice_number: invoiceNumber,
    });
    if (!error) return { invoice: data, invoiceNumber };
    lastError = error.message;
    if (error.code !== '23505') break;
  }
  throw new Error(lastError || 'Could not create invoice.');
}

// --- Photo GPS parsing (Phase 7) ---
// A photo only claims GPS when BOTH coordinates are present, numeric, and
// inside the valid ranges. Anything else is stored as "GPS missing" —
// never trust a half-coordinate or an out-of-range value.
export function parsePhotoGps(body: unknown): { gpsLat: number | null; gpsLng: number | null; hasGps: boolean } {
  const b = (body ?? {}) as Record<string, unknown>;
  const toNum = (v: unknown): number | null => {
    if (v === undefined || v === '' || v === null) return null;
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  };
  const gpsLat = toNum(b.gps_lat);
  const gpsLng = toNum(b.gps_lng);
  const inRange =
    gpsLat !== null &&
    gpsLng !== null &&
    gpsLat >= -90 &&
    gpsLat <= 90 &&
    gpsLng >= -180 &&
    gpsLng <= 180;
  return { gpsLat: inRange ? gpsLat : null, gpsLng: inRange ? gpsLng : null, hasGps: inRange };
}

export function createApiRouter(): Router {
  const router = Router();

  // Security headers for API responses
  router.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Sends a 503 (and returns true) when the OTP service cannot operate
  // because no HMAC secret is configured in production. Guards every
  // endpoint that issues or verifies a one-time code so a missing secret
  // fails loudly instead of throwing an unhandled rejection.
  function otpNotConfigured(res: Response): boolean {
    try {
      getOtpHmacSecret();
      return false;
    } catch {
      res.status(503).json({
        error: 'One-time code sign-in is not configured. Ask your administrator to set OTP_HMAC_SECRET.',
      });
      return true;
    }
  }

  // =========================================================================
  // Public Config, Health & Setup SQL
  // =========================================================================
  // Truthful health: reports real DB reachability, never a fake ok.
  // 200 only when the database answers; 503 when Supabase is not
  // configured or the probe fails/times out (readiness semantics).
  router.get('/health', async (_req, res) => {
    let db: 'connected' | 'error' | 'not_configured' = 'not_configured';
    try {
      const admin = getAdminClient();
      const probe = await Promise.race([
        admin
          .from('companies')
          .select('id')
          .limit(1)
          .then((r) => ({ timedOut: false, error: r.error })),
        new Promise<{ timedOut: true; error: null }>((resolve) =>
          setTimeout(() => resolve({ timedOut: true, error: null }), 3000)
        ),
      ]);
      db = probe.timedOut || probe.error ? 'error' : 'connected';
    } catch {
      db = 'not_configured';
    }
    const ok = db === 'connected';
    const cfg = getPublicAppConfig();
    // Reference-data freshness: row counts plus the battery factor in
    // force today and the next step-down. A failed load reports null
    // (never a fake summary) and never changes the ok/degraded verdict —
    // the DB probe above is the readiness signal.
    let reference: ReturnType<typeof summarizeReferenceHealth> | null = null;
    if (ok) {
      try {
        const admin = getAdminClient();
        const [zoneRes, deemRes, batRes] = await Promise.all([
          admin.from('reference_zone_ratings').select('id'),
          admin.from('reference_deeming').select('id'),
          admin.from('reference_battery_factors').select('*'),
        ]);
        if (!zoneRes.error && !deemRes.error && !batRes.error) {
          reference = summarizeReferenceHealth(
            (zoneRes.data || []) as ReferenceZoneRating[],
            (deemRes.data || []) as ReferenceDeeming[],
            (batRes.data || []) as ReferenceBatteryFactor[],
          );
        }
      } catch {
        reference = null;
      }
    }
    res.status(ok ? 200 : 503).json({
      ok,
      status: ok ? 'ok' : 'degraded',
      db,
      service: 'SolarOps AU',
      time: new Date().toISOString(),
      reference,
      // Explicit integration readiness (booleans only, no keys): operators
      // and monitors should not have to dig through the config blob to
      // tell which optional integrations are configured.
      integrations: {
        supabase: cfg.supabaseConfigured,
        paddle: cfg.paddleConfigured,
        email: cfg.emailConfigured,
        smtp: cfg.smtpConfigured,
        resend: cfg.resendConfigured,
        xero: cfg.xeroConfigured,
        ai: cfg.aiConfigured,
      },
      config: cfg,
    });
  });

  router.get('/config/public', (_req, res) => {
    res.json(getPublicAppConfig());
  });

  // Setup SQL is served to signed-in users only (Onboarding fetches it
  // after login). It used to be public: the full schema + seed SQL is
  // useful to an attacker mapping the database, so it is no longer free.
  router.get('/setup/sql', requireAuth, (_req, res) => {
    try {
      const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations/001_initial_schema.sql'), 'utf-8');
      const seedSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/seed_reference_data.sql'), 'utf-8');
      res.json({ schemaSql, seedSql, combinedSql: `${schemaSql}\n\n${seedSql}` });
    } catch {
      res.status(500).json({ error: 'Migration SQL files not found on server.' });
    }
  });

  router.get('/setup/status', async (_req, res) => {
    const cfg = getPublicAppConfig();
    if (!cfg.supabaseConfigured) {
      return res.json({
        supabaseConfigured: false,
        schemaReady: false,
        referenceSeeded: false,
        storageBucketReady: false,
        optionalIntegrations: {
          paddle: cfg.paddleConfigured,
          email: cfg.emailConfigured, smtp: cfg.smtpConfigured, resend: cfg.resendConfigured,
          xero: cfg.xeroConfigured,
        },
      });
    }
    try {
      const admin = getAdminClient();
      const [compCheck, jobsCheck, stcCheck, zoneCheck, bucketsRes] = await Promise.all([
        admin.from('companies').select('id').limit(1),
        admin.from('jobs').select('id').limit(1),
        admin.from('stc_claims').select('id').limit(1),
        admin.from('reference_zone_ratings').select('id').limit(1),
        admin.storage.listBuckets(),
      ]);
      const schemaReady = !compCheck.error && !jobsCheck.error && !stcCheck.error && !zoneCheck.error;
      // Read-only status check. Seeding is a write and belongs in
      // POST /setup/seed-reference (authenticated, OWNER/ADMIN only) —
      // a GET endpoint must never mutate the database.
      const referenceSeeded = !zoneCheck.error && (zoneCheck.data?.length ?? 0) > 0;
      const storageBucketReady = (bucketsRes.data || []).some((b) => b.name === PRIVATE_BUCKET);
      return res.json({
        supabaseConfigured: true,
        schemaReady,
        referenceSeeded,
        storageBucketReady,
        optionalIntegrations: {
          paddle: cfg.paddleConfigured,
          email: cfg.emailConfigured, smtp: cfg.smtpConfigured, resend: cfg.resendConfigured,
          xero: cfg.xeroConfigured,
        },
      });
    } catch {
      return res.json({
        supabaseConfigured: true,
        schemaReady: false,
        referenceSeeded: false,
        storageBucketReady: false,
        optionalIntegrations: {
          paddle: cfg.paddleConfigured,
          email: cfg.emailConfigured, smtp: cfg.smtpConfigured, resend: cfg.resendConfigured,
          xero: cfg.xeroConfigured,
        },
      });
    }
  });

  router.post('/setup/seed-reference', requireAuth, requireCompany, requirePlatformAdmin, rateLimit(10, 60_000), async (_req, res) => {
    try {
      const admin = getAdminClient();
      const result = await seedOfficialReferenceDataIfEmpty(admin);
      return res.json({ ok: true, ...result });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  // Real Supabase Auth registration + email OTP Login & Password Reset
  const registerSchema = z.object({
    email: z.string().trim().email('Valid work email is required'),
    password: z.string().min(8, 'Password must be at least 8 characters'),
    // Optional installer referral code (?ref=SO-XXXXXX on the signup
    // page). Validated, never trusted blindly: an invalid code is a 400,
    // and a customer SOLAR- code is rejected by the same check. Stored
    // in the new user's Supabase user_metadata — there is no
    // companies.referral_code column in any migration.
    referralCode: z
      .string()
      .trim()
      .max(20)
      .optional()
      .refine((value) => value === undefined || parseInstallerReferralCode(value) !== null, {
        message: 'Referral code must look like SO-XXXXXX.',
      }),
    // Optional selected plan (?plan= on a pricing card, captured by the
    // signup page). Validated against the allowlist; an invalid value is
    // a 400. Stored in the new user's Supabase user_metadata — there is
    // no companies.plan_intent column in any migration. This records an
    // intent only: it grants no plan, starts no subscription and touches
    // no billing; the plan is subscribed later via Paddle checkout.
    planIntent: z
      .string()
      .trim()
      .max(20)
      .optional()
      .refine((value) => value === undefined || parsePlanIntent(value) !== null, {
        message: 'Plan must be SOLO, TEAM, BUSINESS or PAY_PER_JOB.',
      }),
  });

  const otpRequestSchema = z.object({
    email: z.string().trim().email('Valid work email is required'),
  });

  const otpVerifySchema = z.object({
    email: z.string().trim().email('Valid work email is required'),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
  });

  const passwordResetConfirmSchema = z.object({
    email: z.string().trim().email('Valid work email is required'),
    code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit reset code'),
    newPassword: z.string().min(8, 'New password must be at least 8 characters'),
  });

  router.post('/auth/register', rateLimit(10, 60_000), async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    }
    try {
      const admin = getAdminClient();
      const email = parsed.data.email.toLowerCase();
      const referralCode = parseInstallerReferralCode(parsed.data.referralCode ?? null);
      const intent = parsePlanIntent(parsed.data.planIntent ?? null);
      // Record the referral and/or the selected plan on the new account
      // when valid. Records only — neither grants credit nor touches
      // billing; the free-job reward is honoured manually and the plan
      // is subscribed later via Paddle checkout in Settings > Billing.
      const userMetadata: Record<string, string> = {
        ...(referralCode ? { [INSTALLER_REFERRAL_USER_METADATA_KEY]: referralCode } : {}),
        ...(intent ? { [PLAN_INTENT_USER_METADATA_KEY]: intent } : {}),
      };
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password: parsed.data.password,
        email_confirm: true,
        ...(Object.keys(userMetadata).length > 0 ? { user_metadata: userMetadata } : {}),
      });
      if (error) {
        const msg = error.message || 'Unable to create account.';
        const status = msg.toLowerCase().includes('already') ? 409 : 400;
        return res.status(status).json({ error: msg });
      }
      // Send non-blocking welcome email when email is configured
      if (getPublicAppConfig().emailConfigured) {
        const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
        const welcome = buildWelcomeEmail({ appUrl });
        void sendTransactionalEmail({ to: email, subject: welcome.subject, html: welcome.html });
      }
      return res.status(201).json({ userId: data.user?.id, email: data.user?.email });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  router.post('/auth/otp/request', rateLimit(8, 15 * 60_000), async (req, res) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email is required.' });
    }
    if (!getPublicAppConfig().emailConfigured) {
      return res.status(503).json({
        error: 'Email sign-in is not available until email delivery is configured.',
      });
    }
    if (otpNotConfigured(res)) return;
    const email = parsed.data.email.toLowerCase();
    const issued = issueOtp('login', email);
    if (!issued.ok) {
      return res.status(429).json({
        error: `Please wait ${issued.retryAfterSeconds}s before requesting another code.`,
      });
    }
    const tpl = buildOtpLoginEmail({ code: issued.code, expiresMinutes: issued.expiresMinutes });
    const emailResult = await sendTransactionalEmail({
      to: email,
      subject: tpl.subject,
      html: tpl.html,
    });
    if (!emailResult.sent) {
      clearOtp('login', email);
      return res.status(502).json({ error: emailResult.reason || 'Could not send verification email.' });
    }
    return res.json({ ok: true, expiresMinutes: issued.expiresMinutes });
  });

  router.post('/auth/otp/verify', rateLimit(15, 15 * 60_000), async (req, res) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid verification code.' });
    }
    if (otpNotConfigured(res)) return;
    const email = parsed.data.email.toLowerCase();
    const check = verifyOtp('login', email, parsed.data.code);
    if (!check.valid) {
      return res.status(400).json({ error: check.reason });
    }
    try {
      const admin = getAdminClient();
      let linkRes = await admin.auth.admin.generateLink({
        type: 'magiclink',
        email,
      });
      if (linkRes.error) {
        // Ensure auth user exists and retry once
        await admin.auth.admin.createUser({ email, email_confirm: true });
        linkRes = await admin.auth.admin.generateLink({
          type: 'magiclink',
          email,
        });
      }
      const tokenHash = linkRes.data?.properties?.hashed_token;
      if (linkRes.error || !tokenHash) {
        return res.status(500).json({ error: linkRes.error?.message || 'Unable to complete OTP sign-in.' });
      }
      return res.json({ ok: true, tokenHash, email });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  router.post('/auth/password-reset/request', rateLimit(8, 15 * 60_000), async (req, res) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email is required.' });
    }
    if (!getPublicAppConfig().emailConfigured) {
      return res.status(503).json({
        error: 'Password reset emails are not available until email delivery is configured.',
      });
    }
    if (otpNotConfigured(res)) return;
    const email = parsed.data.email.toLowerCase();
    const genericMsg = 'If an account exists for that email, a 6-digit password reset code has been sent.';
    try {
      const admin = getAdminClient();
      const recovery = await admin.auth.admin.generateLink({
        type: 'recovery',
        email,
      });
      const userId = recovery.data?.user?.id;
      if (!userId) {
        // Do not reveal whether the email exists
        return res.json({ ok: true, message: genericMsg });
      }
      const issued = issueOtp('reset', email, { userId });
      if (!issued.ok) {
        return res.status(429).json({
          error: `Please wait ${issued.retryAfterSeconds}s before requesting another reset code.`,
        });
      }
      const tpl = buildPasswordResetEmail({ code: issued.code, expiresMinutes: issued.expiresMinutes });
      const emailResult = await sendTransactionalEmail({
        to: email,
        subject: tpl.subject,
        html: tpl.html,
      });
      if (!emailResult.sent) {
        clearOtp('reset', email);
        return res.status(502).json({ error: emailResult.reason || 'Could not send password reset email.' });
      }
      return res.json({ ok: true, message: genericMsg, expiresMinutes: issued.expiresMinutes });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  router.post('/auth/password-reset/confirm', rateLimit(15, 15 * 60_000), async (req, res) => {
    const parsed = passwordResetConfirmSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password reset request.' });
    }
    if (otpNotConfigured(res)) return;
    const email = parsed.data.email.toLowerCase();
    const check = verifyOtp('reset', email, parsed.data.code);
    if (!check.valid || !check.userId) {
      return res.status(400).json({ error: check.valid ? 'Reset code expired. Request a new code.' : check.reason });
    }
    try {
      const admin = getAdminClient();
      const { error } = await admin.auth.admin.updateUserById(check.userId, {
        password: parsed.data.newPassword,
      });
      if (error) {
        return res.status(400).json({ error: error.message || 'Could not update password.' });
      }
      return res.json({ ok: true });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  // =========================================================================
  // Paddle Webhook (Raw body verification)
  // =========================================================================
  router.post('/webhooks/paddle', express.raw({ type: 'application/json' }), async (req, res) => {
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf-8') : JSON.stringify(req.body);
    const sig = req.headers['paddle-signature'] as string | undefined;
    if (!verifyPaddleWebhookSignature(rawBody, sig)) {
      return res.status(401).json({ error: 'Invalid Paddle webhook signature.' });
    }
    try {
      const event = JSON.parse(rawBody) as {
        event_id?: string;
        event_type?: string;
        occurred_at?: string;
        data?: {
          id?: string;
          customer_id?: string;
          status?: string;
          custom_data?: { company_id?: string; plan_id?: string };
          current_billing_period?: { starts_at?: string; ends_at?: string } | null;
          next_billed_at?: string | null;
          trial_ends_at?: string | null;
          paused_at?: string | null;
          canceled_at?: string | null;
          items?: Array<{ price?: { id?: string } | null; price_id?: string }> | null;
        };
      };
      const companyId = event.data?.custom_data?.company_id;
      if (!companyId) return res.json({ received: true, applied: false, reason: 'NO_COMPANY' });
      const admin = getAdminClient();
      const { data: company } = await admin
        .from('companies')
        .select('*')
        .eq('id', companyId)
        .maybeSingle();
      if (!company) return res.json({ received: true, applied: false, reason: 'UNKNOWN_COMPANY' });

      const reduced = reducePaddleSubscriptionEvent(
        subscriptionStateFromCompany(company as Row),
        event as never,
        { priceIdToPlan: priceIdToPlanFromEnv(process.env) }
      );
      let patch: Record<string, unknown> | null = null;
      if (reduced.applied) {
        patch = paddleCompanyPatch(reduced.state);
      } else if (
        String(event.event_type || '').startsWith('transaction.') &&
        ['completed', 'paid'].includes(String(event.data?.status || '').toLowerCase()) &&
        event.data?.custom_data?.plan_id
      ) {
        // A completed checkout transaction activates the plan even if the
        // subscription.* event has not arrived yet.
        patch = {
          paddle_customer_id: event.data.customer_id || undefined,
          subscription_plan: event.data.custom_data.plan_id,
          subscription_status: 'ACTIVE',
          subscription_past_due_since: null,
          billing_grace_until: null,
          updated_at: new Date().toISOString(),
        };
      }
      if (!patch) {
        return res.json({ received: true, applied: false, reason: reduced.ignoredReason });
      }
      // Drop undefined so absent fields never overwrite stored values.
      patch = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      let { error } = await admin.from('companies').update(patch).eq('id', companyId);
      if (error && isMissingSchemaError(error)) {
        // Pre-migration: persist the legacy billing columns only.
        const legacy: Record<string, unknown> = { updated_at: patch.updated_at };
        for (const key of [
          'paddle_customer_id',
          'paddle_subscription_id',
          'subscription_plan',
          'subscription_status',
        ]) {
          if (patch[key] !== undefined) legacy[key] = patch[key];
        }
        ({ error } = await admin.from('companies').update(legacy).eq('id', companyId));
      }
      if (error) return res.status(500).json({ error: 'Could not record Paddle event.' });
      return res.json({ received: true, applied: true });
    } catch {
      return res.status(400).json({ error: 'Invalid webhook payload' });
    }
  });

  // =========================================================================
  // Auth Session Context & Company Onboarding
  // =========================================================================
  router.get('/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const admin = getAdminClient();
      // Both reads are independent — run them concurrently (round 5). They
      // used to run sequentially, costing this endpoint an extra Supabase
      // round-trip (~300 ms) on every auth-context load.
      const [membershipsRes, invitesRes] = await Promise.all([
        admin
          .from('users')
          .select('*, company:companies(*)')
          .eq('auth_id', req.authUser!.authId)
          .eq('is_active', true),
        admin
          .from('team_invites')
          .select('*, company:companies(id, name, state)')
          .ilike('email', req.authUser!.email)
          .eq('status', 'PENDING'),
      ]);
      const { data: memberships, error } = membershipsRes;

      if (error) {
        const mapped = formatDbError(error);
        return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
      }

      // Check pending invites matching this user's email
      const { data: pendingInvites } = invitesRes;

      return res.json({
        authUser: req.authUser,
        isPlatformAdmin: isPlatformAdmin(req.authUser),
        memberships: (memberships || []).map((m: Row) => ({
          ...m,
          billing: m.company ? billingAccessForCompany(m.company as Row) : null,
        })),
        pendingInvites: pendingInvites || [],
      });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  router.post('/companies', requireAuth, rateLimit(15, 60_000), async (req: AuthedRequest, res) => {
    const parsed = createCompanySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Validation failed', issues: parsed.error.issues });
    }
    try {
      const admin = getAdminClient();
      const { full_name, ...companyFields } = parsed.data;
      const ownerAuthId = req.authUser!.authId;
      const ownerEmail = normalizeTrialEmail(req.authUser!.email);
      const businessEmail = normalizeTrialEmail(companyFields.email);

      // One workspace per normalized ABN; one 14-day trial per ABN and
      // per owner auth account/email (trialGuard.ts).
      const prior = await loadTrialPriorRows(admin, {
        abn: companyFields.abn,
        ownerAuthId,
        emails: [ownerEmail, businessEmail],
      });
      if (prior.duplicateCompanies.length > 0) {
        return res.status(409).json({
          code: 'ABN_ALREADY_REGISTERED',
          error: ABN_ALREADY_REGISTERED_MESSAGE,
        });
      }
      let trial = trialEligibility({
        abn: companyFields.abn,
        ownerAuthId,
        emails: [ownerEmail, businessEmail],
        priorCompanies: prior.priorCompanies,
        priorOwners: prior.priorOwners,
        priorClaims: prior.priorClaims,
      });

      const trialStartedAt = new Date();
      const trialEndsAt = new Date(trialStartedAt.getTime() + 14 * 86_400_000);
      let { data: company, error: compErr } = await admin
        .from('companies')
        .insert({
          ...companyFields,
          email: businessEmail,
          subscription_plan: 'FREE_TRIAL',
          subscription_status: trial.eligible ? 'TRIALING' : 'INACTIVE',
          trial_started_at: trial.eligible ? trialStartedAt.toISOString() : null,
          trial_ends_at: trial.eligible ? trialEndsAt.toISOString() : null,
        })
        .select('*')
        .single();
      if (compErr && isMissingSchemaError(compErr)) {
        // Pre-migration-002 fallback: legacy billing columns only. A
        // repeat workspace stays INACTIVE (blocked by the buy-plan
        // popup); it is never silently grandfathered.
        ({ data: company, error: compErr } = await admin
          .from('companies')
          .insert({
            ...companyFields,
            email: businessEmail,
            subscription_plan: 'FREE_TRIAL',
            subscription_status: 'INACTIVE',
          })
          .select('*')
          .single());
      }
      if (compErr || !company) {
        if (isAbnUniqueViolation(compErr)) {
          return res.status(409).json({
            code: 'ABN_ALREADY_REGISTERED',
            error: ABN_ALREADY_REGISTERED_MESSAGE,
          });
        }
        const mapped = formatDbError(compErr);
        return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
      }

      const { data: member, error: userErr } = await admin
        .from('users')
        .insert({
          company_id: company.id,
          auth_id: ownerAuthId,
          full_name,
          email: ownerEmail || businessEmail,
          role: 'OWNER',
          phone: companyFields.phone,
          is_active: true,
        })
        .select('*')
        .single();

      if (userErr || !member) {
        const mapped = formatDbError(userErr);
        return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
      }

      if (trial.eligible) {
        // Persistent claim (migration 005): deleting/recreating a
        // workspace cannot reset the trial. A conflict here means a
        // concurrent signup claimed first — fail closed by removing
        // this workspace's trial so the buy-plan popup applies.
        const { error: claimErr } = await admin.from('trial_claims').insert({
          normalized_abn: normalizeAbn(companyFields.abn),
          owner_auth_id: ownerAuthId,
          owner_email: ownerEmail || businessEmail,
          business_email: businessEmail,
          company_id: company.id,
          claimed_at: trialStartedAt.toISOString(),
        });
        if (claimErr && !isMissingSchemaError(claimErr)) {
          trial = trialEligibility({
            abn: companyFields.abn,
            ownerAuthId,
            emails: [ownerEmail, businessEmail],
            priorClaims: [{ owner_auth_id: ownerAuthId }],
          });
          const { data: downgraded } = await admin
            .from('companies')
            .update({
              subscription_status: 'INACTIVE',
              trial_started_at: null,
              trial_ends_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', company.id)
            .select('*')
            .single();
          if (downgraded) company = downgraded;
        }
      }

      // Ensure official CER/DNSP reference tables & private storage bucket are ready for first company
      await Promise.all([
        seedOfficialReferenceDataIfEmpty(admin),
        ensurePrivateStorageBucket(),
      ]);

      await writeAuditLog({
        companyId: company.id,
        userId: member.id,
        userName: full_name,
        action: 'COMPANY_CREATED',
        newValue: {
          name: company.name,
          abn: company.abn,
          state: company.state,
          trialEligible: trial.eligible,
          trialCode: trial.code,
        },
      });

      return res.status(201).json({
        company,
        membership: member,
        trial: {
          eligible: trial.eligible,
          code: trial.code,
          message: trial.reason,
          endsAt: trial.eligible ? trialEndsAt.toISOString() : null,
        },
        billing: billingAccessForCompany(company as Row),
      });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  router.post('/invites/:token/accept', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const admin = getAdminClient();
      const fullName = String(req.body?.full_name || req.authUser!.email.split('@')[0]).trim();
      const { data: invite, error } = await admin
        .from('team_invites')
        .select('*')
        .eq('token', req.params.token)
        .eq('status', 'PENDING')
        .single();
      if (error || !invite) {
        return res.status(404).json({ error: 'Invite not found or already used.' });
      }
      if (invite.email.toLowerCase() !== req.authUser!.email.toLowerCase()) {
        return res.status(403).json({ error: 'This invite belongs to a different email address.' });
      }
      const { data: inviteCompany } = await admin
        .from('companies')
        .select('*')
        .eq('id', invite.company_id)
        .maybeSingle();
      const { count: activeSeats } = await admin
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', invite.company_id)
        .eq('is_active', true);
      if (inviteCompany) {
        const seat = seatDecisionForCompany(inviteCompany as Row, activeSeats ?? 0);
        if (!seat.allowed) return res.status(403).json({ code: seat.code, error: seat.reason });
      }

      const { data: member, error: insErr } = await admin
        .from('users')
        .insert({
          company_id: invite.company_id,
          auth_id: req.authUser!.authId,
          full_name: fullName,
          email: req.authUser!.email,
          role: invite.role,
          is_active: true,
        })
        .select('*')
        .single();
      if (insErr) {
        const mapped = formatDbError(insErr);
        return res.status(mapped.status).json({ error: mapped.message });
      }

      await admin.from('team_invites').update({ status: 'ACCEPTED' }).eq('id', invite.id);
      await writeAuditLog({
        companyId: invite.company_id,
        userId: member.id,
        userName: fullName,
        action: 'TEAM_INVITE_ACCEPTED',
        newValue: { email: invite.email, role: invite.role },
      });

      return res.json({ membership: member });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // =========================================================================
  // MODULE 1: Dashboard (Real DB Queries Only)
  // =========================================================================
  router.get('/dashboard', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    try {
      const admin = getAdminClient();
      const cid = req.companyId!;
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);

      const [jobsRes, stcRes, invRes, accRes, compRes] = await Promise.all([
        admin
          .from('jobs')
          .select('*, customer:customers(first_name, last_name, email, phone)')
          .eq('company_id', cid)
          .is('archived_at', null)
          .order('created_at', { ascending: false }),
        admin.from('stc_claims').select('*').eq('company_id', cid),
        admin.from('invoices').select('*').eq('company_id', cid),
        admin.from('accreditations').select('*').eq('company_id', cid).eq('is_active', true),
        admin.from('complaints').select('*').eq('company_id', cid).neq('status', 'RESOLVED'),
      ]);

      const jobs = jobsRes.data || [];
      const stcs = stcRes.data || [];
      const invoices = invRes.data || [];
      const accreditations = (accRes.data || []) as Accreditation[];
      const openComplaints = compRes.data || [];

      const jobsThisMonth = jobs.filter((j) => new Date(j.created_at) >= monthStart).length;
      const jobsAwaitingDnsp = jobs.filter((j) => j.status === 'DNSP_PENDING').length;
      const jobsAwaitingEvidence = jobs.filter((j) => ['INSTALLING', 'EVIDENCE_REVIEW'].includes(j.status)).length;
      const stcReadyClaims = stcs.filter((s) => s.claim_status === 'READY');
      const stcValueReady = round2(stcReadyClaims.reduce((sum, s) => sum + Number(s.stc_value || 0), 0));
      const todayIso = new Date().toISOString().slice(0, 10);
      const overdueInvoices = invoices.filter(
        (i) =>
          i.status === 'OVERDUE' ||
          (['SENT', 'PARTIALLY_PAID'].includes(i.status) && i.due_date && i.due_date < todayIso)
      ).length;

      const expiringAccreditations = accreditations
        .map((a) => ({ ...a, expiryInfo: getAccreditationExpiryStatus(a.expiry_date) }))
        .filter((a) => a.expiryInfo.status === 'EXPIRED' || a.expiryInfo.status === 'EXPIRING_SOON');

      const rebateAlerts = await loadGrowthRebateAlerts(
        admin,
        cid,
        req.company?.stc_price_aud !== null && req.company?.stc_price_aud !== undefined
          ? Number(req.company.stc_price_aud)
          : null,
        jobs as Row[]
      );

      return res.json({
        kpis: {
          jobsThisMonth,
          totalActiveJobs: jobs.length,
          jobsAwaitingDnsp,
          jobsAwaitingEvidence,
          stcValueReady,
          stcPriceConfigured: req.company?.stc_price_aud !== null && req.company?.stc_price_aud !== undefined,
          overdueInvoices,
          accreditationsExpiringSoon: expiringAccreditations.length,
          openComplaints: openComplaints.length,
          rebateAlertCount: rebateAlerts.length,
          rebateValueAtRiskAud:
            req.company?.stc_price_aud === null || req.company?.stc_price_aud === undefined
              ? null
              : round2(rebateAlerts.reduce((sum, alert) => sum + (alert.valueAtRiskAud || 0), 0)),
        },
        expiringAccreditations,
        rebateAlerts,
        recentJobs: jobs.slice(0, 12),
      });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  // =========================================================================
  // Company Profile, Team, Accreditations, Equipment Library, Price Book
  // =========================================================================
  router.get('/settings/company', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const cid = req.companyId!;
    const [teamRes, invitesRes, accRes, eqRes, priceRes, jobsMonthRes] = await Promise.all([
      admin.from('users').select('*').eq('company_id', cid).order('created_at', { ascending: true }),
      admin.from('team_invites').select('*').eq('company_id', cid).order('created_at', { ascending: false }),
      admin.from('accreditations').select('*').eq('company_id', cid).order('expiry_date', { ascending: true }),
      admin.from('equipment_library').select('*').eq('company_id', cid).order('type', { ascending: true }),
      admin.from('price_book_items').select('*').eq('company_id', cid).order('category', { ascending: true }),
      admin
        .from('jobs')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', cid)
        .gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
    ]);

    return res.json({
      company: req.company,
      team: teamRes.data || [],
      invites: invitesRes.data || [],
      accreditations: accRes.data || [],
      equipmentLibrary: eqRes.data || [],
      priceBook: priceRes.data || [],
      billingUsage: {
        seatsUsed: (teamRes.data || []).filter((u: CompanyUser) => u.is_active).length,
        jobsThisMonth: jobsMonthRes.count ?? 0,
        plans: getPaddlePlans(),
      },
      billing: billingAccessForCompany(req.company as Row),
      integrations: {
        xero: await (async () => {
          const oauth = getXeroOAuthConnectUrl(cid);
          const config = xeroConfiguration(process.env);
          let tokenStored = false;
          let migrationRequired = false;
          try {
            const { data: tokenRow, error: tokenErr } = await admin
              .from('integration_tokens')
              .select('id, tenant_id, expires_at')
              .eq('company_id', cid)
              .eq('provider', 'XERO')
              .maybeSingle();
            if (tokenErr && isMissingSchemaError(tokenErr)) migrationRequired = true;
            tokenStored = Boolean(tokenRow);
          } catch {
            tokenStored = false;
          }
          const connected = Boolean(req.company?.xero_connected && tokenStored && config.readyToConnect);
          // Per-company account codes win over the env fallback, so
          // readiness here must reflect this company's saved codes.
          const readiness = xeroReadiness(process.env, config, req.company);
          return {
            connected,
            tokenStored,
            migrationRequired,
            legacyLinkOnly: Boolean(req.company?.xero_connected && !tokenStored),
            configured: config.readyToConnect,
            readiness,
            missing: readiness.missing,
            invalid: readiness.invalid,
            oauth,
            reason: connected
              ? undefined
              : migrationRequired
                ? MIGRATION_REQUIRED_MESSAGE
                : req.company?.xero_connected && !tokenStored
                  ? 'A Xero organisation was linked previously but no encrypted tokens are stored, so invoices cannot sync. Reconnect Xero.'
                  : oauth.reason,
          };
        })(),
        paddle: {
          configured: getPublicAppConfig().paddleConfigured,
          environment: getPublicAppConfig().paddleEnvironment,
        },
        email: {
          configured: getPublicAppConfig().emailConfigured,
          smtpConfigured: getPublicAppConfig().smtpConfigured,
          provider: getPublicAppConfig().email.provider,
          email: getPublicAppConfig().email,
        },
        // Back-compat alias for older clients.
        resend: {
          configured: getPublicAppConfig().emailConfigured,
          email: getPublicAppConfig().email,
        },
        operator: getPublicAppConfig().operator,
      },
    });
  });

  router.patch('/settings/company', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const parsed = updateCompanySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid company profile' });
    }
    const admin = getAdminClient();
    if (parsed.data.email) parsed.data.email = normalizeTrialEmail(parsed.data.email);
    if (
      parsed.data.abn &&
      normalizeAbn(parsed.data.abn) !== normalizeAbn(req.company?.abn)
    ) {
      try {
        const duplicates = await findCompaniesByNormalizedAbn(
          admin,
          parsed.data.abn,
          req.companyId!
        );
        if (duplicates.length > 0) {
          return res.status(409).json({
            code: 'ABN_ALREADY_REGISTERED',
            error: ABN_ALREADY_REGISTERED_MESSAGE,
          });
        }
      } catch (err) {
        const mapped = formatDbError(err);
        return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
      }
    }
    let { data, error } = await admin
      .from('companies')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', req.companyId!)
      .select('*')
      .single();
    let migrationRequired = false;
    if (error && isMissingSchemaError(error)) {
      const {
        payment_bank_name: _a,
        payment_account_name: _b,
        payment_bsb: _c,
        payment_account_number: _d,
        payment_reference_prefix: _e,
        payment_link_url: _f,
        xero_sales_account_code: _g,
        xero_bank_account_code: _h,
        ...legacy
      } = parsed.data as Record<string, unknown>;
      // Pre-migration tolerance (002 payment fields / 003 Xero codes):
      // save the legacy fields, but flag that the new fields were not
      // stored instead of silently dropping them.
      migrationRequired = Object.keys(parsed.data).some(
        (k) => k.startsWith('payment_') || k.startsWith('xero_'),
      );
      ({ data, error } = await admin
        .from('companies')
        .update({ ...legacy, updated_at: new Date().toISOString() })
        .eq('id', req.companyId!)
        .select('*')
        .single());
    }
    if (error) {
      if (isAbnUniqueViolation(error)) {
        return res.status(409).json({
          code: 'ABN_ALREADY_REGISTERED',
          error: ABN_ALREADY_REGISTERED_MESSAGE,
        });
      }
      return res.status(500).json({ error: error.message });
    }

    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'COMPANY_PROFILE_UPDATED',
      oldValue: { stc_price_aud: req.company!.stc_price_aud, netcc_number: req.company!.netcc_number },
      newValue: parsed.data,
    });
    return res.json({ company: data, migrationRequired });
  });

  router.post('/settings/invites', requireAuth, requireCompany, requirePerm('users:manage'), rateLimit(20, 60_000), async (req: AuthedRequest, res) => {
    const parsed = inviteMemberSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const [{ count: activeCount }, { count: pendingCount }] = await Promise.all([
      admin
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', req.companyId!)
        .eq('is_active', true),
      admin
        .from('team_invites')
        .select('id', { count: 'exact', head: true })
        .eq('company_id', req.companyId!)
        .eq('status', 'PENDING'),
    ]);
    const seat = seatDecisionForCompany(
      req.company as Row,
      (activeCount ?? 0) + (pendingCount ?? 0)
    );
    if (!seat.allowed) return res.status(403).json({ code: seat.code, error: seat.reason });
    const token = crypto.randomBytes(24).toString('hex');

    const { data: invite, error } = await admin
      .from('team_invites')
      .insert({
        company_id: req.companyId!,
        email: parsed.data.email.toLowerCase(),
        role: parsed.data.role,
        invited_by: req.companyUser!.id,
        token,
        status: 'PENDING',
      })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const inviteEmail = buildTeamInviteEmail({
      companyName: req.company!.name,
      role: parsed.data.role,
      appUrl,
    });
    const emailResult = await sendTransactionalEmail({
      to: parsed.data.email,
      replyTo: req.company!.email || undefined,
      subject: inviteEmail.subject,
      html: inviteEmail.html,
    });

    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'USER_INVITED',
      newValue: { email: parsed.data.email, role: parsed.data.role },
    });

    return res.status(201).json({ invite, emailResult });
  });

  router.post('/settings/email/test', requireAuth, requireCompany, requirePerm('settings:edit'), rateLimit(5, 60_000), async (req: AuthedRequest, res) => {
    const recipient = String(req.body?.email || req.authUser!.email || '').trim().toLowerCase();
    const valid = z.string().email().safeParse(recipient);
    if (!valid.success) {
      return res.status(400).json({ error: 'Valid recipient email address is required.' });
    }
    const tpl = buildTestEmail({
      companyName: req.company!.name,
      recipientEmail: recipient,
    });
    const emailResult = await sendTransactionalEmail({
      to: recipient,
      replyTo: req.company!.email || undefined,
      subject: tpl.subject,
      html: tpl.html,
    });
    return res.json({ emailResult, recipient });
  });

  router.delete('/settings/invites/:id', requireAuth, requireCompany, requirePerm('users:manage'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { error } = await admin
      .from('team_invites')
      .update({ status: 'REVOKED' })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  router.post('/settings/accreditations', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const parsed = accreditationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    if (parsed.data.user_id) {
      const { data: linkedUser } = await admin
        .from('users')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('id', parsed.data.user_id)
        .eq('is_active', true)
        .maybeSingle();
      if (!linkedUser) return res.status(404).json({ error: 'Selected user not found in your company.' });
    }
    const { data, error } = await admin
      .from('accreditations')
      .insert({ ...parsed.data, company_id: req.companyId! })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'ACCREDITATION_ADDED',
      newValue: parsed.data,
    });
    return res.status(201).json({ accreditation: data });
  });

  router.delete('/settings/accreditations/:id', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { error } = await admin
      .from('accreditations')
      .delete()
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  router.post('/settings/equipment-library', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const parsed = equipmentLibrarySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('equipment_library')
      .insert({ ...parsed.data, company_id: req.companyId! })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ item: data });
  });

  router.delete('/settings/equipment-library/:id', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { error } = await admin
      .from('equipment_library')
      .delete()
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  router.post('/settings/price-book', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const parsed = priceBookSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('price_book_items')
      .insert({ ...parsed.data, company_id: req.companyId! })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ item: data });
  });

  router.delete('/settings/price-book/:id', requireAuth, requireCompany, requirePerm('settings:edit'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { error } = await admin
      .from('price_book_items')
      .delete()
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  // Paddle Checkout Transaction Route
  router.post('/billing/paddle/checkout', requireAuth, requireCompany, requirePerm('billing:manage'), rateLimit(10, 60_000), async (req: AuthedRequest, res) => {
    const planId = String(req.body?.planId || '') as 'SOLO' | 'TEAM' | 'BUSINESS' | 'PAY_PER_JOB';
    if (!['SOLO', 'TEAM', 'BUSINESS', 'PAY_PER_JOB'].includes(planId)) {
      return res.status(400).json({ error: 'Invalid subscription plan selected.' });
    }
    const result = await createPaddleTransaction({
      planId,
      companyId: req.companyId!,
      companyName: req.company!.name,
      customerEmail: req.company!.email,
    });
    if (!result.ok) {
      return res.status(result.configured ? 502 : 503).json(result);
    }
    return res.json(result);
  });

  // =========================================================================
  // Reference Data Admin (Section 8 — DB-Driven, Audited, Date-Effective)
  // =========================================================================
  router.get('/reference', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    try {
      const admin = getAdminClient();
      const readTables = () =>
        Promise.all([
          admin.from('reference_zone_ratings').select('*').order('zone', { ascending: true }),
          admin.from('reference_deeming').select('*').order('install_year', { ascending: true }),
          admin.from('reference_battery_factors').select('*').order('effective_from', { ascending: false }),
          admin.from('reference_dnsps').select('*').order('state', { ascending: true }).order('dnsps_name', { ascending: true }),
          admin.from('reference_state_schemes').select('*').order('state', { ascending: true }),
        ]);
      // A tenant read must never mutate global reference data. Seeding is
      // platform-admin-only via POST /setup/seed-reference.
      const [zones, deeming, battery, dnsps, schemes] = await readTables();
      return res.json({
        canEditReference: isPlatformAdmin(req.authUser),
        zoneRatings: zones.data || [],
        deeming: deeming.data || [],
        batteryFactors: battery.data || [],
        dnsps: dnsps.data || [],
        stateSchemes: schemes.data || [],
      });
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ error: mapped.message });
    }
  });

  router.post('/reference/:table', requireAuth, requireCompany, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    const tableMap = {
      zones: { table: 'reference_zone_ratings', schema: referenceZoneSchema },
      deeming: { table: 'reference_deeming', schema: referenceDeemingSchema },
      battery: { table: 'reference_battery_factors', schema: referenceBatterySchema },
      dnsps: { table: 'reference_dnsps', schema: referenceDnspSchema },
      schemes: { table: 'reference_state_schemes', schema: referenceStateSchemeSchema },
    } as const;

    const target = tableMap[req.params.table as keyof typeof tableMap];
    if (!target) return res.status(400).json({ error: 'Unknown reference table.' });

    const parsed = target.schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

    const admin = getAdminClient();
    const tableName: string = target.table;
    const payload: Record<string, unknown> = {
      ...parsed.data,
      updated_by_name: req.companyUser!.full_name,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await admin.from(tableName).insert(payload).select('*').single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: `REFERENCE_CREATED_${req.params.table.toUpperCase()}`,
      newValue: payload,
    });
    return res.status(201).json({ row: data });
  });

  router.put('/reference/:table/:id', requireAuth, requireCompany, requirePlatformAdmin, async (req: AuthedRequest, res) => {
    const tableMap = {
      zones: { table: 'reference_zone_ratings', schema: referenceZoneSchema },
      deeming: { table: 'reference_deeming', schema: referenceDeemingSchema },
      battery: { table: 'reference_battery_factors', schema: referenceBatterySchema },
      dnsps: { table: 'reference_dnsps', schema: referenceDnspSchema },
      schemes: { table: 'reference_state_schemes', schema: referenceStateSchemeSchema },
    } as const;

    const target = tableMap[req.params.table as keyof typeof tableMap];
    if (!target) return res.status(400).json({ error: 'Unknown reference table.' });

    const parsed = target.schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

    const admin = getAdminClient();
    const tableName: string = target.table;
    const { data: oldRow } = await admin.from(tableName).select('*').eq('id', req.params.id).maybeSingle();
    const payload: Record<string, unknown> = {
      ...parsed.data,
      updated_by_name: req.companyUser!.full_name,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await admin.from(tableName).update(payload).eq('id', req.params.id).select('*').single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: `REFERENCE_UPDATED_${req.params.table.toUpperCase()}`,
      oldValue: oldRow,
      newValue: payload,
    });
    return res.json({ row: data });
  });

  // =========================================================================
  // MODULE 2: Customers + Jobs
  // =========================================================================
  router.get('/customers', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('customers')
      .select('*')
      .eq('company_id', req.companyId!)
      .is('deleted_at', null)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ customers: data || [] });
  });

  router.post('/customers', requireAuth, requireCompany, requirePerm('jobs:create'), async (req: AuthedRequest, res) => {
    const parsed = customerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('customers')
      .insert({ ...parsed.data, company_id: req.companyId! })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'CUSTOMER_CREATED',
      newValue: { id: data.id, suburb: data.suburb, state: data.state },
    });
    return res.status(201).json({ customer: data });
  });

  // Customer detail / edit (round 3, bug 9): there was no update endpoint,
  // so clicking a customer name could not open anything. Company-scoped,
  // validated with the create schema (all fields optional), audit-logged.
  router.put('/customers/:id', requireAuth, requireCompany, requirePerm('jobs:create'), async (req: AuthedRequest, res) => {
    const parsed = updateCustomerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('customers')
      .update(parsed.data)
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .is('deleted_at', null)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    if (!data) return res.status(404).json({ error: 'Customer not found.' });
    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'CUSTOMER_UPDATED',
      newValue: { id: data.id, suburb: data.suburb, state: data.state },
    });
    return res.json({ customer: data });
  });

  router.delete('/customers/:id', requireAuth, requireCompany, requirePerm('jobs:delete'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { error } = await admin
      .from('customers')
      .update({ deleted_at: new Date().toISOString() })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'CUSTOMER_SOFT_DELETED',
      oldValue: { customer_id: req.params.id },
    });
    return res.json({ ok: true });
  });

  router.get('/jobs', requireAuth, requireCompany, async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { status, state, installer, todayOnly } = req.query as Record<string, string | undefined>;
    let query = admin
      .from('jobs')
      .select('*, customer:customers(*)')
      .eq('company_id', req.companyId!)
      .is('archived_at', null);

    if (status && status !== 'ALL') query = query.eq('status', status);
    if (state && state !== 'ALL') query = query.eq('state', state);
    if (installer) query = query.eq('assigned_installer_id', installer);

    // Installer role sees jobs assigned to their accreditation (or today's jobs)
    if (req.companyUser!.role === 'INSTALLER') {
      const { data: myAccs } = await admin
        .from('accreditations')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('user_id', req.companyUser!.id);
      const accIds = (myAccs || []).map((a) => a.id);
      if (accIds.length === 0) {
        return res.json({ jobs: [] });
      }
      query = query.in('assigned_installer_id', accIds);
      if (todayOnly === 'true') {
        query = query.eq('scheduled_date', new Date().toISOString().slice(0, 10));
      }
    }

    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ jobs: data || [] });
  });

  router.post('/jobs', requireAuth, requireCompany, requirePerm('jobs:create'), async (req: AuthedRequest, res) => {
    const parsed = createJobSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();

    // Verify customer belongs to same company
    const { data: customer } = await admin
      .from('customers')
      .select('id')
      .eq('company_id', req.companyId!)
      .eq('id', parsed.data.customer_id)
      .is('deleted_at', null)
      .maybeSingle();
    if (!customer) return res.status(404).json({ error: 'Selected customer not found in your company.' });

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const { count: jobsThisMonth } = await admin
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', req.companyId!)
      .gte('created_at', monthStart.toISOString());
    const jobDecision = jobDecisionForCompany(req.company as Row, jobsThisMonth ?? 0);
    if (!jobDecision.allowed) {
      return res.status(jobDecision.code === 'JOB_LIMIT_REACHED' ? 403 : 402).json({ code: jobDecision.code === 'JOB_LIMIT_REACHED' ? jobDecision.code : 'BILLING_REQUIRED', billingCode: jobDecision.code, error: jobDecision.reason, billing: jobDecision });
    }

    const nextSeq = req.company!.next_job_seq || 1001;
    const jobNumber = `SO-${nextSeq}`;
    // The sequence bump and the job insert are independent (the job number
    // is already computed from the company row in memory), so run them in
    // parallel instead of two sequential DB round trips — on a cold
    // serverless function each round trip can cost seconds.
    const [insertRes] = await Promise.all([
      admin
        .from('jobs')
        .insert({
          ...parsed.data,
          company_id: req.companyId!,
          job_number: jobNumber,
          status: 'LEAD',
          created_by: req.companyUser!.id,
        })
        .select('*, customer:customers(*)')
        .single(),
      admin.from('companies').update({ next_job_seq: nextSeq + 1 }).eq('id', req.companyId!),
    ]);
    const { data: job, error } = insertRes;
    if (error) return res.status(500).json({ error: (error as { message?: string }).message || 'Unable to create job.' });
    if (!job) return res.status(500).json({ error: 'Unable to create job.' });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: job.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'JOB_CREATED',
      newValue: { job_number: jobNumber, status: 'LEAD', state: job.state },
    });
    return res.status(201).json({ job });
  });

  router.get('/jobs/:id', requireAuth, requireCompany, async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const stcValidation = evaluateStcEvidencePack(bundle);
    const preLodgement = await computePreLodgementForJob(getAdminClient(), req.companyId!, bundle);
    return res.json({ bundle, stcValidation, preLodgement });
  });

  router.delete('/jobs/:id', requireAuth, requireCompany, requirePerm('jobs:delete'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const admin = getAdminClient();

    if (bundle.stcClaim && ['SUBMITTED', 'APPROVED'].includes(bundle.stcClaim.claim_status)) {
      await admin
        .from('jobs')
        .update({ archived_at: new Date().toISOString() })
        .eq('company_id', req.companyId!)
        .eq('id', req.params.id);
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: req.params.id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'JOB_ARCHIVED_STC_LOCKED',
        oldValue: { status: bundle.job.status },
      });
      return res.json({ archived: true, message: 'Job has a submitted STC claim and has been archived instead of deleted.' });
    }

    const { error } = await admin.from('jobs').delete().eq('company_id', req.companyId!).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await writeAuditLog({
      companyId: req.companyId!,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'JOB_DELETED',
      oldValue: { job_number: bundle.job.job_number },
    });
    return res.json({ deleted: true });
  });

  // Strict State Machine Transition Endpoint
  router.patch('/jobs/:id/status', requireAuth, requireCompany, async (req: AuthedRequest, res) => {
    const targetStatus = String(req.body?.status || '') as JobStatus;
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;

    if (!canTransitionJobStatus(req.companyUser!.role, targetStatus)) {
      return res.status(403).json({
        error: `Your role (${req.companyUser!.role}) cannot move a job to ${targetStatus || 'that stage'}.`,
      });
    }

    const check = validateJobStageTransition(targetStatus, bundle);
    if (!check.allowed) {
      return res.status(422).json({
        code: 'STAGE_BLOCKED',
        error: check.reasons[0],
        reasons: check.reasons,
      });
    }

    const admin = getAdminClient();
    const { data, error } = await admin
      .from('jobs')
      .update({ status: targetStatus })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'JOB_STATUS_CHANGED',
      oldValue: { status: bundle.job.status },
      newValue: { status: targetStatus },
    });
    return res.json({ job: data });
  });

  // =========================================================================
  // MODULE 3: Site Survey
  // =========================================================================
  router.put('/jobs/:id/survey', requireAuth, requireCompany, requirePerm('survey:edit'), async (req: AuthedRequest, res) => {
    const parsed = siteSurveySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    if (parsed.data.is_complete) {
      const { data: design } = await admin
        .from('designs')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('job_id', req.params.id)
        .maybeSingle();
      if (!design) {
        return res.status(422).json({
          error: 'Survey cannot be marked complete: System design is not saved yet — save the design first.',
        });
      }
    }

    const { data, error } = await admin
      .from('site_surveys')
      .upsert(
        {
          ...parsed.data,
          company_id: req.companyId!,
          job_id: req.params.id,
          surveyor_id: req.companyUser!.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await admin
      .from('jobs')
      .update({ phase_type: parsed.data.phase_type })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'SITE_SURVEY_SAVED',
      newValue: { roof_type: parsed.data.roof_type, is_complete: parsed.data.is_complete },
    });
    return res.json({ survey: data });
  });

  // =========================================================================
  // MODULE 4: Design + Quote Engine (DB Reference Driven)
  // =========================================================================
  router.put('/jobs/:id/design', requireAuth, requireCompany, requirePerm('design:edit'), async (req: AuthedRequest, res) => {
    const parsed = designSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    if (parsed.data.designer_id) {
      const { data: designer } = await admin
        .from('accreditations')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('id', parsed.data.designer_id)
        .maybeSingle();
      if (!designer) return res.status(404).json({ error: 'Selected designer accreditation not found in your company.' });
    }

    const system_kw = round2(parsed.data.panel_qty * parsed.data.panel_kw_each);
    const { data, error } = await admin
      .from('designs')
      .upsert(
        {
          ...parsed.data,
          system_kw,
          company_id: req.companyId!,
          job_id: req.params.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    if (parsed.data.designer_id) {
      await admin
        .from('jobs')
        .update({ assigned_designer_id: parsed.data.designer_id })
        .eq('company_id', req.companyId!)
        .eq('id', req.params.id);
    }

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'DESIGN_SAVED',
      newValue: { system_kw, panel_qty: parsed.data.panel_qty, battery_kwh: parsed.data.battery_kwh },
    });
    return res.json({ design: data });
  });

  router.get('/quotes', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('quotes')
      .select('*, job:jobs(id, job_number, site_address, suburb, state, customer:customers(first_name, last_name))')
      .eq('company_id', req.companyId!)
      .order('created_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ quotes: data || [] });
  });

  router.post('/jobs/:id/quotes', requireAuth, requireCompany, requirePerm('quotes:edit'), async (req: AuthedRequest, res) => {
    const parsed = createQuoteSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    if (!bundle.design || bundle.design.system_kw <= 0) {
      return res.status(422).json({ error: 'Save system design before generating a quote.' });
    }

    const admin = getAdminClient();
    const [zoneRes, deemRes, batRes] = await Promise.all([
      admin.from('reference_zone_ratings').select('*'),
      admin.from('reference_deeming').select('*'),
      admin.from('reference_battery_factors').select('*'),
    ]);

    // An expected install date, when the installer entered one, prices the
    // STCs at the CER factor in force on that exact date and sets the
    // install year; otherwise the quote prices as of 1 June of the install
    // year. A quote must not be saved when the reference data does not
    // cover the priced date — the STC counts would silently be 0 for the
    // missing piece and the customer would be quoted a wrong discount.
    const pricingDate = resolveQuotePricingDate(
      parsed.data.install_year,
      parsed.data.expected_install_date ?? null,
    );
    const calc = calculateQuote({
      systemKw: Number(bundle.design.system_kw),
      batteryKwh: Number(bundle.design.battery_kwh || 0),
      panelCost: parsed.data.panel_cost,
      inverterCost: parsed.data.inverter_cost,
      batteryCost: parsed.data.battery_cost,
      labourCost: parsed.data.labour_cost,
      otherCost: parsed.data.other_cost,
      stateSchemeValue: parsed.data.state_scheme_value,
      stcPriceAud: req.company!.stc_price_aud !== null ? Number(req.company!.stc_price_aud) : null,
      postcode: bundle.job.postcode,
      state: bundle.job.state,
      installYear: pricingDate.installYear,
      asOfDate: pricingDate.asOfDate,
      zoneRows: (zoneRes.data || []) as ReferenceZoneRating[],
      deemingRows: (deemRes.data || []) as ReferenceDeeming[],
      batteryFactorRows: (batRes.data || []) as ReferenceBatteryFactor[],
    });

    if (calc.missingReference.length > 0) {
      return res.status(422).json({
        error: `Cannot create quote: ${calc.missingReference.join(', ')} reference data is not configured for ${pricingDate.asOfDate}. Add the reference rows in Settings, or pick a date within the configured CER schedule.`,
      });
    }

    const priceBlocker = getQuotePriceBlocker(calc);
    if (priceBlocker) return res.status(422).json({ error: priceBlocker });

    const nextVersion = (bundle.quotes[0]?.version ?? 0) + 1;

    const { data: quote, error } = await admin
      .from('quotes')
      .insert({
        company_id: req.companyId!,
        job_id: req.params.id,
        version: nextVersion,
        system_kw: bundle.design.system_kw,
        panel_cost: parsed.data.panel_cost,
        inverter_cost: parsed.data.inverter_cost,
        battery_cost: parsed.data.battery_cost,
        labour_cost: parsed.data.labour_cost,
        other_cost: parsed.data.other_cost,
        subtotal: calc.subtotal,
        stc_count: calc.stcCount,
        stc_price_used: req.company!.stc_price_aud,
        stc_value: calc.stcValue,
        battery_stc_count: calc.batteryStcCount,
        battery_stc_value: calc.batteryStcValue,
        state_scheme_value: calc.stateSchemeValue,
        total_discount: calc.totalDiscount,
        total_payable: calc.totalPayable,
        calculation_breakdown_json: {
          zone: calc.zone,
          zoneRating: calc.zoneRating,
          deemingYears: calc.deemingYears,
          installYear: pricingDate.installYear,
          expectedInstallDate: parsed.data.expected_install_date ?? null,
          asOfDate: calc.asOfDate,
          solarFormula: calc.solarFormula,
          batteryFormula: calc.batteryFormula,
          stcPricePending: calc.stcPricePending,
        },
        valid_until: parsed.data.valid_until,
        status: 'DRAFT',
      })
      .select('*')
      .single();

    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'QUOTE_VERSION_CREATED',
      newValue: { version: nextVersion, total_payable: calc.totalPayable, stc_count: calc.stcCount },
    });
    return res.status(201).json({ quote });
  });

  router.patch('/quotes/:quoteId/status', requireAuth, requireCompany, requirePerm('quotes:edit'), async (req: AuthedRequest, res) => {
    const status = String(req.body?.status || '') as 'SENT' | 'ACCEPTED' | 'DECLINED';
    if (!['SENT', 'ACCEPTED', 'DECLINED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid quote status.' });
    }
    const admin = getAdminClient();
    const { data: existing } = await admin
      .from('quotes')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.quoteId)
      .single();
    if (!existing) return res.status(404).json({ error: 'Quote not found.' });
    if (!(await requireAccessibleJob(req, res, existing.job_id))) return;

    // Enforce Module 3 rule: Survey must be completed before Quote can be sent
    if (status === 'SENT') {
      const { data: survey } = await admin
        .from('site_surveys')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('job_id', existing.job_id)
        .maybeSingle();
      if (!survey?.is_complete || surveyCompletionBlockers(survey).length > 0) {
        return res.status(422).json({ error: 'Site Survey must be completed before sending a Quote.' });
      }
    }

    if (status === 'ACCEPTED') {
      const { data: others } = await admin
        .from('quotes')
        .select('id, version')
        .eq('company_id', req.companyId!)
        .eq('job_id', existing.job_id)
        .eq('status', 'ACCEPTED')
        .neq('id', existing.id);
      if (others && others.length > 0) {
        return res.status(409).json({
          error: `Quote v${others[0].version} is already accepted on this job. A second version cannot also be accepted.`,
        });
      }
    }

    const patch: Record<string, unknown> = { status };
    if (status === 'SENT') patch.sent_at = new Date().toISOString();
    let snapshotHash: string | null = null;
    if (status === 'ACCEPTED') {
      patch.accepted_at = new Date().toISOString();
      const bundle = await loadAuthorizedJobBundle(req, res, existing.job_id);
      if (!bundle) return;
      const snapshotValue = quoteSnapshot(
        req.company as Row,
        bundle.job as Row,
        bundle.customer as Row,
        existing as Row
      );
      const snapshot = createAcceptanceSnapshot(snapshotValue);
      snapshotHash = snapshot.sha256;
      patch.snapshot_json = snapshotValue;
      patch.snapshot_hash = snapshot.sha256;
      patch.snapshot_version = `v${snapshot.version}`;
      // Staff marking a quote accepted is NOT customer acceptance.
      patch.accepted_via = 'STAFF_RECORDED';
      patch.accepted_by_name = req.companyUser!.full_name;
    }

    let { data, error } = await admin
      .from('quotes')
      .update(patch)
      .eq('company_id', req.companyId!)
      .eq('id', req.params.quoteId)
      .select('*')
      .single();
    let migrationRequired = false;
    if (error && isMissingSchemaError(error)) {
      migrationRequired = status === 'ACCEPTED';
      const legacy: Record<string, unknown> = { status };
      if (patch.sent_at) legacy.sent_at = patch.sent_at;
      if (patch.accepted_at) legacy.accepted_at = patch.accepted_at;
      ({ data, error } = await admin
        .from('quotes')
        .update(legacy)
        .eq('company_id', req.companyId!)
        .eq('id', req.params.quoteId)
        .select('*')
        .single());
    }
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: existing.job_id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: `QUOTE_${status}`,
      oldValue: { status: existing.status, version: existing.version },
      newValue: {
        status,
        version: existing.version,
        ...(status === 'ACCEPTED'
          ? { accepted_via: 'STAFF_RECORDED', snapshot_hash: snapshotHash }
          : {}),
      },
    });
    return res.json({ quote: data, migrationRequired });
  });

  router.get('/quotes/:quoteId/pdf', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data: quote } = await admin
      .from('quotes')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.quoteId)
      .single();
    if (!quote) return res.status(404).json({ error: 'Quote not found.' });
    const bundle = await loadAuthorizedJobBundle(req, res, quote.job_id);
    if (!bundle) return;

    const pdfBytes = await generateQuotePdf(req.company!, bundle, quote);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Quote-${bundle.job.job_number}-v${quote.version}.pdf"`);
    return res.send(Buffer.from(pdfBytes));
  });

  router.post('/quotes/:quoteId/send', requireAuth, requireCompany, requirePerm('quotes:edit'), rateLimit(20, 60_000), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data: quote } = await admin
      .from('quotes')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.quoteId)
      .single();
    if (!quote) return res.status(404).json({ error: 'Quote not found.' });

    const bundle = await loadAuthorizedJobBundle(req, res, quote.job_id);
    if (!bundle) return;
    if (!bundle.customer?.email) {
      return res.status(404).json({ error: 'Customer email is required before emailing a quote.' });
    }
    if (!bundle.survey?.is_complete || surveyCompletionBlockers(bundle.survey).length > 0) {
      return res.status(422).json({ error: 'Site Survey must be completed before sending a Quote.' });
    }

    const pdfBytes = await generateQuotePdf(req.company!, bundle, quote);
    const tpl = buildQuoteEmail({
      customerFirstName: bundle.customer.first_name,
      jobNumber: bundle.job.job_number,
      siteAddress: bundle.job.site_address,
      suburb: bundle.job.suburb,
      companyName: req.company!.name,
      quoteVersion: quote.version,
      totalPayableLabel: formatAudAmount(Number(quote.total_payable)),
      validUntil: quote.valid_until,
    });

    const emailResult = await sendTransactionalEmail({
      to: bundle.customer.email,
      replyTo: req.company!.email || undefined,
      subject: tpl.subject,
      html: tpl.html,
      attachments: [
        {
          filename: `Quote-${bundle.job.job_number}-v${quote.version}.pdf`,
          content: Buffer.from(pdfBytes),
        },
      ],
    });

    let updatedQuote = quote;
    if (emailResult.sent) {
      const sentAt = new Date().toISOString();
      const nextStatus = quote.status === 'DRAFT' ? 'SENT' : quote.status;
      const { data: saved } = await admin
        .from('quotes')
        .update({ status: nextStatus, sent_at: sentAt })
        .eq('company_id', req.companyId!)
        .eq('id', quote.id)
        .select('*')
        .single();
      if (saved) updatedQuote = saved;

      await writeAuditLog({
        companyId: req.companyId!,
        jobId: quote.job_id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'QUOTE_EMAILED',
        newValue: { version: quote.version, sent_at: sentAt, recipient: bundle.customer.email },
      });
    }

    return res.json({ emailResult, quote: updatedQuote });
  });

  // =========================================================================
  // MODULE 5: Contract + Deposit
  // =========================================================================
  router.post('/jobs/:id/contract/sign', requireAuth, requireCompany, requirePerm('quotes:edit'), async (req: AuthedRequest, res) => {
    const parsed = signContractSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const quote = bundle.quotes.find((q) => q.id === parsed.data.quote_id) as Row | undefined;
    if (!quote) return res.status(404).json({ error: 'Selected quote not found for this job.' });
    const otherAccepted = bundle.quotes.find(
      (q) => q.status === 'ACCEPTED' && q.id !== quote.id
    );
    if (otherAccepted) {
      return res.status(409).json({
        error: `Quote v${otherAccepted.version} is already accepted on this job; the contract must use that version.`,
      });
    }
    if (parsed.data.deposit_amount > Number(quote.total_payable)) {
      return res.status(422).json({ error: 'Deposit cannot exceed the accepted quote total.' });
    }

    const nowIso = new Date().toISOString();
    const snapshotValue = contractSnapshot(
      req.company as Row,
      bundle.job as Row,
      bundle.customer as Row,
      quote,
      { depositAmountAud: parsed.data.deposit_amount, termsVersion: parsed.data.terms_version }
    );
    const snapshot = createAcceptanceSnapshot(snapshotValue);
    const contractRow: Record<string, unknown> = {
      company_id: req.companyId!,
      job_id: req.params.id,
      quote_id: parsed.data.quote_id,
      signer_name: parsed.data.signer_name,
      signer_email: parsed.data.signer_email,
      consent_checked: true,
      signed_at: nowIso,
      deposit_amount: parsed.data.deposit_amount,
      terms_version: parsed.data.terms_version,
      snapshot_json: snapshotValue,
      snapshot_hash: snapshot.sha256,
      snapshot_version: `v${snapshot.version}`,
      // Recorded by staff in the office — labelled as such, never presented
      // as a customer-link acceptance.
      accepted_via: 'STAFF_RECORDED',
    };
    let { data: contract, error } = await admin
      .from('contracts')
      .upsert(contractRow, { onConflict: 'job_id' })
      .select('*')
      .single();
    let migrationRequired = false;
    if (error && isMissingSchemaError(error)) {
      migrationRequired = true;
      const {
        snapshot_json: _sj,
        snapshot_hash: _sh,
        snapshot_version: _sv,
        accepted_via: _av,
        ...legacy
      } = contractRow;
      ({ data: contract, error } = await admin
        .from('contracts')
        .upsert(legacy, { onConflict: 'job_id' })
        .select('*')
        .single());
    }
    if (error) return res.status(500).json({ error: error.message });
    if (quote.status !== 'ACCEPTED') {
      const quoteSnapshotValue = quoteSnapshot(
        req.company as Row,
        bundle.job as Row,
        bundle.customer as Row,
        quote
      );
      const qs = createAcceptanceSnapshot(quoteSnapshotValue);
      const quotePatch: Record<string, unknown> = {
        status: 'ACCEPTED',
        accepted_at: nowIso,
        snapshot_json: quoteSnapshotValue,
        snapshot_hash: qs.sha256,
        snapshot_version: `v${qs.version}`,
        accepted_via: 'STAFF_RECORDED',
        accepted_by_name: parsed.data.signer_name,
      };
      const { error: quoteErr } = await admin
        .from('quotes')
        .update(quotePatch)
        .eq('company_id', req.companyId!)
        .eq('id', quote.id);
      if (quoteErr && isMissingSchemaError(quoteErr)) {
        await admin
          .from('quotes')
          .update({ status: 'ACCEPTED', accepted_at: nowIso })
          .eq('company_id', req.companyId!)
          .eq('id', quote.id);
      }
    }

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'CONTRACT_SIGNED',
      newValue: {
        signer_name: parsed.data.signer_name,
        signed_at: nowIso,
        deposit_amount: parsed.data.deposit_amount,
        accepted_via: 'STAFF_RECORDED',
        snapshot_hash: snapshot.sha256,
      },
    });
    return res.json({ contract, migrationRequired });
  });

  router.patch('/jobs/:id/contract/deposit', requireAuth, requireCompany, requirePerm('contract:manage'), async (req: AuthedRequest, res) => {
    const parsed = updateDepositSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (parsed.data.deposit_waived && !parsed.data.deposit_waived_reason.trim()) {
      return res.status(400).json({ error: 'A logged reason is required to waive the deposit.' });
    }
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('contracts')
      .update({
        deposit_paid: parsed.data.deposit_paid,
        deposit_paid_at: parsed.data.deposit_paid ? parsed.data.deposit_paid_at || new Date().toISOString() : null,
        deposit_waived: parsed.data.deposit_waived,
        deposit_waived_reason: parsed.data.deposit_waived_reason,
      })
      .eq('company_id', req.companyId!)
      .eq('job_id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: parsed.data.deposit_waived ? 'DEPOSIT_WAIVED' : 'DEPOSIT_UPDATED',
      newValue: parsed.data,
    });
    return res.json({ contract: data });
  });

  router.get('/jobs/:id/contract/pdf', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    if (!bundle.contract) return res.status(404).json({ error: 'Contract not found for this job.' });
    const quote = bundle.quotes.find((q) => q.id === bundle.contract?.quote_id) || bundle.quotes[0];
    if (!quote) return res.status(404).json({ error: 'Associated quote not found.' });

    const pdfBytes = await generateContractPdf(req.company!, bundle, quote, bundle.contract);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Contract-${bundle.job.job_number}.pdf"`);
    return res.send(Buffer.from(pdfBytes));
  });

  // =========================================================================
  // MODULE 6: DNSP Application Manager
  // =========================================================================
  router.get('/dnsps', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('dnsps_applications')
      .select('*, job:jobs(id, job_number, site_address, suburb, state, phase_type, customer:customers(first_name, last_name))')
      .eq('company_id', req.companyId!)
      .order('updated_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ applications: data || [] });
  });

  router.put('/jobs/:id/dnsp', requireAuth, requireCompany, requirePerm('dnsp:manage'), async (req: AuthedRequest, res) => {
    const parsed = dnspSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (parsed.data.status === 'NOT_REQUIRED' && !parsed.data.not_required_reason.trim()) {
      return res.status(400).json({ error: 'Provide a reason when marking DNSP Not Required.' });
    }
    const job = await requireAccessibleJob(req, res, req.params.id);
    if (!job) return;
    const admin = getAdminClient();
    const { data: dnspRef } = await admin
      .from('reference_dnsps')
      .select('*')
      .eq('dnsps_name', parsed.data.dnsps_name)
      .maybeSingle();

    const exportEval = evaluateDnspExportLimit(
      parsed.data.export_limit_requested_kw,
      (job?.phase_type || 'SINGLE') as 'SINGLE' | 'THREE',
      (dnspRef as ReferenceDnsp | null) ?? null
    );

    const submittedAt =
      parsed.data.status === 'SUBMITTED' || parsed.data.status === 'APPROVED'
        ? new Date().toISOString()
        : null;

    const { data, error } = await admin
      .from('dnsps_applications')
      .upsert(
        {
          ...parsed.data,
          company_id: req.companyId!,
          job_id: req.params.id,
          submitted_at: submittedAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await admin
      .from('jobs')
      .update({ dnsps_name: parsed.data.dnsps_name })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id);

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: parsed.data.status === 'APPROVED' ? 'DNSP_APPROVED' : 'DNSP_UPDATED',
      newValue: { dnsps_name: parsed.data.dnsps_name, status: parsed.data.status, ref: parsed.data.application_ref },
    });

    return res.json({ dnsp: data, exportEvaluation: exportEval });
  });

  // =========================================================================
  // MODULE 7: Installs, Scheduling (Expired Installer Block), Photos & Serials
  // =========================================================================
  router.post('/jobs/:id/schedule', requireAuth, requireCompany, requirePerm('jobs:status_to_install'), async (req: AuthedRequest, res) => {
    const parsed = scheduleInstallSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();

    const { data: acc } = await admin
      .from('accreditations')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', parsed.data.assigned_installer_id)
      .single();
    if (!acc) return res.status(404).json({ error: 'Selected installer accreditation not found.' });

    const exp = getAccreditationExpiryStatus(acc.expiry_date);
    if (exp.status === 'EXPIRED') {
      return res.status(422).json({
        error: `Cannot assign ${acc.full_name}: SAA accreditation expired on ${acc.expiry_date}.`,
      });
    }

    const { data: job, error } = await admin
      .from('jobs')
      .update({
        assigned_installer_id: parsed.data.assigned_installer_id,
        scheduled_date: parsed.data.scheduled_date,
      })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await admin.from('installs').upsert(
      {
        company_id: req.companyId!,
        job_id: req.params.id,
        install_date: parsed.data.scheduled_date,
        installer_id: acc.id,
        installer_accreditation_no: acc.saa_accreditation_no,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'job_id' }
    );

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'INSTALL_SCHEDULED',
      newValue: { installer: acc.full_name, saa: acc.saa_accreditation_no, scheduled_date: parsed.data.scheduled_date },
    });
    return res.json({ job });
  });

  router.put('/jobs/:id/install', requireAuth, requireCompany, requirePerm('install:upload_evidence'), async (req: AuthedRequest, res) => {
    const parsed = installUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();

    const sigPresent = Boolean(parsed.data.installer_signature_name?.trim());
    const chk = parsed.data.commissioning_checklist_json;
    const allChecked = chk.isolators && chk.labels && chk.earthing && chk.testing && chk.monitoring;

    const { data, error } = await admin
      .from('installs')
      .upsert(
        {
          company_id: req.companyId!,
          job_id: req.params.id,
          commissioning_notes: parsed.data.commissioning_notes,
          commissioning_checklist_json: chk,
          ...(parsed.data.stc_documents_json ? { stc_documents_json: parsed.data.stc_documents_json } : {}),
          installer_signature_name: parsed.data.installer_signature_name || '',
          installer_signature_data: parsed.data.installer_signature_data || '',
          installer_signed_at: sigPresent ? new Date().toISOString() : null,
          is_complete: sigPresent && allChecked,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'INSTALL_CHECKLIST_UPDATED',
      newValue: { allChecked, signed: sigPresent },
    });
    return res.json({ install: data });
  });

  // Live cross-job serial check for the Field App: warns while entering a
  // serial, before saving. Never blocks — a serial already on another job
  // in this company is suspicious, not proof of a bad claim.
  router.get('/jobs/:id/serials/check', requireAuth, requireCompany, requirePerm('install:upload_evidence'), async (req: AuthedRequest, res) => {
    const serial = String(req.query.serial || '').trim();
    if (!serial) return res.status(400).json({ error: 'serial query parameter is required.' });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    const normalized = serial.toUpperCase();
    const { data: others, error } = await admin
      .from('equipment_items')
      .select('job_id')
      .eq('company_id', req.companyId!)
      .neq('job_id', req.params.id)
      .eq('serial_number', normalized);
    if (error) return res.status(500).json({ error: error.message });
    const jobIds = [...new Set(((others || []) as Array<{ job_id: string }>).map((o) => o.job_id))];
    let reusedOn: Array<{ jobId: string; jobNumber: string }> = [];
    if (jobIds.length > 0) {
      const { data: jobs } = await admin.from('jobs').select('id, job_number').in('id', jobIds);
      reusedOn = ((jobs || []) as Array<{ id: string; job_number: string }>).map((j) => ({
        jobId: j.id,
        jobNumber: j.job_number,
      }));
    }
    return res.json({ serial: normalized, reusedOn });
  });

  router.post('/jobs/:id/serials', requireAuth, requireCompany, requirePerm('install:upload_evidence'), async (req: AuthedRequest, res) => {
    const parsed = serialItemSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();

    const { data: existing } = await admin
      .from('equipment_items')
      .select('serial_number')
      .eq('company_id', req.companyId!)
      .eq('job_id', req.params.id);

    const existingList = (existing || []).map((e) => String(e.serial_number));
    if (isDuplicateSerial(existingList, parsed.data.serial_number)) {
      return res.status(409).json({ error: `Duplicate serial number: ${parsed.data.serial_number} is already scanned for this job.` });
    }

    // Cross-job reuse is a warning, never a block: the same serial on
    // another job in this company is flagged with that job's reference so
    // the installer can check it is not the same physical unit.
    const normalized = parsed.data.serial_number.trim().toUpperCase();
    let reuseWarning: { serialNumber: string; otherJobId: string; otherJobNumber: string } | null = null;
    const { data: others } = await admin
      .from('equipment_items')
      .select('job_id')
      .eq('company_id', req.companyId!)
      .neq('job_id', req.params.id)
      .eq('serial_number', normalized);
    if (others && others.length > 0) {
      const otherJobId = String((others[0] as { job_id: string }).job_id);
      const { data: otherJob } = await admin
        .from('jobs')
        .select('job_number')
        .eq('id', otherJobId)
        .maybeSingle();
      reuseWarning = {
        serialNumber: normalized,
        otherJobId,
        otherJobNumber: (otherJob as { job_number?: string } | null)?.job_number || otherJobId,
      };
    }

    const { data, error } = await admin
      .from('equipment_items')
      .insert({
        ...parsed.data,
        serial_number: normalized,
        company_id: req.companyId!,
        job_id: req.params.id,
        scanned_by: req.companyUser!.id,
      })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ item: data, reuseWarning });
  });

  router.delete('/jobs/:id/serials/:serialId', requireAuth, requireCompany, requirePerm('install:upload_evidence'), async (req: AuthedRequest, res) => {
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    const { error } = await admin
      .from('equipment_items')
      .delete()
      .eq('company_id', req.companyId!)
      .eq('job_id', req.params.id)
      .eq('id', req.params.serialId);
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ ok: true });
  });

  router.post(
    '/jobs/:id/photos',
    requireAuth,
    requireCompany,
    requirePerm('install:upload_evidence'),
    upload.single('file'),
    async (req: AuthedRequest, res) => {
      if (!req.file) return res.status(400).json({ error: 'Photo file is required.' });
      const category = String(req.body?.category || '') as PhotoCategory;
      const validCats: PhotoCategory[] = [
        'ROOF',
        'MID_INSTALL',
        'TESTING',
        'INSTALLER_SELFIE',
        'SWITCHBOARD',
        'SERIAL_LABEL',
        'COMMISSIONING',
      ];
      if (!validCats.includes(category)) {
        return res.status(400).json({ error: 'Invalid photo category.' });
      }

      if (!(await requireAccessibleJob(req, res, req.params.id))) return;

      // Evidence integrity: parse EXIF from the original bytes server-side.
      // EXIF GPS/timestamp win over client claims; missing EXIF warns, never
      // blocks. The original buffer is uploaded untouched below (multer
      // memory storage -> storage upload, no recompression anywhere).
      const exif = parseJpegExif(req.file.buffer);
      const evidence = resolvePhotoUploadEvidence({
        exif,
        clientGps: parsePhotoGps(req.body),
        clientTakenAt: req.body?.taken_at,
      });
      const ext = req.file.mimetype === 'application/pdf' ? 'pdf' : req.file.mimetype.split('/')[1] || 'jpg';
      const storagePath = `${req.companyId}/${req.params.id}/${category}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
      const admin = getAdminClient();
      await ensurePrivateStorageBucket();

      const { error: uploadErr } = await admin.storage
        .from(PRIVATE_BUCKET)
        .upload(storagePath, req.file.buffer, {
          contentType: req.file.mimetype,
          upsert: false,
        });
      if (uploadErr) {
        return res.status(500).json({ error: `Storage upload failed: ${uploadErr.message}` });
      }

      const { data: photo, error } = await admin
        .from('evidence_photos')
        .insert({
          company_id: req.companyId!,
          job_id: req.params.id,
          category,
          storage_path: storagePath,
          gps_lat: evidence.hasGps ? evidence.gpsLat : null,
          gps_lng: evidence.hasGps ? evidence.gpsLng : null,
          taken_at: evidence.takenAt,
          uploaded_by: req.companyUser!.id,
          has_gps: evidence.hasGps,
          has_timestamp: evidence.hasTimestamp,
        })
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });

      const { data: signed } = await admin.storage.from(PRIVATE_BUCKET).createSignedUrl(storagePath, 3600);
      return res.status(201).json({
        photo: { ...photo, signed_url: signed?.signedUrl },
        exif: {
          isJpeg: exif.isJpeg,
          hasExif: exif.hasExif,
          dateTimeOriginal: exif.dateTimeOriginalIso,
          gps: exif.gps,
        },
        evidence: {
          hasGps: evidence.hasGps,
          hasTimestamp: evidence.hasTimestamp,
          gpsSource: evidence.gpsSource,
          timestampSource: evidence.timestampSource,
          warnings: evidence.warnings,
        },
      });
    }
  );

  // =========================================================================
  // AI ASSIST (Inception Labs) — QC assist, drafts, next actions.
  // POST routes, so the billing blocker in requireCompany applies.
  // AI never auto-approves STC and drafts are never auto-sent.
  // =========================================================================
  function aiError(res: Response, err: unknown) {
    if (err instanceof AiNotConfiguredError) {
      return res.status(503).json({ code: err.code, error: err.message, aiConfigured: false });
    }
    if (err instanceof AiUpstreamError) {
      return res.status(502).json({ code: err.code, error: err.message });
    }
    return res.status(500).json({ error: 'AI request failed.' });
  }

  router.post(
    '/jobs/:id/photos/:photoId/ai-qc',
    requireAuth,
    requireCompany,
    requirePerm('install:upload_evidence'),
    rateLimit(10, 60_000),
    async (req: AuthedRequest, res) => {
      if (!(await requireAccessibleJob(req, res, req.params.id))) return;
      const admin = getAdminClient();
      const { data: photo } = await admin
        .from('evidence_photos')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('job_id', req.params.id)
        .eq('id', req.params.photoId)
        .maybeSingle();
      if (!photo) return res.status(404).json({ error: 'Photo not found.' });
      const ext = String(photo.storage_path || '').split('.').pop()?.toLowerCase() || '';
      const mime =
        ext === 'jpg' || ext === 'jpeg'
          ? 'image/jpeg'
          : ext === 'png'
            ? 'image/png'
            : ext === 'webp'
              ? 'image/webp'
              : ext === 'gif'
                ? 'image/gif'
                : null;
      if (!mime) {
        return res.status(422).json({
          code: 'AI_QC_UNSUPPORTED_FILE',
          error: 'AI QC supports JPEG, PNG, WebP or GIF photos only.',
        });
      }
      const { data: blob, error: downloadErr } = await admin.storage
        .from(PRIVATE_BUCKET)
        .download(String(photo.storage_path));
      if (downloadErr || !blob) {
        return res.status(500).json({ error: 'Could not read the stored photo.' });
      }
      const bytes = Buffer.from(await blob.arrayBuffer());
      if (bytes.length > 10 * 1024 * 1024) {
        return res.status(413).json({
          code: 'AI_QC_IMAGE_TOO_LARGE',
          error: 'Photo is larger than the 10 MiB AI QC limit.',
        });
      }
      try {
        const qc = await runPhotoQc(String(photo.category), mime, bytes);
        return res.json({ photoId: photo.id, category: photo.category, qc });
      } catch (err) {
        return aiError(res, err);
      }
    }
  );

  router.post(
    '/jobs/:id/ai/follow-up-draft',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(10, 60_000),
    async (req: AuthedRequest, res) => {
      const kind = String(req.body?.kind || '') as FollowUpKind;
      if (!['quote', 'lead', 'payment'].includes(kind)) {
        return res.status(400).json({ error: 'kind must be quote, lead or payment.' });
      }
      const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
      if (!bundle) return;
      const quote = bundle.quotes[0] || null;
      const openInvoice =
        bundle.invoices.find((i) => (i.balance_due ?? i.total) > 0 && i.status !== 'PAID') || null;
      // Minimal context: first name only, no email/phone/street address.
      const context = {
        customerFirstName: bundle.customer?.first_name || null,
        suburb: bundle.job.suburb || null,
        state: bundle.job.state || null,
        jobStatus: bundle.job.status,
        systemKw: bundle.design?.system_kw ?? quote?.system_kw ?? null,
        batteryKwh: bundle.design?.battery_kwh ?? null,
        quote:
          kind === 'quote' && quote
            ? { totalPayableAud: quote.total_payable, status: quote.status, validUntil: quote.valid_until }
            : null,
        invoice:
          kind === 'payment' && openInvoice
            ? {
                invoiceNumber: openInvoice.invoice_number,
                balanceDueAud: openInvoice.balance_due ?? openInvoice.total,
                dueDate: openInvoice.due_date,
                status: openInvoice.status,
              }
            : null,
      };
      try {
        const draft = await mercuryChat(
          'You write short, honest customer follow-up drafts for Australian solar installers. Never invent facts.',
          followUpPrompt(kind, context)
        );
        return res.json({
          kind,
          draft,
          autoSent: false,
          note: 'Draft only — review and edit before sending manually.',
        });
      } catch (err) {
        return aiError(res, err);
      }
    }
  );

  router.post(
    '/jobs/:id/ai/next-actions',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    rateLimit(10, 60_000),
    async (req: AuthedRequest, res) => {
      const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
      if (!bundle) return;
      // No customer name/contact/address — operational facts only.
      const context = {
        jobNumber: bundle.job.job_number,
        status: bundle.job.status,
        state: bundle.job.state,
        scheduledDate: bundle.job.scheduled_date,
        surveyDone: Boolean(bundle.survey),
        designSaved: Boolean(bundle.design),
        systemKw: bundle.design?.system_kw ?? null,
        batteryKwh: bundle.design?.battery_kwh ?? null,
        quotes: bundle.quotes.map((q) => ({ version: q.version, status: q.status, totalPayableAud: q.total_payable })),
        contractSigned: Boolean(bundle.contract?.signed_at),
        depositPaidOrWaived: Boolean(bundle.contract?.deposit_paid || bundle.contract?.deposit_waived),
        dnsp: bundle.dnsp ? { status: bundle.dnsp.status, name: bundle.dnsp.dnsps_name } : null,
        photoCategories: bundle.photos.map((p) => p.category),
        photosMissingGeotag: bundle.photos.filter((p) => !p.has_gps).length,
        photosMissingTimestamp: bundle.photos.filter((p) => !p.has_timestamp).length,
        serialsCaptured: bundle.equipment.length,
        stcClaim: bundle.stcClaim
          ? { status: bundle.stcClaim.claim_status, stcCount: bundle.stcClaim.stc_count }
          : null,
        invoices: bundle.invoices.map((i) => ({
          invoiceNumber: i.invoice_number,
          status: i.status,
          balanceDueAud: i.balance_due ?? i.total,
          dueDate: i.due_date,
        })),
        handoverGenerated: Boolean(bundle.handover?.generated_at),
        openServices: bundle.services.filter((sv) => sv.status !== 'DONE' && sv.status !== 'CANCELLED').length,
        openComplaints: bundle.complaints.length,
      };
      try {
        const summary = await mercuryChat(
          'You summarise next actions for Australian solar job operations. Only use the facts provided.',
          nextActionsPrompt(context)
        );
        return res.json({ summary, disclaimer: AI_DISCLAIMER });
      } catch (err) {
        return aiError(res, err);
      }
    }
  );

  // =========================================================================
  // MODULE 8: STC Evidence Pack + Claim Tracker
  // =========================================================================
  router.get('/stc', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('stc_claims')
      .select('*, job:jobs(id, job_number, site_address, suburb, state, status, customer:customers(first_name, last_name))')
      .eq('company_id', req.companyId!)
      .order('updated_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ claims: data || [] });
  });

  router.put('/jobs/:id/stc', requireAuth, requireCompany, requirePerm('stc:approve'), async (req: AuthedRequest, res) => {
    const parsed = stcUpdateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;

    const validation = evaluateStcEvidencePack(bundle);
    const failed = validation.filter((v) => v.status === 'FAIL');

    if (['READY', 'SUBMITTED', 'APPROVED'].includes(parsed.data.claim_status) && failed.length > 0) {
      return res.status(422).json({
        error: `Cannot mark STC ${parsed.data.claim_status}: ${failed.length} compliance check(s) failed.`,
        validation,
      });
    }

    // Pre-lodgement 26-check panel: no failed check may be lodged, and a
    // human must sign off (reviewing the checks, including any NOT_CHECKED
    // items verified outside SolarOps). The sign-off is recorded in the
    // audit log under the signing user's name.
    const preLodgement = await computePreLodgementForJob(getAdminClient(), req.companyId!, bundle);
    if (['READY', 'SUBMITTED', 'APPROVED'].includes(parsed.data.claim_status)) {
      if (preLodgement.failed > 0) {
        return res.status(422).json({
          error: `Cannot mark STC ${parsed.data.claim_status}: ${preLodgement.failed} pre-lodgement check(s) failed. Review the 26-check panel.`,
          validation,
          preLodgement,
        });
      }
      const wantsSignoff = parsed.data.pre_lodgement_signoff === true;
      if (!wantsSignoff && !preLodgement.signoff) {
        return res.status(422).json({
          error:
            'Human pre-lodgement sign-off is required before marking an STC claim Ready, Submitted or Approved. Review the 26-check panel and tick the sign-off.',
          validation,
          preLodgement,
        });
      }
      if (wantsSignoff) {
        await writeAuditLog({
          companyId: req.companyId!,
          jobId: req.params.id,
          userId: req.companyUser!.id,
          userName: req.companyUser!.full_name,
          action: PRE_LODGEMENT_SIGNOFF_ACTION,
          newValue: {
            passed: preLodgement.passed,
            failed: preLodgement.failed,
            notChecked: preLodgement.notChecked,
            warnings: preLodgement.warnings,
            total: preLodgement.total,
            claimStatus: parsed.data.claim_status,
          },
        });
      }
    }
    if (['SUBMITTED','APPROVED'].includes(parsed.data.claim_status) && !parsed.data.rec_registry_ref.trim()) {
      return res.status(400).json({ error: 'Real REC Registry reference is required when submitting STC claim.' });
    }

    const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED') || bundle.quotes[0];
    const stcCount = (acceptedQuote?.stc_count ?? 0) + (acceptedQuote?.battery_stc_count ?? 0);
    const stcPriceUsed = req.company!.stc_price_aud !== null ? Number(req.company!.stc_price_aud) : null;
    const stcValue = stcPriceUsed !== null ? round2(stcCount * stcPriceUsed) : 0;

    const admin = getAdminClient();
    const { data, error } = await admin
      .from('stc_claims')
      .upsert(
        {
          company_id: req.companyId!,
          job_id: req.params.id,
          claim_type: parsed.data.claim_type,
          stc_count: stcCount,
          stc_price_used: stcPriceUsed,
          stc_value: stcValue,
          claim_status: parsed.data.claim_status,
          rec_registry_ref: parsed.data.rec_registry_ref,
          submitted_at: parsed.data.claim_status === 'SUBMITTED' ? new Date().toISOString() : bundle.stcClaim?.submitted_at ?? null,
          approved_at: parsed.data.claim_status === 'APPROVED' ? new Date().toISOString() : bundle.stcClaim?.approved_at ?? null,
          failure_reason: parsed.data.failure_reason,
          validation_results_json: validation,
          checked_by: req.companyUser!.id,
          checked_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: `STC_CLAIM_${parsed.data.claim_status}`,
      newValue: { stc_count: stcCount, rec_registry_ref: parsed.data.rec_registry_ref },
    });
    return res.json({ stcClaim: data, validation, preLodgement });
  });

  router.get('/jobs/:id/stc/pack.pdf', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const validation = evaluateStcEvidencePack(bundle);
    const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED') || bundle.quotes[0];
    const claim = bundle.stcClaim || {
      id: 'draft',
      company_id: req.companyId!,
      job_id: req.params.id,
      claim_type: (bundle.design?.battery_kwh ?? 0) > 0 ? 'BOTH' : 'SOLAR',
      stc_count: (acceptedQuote?.stc_count ?? 0) + (acceptedQuote?.battery_stc_count ?? 0),
      stc_price_used: req.company!.stc_price_aud,
      stc_value:
        req.company!.stc_price_aud !== null
          ? round2(((acceptedQuote?.stc_count ?? 0) + (acceptedQuote?.battery_stc_count ?? 0)) * Number(req.company!.stc_price_aud))
          : 0,
      claim_status: validation.every((v) => v.status === 'PASS') ? 'READY' : 'NOT_READY',
      rec_registry_ref: '',
      submitted_at: null,
      approved_at: null,
      failure_reason: '',
      evidence_pack_pdf_url: '',
      validation_results_json: validation,
      checked_by: req.companyUser!.id,
      checked_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const pdfBytes = await generateStcPackPdf(
      req.company!,
      bundle,
      claim,
      validation,
      await computePreLodgementForJob(getAdminClient(), req.companyId!, bundle),
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="STC-Evidence-Pack-${bundle.job.job_number}.pdf"`);
    return res.send(Buffer.from(pdfBytes));
  });

  // One-click STC-agent bundle: summary, quote/contract, serials, original
  // photo files + manifest, checklist and handover status as a ZIP.
  // Same guard as pack.pdf (read:all + tenant/accessible-job check via
  // loadAuthorizedJobBundle; INSTALLERs lack read:all and never see it).
  router.get('/jobs/:id/stc/pack.zip', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const validation = evaluateStcEvidencePack(bundle);
    const admin = getAdminClient();

    const photoFiles: PackPhotoFile[] = await Promise.all(
      bundle.photos.map(async (photo) => {
        try {
          const { data, error } = await admin.storage.from(PRIVATE_BUCKET).download(photo.storage_path);
          if (error || !data) {
            return { photo, data: null, error: error?.message || 'Storage returned no file.' };
          }
          return { photo, data: new Uint8Array(await data.arrayBuffer()) };
        } catch (err) {
          return {
            photo,
            data: null,
            error: err instanceof Error ? err.message : 'Photo download failed.',
          };
        }
      })
    );

    const { zip, manifest } = buildEvidencePack({
      bundle,
      companyName: req.company?.name ?? null,
      validation,
      photoFiles,
      preLodgement: await computePreLodgementForJob(admin, req.companyId!, bundle),
    });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'STC_EVIDENCE_PACK_EXPORTED',
      newValue: {
        photosIncluded: manifest.photos.filter((p) => p.included).length,
        photosMissing: manifest.photos.filter((p) => !p.included).length,
        blockers: manifest.blockers.length,
      },
    });

    const safeJobNumber = String(bundle.job.job_number).replace(/[^a-zA-Z0-9_-]/g, '_');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="STC-Agent-Pack-${safeJobNumber}.zip"`);
    return res.send(zip);
  });

  // =========================================================================
  // MODULE 9: State Schemes (NSW PDRS, VIC Solar Homes, QLD)
  // =========================================================================
  router.post('/jobs/:id/state-schemes', requireAuth, requireCompany, requirePerm('schemes:manage'), async (req: AuthedRequest, res) => {
    const parsed = stateSchemeUpsertSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();

    const { data: existing } = await admin
      .from('state_schemes')
      .select('id')
      .eq('company_id', req.companyId!)
      .eq('job_id', req.params.id)
      .eq('scheme_name', parsed.data.scheme_name)
      .maybeSingle();

    const payload = {
      ...parsed.data,
      amount: parsed.data.eligible ? parsed.data.amount : 0,
      company_id: req.companyId!,
      job_id: req.params.id,
      updated_at: new Date().toISOString(),
    };

    const query = existing
      ? admin.from('state_schemes').update(payload).eq('company_id', req.companyId!).eq('job_id', req.params.id).eq('id', existing.id).select('*').single()
      : admin.from('state_schemes').insert(payload).select('*').single();

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ scheme: data });
  });

  // =========================================================================
  // MODULE 10: Handover Pack
  // =========================================================================
  router.get('/handovers', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('handovers')
      .select('*, job:jobs(id, job_number, site_address, suburb, state, customer:customers(first_name, last_name, email))')
      .eq('company_id', req.companyId!)
      .order('updated_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ handovers: (data || []).map((row) => sanitizeHandoverRecord(row)) });
  });

  router.put('/jobs/:id/handover', requireAuth, requireCompany, requirePerm('handover:manage'), async (req: AuthedRequest, res) => {
    const parsed = handoverSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, req.params.id))) return;
    const admin = getAdminClient();
    const nowIso = new Date().toISOString();
    const { monitoring_platform, monitoring_username, ...handoverFields } = parsed.data;

    const { data, error } = await admin
      .from('handovers')
      .upsert(
        {
          ...handoverFields,
          // Existing column, non-secret JSON only. Legacy free text is
          // overwritten on save and redacted on every read until the
          // documented migration scrubs/drops the column.
          monitoring_login_details: serializeMonitoringPortalDetails({
            platform: monitoring_platform,
            username: monitoring_username,
          }),
          company_id: req.companyId!,
          job_id: req.params.id,
          generated_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: 'job_id' }
      )
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'HANDOVER_GENERATED',
      newValue: { warranty_years: parsed.data.warranty_years, generated_at: nowIso },
    });
    return res.json({ handover: sanitizeHandoverRecord(data) });
  });

  router.get('/jobs/:id/handover/pack.pdf', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    if (!bundle.handover) return res.status(404).json({ error: 'Generate handover details first.' });
    const pdfBytes = await generateHandoverPdf(req.company!, bundle, bundle.handover);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Handover-Pack-${bundle.job.job_number}.pdf"`);
    return res.send(Buffer.from(pdfBytes));
  });

  router.post('/jobs/:id/handover/send', requireAuth, requireCompany, requirePerm('handover:manage'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    if (!bundle.handover || !bundle.customer) {
      return res.status(404).json({ error: 'Handover pack and customer email are required before sending.' });
    }
    const pdfBytes = await generateHandoverPdf(req.company!, bundle, bundle.handover);
    const tpl = buildHandoverEmail({
      customerFirstName: bundle.customer.first_name,
      jobNumber: bundle.job.job_number,
      siteAddress: bundle.job.site_address,
      suburb: bundle.job.suburb,
      companyName: req.company!.name,
    });
    const emailResult = await sendTransactionalEmail({
      to: bundle.customer.email,
      replyTo: req.company!.email || undefined,
      subject: tpl.subject,
      html: tpl.html,
      attachments: [{ filename: `Handover-${bundle.job.job_number}.pdf`, content: Buffer.from(pdfBytes) }],
    });

    if (emailResult.sent) {
      const admin = getAdminClient();
      const sentAt = new Date().toISOString();
      await admin.from('handovers').update({ sent_at: sentAt }).eq('company_id', req.companyId!).eq('job_id', req.params.id).eq('id', bundle.handover.id);
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: req.params.id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'HANDOVER_EMAILED',
        newValue: { sent_at: sentAt, recipient: bundle.customer.email },
      });
    }
    return res.json({ emailResult });
  });

  router.post('/jobs/:id/handover/mark-sent', requireAuth, requireCompany, requirePerm('handover:manage'), async (req: AuthedRequest, res) => {
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    if (!bundle.handover) {
      return res.status(404).json({ error: 'Generate handover pack before marking delivered.' });
    }
    const admin = getAdminClient();
    const sentAt = new Date().toISOString();
    const { data, error } = await admin
      .from('handovers')
      .update({ sent_at: sentAt, updated_at: sentAt })
      .eq('company_id', req.companyId!)
      .eq('job_id', req.params.id)
      .eq('id', bundle.handover.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'HANDOVER_DELIVERED_MANUAL',
      newValue: { sent_at: sentAt },
    });
    return res.json({ handover: data });
  });

  // =========================================================================
  // Xero OAuth callback (B6 — the connect URL pointed here but no route
  // existed, so the OAuth flow dead-ended). A browser redirect from Xero
  // cannot carry a bearer token, so this route is unauthenticated by
  // design; `state` is the company id being linked. Tokens are exchanged
  // and discarded (no encrypted token storage yet) — only the verified
  // tenant link is persisted. Invoice push to Xero is NOT implemented.
  // =========================================================================
  router.get('/integrations/xero/callback', async (req, res) => {
    const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
    const redirect = (params: string) => {
      if (appUrl) return res.redirect(`${appUrl}/settings?${params}`);
      return res.json({ ok: params.includes('xero=connected') });
    };
    if (req.query.error) return redirect('xero=denied');
    const code = req.query.code as string | undefined;
    const state = req.query.state as string | undefined;
    if (!code || !state) {
      return res.status(400).json({ error: 'Missing code or state from Xero.' });
    }
    const stateSecret = (process.env.OAUTH_STATE_SECRET || '').trim();
    const encryptionKey = encryptionKeyMaterial(process.env);
    if (!stateSecret || !encryptionKey || !xeroConfiguration(process.env).readyToConnect) {
      return redirect(
        'xero=error&reason=' +
          encodeURIComponent(
            'Xero connection setup is not complete yet, so the connection was not saved.'
          )
      );
    }
    let verified;
    try {
      verified = verifyOAuthState(state, { secret: stateSecret, expectedProvider: 'xero' });
    } catch {
      return redirect('xero=error&reason=' + encodeURIComponent('Xero state secret is invalid.'));
    }
    if (!verified.valid) {
      return redirect(
        'xero=error&reason=' + encodeURIComponent(`Invalid Xero connection state (${verified.code}). Start again from Settings.`)
      );
    }
    const companyId = verified.claims.companyId;
    try {
      const admin = getAdminClient();
      const { data: company, error: compErr } = await admin
        .from('companies')
        .select('id')
        .eq('id', companyId)
        .maybeSingle();
      if (compErr || !company) {
        return res.status(400).json({ error: 'Unknown company in Xero callback.' });
      }
      const exchanged = await exchangeXeroCodeForTokens(code);
      if (!exchanged.ok) {
        return redirect(`xero=error&reason=${encodeURIComponent(exchanged.reason)}`);
      }
      // Persist tokens encrypted FIRST; only then claim connected.
      const encrypted = serializeEncryptedTokenPayload(
        encryptTokenPayload(
          {
            accessToken: exchanged.accessToken,
            refreshToken: exchanged.refreshToken,
            expiresAt: exchanged.expiresAt,
            tenantId: exchanged.tenantId,
            scope: exchanged.scope,
          },
          encryptionKey,
          { aad: `xero:${companyId}` }
        )
      );
      const { error: tokenErr } = await admin.from('integration_tokens').upsert(
        {
          company_id: companyId,
          provider: 'XERO',
          tenant_id: exchanged.tenantId,
          encrypted_payload: encrypted,
          expires_at: exchanged.expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'company_id,provider' }
      );
      if (tokenErr) {
        return redirect(
          'xero=error&reason=' +
            encodeURIComponent(
              isMissingSchemaError(tokenErr)
                ? MIGRATION_REQUIRED_MESSAGE
                : 'Could not store Xero tokens, so Xero was not connected.'
            )
        );
      }
      const { error: updateErr } = await admin
        .from('companies')
        .update({
          xero_connected: true,
          xero_tenant_id: exchanged.tenantId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', companyId);
      if (updateErr) {
        return redirect('xero=error&reason=Could+not+save+Xero+connection.');
      }
      await writeAuditLog({
        companyId,
        userId: null,
        userName: 'Xero OAuth',
        action: 'XERO_CONNECTED',
        newValue: { tenantId: exchanged.tenantId, tokenStorage: 'encrypted' },
      });
      return redirect('xero=connected');
    } catch (err) {
      const mapped = formatDbError(err);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }
  });

  // =========================================================================
  // MODULE 11: Invoicing + Xero Truthful Status
  // =========================================================================
  router.get('/invoices', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const [{ data, error }, paymentsRes, creditsRes, tokenRes] = await Promise.all([
      admin
        .from('invoices')
        .select('*, job:jobs(id, job_number, site_address, suburb, customer:customers(first_name, last_name))')
        .eq('company_id', req.companyId!)
        .order('created_at', { ascending: false }),
      admin.from('invoice_payments').select('*').eq('company_id', req.companyId!),
      admin.from('invoice_credits').select('*').eq('company_id', req.companyId!),
      (async () => {
        try {
          return await admin
            .from('integration_tokens')
            .select('id')
            .eq('company_id', req.companyId!)
            .eq('provider', 'XERO')
            .maybeSingle();
        } catch {
          return { data: null, error: null };
        }
      })(),
    ]);
    if (error) return res.status(500).json({ error: error.message });
    const payments = paymentsRes.error ? [] : paymentsRes.data || [];
    const credits = creditsRes.error ? [] : creditsRes.data || [];
    const invoices = ((data as Row[]) || []).map((inv) => ({
      ...inv,
      derived: deriveInvoiceState(inv, payments as Row[], credits as Row[]),
    }));
    return res.json({
      invoices,
      // Connected only when encrypted tokens are actually stored.
      xeroConnected: Boolean(
        req.company?.xero_connected && tokenRes.data && xeroConfiguration(process.env).readyToConnect
      ),
      migrationRequired: Boolean(
        (paymentsRes.error && isMissingSchemaError(paymentsRes.error)) ||
          (creditsRes.error && isMissingSchemaError(creditsRes.error))
      ),
    });
  });

  router.post('/jobs/:id/invoices', requireAuth, requireCompany, requirePerm('invoices:manage'), async (req: AuthedRequest, res) => {
    const parsed = invoiceCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
    if (!bundle) return;
    const kind = parsed.data.kind;
    if (kind === 'FINAL' && !bundle.handover?.generated_at) {
      return res.status(422).json({
        error: 'Handover Pack must be generated before creating a final invoice. Deposit/progress invoices can be created earlier.',
      });
    }
    const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED');
    if (!acceptedQuote) {
      return res.status(422).json({ error: 'An accepted quote is required to auto-generate an invoice.' });
    }
    const depositAud = Number(bundle.contract?.deposit_amount || 0);
    if (kind === 'DEPOSIT' && depositAud <= 0) {
      return res.status(422).json({
        error: 'No contract deposit amount is recorded for this job, so a deposit invoice cannot be created.',
      });
    }

    const admin = getAdminClient();
    const [paymentsRes, creditsRes] = await Promise.all([
      admin.from('invoice_payments').select('*').eq('company_id', req.companyId!).eq('job_id', req.params.id),
      admin.from('invoice_credits').select('*').eq('company_id', req.companyId!).eq('job_id', req.params.id),
    ]);
    const payments = paymentsRes.error ? [] : (paymentsRes.data as Row[]) || [];
    const credits = creditsRes.error ? [] : (creditsRes.data as Row[]) || [];
    const ledger = ledgerFromRows({
      contractTotalAud: Number(acceptedQuote.total_payable),
      depositAud,
      invoices: bundle.invoices as Row[],
      payments,
      credits,
    });

    let planned;
    try {
      planned = planInvoice({
        ...ledger,
        kind,
        amountCents:
          parsed.data.gross_amount !== undefined
            ? audToCents(roundAud(parsed.data.gross_amount))
            : undefined,
      });
    } catch (err) {
      if (err instanceof MoneyError) {
        return res.status(422).json({ code: err.code, error: err.message });
      }
      throw err;
    }
    const grossAud = centsToAud(planned.totalCents);
    // Deposit deduction: applied exactly once, only when the deposit was
    // actually paid outside a deposit invoice. If a DEPOSIT invoice exists,
    // the deposit is already part of gross invoiced and must not deduct again.
    const hasDepositInvoice = (bundle.invoices as Row[]).some(
      (i) => i.invoice_kind === 'DEPOSIT' && i.status !== 'VOID'
    );
    const depositAlreadyApplied = (bundle.invoices as Row[]).some(
      (i) => Number(i.deposit_applied || 0) > 0 && i.status !== 'VOID'
    );
    const depositAppliedAud =
      parsed.data.apply_deposit &&
      kind !== 'DEPOSIT' &&
      bundle.contract?.deposit_paid &&
      !bundle.contract?.deposit_waived &&
      !hasDepositInvoice &&
      !depositAlreadyApplied
        ? roundAud(Math.min(depositAud, grossAud))
        : 0;
    const totalDueAud = roundAud(grossAud - depositAppliedAud);
    if (totalDueAud <= 0) {
      return res.status(422).json({
        error: 'The paid deposit covers this invoice in full, so there is no balance to invoice.',
      });
    }
    const amountExGst = roundAud(totalDueAud / 1.1);
    const gst = roundAud(totalDueAud - amountExGst);

    const baseRow: Record<string, unknown> = {
      job_id: req.params.id,
      amount: amountExGst,
      gst,
      total: totalDueAud,
      status: 'DRAFT',
      due_date: parsed.data.due_date,
      xero_invoice_id: null,
    };
    let invoice: unknown;
    let invoiceNumber: string;
    let migrationRequired = false;
    try {
      ({ invoice, invoiceNumber } = await insertInvoiceWithRetry(
        createSupabaseInvoiceStore(admin),
        req.companyId!,
        {
          ...baseRow,
          invoice_kind: kind,
          gross_amount: grossAud,
          deposit_applied: depositAppliedAud,
          amount_paid: 0,
          balance_due: totalDueAud,
        }
      ));
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not create invoice.';
      if (!isMissingSchemaError({ message })) {
        return res.status(500).json({ error: message });
      }
      if (kind !== 'FINAL' || depositAppliedAud > 0) {
        return res.status(503).json({ code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE });
      }
      // Legacy final invoice: core flow keeps working pre-migration.
      migrationRequired = true;
      try {
        ({ invoice, invoiceNumber } = await insertInvoiceWithRetry(
          createSupabaseInvoiceStore(admin),
          req.companyId!,
          baseRow
        ));
      } catch (legacyErr) {
        return res.status(500).json({
          error: legacyErr instanceof Error ? legacyErr.message : 'Could not create invoice.',
        });
      }
    }

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: req.params.id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'INVOICE_CREATED',
      newValue: {
        invoice_number: invoiceNumber,
        kind,
        gross_amount: grossAud,
        deposit_applied: depositAppliedAud,
        total: totalDueAud,
        gst,
      },
    });
    return res.status(201).json({ invoice, migrationRequired });
  });

  router.patch('/invoices/:invoiceId/pay', requireAuth, requireCompany, requirePerm('invoices:manage'), async (req: AuthedRequest, res) => {
    const parsed = invoicePaySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const admin = getAdminClient();
    const { data: existingInvoice } = await admin
      .from('invoices')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.invoiceId)
      .maybeSingle();
    if (!existingInvoice) return res.status(404).json({ error: 'Invoice not found.' });
    if (!(await requireAccessibleJob(req, res, existingInvoice.job_id))) return;
    if (existingInvoice.status === 'VOID') {
      return res.status(422).json({ error: 'A void invoice cannot be paid.' });
    }
    const [paymentsRes, creditsRes] = await Promise.all([
      admin.from('invoice_payments').select('*').eq('company_id', req.companyId!).eq('job_id', existingInvoice.job_id),
      admin.from('invoice_credits').select('*').eq('company_id', req.companyId!).eq('job_id', existingInvoice.job_id),
    ]);
    const paymentsMissing = Boolean(paymentsRes.error && isMissingSchemaError(paymentsRes.error));
    const payments = paymentsRes.error ? [] : (paymentsRes.data as Row[]) || [];
    const credits = creditsRes.error ? [] : (creditsRes.data as Row[]) || [];
    const derived = deriveInvoiceState(existingInvoice as Row, payments, credits);
    const amountAud = roundAud(parsed.data.amount ?? derived.balanceDueAud);
    if (amountAud <= 0) {
      return res.status(422).json({ error: 'This invoice has no balance due.' });
    }
    if (amountAud > derived.balanceDueAud + 0.005) {
      return res.status(422).json({
        code: 'OVERPAYMENT',
        error: `Payment $${amountAud.toFixed(2)} exceeds the balance due $${derived.balanceDueAud.toFixed(2)}. Record a credit/refund workflow instead of overpaying.`,
        derived,
      });
    }
    const paidAtIso = new Date(parsed.data.paid_at).toISOString();
    const fullyPaid = amountAud >= derived.balanceDueAud - 0.005;

    if (paymentsMissing) {
      if (!fullyPaid) {
        return res.status(503).json({ code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE });
      }
      const { data: inv, error } = await admin
        .from('invoices')
        .update({
          status: 'PAID',
          payment_method: parsed.data.payment_method,
          paid_at: paidAtIso,
          updated_at: new Date().toISOString(),
        })
        .eq('company_id', req.companyId!)
        .eq('id', req.params.invoiceId)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: inv.job_id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'INVOICE_PAID',
        newValue: { invoice_number: inv.invoice_number, amount: amountAud, payment_method: parsed.data.payment_method, paid_at: paidAtIso },
      });
      return res.json({ invoice: inv, migrationRequired: true });
    }

    const { data: payment, error: paymentErr } = await admin
      .from('invoice_payments')
      .insert({
        company_id: req.companyId!,
        job_id: existingInvoice.job_id,
        invoice_id: existingInvoice.id,
        amount: amountAud,
        payment_method: parsed.data.payment_method,
        reference: parsed.data.reference,
        paid_at: paidAtIso,
        recorded_by: req.companyUser!.id,
      })
      .select('*')
      .single();
    if (paymentErr) {
      if (isMissingSchemaError(paymentErr)) {
        return res.status(503).json({ code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE });
      }
      return res.status(500).json({ error: paymentErr.message });
    }
    const nextDerived = deriveInvoiceState(
      existingInvoice as Row,
      [...payments, payment as Row],
      credits
    );
    const patch: Record<string, unknown> = {
      status: nextDerived.derivedStatus,
      payment_method: parsed.data.payment_method,
      paid_at: nextDerived.balanceDueAud <= 0 ? paidAtIso : null,
      amount_paid: nextDerived.amountPaidAud,
      balance_due: nextDerived.balanceDueAud,
      updated_at: new Date().toISOString(),
    };
    let { data: inv, error } = await admin
      .from('invoices')
      .update(patch)
      .eq('company_id', req.companyId!)
      .eq('id', req.params.invoiceId)
      .select('*')
      .single();
    if (error && isMissingSchemaError(error)) {
      const { amount_paid: _ap, balance_due: _bd, ...legacy } = patch;
      if (legacy.status === 'PARTIALLY_PAID') legacy.status = 'SENT';
      ({ data: inv, error } = await admin
        .from('invoices')
        .update(legacy)
        .eq('company_id', req.companyId!)
        .eq('id', req.params.invoiceId)
        .select('*')
        .single());
    }
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: inv.job_id,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: fullyPaid ? 'INVOICE_PAID' : 'INVOICE_PARTIAL_PAYMENT',
      newValue: {
        invoice_number: inv.invoice_number,
        amount: amountAud,
        balance_due: nextDerived.balanceDueAud,
        payment_method: parsed.data.payment_method,
        paid_at: paidAtIso,
        reference: parsed.data.reference,
      },
    });
    return res.json({ invoice: inv, payment, derived: nextDerived });
  });

  router.get('/invoices/:invoiceId/pdf', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data: invoice } = await admin
      .from('invoices')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.invoiceId)
      .single();
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
    const bundle = await loadAuthorizedJobBundle(req, res, invoice.job_id);
    if (!bundle) return;

    const pdfBytes = await generateInvoicePdf(req.company!, bundle, invoice);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${invoice.invoice_number}.pdf"`);
    return res.send(Buffer.from(pdfBytes));
  });

  router.post('/invoices/:invoiceId/send', requireAuth, requireCompany, requirePerm('invoices:manage'), rateLimit(20, 60_000), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data: invoice } = await admin
      .from('invoices')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.invoiceId)
      .single();
    if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });

    const bundle = await loadAuthorizedJobBundle(req, res, invoice.job_id);
    if (!bundle) return;
    if (!bundle.customer?.email) {
      return res.status(404).json({ error: 'Customer email is required before emailing an invoice.' });
    }

    const pdfBytes = await generateInvoicePdf(req.company!, bundle, invoice);
    const tpl = buildInvoiceEmail({
      customerFirstName: bundle.customer.first_name,
      invoiceNumber: invoice.invoice_number,
      jobNumber: bundle.job.job_number,
      totalLabel: formatAudAmount(Number(invoice.total)),
      gstLabel: formatAudAmount(Number(invoice.gst)),
      dueDate: invoice.due_date,
      companyName: req.company!.name,
      paymentLines: [
        req.company?.payment_account_name ? `Account name: ${req.company.payment_account_name}` : '',
        req.company?.payment_bsb ? `BSB: ${req.company.payment_bsb}` : '',
        req.company?.payment_account_number
          ? `Account number: ${req.company.payment_account_number}`
          : '',
        req.company?.payment_link_url ? `Pay online: ${req.company.payment_link_url}` : '',
        `Reference: ${req.company?.payment_reference_prefix || ''}${invoice.invoice_number}`,
      ].filter(Boolean),
    });

    const emailResult = await sendTransactionalEmail({
      to: bundle.customer.email,
      replyTo: req.company!.email || undefined,
      subject: tpl.subject,
      html: tpl.html,
      attachments: [
        {
          filename: `${invoice.invoice_number}.pdf`,
          content: Buffer.from(pdfBytes),
        },
      ],
    });

    let updatedInvoice = invoice;
    if (emailResult.sent) {
      const nextStatus = invoice.status === 'DRAFT' ? 'SENT' : invoice.status;
      const { data: saved } = await admin
        .from('invoices')
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq('company_id', req.companyId!)
        .eq('id', invoice.id)
        .select('*')
        .single();
      if (saved) updatedInvoice = saved;

      await writeAuditLog({
        companyId: req.companyId!,
        jobId: invoice.job_id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'INVOICE_EMAILED',
        newValue: { invoice_number: invoice.invoice_number, recipient: bundle.customer.email },
      });
    }

    return res.json({ emailResult, invoice: updatedInvoice });
  });

  // =========================================================================
  // MODULE 12: Service & NETCC Complaints Tracker
  // =========================================================================
  router.get('/services', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('services')
      .select('*, job:jobs(id, job_number, site_address, suburb, customer:customers(first_name, last_name, phone))')
      .eq('company_id', req.companyId!)
      .order('due_date', { ascending: true });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ services: data || [] });
  });

  router.post('/services', requireAuth, requireCompany, requirePerm('service:manage'), async (req: AuthedRequest, res) => {
    const parsed = serviceCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    if (!(await requireAccessibleJob(req, res, parsed.data.job_id))) return;
    const admin = getAdminClient();
    let { data, error } = await admin
      .from('services')
      .insert({ ...parsed.data, company_id: req.companyId!, status: 'OPEN' })
      .select('*')
      .single();
    let migrationRequired = false;
    if (error && isMissingSchemaError(error)) {
      const {
        assigned_user_id: _a,
        scheduled_at: _b,
        estimated_cost_aud: _c,
        actual_cost_aud: _d,
        warranty_claim_ref: _e,
        ...legacy
      } = parsed.data as Record<string, unknown>;
      migrationRequired = true;
      ({ data, error } = await admin
        .from('services')
        .insert({ ...legacy, company_id: req.companyId!, status: 'OPEN' })
        .select('*')
        .single());
    }
    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json({ service: data, migrationRequired });
  });

  router.patch('/services/:id/done', requireAuth, requireCompany, requirePerm('service:manage'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data: existingService } = await admin
      .from('services')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .maybeSingle();
    if (!existingService) return res.status(404).json({ error: 'Service not found.' });
    if (!(await requireAccessibleJob(req, res, existingService.job_id))) return;
    const { data, error } = await admin
      .from('services')
      .update({ status: 'DONE', completed_at: new Date().toISOString() })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ service: data });
  });

  router.get('/complaints', requireAuth, requireCompany, requirePerm('read:all'), async (req: AuthedRequest, res) => {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('complaints')
      .select('*, job:jobs(id, job_number, site_address, suburb)')
      .eq('company_id', req.companyId!)
      .order('raised_at', { ascending: false });
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ complaints: data || [] });
  });

  router.post('/complaints', requireAuth, requireCompany, requirePerm('service:manage'), async (req: AuthedRequest, res) => {
    const parsed = complaintCreateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
    const raised = new Date();
    const responseDue = addBusinessDays(raised, 15).toISOString().slice(0, 10);
    const finalDue = addBusinessDays(raised, 25).toISOString().slice(0, 10);

    if (parsed.data.job_id && !(await requireAccessibleJob(req, res, parsed.data.job_id))) return;
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('complaints')
      .insert({
        company_id: req.companyId!,
        job_id: parsed.data.job_id ?? null,
        category: parsed.data.category,
        description: parsed.data.description,
        coordinator_name: parsed.data.coordinator_name,
        status: 'OPEN',
        raised_at: raised.toISOString(),
        response_due_date: responseDue,
        final_due_date: finalDue,
      })
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await writeAuditLog({
      companyId: req.companyId!,
      jobId: parsed.data.job_id ?? null,
      userId: req.companyUser!.id,
      userName: req.companyUser!.full_name,
      action: 'NETCC_COMPLAINT_LOGGED',
      newValue: { category: parsed.data.category, response_due_date: responseDue, final_due_date: finalDue },
    });
    return res.status(201).json({ complaint: data });
  });

  router.patch('/complaints/:id', requireAuth, requireCompany, requirePerm('service:manage'), async (req: AuthedRequest, res) => {
    const status = String(req.body?.status || 'IN_PROGRESS');
    if (!['OPEN', 'IN_PROGRESS', 'RESOLVED'].includes(status)) {
      return res.status(400).json({ error: 'Invalid complaint status.' });
    }
    const admin = getAdminClient();
    const { data: existingComplaint } = await admin
      .from('complaints')
      .select('*')
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .maybeSingle();
    if (!existingComplaint) return res.status(404).json({ error: 'Complaint not found.' });
    if (existingComplaint.job_id && !(await requireAccessibleJob(req, res, existingComplaint.job_id))) return;
    const { data, error } = await admin
      .from('complaints')
      .update({
        status,
        resolution_notes: String(req.body?.resolution_notes || ''),
        resolved_at: status === 'RESOLVED' ? new Date().toISOString() : null,
      })
      .eq('company_id', req.companyId!)
      .eq('id', req.params.id)
      .select('*')
      .single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ complaint: data });
  });

  registerGapRoutes(router, {
    requireAccessibleJob: requireAccessibleJob as never,
    loadAuthorizedJobBundle,
  });
  registerGrowthRoutes(router, {
    requireAccessibleJob: requireAccessibleJob as never,
  });
  registerCsvImportRoutes(router);
  registerCronBackupRoute(router);
  registerMarketingSendRoute(router);
  registerPlatformAdminRoutes(router);

  return router;
}

import {
  audToCents,
  centsToAud,
  summarizeContractMoney,
  type ContractLedgerInput,
  type ContractMoneySummary,
  type MoneyAdjustment,
  type MoneyInvoice,
  type MoneyPayment,
} from '../src/shared/money.ts';
import {
  evaluateDesignChecks,
  inventoryValuation,
  leadTaskSummary,
  marginReport,
  operationsDeadlineQueue,
  pipelineReport,
  receivablesReport,
  serviceCostSummary,
  stcAgeingReport,
} from '../src/shared/operations.ts';
import {
  canAddSeat,
  canCreateJob,
  evaluateSubscriptionAccess,
  getIntegrationConfiguration,
  type AccessDecision,
  type EncryptionKeyMaterial,
  type SubscriptionPlanId,
  type SubscriptionState,
  type SubscriptionStatus,
  type UsageDecision,
} from './integrationLifecycle.ts';

/**
 * Gap-closure integration helpers.
 *
 * Pure mapping/decision code shared by the existing route handlers and the
 * new gap-closure routes. Nothing here reads the database or the network;
 * environment values are passed in explicitly so every "configured /
 * connected / allowed" claim stays testable and truthful.
 */

export type Row = Record<string, any>;

/** True when a PostgREST/Postgres error means migration 002 is not applied. */
export function isMissingSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { code?: string; message?: string; details?: string; hint?: string };
  const code = String(err.code || '');
  if (['PGRST204', 'PGRST205', '42P01', '42703'].includes(code)) return true;
  const text = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
  return (
    text.includes('could not find the table') ||
    text.includes('could not find the') && text.includes('column') ||
    text.includes('schema cache') ||
    (text.includes('relation') && text.includes('does not exist')) ||
    (text.includes('column') && text.includes('does not exist'))
  );
}

export const MIGRATION_REQUIRED_MESSAGE =
  'Database migration 002 (supabase/migrations/002_gap_closure.sql) must be applied before this feature can save data. Nothing was saved.';

export function roundAud(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function num(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Strip undefined/functions so a value is safe for canonical JSON snapshots. */
export function cleanJson<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => cleanJson(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function') continue;
      out[k] = cleanJson(v);
    }
    return out as T;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Money ledger mapping (DB rows -> integer-cents domain)
// ---------------------------------------------------------------------------

/**
 * Gross invoiced amount for the contract cap. Post-migration rows carry
 * gross_amount (before any deposit deduction); legacy rows only have total,
 * which was the full amount invoiced.
 */
export function invoiceGrossAud(invoice: Row): number {
  const gross = invoice.gross_amount;
  return gross === null || gross === undefined ? num(invoice.total) : num(gross);
}

export function ledgerFromRows(input: {
  contractTotalAud: number;
  depositAud?: number;
  invoices: Row[];
  payments?: Row[];
  credits?: Row[];
}): ContractLedgerInput {
  const invoices: MoneyInvoice[] = (input.invoices || [])
    .filter((inv) => num(inv.total) > 0 || invoiceGrossAud(inv) > 0)
    .map((inv) => ({
      id: String(inv.id),
      kind: (['DEPOSIT', 'PROGRESS', 'FINAL'].includes(inv.invoice_kind)
        ? inv.invoice_kind
        : 'FINAL') as MoneyInvoice['kind'],
      totalCents: audToCents(roundAud(invoiceGrossAud(inv))),
      // PARTIALLY_PAID is an issued invoice for cap purposes.
      status: (inv.status === 'PARTIALLY_PAID' ? 'SENT' : inv.status) as MoneyInvoice['status'],
      dueDate: inv.due_date ?? null,
    }));
  const payments: MoneyPayment[] = (input.payments || []).map((p) => ({
    id: String(p.id),
    amountCents: audToCents(roundAud(num(p.amount))),
    invoiceId: p.invoice_id ? String(p.invoice_id) : null,
    status: 'RECORDED',
    receivedDate: typeof p.paid_at === 'string' ? p.paid_at.slice(0, 10) : null,
  }));
  // Legacy invoices marked PAID before payment rows existed count as paid in
  // full, otherwise every pre-migration job would look unpaid.
  for (const inv of input.invoices || []) {
    if (inv.status === 'PAID' && !(input.payments || []).some((p) => p.invoice_id === inv.id)) {
      payments.push({
        id: `legacy-paid-${inv.id}`,
        amountCents: audToCents(roundAud(num(inv.total))),
        invoiceId: String(inv.id),
        status: 'RECORDED',
      });
    }
  }
  const adjustments: MoneyAdjustment[] = (input.credits || []).map((c) => ({
    id: String(c.id),
    kind: c.kind === 'REFUND' ? 'REFUND' : 'CREDIT',
    amountCents: audToCents(roundAud(num(c.amount))),
    invoiceId: c.invoice_id ? String(c.invoice_id) : null,
    status: 'ISSUED',
  }));
  return {
    contractTotalCents: audToCents(roundAud(Math.max(0, input.contractTotalAud))),
    depositCents: audToCents(roundAud(Math.max(0, input.depositAud ?? 0))),
    invoices,
    payments,
    adjustments,
  };
}

export interface MoneySummaryAud {
  contractTotalAud: number;
  depositAud: number;
  depositAllocatedAud: number;
  grossInvoicedAud: number;
  creditsAud: number;
  refundsAud: number;
  paymentsAud: number;
  netPaidAud: number;
  remainingToInvoiceAud: number;
  balanceDueAud: number;
  creditBalanceAud: number;
  remainingContractBalanceAud: number;
  isFullyInvoiced: boolean;
  isFullyPaid: boolean;
  issues: ContractMoneySummary['issues'];
}

export function moneySummaryAud(summary: ContractMoneySummary): MoneySummaryAud {
  return {
    contractTotalAud: centsToAud(summary.contractTotalCents),
    depositAud: centsToAud(summary.depositCents),
    depositAllocatedAud: centsToAud(summary.depositAllocatedCents),
    grossInvoicedAud: centsToAud(
      summary.grossIssuedInvoicedCents + summary.grossDraftInvoicedCents
    ),
    creditsAud: centsToAud(summary.creditsCents),
    refundsAud: centsToAud(summary.refundsCents),
    paymentsAud: centsToAud(summary.paymentsCents),
    netPaidAud: centsToAud(summary.netPaidCents),
    remainingToInvoiceAud: centsToAud(summary.remainingToInvoiceCents),
    balanceDueAud: centsToAud(summary.balanceDueCents),
    creditBalanceAud: centsToAud(summary.creditBalanceCents),
    remainingContractBalanceAud: centsToAud(summary.remainingContractBalanceCents),
    isFullyInvoiced: summary.isFullyInvoiced,
    isFullyPaid: summary.isFullyPaid,
    issues: summary.issues,
  };
}

export interface DerivedInvoiceState {
  amountPaidAud: number;
  creditsAud: number;
  balanceDueAud: number;
  derivedStatus: string;
  isOverdue: boolean;
  daysOverdue: number;
  reminderReady: boolean;
}

/**
 * Per-invoice paid/balance/status derived from payment + credit rows.
 * Stored columns (amount_paid/balance_due/status) are a cache of this; the
 * derivation is the source of truth so legacy rows stay correct.
 */
export function deriveInvoiceState(
  invoice: Row,
  payments: Row[],
  credits: Row[],
  todayIso: string = new Date().toISOString().slice(0, 10)
): DerivedInvoiceState {
  const total = roundAud(num(invoice.total));
  const ownPayments = (payments || []).filter((p) => p.invoice_id === invoice.id);
  const ownCredits = (credits || []).filter((c) => c.invoice_id === invoice.id);
  let paid = roundAud(ownPayments.reduce((s, p) => s + num(p.amount), 0));
  if (invoice.status === 'PAID' && ownPayments.length === 0) paid = total;
  const refunds = roundAud(
    ownCredits.filter((c) => c.kind === 'REFUND').reduce((s, c) => s + num(c.amount), 0)
  );
  const creditNotes = roundAud(
    ownCredits.filter((c) => c.kind !== 'REFUND').reduce((s, c) => s + num(c.amount), 0)
  );
  const netPaid = roundAud(paid - refunds);
  const balanceDue = roundAud(Math.max(0, total - creditNotes - netPaid));
  const dueDate = typeof invoice.due_date === 'string' ? invoice.due_date.slice(0, 10) : null;
  const daysOverdue =
    dueDate && balanceDue > 0
      ? Math.max(
          0,
          Math.floor(
            (Date.parse(`${todayIso}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) / 86_400_000
          )
        )
      : 0;
  const isOverdue = balanceDue > 0 && daysOverdue > 0 && invoice.status !== 'DRAFT' && invoice.status !== 'VOID';
  let derivedStatus = String(invoice.status || 'DRAFT');
  if (derivedStatus !== 'VOID' && derivedStatus !== 'DRAFT') {
    if (balanceDue <= 0 && total > 0) derivedStatus = 'PAID';
    else if (isOverdue) derivedStatus = 'OVERDUE';
    else if (netPaid > 0 || creditNotes > 0) derivedStatus = 'PARTIALLY_PAID';
    else if (derivedStatus === 'PAID' || derivedStatus === 'PARTIALLY_PAID') derivedStatus = 'SENT';
  }
  return {
    amountPaidAud: netPaid,
    creditsAud: creditNotes,
    balanceDueAud: balanceDue,
    derivedStatus,
    isOverdue,
    daysOverdue,
    reminderReady: balanceDue > 0 && derivedStatus !== 'DRAFT' && derivedStatus !== 'VOID',
  };
}

export function summarizeJobMoney(input: {
  contractTotalAud: number;
  depositAud?: number;
  invoices: Row[];
  payments?: Row[];
  credits?: Row[];
}): MoneySummaryAud {
  return moneySummaryAud(summarizeContractMoney(ledgerFromRows(input)));
}

// ---------------------------------------------------------------------------
// Acceptance snapshots
// ---------------------------------------------------------------------------

export function quoteSnapshot(company: Row, job: Row, customer: Row | null, quote: Row) {
  return cleanJson({
    document: 'QUOTE',
    company: { name: company?.name ?? '', abn: company?.abn ?? '', email: company?.email ?? '' },
    job: {
      jobNumber: job?.job_number ?? '',
      siteAddress: job?.site_address ?? '',
      suburb: job?.suburb ?? '',
      state: job?.state ?? '',
      postcode: job?.postcode ?? '',
    },
    customer: customer
      ? {
          name: `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim(),
          email: customer.email ?? '',
        }
      : null,
    quote: {
      id: quote.id,
      version: quote.version,
      systemKw: num(quote.system_kw),
      panelCostAud: num(quote.panel_cost),
      inverterCostAud: num(quote.inverter_cost),
      batteryCostAud: num(quote.battery_cost),
      labourCostAud: num(quote.labour_cost),
      otherCostAud: num(quote.other_cost),
      subtotalAud: num(quote.subtotal),
      stcCount: num(quote.stc_count),
      stcValueAud: num(quote.stc_value),
      batteryStcCount: num(quote.battery_stc_count),
      batteryStcValueAud: num(quote.battery_stc_value),
      stateSchemeValueAud: num(quote.state_scheme_value),
      totalDiscountAud: num(quote.total_discount),
      totalPayableAud: num(quote.total_payable),
      validUntil: quote.valid_until ?? null,
      calculation: quote.calculation_breakdown_json ?? null,
    },
  });
}

export function contractSnapshot(
  company: Row,
  job: Row,
  customer: Row | null,
  quote: Row,
  terms: { depositAmountAud: number; termsVersion: string }
) {
  return cleanJson({
    document: 'CONTRACT',
    company: { name: company?.name ?? '', abn: company?.abn ?? '', email: company?.email ?? '' },
    job: {
      jobNumber: job?.job_number ?? '',
      siteAddress: job?.site_address ?? '',
      suburb: job?.suburb ?? '',
      state: job?.state ?? '',
      postcode: job?.postcode ?? '',
    },
    customer: customer
      ? {
          name: `${customer.first_name ?? ''} ${customer.last_name ?? ''}`.trim(),
          email: customer.email ?? '',
        }
      : null,
    quote: {
      id: quote.id,
      version: quote.version,
      systemKw: num(quote.system_kw),
      totalPayableAud: num(quote.total_payable),
      stcCount: num(quote.stc_count),
      validUntil: quote.valid_until ?? null,
    },
    contract: {
      depositAmountAud: roundAud(terms.depositAmountAud),
      termsVersion: terms.termsVersion,
    },
  });
}

/** Best-effort client IP: first X-Forwarded-For hop (Vercel sets this), else socket. */
export function clientIp(req: {
  headers: Record<string, unknown>;
  socket?: { remoteAddress?: string };
  ip?: string;
}): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  return String(req.ip || req.socket?.remoteAddress || '').slice(0, 64);
}

// ---------------------------------------------------------------------------
// SaaS billing state / enforcement
// ---------------------------------------------------------------------------

const PLAN_IDS: SubscriptionPlanId[] = ['SOLO', 'TEAM', 'BUSINESS', 'PAY_PER_JOB', 'FREE_TRIAL'];
const STATUS_MAP: Record<string, SubscriptionStatus> = {
  TRIALING: 'TRIALING',
  TRIAL: 'TRIALING',
  ACTIVE: 'ACTIVE',
  PAST_DUE: 'PAST_DUE',
  PAUSED: 'PAUSED',
  CANCELED: 'CANCELED',
  CANCELLED: 'CANCELED',
  INACTIVE: 'INACTIVE',
};

export function subscriptionStateFromCompany(company: Row): SubscriptionState {
  const planRaw = String(company?.subscription_plan || '').toUpperCase();
  const statusRaw = String(company?.subscription_status || 'INACTIVE').toUpperCase();
  return {
    companyId: company?.id ? String(company.id) : null,
    planId: (PLAN_IDS as string[]).includes(planRaw) ? (planRaw as SubscriptionPlanId) : null,
    status: STATUS_MAP[statusRaw] ?? 'INACTIVE',
    paddleCustomerId: company?.paddle_customer_id ?? null,
    paddleSubscriptionId: company?.paddle_subscription_id ?? null,
    trialEndsAt: company?.trial_ends_at ?? null,
    currentPeriodEndsAt: company?.subscription_current_period_end ?? null,
    pastDueSince: company?.subscription_past_due_since ?? null,
    pausedAt: null,
    canceledAt: company?.subscription_cancel_at ?? null,
    lastEventId: null,
    lastEventAt: null,
  };
}

/**
 * Explicit grandfathering only: workspaces created before billing
 * enforcement shipped (cutoff below), or company IDs the operator lists in
 * BILLING_GRANDFATHERED_COMPANY_IDS, with plan FREE_TRIAL / status INACTIVE
 * and no trial dates or Paddle subscription. A workspace created on/after
 * the cutoff in that same shape is NOT grandfathered — it is blocked with
 * NO_SUBSCRIPTION until a plan is bought. Once a trial end date or a
 * Paddle subscription exists, real enforcement applies either way.
 */
export const BILLING_ENFORCEMENT_CUTOFF = '2026-12-06T00:00:00.000Z';

export function isLegacyGrandfathered(
  company: Row,
  env: Record<string, string | undefined> = process.env
): boolean {
  const state = subscriptionStateFromCompany(company);
  if (
    state.status !== 'INACTIVE' ||
    state.trialEndsAt ||
    state.paddleSubscriptionId ||
    state.paddleCustomerId
  ) {
    return false;
  }
  const allowlisted = new Set(
    (env.BILLING_GRANDFATHERED_COMPANY_IDS || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
  );
  if (company?.id && allowlisted.has(String(company.id))) return true;
  const createdAt = company?.created_at ? Date.parse(String(company.created_at)) : NaN;
  return !Number.isNaN(createdAt) && createdAt < Date.parse(BILLING_ENFORCEMENT_CUTOFF);
}

export function billingAccessForCompany(
  company: Row,
  now: Date = new Date()
): AccessDecision & { grandfathered: boolean } {
  if (isLegacyGrandfathered(company)) {
    const state = subscriptionStateFromCompany(company);
    return {
      allowed: true,
      code: 'LEGACY_GRANDFATHERED',
      reason:
        'This workspace is explicitly grandfathered (created before billing enforcement or operator-allowlisted) and has no trial end date or Paddle subscription recorded, so access is not blocked.',
      status: state.status,
      planId: state.planId,
      accessUntil: null,
      grandfathered: true,
    };
  }
  return {
    ...evaluateSubscriptionAccess(subscriptionStateFromCompany(company), { now }),
    grandfathered: false,
  };
}

export function seatDecisionForCompany(
  company: Row,
  seatsUsed: number,
  now: Date = new Date()
): UsageDecision & { grandfathered: boolean } {
  if (isLegacyGrandfathered(company)) {
    const access = billingAccessForCompany(company, now);
    return { ...access, limit: null, used: seatsUsed, remaining: null };
  }
  return {
    ...canAddSeat(subscriptionStateFromCompany(company), { seatsUsed, now }),
    grandfathered: false,
  };
}

export function jobDecisionForCompany(
  company: Row,
  jobsThisMonth: number,
  now: Date = new Date()
): UsageDecision & { grandfathered: boolean; billablePerJob: boolean } {
  if (isLegacyGrandfathered(company)) {
    const access = billingAccessForCompany(company, now);
    return { ...access, limit: null, used: jobsThisMonth, remaining: null, billablePerJob: false };
  }
  return {
    ...canCreateJob(subscriptionStateFromCompany(company), { jobsThisMonth, now }),
    grandfathered: false,
  };
}

/** DB patch for a reduced Paddle subscription state (migration-002 columns). */
export function paddleCompanyPatch(state: SubscriptionState): Record<string, unknown> {
  return {
    paddle_customer_id: state.paddleCustomerId ?? undefined,
    paddle_subscription_id: state.paddleSubscriptionId ?? undefined,
    subscription_plan: state.planId ?? undefined,
    subscription_status: state.status,
    trial_ends_at: state.trialEndsAt,
    subscription_current_period_end: state.currentPeriodEndsAt,
    subscription_cancel_at: state.canceledAt,
    subscription_past_due_since: state.pastDueSince,
    billing_grace_until:
      state.status === 'PAST_DUE' && state.pastDueSince
        ? new Date(Date.parse(state.pastDueSince) + 7 * 86_400_000).toISOString()
        : null,
    updated_at: new Date().toISOString(),
  };
}

export function priceIdToPlanFromEnv(
  env: Record<string, string | undefined>
): Record<string, SubscriptionPlanId> {
  const map: Record<string, SubscriptionPlanId> = {};
  const pairs: Array<[string, SubscriptionPlanId]> = [
    ['PADDLE_PRICE_ID_SOLO', 'SOLO'],
    ['PADDLE_PRICE_ID_TEAM', 'TEAM'],
    ['PADDLE_PRICE_ID_BUSINESS', 'BUSINESS'],
    ['PADDLE_PRICE_ID_PAY_PER_JOB', 'PAY_PER_JOB'],
  ];
  for (const [name, plan] of pairs) {
    const value = (env[name] || '').trim();
    if (value) map[value] = plan;
  }
  return map;
}

// ---------------------------------------------------------------------------
// Xero configuration (truthful states)
// ---------------------------------------------------------------------------

export function encryptionKeyMaterial(
  env: Record<string, string | undefined>
): EncryptionKeyMaterial | null {
  const value = (env.INTEGRATION_TOKEN_ENCRYPTION_KEY || '').trim();
  if (!value) return null;
  return /^[0-9a-fA-F]{64}$/.test(value)
    ? { value, encoding: 'hex' }
    : { value, encoding: 'base64' };
}

export function xeroConfiguration(env: Record<string, string | undefined>) {
  return getIntegrationConfiguration(env).xero;
}

export interface XeroTokenPayload {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  tenantId: string;
  scope?: string | null;
}

// ---------------------------------------------------------------------------
// Operations reporting / queues mapping
// ---------------------------------------------------------------------------

export function operationsReports(input: {
  jobs: Row[];
  quotes: Row[];
  invoices: Row[];
  payments: Row[];
  credits: Row[];
  stcClaims: Row[];
  tasks: Row[];
  inventory: Row[];
  services: Row[];
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const acceptedByJob = new Map<string, Row>();
  for (const q of input.quotes) {
    if (q.status === 'ACCEPTED') acceptedByJob.set(String(q.job_id), q);
  }
  const pipeline = pipelineReport(
    input.jobs.map((j) => ({
      status: j.status,
      estimatedValueAud: acceptedByJob.get(String(j.id))
        ? num(acceptedByJob.get(String(j.id))!.total_payable)
        : 0,
      archived_at: j.archived_at ?? null,
    }))
  );
  const receivables = receivablesReport(
    input.invoices.map((inv) => {
      const derived = deriveInvoiceState(inv, input.payments, input.credits);
      return {
        status:
          derived.derivedStatus === 'PARTIALLY_PAID' ? 'SENT' : derived.derivedStatus,
        total:
          derived.derivedStatus === 'PAID'
            ? num(inv.total)
            : derived.balanceDueAud,
        due_date: inv.due_date ?? null,
      };
    }),
    now
  );
  const stc = stcAgeingReport(
    input.stcClaims.map((c) => ({
      claim_status: c.claim_status,
      stc_count: num(c.stc_count),
      stc_value: num(c.stc_value),
      submitted_at: c.submitted_at ?? null,
      created_at: c.created_at ?? null,
    })),
    now
  );
  const tasks = leadTaskSummary(
    input.tasks.map((t) => ({
      id: String(t.id),
      status: t.status,
      dueAt: t.due_at,
      assignedToId: t.assigned_user_id ?? null,
    })),
    now
  );
  const inventory = inventoryValuation(
    input.inventory.map((i) => ({
      id: String(i.id),
      onHand: num(i.quantity_on_hand),
      reserved: num(i.quantity_reserved),
      unitCostAud: num(i.unit_cost_aud),
      reorderPoint: num(i.reorder_level),
    }))
  );
  const margin = marginReport(
    [...acceptedByJob.values()].map((q) => ({
      id: String(q.job_id),
      revenueAud: num(q.total_payable),
      directCostAud: roundAud(
        num(q.panel_cost) + num(q.inverter_cost) + num(q.battery_cost) +
          num(q.labour_cost) + num(q.other_cost)
      ),
    }))
  );
  const serviceCosts = serviceCostSummary(
    input.services.map((s) => ({
      id: String(s.id),
      jobId: String(s.job_id),
      serviceType: s.service_type,
      status: s.status === 'OPEN' || s.status === 'DONE' ? s.status : 'OPEN',
      dueDate: s.due_date,
      assignedToId: s.assigned_user_id ?? null,
      labourCostAud: num(s.actual_cost_aud) || num(s.estimated_cost_aud),
    }))
  );
  return {
    openTasks: tasks.open,
    overdueTasks: tasks.overdue,
    receivablesAud: receivables.outstandingAud,
    overdueInvoices: receivables.overdueCount,
    overdueAud: receivables.overdueAud,
    stcAgeingValueAud: stc.pendingValueAud,
    pipeline,
    receivables,
    stcAgeing: stc,
    tasks,
    inventory,
    margin,
    serviceCosts,
  };
}

export function deadlineQueueForPage(input: {
  dnsp: Row[];
  stc: Row[];
  schemes: Row[];
  jobs: Row[];
  now?: Date;
}) {
  const jobNumber = new Map(input.jobs.map((j) => [String(j.id), String(j.job_number || '')]));
  const queue = operationsDeadlineQueue(
    {
      dnsp: input.dnsp as any,
      stc: input.stc as any,
      schemes: input.schemes as any,
    },
    input.now ?? new Date(),
    // Operational follow-up SLA only; labelled as such in the payload.
    { slaDaysByKind: { DNSP: 14, STC: 30, SCHEME: 30 } }
  );
  return queue.map((entry) => ({
    id: entry.id,
    type: entry.kind,
    jobId: entry.jobId,
    jobNumber: jobNumber.get(entry.jobId) || '',
    label: entry.label || entry.kind,
    status: entry.status,
    state: entry.state,
    dueDate: entry.effectiveDueAt,
    dueSource: entry.dueSource,
    daysUntilDue: entry.daysUntilDue,
    ageDays: entry.ageDays,
  }));
}

export function designChecksForPage(input: { jobs: Row[]; designs: Row[] }) {
  const jobById = new Map(input.jobs.map((j) => [String(j.id), j]));
  const out: Array<Record<string, unknown>> = [];
  for (const design of input.designs) {
    const job = jobById.get(String(design.job_id));
    if (!job) continue;
    const result = evaluateDesignChecks({
      phaseType: job.phase_type === 'THREE' ? 'THREE' : 'SINGLE',
      systemKw: num(design.system_kw),
      panelQty: num(design.panel_qty),
      panelKwEach: num(design.panel_kw_each),
      inverterKw: num(design.inverter_kw),
      inverterQty: num(design.inverter_qty) || 1,
      exportLimitKw: num(design.export_limit_kw),
      // No string-voltage / CEC inputs are recorded on the design row, so
      // those checks are not invented here.
    });
    for (const check of result.checks) {
      if (check.status !== 'PASS') {
        out.push({
          jobId: String(design.job_id),
          jobNumber: String(job.job_number || ''),
          key: check.key,
          status: check.status,
          message: check.detail,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tenant export sanitisation
// ---------------------------------------------------------------------------

const EXPORT_STRIP_FIELDS: Record<string, string[]> = {
  users: ['auth_id'],
  team_invites: ['token'],
  acceptance_links: ['token_hash'],
  companies: ['paddle_customer_id', 'paddle_subscription_id'],
};

export function sanitizeExportRows(table: string, rows: Row[]): Row[] {
  const strip = new Set(EXPORT_STRIP_FIELDS[table] || []);
  return rows.map((row) => {
    const out: Row = {};
    // Growth state lives in communication_logs JSON bodies; portal-link
    // bodies contain token hashes and must never leave in an export.
    const growthRow =
      table === 'communication_logs' && String(row.subject || '').startsWith('[growth:');
    for (const [k, v] of Object.entries(row)) {
      if (strip.has(k)) continue;
      if (growthRow && k === 'body') continue;
      out[k] = v;
    }
    return out;
  });
}

export const EXPORT_TABLES = [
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
  'invoice_payments',
  'invoice_credits',
  'services',
  'complaints',
  'users',
  'team_invites',
  'accreditations',
  'equipment_library',
  'price_book_items',
  'lead_tasks',
  'communication_logs',
  'schedule_events',
  'inventory_items',
  'inventory_reservations',
  'acceptance_links',
  'data_requests',
  'audit_logs',
] as const;

// SolarOps AU growth features — pure logic only (no DB, no env, no I/O).
//
// Storage model (no migration): growth state lives in communication_logs
// rows identified by subject markers, with a JSON body:
//   [growth:settings]         channel NOTE,   one row per company
//   [growth:customer-profile] channel NOTE,   one row per customer
//   [growth:portal-link]      channel PORTAL, one row per issued link
//                             (body holds the token HASH, never the token)
// Follow-up tasks are ordinary lead_tasks rows whose notes start with a
// [growth:follow-up:...] marker, which is also the dedupe key.
//
// Everything exported here is deterministic given its inputs so it can be
// unit-tested directly. DB rows are accepted in their snake_case shape;
// camelCase aliases are tolerated for hand-built test fixtures.

import { calculateBatteryStcs, lookupBatteryFactor, round2 } from './compliance.ts';
import { JOB_STAGE_ORDER, type JobStatus, type ReferenceBatteryFactor } from './types.ts';

// ---------------------------------------------------------------------------
// Storage markers
// ---------------------------------------------------------------------------

export const GROWTH_SETTINGS_SUBJECT = '[growth:settings]';
export const GROWTH_CUSTOMER_PROFILE_SUBJECT = '[growth:customer-profile]';
export const GROWTH_PORTAL_LINK_SUBJECT = '[growth:portal-link]';
export const GROWTH_SUBJECTS = [
  GROWTH_SETTINGS_SUBJECT,
  GROWTH_CUSTOMER_PROFILE_SUBJECT,
  GROWTH_PORTAL_LINK_SUBJECT,
] as const;

export const PORTAL_LINK_TTL_DAYS = 90;
export const FOLLOW_UP_DAY_OFFSETS = [1, 3, 7] as const;
export const DEFAULT_REBATE_ALERT_HORIZON_DAYS = 180;

// ---------------------------------------------------------------------------
// Small row helpers (DB numerics can arrive as strings)
// ---------------------------------------------------------------------------

type RowLike = Record<string, unknown>;

function pick(row: RowLike | null | undefined, ...keys: string[]): unknown {
  if (!row) return undefined;
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) return row[key];
  }
  return undefined;
}

function str(row: RowLike | null | undefined, ...keys: string[]): string | null {
  const value = pick(row, ...keys);
  return value === undefined ? null : String(value);
}

function num(row: RowLike | null | undefined, ...keys: string[]): number | null {
  const value = pick(row, ...keys);
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

function customerName(row: RowLike | null | undefined): string | null {
  if (!row) return null;
  const direct = str(row, 'name', 'customer_name', 'customerName');
  if (direct) return direct;
  const first = str(row, 'first_name', 'firstName') || '';
  const last = str(row, 'last_name', 'lastName') || '';
  const joined = `${first} ${last}`.trim();
  return joined || null;
}

// ---------------------------------------------------------------------------
// Battery factor schedule (reference rows, with a built-in fallback)
// ---------------------------------------------------------------------------

/**
 * Mirror of the CER battery STC factor schedule seeded into
 * reference_battery_factors (supabase/seed_reference_data.sql /
 * server/referenceSeed.ts). Used ONLY when the reference table returns no
 * rows, so rebate alerts still compute on an unseeded database. Reference
 * rows always win when present.
 */
export const FALLBACK_BATTERY_FACTOR_SCHEDULE: ReferenceBatteryFactor[] = [
  { effective_from: '2025-07-01', effective_to: '2025-12-31', stc_per_kwh: 9.3, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1.0 }] },
  { effective_from: '2026-01-01', effective_to: '2026-04-30', stc_per_kwh: 8.4, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1.0 }] },
  { effective_from: '2026-05-01', effective_to: '2026-12-31', stc_per_kwh: 6.8, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2027-01-01', effective_to: '2027-06-30', stc_per_kwh: 5.7, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2027-07-01', effective_to: '2027-12-31', stc_per_kwh: 5.2, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2028-01-01', effective_to: '2028-06-30', stc_per_kwh: 4.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2028-07-01', effective_to: '2028-12-31', stc_per_kwh: 4.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2029-01-01', effective_to: '2029-06-30', stc_per_kwh: 3.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2029-07-01', effective_to: '2029-12-31', stc_per_kwh: 3.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2030-01-01', effective_to: '2030-06-30', stc_per_kwh: 2.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
  { effective_from: '2030-07-01', effective_to: '2030-12-31', stc_per_kwh: 2.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }] },
].map((row, index) => ({
  ...row,
  id: `fallback-battery-factor-${index + 1}`,
  notes: 'Built-in fallback CER battery STC factor schedule (reference table empty).',
  updated_by_name: 'CER Official Schedule',
  updated_at: row.effective_from,
}));

/** Coerce DB rows (numeric strings, JSON-string tiers) into clean factors. */
export function normalizeBatteryFactorRows(
  rows: Array<RowLike | ReferenceBatteryFactor> | null | undefined
): ReferenceBatteryFactor[] {
  return (rows || [])
    .map((row, index) => {
      const r = row as RowLike;
      let tiers = pick(r, 'max_kwh_tier_rules_json', 'maxKwhTierRules') as unknown;
      if (typeof tiers === 'string') {
        try {
          tiers = JSON.parse(tiers);
        } catch {
          tiers = [];
        }
      }
      return {
        id: str(r, 'id') || `battery-factor-${index + 1}`,
        effective_from: str(r, 'effective_from', 'effectiveFrom') || '',
        effective_to: str(r, 'effective_to', 'effectiveTo'),
        stc_per_kwh: num(r, 'stc_per_kwh', 'stcPerKwh') ?? 0,
        max_kwh_tier_rules_json: (Array.isArray(tiers) ? tiers : []).map((tier) => ({
          upToKwh: Number((tier as RowLike).upToKwh),
          multiplier: Number((tier as RowLike).multiplier),
        })),
        notes: str(r, 'notes') || '',
        updated_by_name: str(r, 'updated_by_name', 'updatedByName') || '',
        updated_at: str(r, 'updated_at', 'updatedAt') || '',
      } satisfies ReferenceBatteryFactor;
    })
    .filter((row) => row.effective_from && row.stc_per_kwh > 0)
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from));
}

export function batteryFactorRowsOrFallback(
  rows: Array<RowLike | ReferenceBatteryFactor> | null | undefined
): { rows: ReferenceBatteryFactor[]; source: 'REFERENCE' | 'FALLBACK' } {
  const normalized = normalizeBatteryFactorRows(rows);
  if (normalized.length > 0) return { rows: normalized, source: 'REFERENCE' };
  return { rows: FALLBACK_BATTERY_FACTOR_SCHEDULE, source: 'FALLBACK' };
}

// ---------------------------------------------------------------------------
// Rebate alerts: battery STCs lost if install slips past the next factor drop
// ---------------------------------------------------------------------------

export const REBATE_ALERT_JOB_STATUSES: JobStatus[] = [
  'LEAD',
  'SURVEY',
  'QUOTE',
  'CONTRACT',
  'DNSP_PENDING',
  'DNSP_APPROVED',
  'SCHEDULED',
  'INSTALLING',
];

export interface RebateAlertCalc {
  batteryKwh: number;
  currentFactor: number;
  nextFactor: number;
  currentEffectiveFrom: string;
  changeDate: string;
  daysUntilChange: number;
  currentStcs: number;
  nextStcs: number;
  stcsAtRisk: number;
  stcPriceAud: number | null;
  currentValueAud: number | null;
  nextValueAud: number | null;
  valueAtRiskAud: number | null;
  currentFormula: string;
  nextFormula: string;
  severity: 'high' | 'medium' | 'low';
  usingFallbackSchedule: boolean;
}

/**
 * Core rebate-deadline calculation for one battery size. Returns null when
 * there is no upcoming factor drop inside the horizon, or the drop costs
 * no STCs at this battery size.
 */
export function rebateAlertForBattery(input: {
  batteryKwh: number;
  batteryFactorRows?: Array<RowLike | ReferenceBatteryFactor> | null;
  stcPriceAud?: number | null;
  now?: Date | string;
  horizonDays?: number;
}): RebateAlertCalc | null {
  const batteryKwh = Number(input.batteryKwh);
  if (!Number.isFinite(batteryKwh) || batteryKwh <= 0) return null;
  const now = toDate(input.now) || new Date();
  const today = isoDate(now);
  const horizonDays = input.horizonDays ?? DEFAULT_REBATE_ALERT_HORIZON_DAYS;
  const { rows, source } = batteryFactorRowsOrFallback(input.batteryFactorRows);

  const currentRow =
    lookupBatteryFactor(rows, today) ||
    rows.find((row) => row.effective_from > today) ||
    null;
  if (!currentRow) return null;
  const nextRow = rows.find(
    (row) => row.effective_from > today && row.effective_from > currentRow.effective_from
  );
  if (!nextRow) return null;

  const changeDate = nextRow.effective_from;
  const daysUntilChange = Math.ceil(
    (new Date(`${changeDate}T00:00:00.000Z`).getTime() -
      new Date(`${today}T00:00:00.000Z`).getTime()) /
      86_400_000
  );
  if (daysUntilChange < 0 || daysUntilChange > horizonDays) return null;

  const current = calculateBatteryStcs(batteryKwh, currentRow);
  const next = calculateBatteryStcs(batteryKwh, nextRow);
  const stcsAtRisk = current.batteryStcCount - next.batteryStcCount;
  if (stcsAtRisk <= 0) return null;

  const stcPriceAud =
    input.stcPriceAud === null || input.stcPriceAud === undefined
      ? null
      : Number(input.stcPriceAud);
  const price = stcPriceAud !== null && Number.isFinite(stcPriceAud) ? stcPriceAud : null;

  return {
    batteryKwh,
    currentFactor: Number(currentRow.stc_per_kwh),
    nextFactor: Number(nextRow.stc_per_kwh),
    currentEffectiveFrom: currentRow.effective_from,
    changeDate,
    daysUntilChange,
    currentStcs: current.batteryStcCount,
    nextStcs: next.batteryStcCount,
    stcsAtRisk,
    stcPriceAud: price,
    currentValueAud: price === null ? null : round2(current.batteryStcCount * price),
    nextValueAud: price === null ? null : round2(next.batteryStcCount * price),
    valueAtRiskAud: price === null ? null : round2(stcsAtRisk * price),
    currentFormula: current.formula,
    nextFormula: next.formula,
    severity: daysUntilChange <= 30 ? 'high' : daysUntilChange <= 90 ? 'medium' : 'low',
    usingFallbackSchedule: source === 'FALLBACK',
  };
}

export interface RebateAlert extends RebateAlertCalc {
  id: string;
  jobId: string;
  customerId: string | null;
  customerName: string | null;
  jobNumber: string | null;
  jobStatus: string;
  suburb: string | null;
  state: string | null;
  quoteId: string | null;
  quoteStatus: string | null;
  quoteValidUntil: string | null;
  /** Install record date (YYYY-MM-DD), or null when not installed/recorded. */
  installDate: string | null;
  message: string;
}

function latestQuoteByJob(quotes: RowLike[]): Map<string, RowLike> {
  const byJob = new Map<string, RowLike>();
  for (const quote of quotes) {
    const jobId = str(quote, 'job_id', 'jobId');
    if (!jobId) continue;
    const existing = byJob.get(jobId);
    const version = num(quote, 'version') ?? 0;
    const existingVersion = existing ? num(existing, 'version') ?? 0 : -1;
    const created = str(quote, 'created_at', 'createdAt') || '';
    const existingCreated = existing ? str(existing, 'created_at', 'createdAt') || '' : '';
    if (!existing || version > existingVersion || (version === existingVersion && created > existingCreated)) {
      byJob.set(jobId, quote);
    }
  }
  return byJob;
}

/**
 * Rebate alerts for every not-yet-installed job with a battery in its
 * design. Jobs whose latest quote was DECLINED are skipped; a job with a
 * battery quote but no design row is skipped (battery kWh unknown, so the
 * STC loss cannot be calculated honestly).
 */
export function computeRebateAlerts(input: {
  jobs: RowLike[];
  designs?: RowLike[];
  quotes?: RowLike[];
  customers?: RowLike[];
  batteryFactorRows?: Array<RowLike | ReferenceBatteryFactor> | null;
  stcPriceAud?: number | null;
  now?: Date | string;
  horizonDays?: number;
  /** Install date (YYYY-MM-DD) per job id, from the installs table. */
  installDatesByJobId?: Record<string, string | null>;
}): RebateAlert[] {
  const designByJob = new Map<string, RowLike>();
  for (const design of input.designs || []) {
    const jobId = str(design, 'job_id', 'jobId');
    if (jobId) designByJob.set(jobId, design);
  }
  const quoteByJob = latestQuoteByJob(input.quotes || []);
  const customerById = new Map<string, RowLike>();
  for (const customer of input.customers || []) {
    const id = str(customer, 'id');
    if (id) customerById.set(id, customer);
  }

  const alerts: RebateAlert[] = [];
  for (const job of input.jobs || []) {
    const jobId = str(job, 'id');
    const status = str(job, 'status') || '';
    if (!jobId || !REBATE_ALERT_JOB_STATUSES.includes(status as JobStatus)) continue;
    if (pick(job, 'archived_at', 'archivedAt')) continue;
    const design = designByJob.get(jobId);
    const batteryKwh = design ? num(design, 'battery_kwh', 'batteryKwh') ?? 0 : 0;
    if (batteryKwh <= 0) continue;
    const quote = quoteByJob.get(jobId) || null;
    if (quote && str(quote, 'status') === 'DECLINED') continue;

    const calc = rebateAlertForBattery({
      batteryKwh,
      batteryFactorRows: input.batteryFactorRows,
      stcPriceAud: input.stcPriceAud,
      now: input.now,
      horizonDays: input.horizonDays,
    });
    if (!calc) continue;

    const customerId = str(job, 'customer_id', 'customerId');
    const jobNumber = str(job, 'job_number', 'jobNumber');
    alerts.push({
      ...calc,
      id: `rebate:${jobId}:${calc.changeDate}`,
      jobId,
      customerId,
      customerName: customerId ? customerName(customerById.get(customerId)) : null,
      jobNumber,
      jobStatus: status,
      suburb: str(job, 'suburb'),
      state: str(job, 'state'),
      quoteId: quote ? str(quote, 'id') : null,
      quoteStatus: quote ? str(quote, 'status') : null,
      quoteValidUntil: quote ? str(quote, 'valid_until', 'validUntil') : null,
      installDate: input.installDatesByJobId ? input.installDatesByJobId[jobId] ?? null : null,
      message:
        `Battery STC factor drops ${calc.currentFactor} to ${calc.nextFactor} on ${calc.changeDate} ` +
        `(${calc.daysUntilChange} days). Installing after that date loses ${calc.stcsAtRisk} STCs` +
        (calc.valueAtRiskAud !== null ? ` (about $${calc.valueAtRiskAud.toFixed(2)} at the current STC price)` : '') +
        '.',
    });
  }

  return alerts.sort(
    (a, b) =>
      a.daysUntilChange - b.daysUntilChange ||
      (b.valueAtRiskAud ?? 0) - (a.valueAtRiskAud ?? 0) ||
      b.stcsAtRisk - a.stcsAtRisk
  );
}

// ---------------------------------------------------------------------------
// Growth settings + customer profile (communication_logs JSON bodies)
// ---------------------------------------------------------------------------

export interface GrowthSettings {
  googleReviewUrl: string | null;
}

export const DEFAULT_GROWTH_SETTINGS: GrowthSettings = { googleReviewUrl: null };

export type ReferralStatus = 'NONE' | 'INVITED' | 'REFERRED' | 'CONVERTED' | 'DECLINED';
export type ReviewStatus = 'NOT_ASKED' | 'ASKED' | 'REVIEWED' | 'DECLINED';
export type RetrofitStatus =
  | 'UNKNOWN'
  | 'ELIGIBLE'
  | 'CONTACTED'
  | 'QUOTED'
  | 'INSTALLED'
  | 'NOT_INTERESTED'
  | 'INELIGIBLE';

export const REFERRAL_STATUSES: ReferralStatus[] = ['NONE', 'INVITED', 'REFERRED', 'CONVERTED', 'DECLINED'];
export const REVIEW_STATUSES: ReviewStatus[] = ['NOT_ASKED', 'ASKED', 'REVIEWED', 'DECLINED'];
export const RETROFIT_STATUSES: RetrofitStatus[] = [
  'UNKNOWN',
  'ELIGIBLE',
  'CONTACTED',
  'QUOTED',
  'INSTALLED',
  'NOT_INTERESTED',
  'INELIGIBLE',
];

export interface CustomerGrowthProfile {
  referralSource: string | null;
  referralStatus: ReferralStatus;
  reviewStatus: ReviewStatus;
  optOut: boolean;
  retrofitStatus: RetrofitStatus;
}

export const DEFAULT_CUSTOMER_GROWTH_PROFILE: CustomerGrowthProfile = {
  referralSource: null,
  referralStatus: 'NONE',
  reviewStatus: 'NOT_ASKED',
  optOut: false,
  retrofitStatus: 'UNKNOWN',
};

function parseJsonBody(body: unknown): RowLike | null {
  if (body && typeof body === 'object' && !Array.isArray(body)) return body as RowLike;
  if (typeof body !== 'string' || !body.trim()) return null;
  try {
    const parsed = JSON.parse(body) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as RowLike)
      : null;
  } catch {
    return null;
  }
}

export function parseGrowthSettings(body: unknown): GrowthSettings {
  const parsed = parseJsonBody(body);
  const url = parsed ? str(parsed, 'googleReviewUrl', 'google_review_url') : null;
  return { googleReviewUrl: url && url.trim() ? url.trim() : null };
}

function enumOr<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function parseCustomerGrowthProfile(body: unknown): CustomerGrowthProfile {
  const parsed = parseJsonBody(body);
  if (!parsed) return { ...DEFAULT_CUSTOMER_GROWTH_PROFILE };
  const source = str(parsed, 'referralSource', 'referral_source');
  return {
    referralSource: source && source.trim() ? source.trim() : null,
    referralStatus: enumOr(parsed.referralStatus ?? parsed.referral_status, REFERRAL_STATUSES, 'NONE'),
    reviewStatus: enumOr(parsed.reviewStatus ?? parsed.review_status, REVIEW_STATUSES, 'NOT_ASKED'),
    optOut: parsed.optOut === true || parsed.opt_out === true,
    retrofitStatus: enumOr(parsed.retrofitStatus ?? parsed.retrofit_status, RETROFIT_STATUSES, 'UNKNOWN'),
  };
}

/**
 * Deterministic referral code for a customer: derived only from the
 * customer id (FNV-1a), so it is stable across renames and needs no
 * storage. Format: SOLAR-XXXXXX (uppercase base36).
 */
export function referralCodeForCustomer(customerId: string): string {
  const seed = String(customerId || '').trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let second = hash;
  for (let i = 0; i < 4; i += 1) {
    second = Math.imul(second ^ (second >>> 13), 0x5bd1e995) >>> 0;
  }
  const combined = (BigInt(hash) << 32n) | BigInt(second);
  const code = combined.toString(36).toUpperCase().padStart(12, '0').slice(-6);
  return `SOLAR-${code}`;
}

export const deterministicReferralCode = referralCodeForCustomer;

// ---------------------------------------------------------------------------
// Follow-up queue: day 1 / 3 / 7 touches for open leads and sent quotes
// ---------------------------------------------------------------------------

export type FollowUpKind = 'LEAD' | 'QUOTE';

export interface FollowUpTouchpoint {
  dayOffset: number;
  dueAt: string;
  status: 'DUE' | 'UPCOMING';
}

export function followUpSchedule(anchorAt: Date | string, now?: Date | string): FollowUpTouchpoint[] {
  const anchor = toDate(anchorAt);
  if (!anchor) return [];
  const at = toDate(now) || new Date();
  return FOLLOW_UP_DAY_OFFSETS.map((dayOffset) => {
    const due = addDays(anchor, dayOffset);
    return {
      dayOffset,
      dueAt: due.toISOString(),
      status: due.getTime() <= at.getTime() ? ('DUE' as const) : ('UPCOMING' as const),
    };
  });
}

export interface FollowUpQueueItem {
  id: string;
  kind: FollowUpKind;
  dayOffset: number;
  jobId: string;
  customerId: string | null;
  customerName: string | null;
  jobNumber: string | null;
  jobStatus: string;
  quoteId: string | null;
  quoteStatus: string | null;
  anchorAt: string;
  dueAt: string;
  daysOverdue: number;
  nextDueAt: string | null;
  title: string;
  optOut: boolean;
  schedule: FollowUpTouchpoint[];
}

/** Dedupe marker stored at the start of a generated lead_task's notes. */
export function followUpTaskMarker(kind: FollowUpKind, entityId: string, dayOffset: number): string {
  return `[growth:follow-up:${kind.toLowerCase()}:${entityId}:day${dayOffset}]`;
}

export function followUpMarkerFromNotes(notes: unknown): string | null {
  if (typeof notes !== 'string') return null;
  const match = notes.match(/\[growth:follow-up:(?:lead|quote):[^\]]+:day\d+\]/);
  return match ? match[0] : null;
}

const LEAD_FOLLOW_UP_STATUSES = ['LEAD', 'SURVEY', 'QUOTE'];

/**
 * Computed follow-up queue. One item per job: the latest day-1/3/7
 * touchpoint that is already due (earlier touches are superseded). A sent
 * quote supersedes the lead sequence for that job. Opted-out customers are
 * excluded unless includeOptedOut is set (used to count skips on generate).
 */
export function computeFollowUpQueue(input: {
  jobs: RowLike[];
  quotes?: RowLike[];
  customers?: RowLike[];
  profilesByCustomerId?: Record<string, CustomerGrowthProfile>;
  now?: Date | string;
  includeOptedOut?: boolean;
}): FollowUpQueueItem[] {
  const now = toDate(input.now) || new Date();
  const quoteByJob = latestQuoteByJob(input.quotes || []);
  const customerById = new Map<string, RowLike>();
  for (const customer of input.customers || []) {
    const id = str(customer, 'id');
    if (id) customerById.set(id, customer);
  }

  const items: FollowUpQueueItem[] = [];
  for (const job of input.jobs || []) {
    const jobId = str(job, 'id');
    const status = str(job, 'status') || '';
    if (!jobId || status === 'CANCELLED' || pick(job, 'archived_at', 'archivedAt')) continue;
    const quote = quoteByJob.get(jobId) || null;
    const quoteStatus = quote ? str(quote, 'status') : null;

    let kind: FollowUpKind;
    let anchorRaw: string | null;
    let entityId: string;
    if (quote && quoteStatus === 'SENT') {
      kind = 'QUOTE';
      entityId = str(quote, 'id') || jobId;
      anchorRaw = str(quote, 'sent_at', 'sentAt') || str(quote, 'created_at', 'createdAt');
    } else if (LEAD_FOLLOW_UP_STATUSES.includes(status) && quoteStatus !== 'ACCEPTED') {
      kind = 'LEAD';
      entityId = jobId;
      anchorRaw = str(job, 'created_at', 'createdAt');
    } else {
      continue;
    }
    const anchor = toDate(anchorRaw);
    if (!anchor) continue;

    const schedule = followUpSchedule(anchor, now);
    const due = schedule.filter((touch) => touch.status === 'DUE');
    if (due.length === 0) continue;
    const current = due[due.length - 1];
    const next = schedule.find((touch) => touch.status === 'UPCOMING') || null;

    const customerId = str(job, 'customer_id', 'customerId');
    const profile = customerId ? input.profilesByCustomerId?.[customerId] : undefined;
    const optOut = profile?.optOut === true;
    if (optOut && !input.includeOptedOut) continue;

    const name = customerId ? customerName(customerById.get(customerId)) : null;
    const jobNumber = str(job, 'job_number', 'jobNumber');
    items.push({
      id: `followup:${kind.toLowerCase()}:${entityId}:day${current.dayOffset}`,
      kind,
      dayOffset: current.dayOffset,
      jobId,
      customerId,
      customerName: name,
      jobNumber,
      jobStatus: status,
      quoteId: quote ? str(quote, 'id') : null,
      quoteStatus,
      anchorAt: anchor.toISOString(),
      dueAt: current.dueAt,
      daysOverdue: Math.max(
        0,
        Math.floor((now.getTime() - new Date(current.dueAt).getTime()) / 86_400_000)
      ),
      nextDueAt: next ? next.dueAt : null,
      title:
        kind === 'QUOTE'
          ? `Day ${current.dayOffset} quote follow-up: ${name || 'customer'}${jobNumber ? ` (${jobNumber})` : ''}`
          : `Day ${current.dayOffset} lead follow-up: ${name || 'customer'}${jobNumber ? ` (${jobNumber})` : ''}`,
      optOut,
      schedule,
    });
  }

  return items.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

/**
 * Every day-1/3/7 touchpoint (due and upcoming) for open leads/quotes, as
 * task specs for POST /growth/follow-ups/generate. Generating ahead means
 * future touches exist as lead_tasks with their real due dates; the marker
 * in notes dedupes repeat runs.
 */
export interface FollowUpTaskSpec {
  marker: string;
  kind: FollowUpKind;
  dayOffset: number;
  jobId: string;
  customerId: string | null;
  title: string;
  dueAt: string;
  optOut: boolean;
}

export function followUpTaskSpecs(input: {
  jobs: RowLike[];
  quotes?: RowLike[];
  customers?: RowLike[];
  profilesByCustomerId?: Record<string, CustomerGrowthProfile>;
  now?: Date | string;
}): FollowUpTaskSpec[] {
  const now = toDate(input.now) || new Date();
  // Reuse queue eligibility by asking for items due far in the future is
  // wrong (it collapses to the latest touch), so recompute per entity here
  // with the same rules via a far-future queue probe for eligibility only.
  const probe = computeFollowUpQueue({
    ...input,
    now: addDays(now, 3650),
    includeOptedOut: true,
  });
  const specs: FollowUpTaskSpec[] = [];
  for (const item of probe) {
    const entityId = item.kind === 'QUOTE' ? item.quoteId || item.jobId : item.jobId;
    for (const touch of item.schedule) {
      specs.push({
        marker: followUpTaskMarker(item.kind, entityId, touch.dayOffset),
        kind: item.kind,
        dayOffset: touch.dayOffset,
        jobId: item.jobId,
        customerId: item.customerId,
        title: item.title.replace(`Day ${item.dayOffset}`, `Day ${touch.dayOffset}`),
        dueAt: touch.dueAt,
        optOut: item.optOut,
      });
    }
  }
  return specs.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}

// ---------------------------------------------------------------------------
// Battery retrofit candidates: past solar, no battery yet
// ---------------------------------------------------------------------------

export const RETROFIT_COMPLETED_JOB_STATUSES: JobStatus[] = [
  'EVIDENCE_REVIEW',
  'STC_READY',
  'STC_SUBMITTED',
  'HANDOVER_DONE',
  'INVOICED',
  'PAID',
  'SERVICE',
];

export interface RetrofitCandidate {
  customerId: string;
  customerName: string | null;
  jobId: string;
  jobNumber: string | null;
  jobStatus: string;
  suburb: string | null;
  state: string | null;
  systemKw: number | null;
  existingSystemKw: number | null;
  batteryKwh: 0;
  jobCreatedAt: string | null;
  reason: string;
  retrofitStatus: RetrofitStatus;
  referralCode: string;
  optOut: boolean;
}

export function isRetrofitEligible(input: {
  jobStatus: string;
  systemKw?: number | null;
  existingSystemKw?: number | null;
  batteryKwh?: number | null;
  retrofitStatus?: RetrofitStatus;
  optOut?: boolean;
}): boolean {
  if (input.optOut) return false;
  if (input.retrofitStatus && ['INSTALLED', 'NOT_INTERESTED', 'INELIGIBLE'].includes(input.retrofitStatus)) {
    return false;
  }
  if ((input.batteryKwh ?? 0) > 0) return false;
  if (input.jobStatus === 'CANCELLED') return false;
  const hasSolar = (input.systemKw ?? 0) > 0 || (input.existingSystemKw ?? 0) > 0;
  if (!hasSolar) return false;
  // A completed install from this company, or a pre-existing system on any
  // live job, both qualify as "past solar, no battery".
  return (
    RETROFIT_COMPLETED_JOB_STATUSES.includes(input.jobStatus as JobStatus) ||
    (input.existingSystemKw ?? 0) > 0
  );
}

/** One candidate per customer (their most recent qualifying job). */
export function computeRetrofitCandidates(input: {
  jobs: RowLike[];
  designs?: RowLike[];
  customers?: RowLike[];
  profilesByCustomerId?: Record<string, CustomerGrowthProfile>;
  includeOptedOut?: boolean;
}): RetrofitCandidate[] {
  const designByJob = new Map<string, RowLike>();
  for (const design of input.designs || []) {
    const jobId = str(design, 'job_id', 'jobId');
    if (jobId) designByJob.set(jobId, design);
  }
  const customerById = new Map<string, RowLike>();
  for (const customer of input.customers || []) {
    const id = str(customer, 'id');
    if (id) customerById.set(id, customer);
  }
  // A customer who already has a battery on any job is not a candidate.
  const customersWithBattery = new Set<string>();
  for (const job of input.jobs || []) {
    const jobId = str(job, 'id');
    const customerId = str(job, 'customer_id', 'customerId');
    if (!jobId || !customerId || str(job, 'status') === 'CANCELLED') continue;
    const design = designByJob.get(jobId);
    if (design && (num(design, 'battery_kwh', 'batteryKwh') ?? 0) > 0) {
      customersWithBattery.add(customerId);
    }
  }

  const byCustomer = new Map<string, RetrofitCandidate>();
  const sortedJobs = [...(input.jobs || [])].sort((a, b) =>
    (str(b, 'created_at', 'createdAt') || '').localeCompare(str(a, 'created_at', 'createdAt') || '')
  );
  for (const job of sortedJobs) {
    const jobId = str(job, 'id');
    const customerId = str(job, 'customer_id', 'customerId');
    const status = str(job, 'status') || '';
    if (!jobId || !customerId || pick(job, 'archived_at', 'archivedAt')) continue;
    if (byCustomer.has(customerId) || customersWithBattery.has(customerId)) continue;
    const design = designByJob.get(jobId);
    const systemKw = design ? num(design, 'system_kw', 'systemKw') : null;
    const existingSystemKw = num(job, 'existing_system_kw', 'existingSystemKw');
    const batteryKwh = design ? num(design, 'battery_kwh', 'batteryKwh') ?? 0 : 0;
    const profile = input.profilesByCustomerId?.[customerId];
    const optOut = profile?.optOut === true;
    if (optOut && !input.includeOptedOut) continue;
    if (
      !isRetrofitEligible({
        jobStatus: status,
        systemKw,
        existingSystemKw,
        batteryKwh,
        retrofitStatus: profile?.retrofitStatus,
        optOut: input.includeOptedOut ? false : optOut,
      })
    ) {
      continue;
    }
    byCustomer.set(customerId, {
      customerId,
      customerName: customerName(customerById.get(customerId)),
      jobId,
      jobNumber: str(job, 'job_number', 'jobNumber'),
      jobStatus: status,
      suburb: str(job, 'suburb'),
      state: str(job, 'state'),
      systemKw,
      existingSystemKw,
      batteryKwh: 0,
      jobCreatedAt: str(job, 'created_at', 'createdAt'),
      reason:
        (existingSystemKw ?? 0) > 0 && !RETROFIT_COMPLETED_JOB_STATUSES.includes(status as JobStatus)
          ? `Existing ${existingSystemKw} kW solar system with no battery recorded.`
          : `Solar installed${systemKw ? ` (${systemKw} kW)` : ''} with no battery recorded.`,
      retrofitStatus: profile?.retrofitStatus || 'UNKNOWN',
      referralCode: referralCodeForCustomer(customerId),
      optOut,
    });
  }
  return [...byCustomer.values()];
}

// ---------------------------------------------------------------------------
// Customer portal links + public timeline (no sensitive data)
// ---------------------------------------------------------------------------

export interface PortalLinkRecord {
  tokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
  createdBy: string | null;
}

export function parsePortalLinkRecord(body: unknown): PortalLinkRecord | null {
  const parsed = parseJsonBody(body);
  if (!parsed) return null;
  const tokenHash = str(parsed, 'tokenHash', 'token_hash');
  const expiresAt = str(parsed, 'expiresAt', 'expires_at');
  if (!tokenHash || !expiresAt) return null;
  return {
    tokenHash,
    expiresAt,
    revokedAt: str(parsed, 'revokedAt', 'revoked_at'),
    createdBy: str(parsed, 'createdBy', 'created_by'),
  };
}

export function portalLinkExpiresAt(createdAt: Date | string = new Date()): string {
  const base = toDate(createdAt) || new Date();
  return addDays(base, PORTAL_LINK_TTL_DAYS).toISOString();
}

export type PortalLinkStatus = 'ACTIVE' | 'REVOKED' | 'EXPIRED';

export function portalLinkStatus(
  record: Pick<PortalLinkRecord, 'expiresAt' | 'revokedAt'>,
  now: Date | string = new Date()
): PortalLinkStatus {
  if (record.revokedAt) return 'REVOKED';
  const at = toDate(now) || new Date();
  const expires = toDate(record.expiresAt);
  if (!expires || expires.getTime() <= at.getTime()) return 'EXPIRED';
  return 'ACTIVE';
}

export interface PortalTimelineStage {
  key: 'enquiry' | 'quote' | 'contract' | 'dnsp' | 'scheduled' | 'installation' | 'handover';
  label: string;
  status: 'DONE' | 'CURRENT' | 'UPCOMING';
  at: string | null;
  detail: string;
}

export interface PortalTimelineInput {
  jobStatus: string;
  createdAt?: string | null;
  scheduledDate?: string | null;
  quoteStatus?: string | null;
  quoteAcceptedAt?: string | null;
  contractSignedAt?: string | null;
  dnspStatus?: string | null;
  installDate?: string | null;
  installComplete?: boolean;
  handoverAt?: string | null;
}

/**
 * Public portal timeline. Deliberately contains no names, contact details,
 * street address, prices, serials or document links — only stage progress.
 */
export function buildPortalTimeline(input: PortalTimelineInput): PortalTimelineStage[] {
  const stageIndex = JOB_STAGE_ORDER.indexOf(input.jobStatus as JobStatus);
  const beyond = (status: JobStatus) => stageIndex > JOB_STAGE_ORDER.indexOf(status);
  const cancelled = input.jobStatus === 'CANCELLED';

  const done: Record<PortalTimelineStage['key'], boolean> = {
    enquiry: true,
    quote: input.quoteStatus === 'ACCEPTED' || beyond('QUOTE'),
    contract: Boolean(input.contractSignedAt) || beyond('CONTRACT'),
    dnsp:
      input.dnspStatus === 'APPROVED' ||
      input.dnspStatus === 'NOT_REQUIRED' ||
      beyond('DNSP_PENDING'),
    scheduled: Boolean(input.scheduledDate) || beyond('SCHEDULED'),
    installation: Boolean(input.installComplete) || beyond('INSTALLING'),
    handover: Boolean(input.handoverAt) || beyond('HANDOVER_DONE') || input.jobStatus === 'HANDOVER_DONE',
  };

  const stages: Array<Omit<PortalTimelineStage, 'status'>> = [
    {
      key: 'enquiry',
      label: 'Enquiry received',
      at: input.createdAt || null,
      detail: 'We have your enquiry and job details.',
    },
    {
      key: 'quote',
      label: 'Quote',
      at: input.quoteAcceptedAt || null,
      detail: done.quote
        ? 'Quote accepted.'
        : input.quoteStatus === 'SENT'
          ? 'Your quote has been sent for review.'
          : 'Your quote is being prepared.',
    },
    {
      key: 'contract',
      label: 'Contract',
      at: input.contractSignedAt || null,
      detail: done.contract ? 'Contract signed.' : 'Contract signing is the next paperwork step.',
    },
    {
      key: 'dnsp',
      label: 'Network approval (DNSP)',
      at: null,
      detail:
        input.dnspStatus === 'NOT_REQUIRED'
          ? 'Network approval is not required for this job.'
          : done.dnsp
            ? 'Network approval received.'
            : input.dnspStatus === 'SUBMITTED' || input.dnspStatus === 'WAITING_INFO'
              ? 'Application lodged with your network provider.'
              : 'Network approval will be lodged before installation.',
    },
    {
      key: 'scheduled',
      label: 'Installation scheduled',
      at: input.scheduledDate || null,
      detail: input.scheduledDate
        ? `Installation is scheduled for ${String(input.scheduledDate).slice(0, 10)}.`
        : 'An installation date will be confirmed once approvals are in place.',
    },
    {
      key: 'installation',
      label: 'Installation',
      at: input.installDate || null,
      detail: done.installation ? 'Installation complete.' : 'Installation is still to come.',
    },
    {
      key: 'handover',
      label: 'Handover',
      at: input.handoverAt || null,
      detail: done.handover
        ? 'Handover pack provided.'
        : 'Your handover pack follows installation and commissioning.',
    },
  ];

  let currentAssigned = false;
  return stages.map((stage) => {
    if (done[stage.key]) return { ...stage, status: 'DONE' as const };
    if (!cancelled && !currentAssigned) {
      currentAssigned = true;
      return { ...stage, status: 'CURRENT' as const };
    }
    return { ...stage, status: 'UPCOMING' as const };
  });
}

// ---------------------------------------------------------------------------
// Outreach drafts (templates; AI rewrite happens server-side, draft only)
// ---------------------------------------------------------------------------

export type GrowthDraftKind = 'review' | 'referral' | 'retrofit' | 'followup';
export const GROWTH_DRAFT_KINDS: GrowthDraftKind[] = ['review', 'referral', 'retrofit', 'followup'];

export interface GrowthDraftContext {
  customerFirstName?: string | null;
  companyName?: string | null;
  googleReviewUrl?: string | null;
  referralCode?: string | null;
  suburb?: string | null;
  systemKw?: number | null;
}

export interface GrowthDraft {
  kind: GrowthDraftKind;
  subject: string;
  body: string;
  autoSent: false;
}

export function buildGrowthDraft(kind: GrowthDraftKind, context: GrowthDraftContext): GrowthDraft {
  const firstName = (context.customerFirstName || '').trim() || 'there';
  const company = (context.companyName || '').trim() || 'our team';
  const greeting = `Hi ${firstName},`;
  const signOff = `Thanks,\n${company}`;

  switch (kind) {
    case 'review': {
      const linkLine = context.googleReviewUrl
        ? `\n\nIf you have a minute, a Google review would mean a lot: ${context.googleReviewUrl}`
        : '';
      return {
        kind,
        subject: `Thanks for choosing ${company}`,
        body:
          `${greeting}\n\nThanks for choosing ${company} for your solar installation. ` +
          `We hope everything is running well.${linkLine}\n\n` +
          `If anything needs attention, just reply to this message and we will help.\n\n${signOff}`,
        autoSent: false,
      };
    }
    case 'referral': {
      const codeLine = context.referralCode
        ? `\n\nYour referral code is ${context.referralCode} — ask them to mention it when they get in touch.`
        : '';
      return {
        kind,
        subject: 'Know someone thinking about solar or a battery?',
        body:
          `${greeting}\n\nIf you know a neighbour, friend or family member thinking about solar or a battery, ` +
          `we would love an introduction. We will look after them the same way we looked after you.${codeLine}\n\n${signOff}`,
        autoSent: false,
      };
    }
    case 'retrofit': {
      const systemLine = context.systemKw
        ? `your existing ${context.systemKw} kW solar system`
        : 'your existing solar system';
      return {
        kind,
        subject: 'Adding a battery to your solar system',
        body:
          `${greeting}\n\nWe have ${systemLine} on record with no battery yet. ` +
          `Adding a battery can help you use more of your own solar power in the evening. ` +
          `Battery rebate (STC) values change over time, so it is worth checking what applies now before deciding.\n\n` +
          `Would you like us to prepare a no-obligation battery quote?\n\n${signOff}`,
        autoSent: false,
      };
    }
    case 'followup':
    default: {
      const suburbLine = context.suburb ? ` in ${context.suburb}` : '';
      return {
        kind: 'followup',
        subject: 'Checking in on your solar enquiry',
        body:
          `${greeting}\n\nJust checking in on your solar enquiry${suburbLine}. ` +
          `Happy to answer questions, adjust the design, or talk through pricing and rebates whenever it suits you.\n\n` +
          `What is the best next step for you?\n\n${signOff}`,
        autoSent: false,
      };
    }
  }
}

/** Prompt for the optional AI rewrite; facts are limited to the context. */
export function growthDraftPrompt(kind: GrowthDraftKind, context: GrowthDraftContext): string {
  const goal =
    kind === 'review'
      ? 'a thank-you message asking a happy solar customer for a Google review'
      : kind === 'referral'
        ? 'a friendly message asking a past solar customer to refer friends or neighbours'
        : kind === 'retrofit'
          ? 'a message offering a no-obligation battery retrofit quote to a past solar customer with no battery'
          : 'a polite follow-up to a solar lead or quote customer';
  return [
    `Write ${goal} for an Australian solar installer to send to their customer.`,
    'Short (under 120 words), plain Australian English, one clear next step, no pressure tactics.',
    'Do not invent prices, dates, rebate amounts or promises. Battery STC/rebate values change over time; say only that.',
    context.googleReviewUrl
      ? `Include this exact review link: ${context.googleReviewUrl}`
      : 'Do not include any link.',
    context.referralCode
      ? `Include this exact referral code: ${context.referralCode}`
      : 'Do not invent a referral code.',
    'Output only the message draft, ready for the installer to review and edit before sending.',
    `Context: ${JSON.stringify({
      customerFirstName: context.customerFirstName || null,
      companyName: context.companyName || null,
      suburb: context.suburb || null,
      systemKw: context.systemKw ?? null,
    })}`,
  ].join('\n');
}

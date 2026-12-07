import { calculateBatteryStcs, lookupBatteryFactor } from './compliance.ts';
import type { ReferenceBatteryFactor } from './types.ts';

/**
 * Public battery STC calculator data.
 *
 * Static copy of the CER battery STC factor schedule already seeded in
 * supabase/seed_reference_data.sql and supabase/migrations/004_stc_accuracy.sql
 * (updated_by_name 'CER Official Schedule'). It is a snapshot, not a live CER
 * feed: the in-app reference tables are admin-editable and quotes are
 * calculated from those tables. Verify the current CER factor, effective
 * dates, usable capacity and eligibility before quoting or submitting.
 *
 * Schedule (STCs per usable kWh, first 50 usable kWh only):
 *   9.3  Jul-Dec 2025 (no taper)
 *   8.4  Jan-Apr 2026 (no taper)
 *   6.8  May-Dec 2026, tiered 14 kWh x 1.0 / 14-28 x 0.6 / 28-50 x 0.15
 *   5.7  Jan-Jun 2027, same tiers
 *   5.2  Jul-Dec 2027, same tiers
 *   4.6 / 4.1 / 3.6 / 3.1 / 2.6 / 2.1 through 2028-2030, same tiers
 */

type Tier = { upToKwh: number; multiplier: number };

const TAPER_TIERS: Tier[] = [
  { upToKwh: 14, multiplier: 1.0 },
  { upToKwh: 28, multiplier: 0.6 },
  { upToKwh: 50, multiplier: 0.15 },
];

const FLAT_50: Tier[] = [{ upToKwh: 50, multiplier: 1.0 }];

function row(
  id: string,
  effective_from: string,
  effective_to: string,
  stc_per_kwh: number,
  tiers: Tier[],
): ReferenceBatteryFactor {
  return {
    id,
    effective_from,
    effective_to,
    stc_per_kwh,
    max_kwh_tier_rules_json: [...tiers].map((t) => ({ ...t })),
    notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.',
    updated_by_name: 'CER Official Schedule',
    updated_at: effective_from,
  };
}

export const CER_BATTERY_SCHEDULE: ReferenceBatteryFactor[] = [
  row('cer-2025-h2', '2025-07-01', '2025-12-31', 9.3, FLAT_50),
  row('cer-2026-h1a', '2026-01-01', '2026-04-30', 8.4, FLAT_50),
  row('cer-2026-h1b', '2026-05-01', '2026-12-31', 6.8, TAPER_TIERS),
  row('cer-2027-h1', '2027-01-01', '2027-06-30', 5.7, TAPER_TIERS),
  row('cer-2027-h2', '2027-07-01', '2027-12-31', 5.2, TAPER_TIERS),
  row('cer-2028-h1', '2028-01-01', '2028-06-30', 4.6, TAPER_TIERS),
  row('cer-2028-h2', '2028-07-01', '2028-12-31', 4.1, TAPER_TIERS),
  row('cer-2029-h1', '2029-01-01', '2029-06-30', 3.6, TAPER_TIERS),
  row('cer-2029-h2', '2029-07-01', '2029-12-31', 3.1, TAPER_TIERS),
  row('cer-2030-h1', '2030-01-01', '2030-06-30', 2.6, TAPER_TIERS),
  row('cer-2030-h2', '2030-07-01', '2030-12-31', 2.1, TAPER_TIERS),
];

/** The CER factor row in force on a date (YYYY-MM-DD), or null outside the schedule. */
export function batteryFactorForDate(date: string): ReferenceBatteryFactor | null {
  return lookupBatteryFactor(CER_BATTERY_SCHEDULE, date);
}

/** The next scheduled factor step-down after a date, or null if the schedule ends. */
export function nextBatteryStepDown(date: string): ReferenceBatteryFactor | null {
  const later = CER_BATTERY_SCHEDULE.filter((r) => r.effective_from > date).sort((a, b) =>
    a.effective_from.localeCompare(b.effective_from),
  );
  return later[0] ?? null;
}

export interface PublicBatteryCalc {
  usableKwh: number;
  date: string;
  factor: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  stcCount: number;
  formula: string;
}

/** STCs for a usable capacity on a given install/certification date. */
export function calculatePublicBatteryStcs(usableKwh: number, date: string): PublicBatteryCalc | null {
  const factorRow = batteryFactorForDate(date);
  if (!factorRow) return null;
  const calc = calculateBatteryStcs(usableKwh, factorRow);
  return {
    usableKwh,
    date,
    factor: factorRow.stc_per_kwh,
    effectiveFrom: factorRow.effective_from,
    effectiveTo: factorRow.effective_to,
    stcCount: calc.batteryStcCount,
    formula: calc.formula,
  };
}

export interface StepDownComparison {
  now: PublicBatteryCalc;
  afterNext: PublicBatteryCalc;
  nextStepDown: { effectiveFrom: string; factor: number };
  stcsAtRisk: number;
}

/**
 * STCs at the given date vs STCs after the next scheduled factor step-down,
 * for the same usable capacity. The difference is the STCs at risk if the
 * install/certification slips past the step-down date. Returns null when
 * there is no factor for the date or no later step-down in the schedule.
 */
export function compareBatteryStepDown(usableKwh: number, date: string): StepDownComparison | null {
  const now = calculatePublicBatteryStcs(usableKwh, date);
  const next = nextBatteryStepDown(date);
  if (!now || !next) return null;
  const afterNext = calculatePublicBatteryStcs(usableKwh, next.effective_from);
  if (!afterNext) return null;
  return {
    now,
    afterNext,
    nextStepDown: { effectiveFrom: next.effective_from, factor: next.stc_per_kwh },
    stcsAtRisk: now.stcCount - afterNext.stcCount,
  };
}

export interface Jan2027DeadlineRisk {
  batteryKwh: number;
  /** The install/certification date the risk is judged on, or null when none is confirmed. */
  installDate: string | null;
  installDateStatus: 'blank' | 'december-2026';
  currentFactor: number;
  nextFactor: number;
  changeDate: '2027-01-01';
  currentStcs: number;
  nextStcs: number;
  stcsAtRisk: number;
  message: string;
}

/**
 * STCs at risk from the 1 January 2027 battery factor step-down
 * (6.8 → 5.7 STCs per usable kWh). Applies only when the install /
 * certification date is blank (not confirmed yet) or falls in December
 * 2026 — an install already dated before December, or already in 2027,
 * is not "at risk" of this step-down. Returns null otherwise.
 *
 * Uses the same CER schedule as the public calculator (13.5 kWh in
 * December 2026: 91 STCs; from 1 January 2027: 76 STCs — 15 at risk).
 * This never changes a price: it only reports the STC difference.
 */
export function jan2027DeadlineAtRisk(
  usableKwh: number,
  installDate: string | null | undefined,
): Jan2027DeadlineRisk | null {
  const batteryKwh = Number(usableKwh);
  if (!Number.isFinite(batteryKwh) || batteryKwh <= 0) return null;
  const date = (installDate || '').slice(0, 10) || null;
  if (date && (date < '2026-12-01' || date >= '2027-01-01')) return null;
  const comparison = compareBatteryStepDown(batteryKwh, date || '2026-12-31');
  if (!comparison || comparison.stcsAtRisk <= 0) return null;
  const installDateStatus = date ? 'december-2026' as const : 'blank' as const;
  const dateLine =
    installDateStatus === 'blank'
      ? 'No install date is confirmed yet for this job.'
      : `Install/certification date is ${date}, in December 2026.`;
  return {
    batteryKwh,
    installDate: date,
    installDateStatus,
    currentFactor: comparison.now.factor,
    nextFactor: comparison.afterNext.factor,
    changeDate: '2027-01-01',
    currentStcs: comparison.now.stcCount,
    nextStcs: comparison.afterNext.stcCount,
    stcsAtRisk: comparison.stcsAtRisk,
    message:
      `${dateLine} Battery STC factor drops ${comparison.now.factor} to ${comparison.afterNext.factor} ` +
      `on 1 January 2027. This ${batteryKwh} kWh battery is ${comparison.now.stcCount} STCs if installed ` +
      `and certified in December 2026, and ${comparison.afterNext.stcCount} STCs from 1 January 2027 — ` +
      `${comparison.stcsAtRisk} STCs at risk. Confirm the install date in writing with the customer. ` +
      `Quoted prices are not changed automatically.`,
  };
}

/**
 * CER clearing-house price cap per STC, in AUD. This is a cap, not a
 * guaranteed or market price: STCs trade at whatever the market pays, and
 * the cap itself must be verified against current CER publications before
 * quoting a dollar value. Shown only as a clearly-labelled cap figure.
 */
export const STC_CLEARING_HOUSE_CAP_AUD = 40;

/** Dollar figure at the clearing-house cap only — never a guaranteed price. */
export function valueAtClearingHouseCap(stcCount: number): number {
  return stcCount * STC_CLEARING_HOUSE_CAP_AUD;
}

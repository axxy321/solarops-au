/**
 * Pure money domain for SolarOps AU — integer cents only.
 *
 * Why this module exists
 * ----------------------
 * Quote totals, deposits and invoice amounts elsewhere in the app are stored
 * as float dollars (e.g. `total_payable`, `deposit_amount`, invoice
 * `amount`/`gst`/`total`). Float dollars drift (0.1 + 0.2 !== 0.3), and the
 * current invoicing route always invoices the full contract total in one go:
 * there is no deposit deduction, no progress/partial invoicing, no payment
 * ledger, and no credit/refund record. This module is the calculation core a
 * coordinator can wire into routes/UI/DB without any of those layers leaking
 * in: every function is pure, takes plain data, and returns plain data.
 *
 * Conventions (read before integrating)
 * -------------------------------------
 * - All amounts are integer cents (`Cents`). A non-integer, NaN, infinite or
 *   unsafe-integer amount is a programming/data error and throws `MoneyError`
 *   with code `INVALID_CENTS` — it is never silently rounded. Convert dollars
 *   at the boundary with `audToCents` (strict) or `roundAudToCents`
 *   (explicit half-up) and convert back only for display/storage with
 *   `centsToAud` / `formatAudCents`.
 * - Contract/quote totals are GST-INCLUSIVE by default, matching the existing
 *   behaviour where an invoice splits `total_payable / 1.1` into ex-GST + GST.
 *   Pass `gstInclusive: false` / a different `gstRateBps` if that ever changes.
 * - Invoices, payments, credits and refunds are positive magnitudes; the
 *   record kind/status carries the sign. Negative record amounts throw.
 * - Caps are on NET invoiced (gross invoiced − credits). After a credit note
 *   a corrected invoice may legitimately be re-issued, so gross invoiced may
 *   exceed the contract total while net invoiced may not.
 * - DRAFT invoices reserve against the contract cap (two full-total drafts
 *   must not both become sendable) but do not count toward balance due or
 *   overdue/reminder state until issued (SENT/PAID/OVERDUE).
 * - Credits reduce what is owed; refunds return cash already paid. They are
 *   different records and are capped differently (credits ≤ invoiced,
 *   refunds ≤ payments received).
 * - Write-path guards (`planInvoice`, `planCredit`, `planRefund`,
 *   `allocateDeposit`, …) throw `MoneyError` with a stable `code` and
 *   machine-readable `details`. `summarizeContractMoney` never throws for
 *   ledger-shape problems — it reports them in `issues` so legacy/broken
 *   data can still be displayed — but it does throw for non-integer cents,
 *   because no trustworthy number can be produced from those.
 * - Dates are `YYYY-MM-DD` strings and "today" is always passed in
 *   (`asOfDate`). Nothing here reads the clock, so results are deterministic
 *   and timezone-free.
 */

/** Integer cents. Always validate untrusted values with {@link assertCents}. */
export type Cents = number;

/** Basis points: 10_000 bps = 100%. AU GST is 1_000 bps (10%). */
export type BasisPoints = number;

export const GST_RATE_BPS = 1000;
export const FULL_PERCENT_BPS = 10000;

export type MoneyErrorCode =
  | 'INVALID_CENTS'
  | 'INVALID_PERCENT_BPS'
  | 'INVALID_AMOUNT'
  | 'INVALID_DATE'
  | 'AMOUNT_OVERFLOW'
  | 'DEPOSIT_EXCEEDS_CONTRACT'
  | 'DEPOSIT_ALREADY_ALLOCATED'
  | 'DEPOSIT_NOT_ALLOCATED'
  | 'DEPOSIT_ALLOCATION_MISMATCH'
  | 'DUPLICATE_DEPOSIT_INVOICE'
  | 'INVOICE_EXCEEDS_CONTRACT'
  | 'CREDIT_EXCEEDS_INVOICED'
  | 'CREDIT_EXCEEDS_INVOICE'
  | 'REFUND_EXCEEDS_PAYMENTS'
  | 'DUPLICATE_RECORD_ID'
  | 'UNKNOWN_INVOICE';

export class MoneyError extends Error {
  readonly code: MoneyErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: MoneyErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'MoneyError';
    this.code = code;
    this.details = details;
  }
}

// ---------------------------------------------------------------------------
// Cents primitives
// ---------------------------------------------------------------------------

export function isCents(value: unknown): value is Cents {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export interface AssertCentsOptions {
  allowNegative?: boolean;
  allowZero?: boolean;
}

/** Validate and return an integer-cents amount, or throw `INVALID_CENTS`. */
export function assertCents(value: number, field: string, options: AssertCentsOptions = {}): Cents {
  if (!isCents(value)) {
    throw new MoneyError('INVALID_CENTS', `${field} must be integer cents, got ${String(value)}.`, {
      field,
      value,
    });
  }
  if (!options.allowNegative && value < 0) {
    throw new MoneyError('INVALID_CENTS', `${field} must not be negative, got ${value} cents.`, {
      field,
      value,
    });
  }
  if (options.allowZero === false && value === 0) {
    throw new MoneyError('INVALID_AMOUNT', `${field} must be greater than zero.`, { field, value });
  }
  // Normalise -0 so downstream equality/formatting never sees it.
  return value === 0 ? 0 : value;
}

function assertSafeResult(value: bigint, field: string): Cents {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError('AMOUNT_OVERFLOW', `${field} exceeds the safe integer cents range.`, {
      field,
    });
  }
  return Number(value);
}

/** Sum integer cents with overflow checking. Empty input sums to 0. */
export function sumCents(amounts: readonly Cents[], field = 'amounts'): Cents {
  let total = 0n;
  amounts.forEach((amount, index) => {
    total += BigInt(assertCents(amount, `${field}[${index}]`, { allowNegative: true }));
  });
  return assertSafeResult(total, field);
}

export function addCents(a: Cents, b: Cents): Cents {
  return sumCents([a, b], 'addCents');
}

export function subtractCents(a: Cents, b: Cents): Cents {
  assertCents(a, 'a', { allowNegative: true });
  assertCents(b, 'b', { allowNegative: true });
  return assertSafeResult(BigInt(a) - BigInt(b), 'subtractCents');
}

/**
 * Exact rational division rounded half-up (half away from zero, so negative
 * credit-note amounts mirror their positive counterparts exactly).
 */
function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('divRoundHalfUp: denominator must be positive');
  const sign = numerator < 0n ? -1n : 1n;
  const abs = numerator < 0n ? -numerator : numerator;
  const quotient = abs / denominator;
  const remainder = abs % denominator;
  return sign * (remainder * 2n >= denominator ? quotient + 1n : quotient);
}

export function assertPercentBps(value: number, field: string): BasisPoints {
  if (!Number.isSafeInteger(value) || value < 0 || value > FULL_PERCENT_BPS) {
    throw new MoneyError(
      'INVALID_PERCENT_BPS',
      `${field} must be integer basis points between 0 and ${FULL_PERCENT_BPS}, got ${String(value)}.`,
      { field, value },
    );
  }
  return value;
}

/** `percentBps` of a cents amount, rounded half-up to the nearest cent. */
export function percentOfCents(totalCents: Cents, percentBps: BasisPoints): Cents {
  assertCents(totalCents, 'totalCents', { allowNegative: true });
  assertPercentBps(percentBps, 'percentBps');
  return assertSafeResult(
    divRoundHalfUp(BigInt(totalCents) * BigInt(percentBps), BigInt(FULL_PERCENT_BPS)),
    'percentOfCents',
  );
}

/**
 * Split a total by percentages that must sum to exactly 100% (10_000 bps).
 * Uses cumulative rounding, so the parts always sum back to the total to the
 * cent — e.g. a 10/40/50 progress schedule never loses or invents a cent.
 */
export function allocateByPercentBps(
  totalCents: Cents,
  percentsBps: readonly BasisPoints[],
): Cents[] {
  assertCents(totalCents, 'totalCents', { allowNegative: true });
  percentsBps.forEach((bps, index) => assertPercentBps(bps, `percentsBps[${index}]`));
  const bpsTotal = percentsBps.reduce((sum, bps) => sum + bps, 0);
  if (bpsTotal !== FULL_PERCENT_BPS) {
    throw new MoneyError(
      'INVALID_PERCENT_BPS',
      `percentsBps must sum to ${FULL_PERCENT_BPS} (100%), got ${bpsTotal}.`,
      { percentsBps: [...percentsBps], bpsTotal },
    );
  }
  const parts: Cents[] = [];
  let cumulativeBps = 0;
  let allocated = 0;
  for (const bps of percentsBps) {
    cumulativeBps += bps;
    const cumulativeTarget = percentOfCents(totalCents, cumulativeBps);
    parts.push(cumulativeTarget - allocated);
    allocated = cumulativeTarget;
  }
  return parts;
}

// ---------------------------------------------------------------------------
// Dollar boundary conversion (the only place floats/decimal strings appear)
// ---------------------------------------------------------------------------

const DECIMAL_RE = /^([+-]?)(\d+)(?:\.(\d+))?$/;

function parseDecimal(value: number | string, field: string): { sign: 1 | -1; whole: string; fraction: string } {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new MoneyError('INVALID_AMOUNT', `${field} must be a finite AUD amount, got ${String(value)}.`, {
      field,
      value,
    });
  }
  const text = typeof value === 'number' ? String(value) : value.trim();
  const match = DECIMAL_RE.exec(text);
  if (!match) {
    throw new MoneyError(
      'INVALID_AMOUNT',
      `${field} must be a plain decimal AUD amount like "1234.56", got ${JSON.stringify(text)}.`,
      { field, value },
    );
  }
  return {
    sign: match[1] === '-' ? -1 : 1,
    whole: match[2],
    fraction: match[3] ?? '',
  };
}

/**
 * Strict dollars → cents. Rejects anything with more than 2 decimal places
 * instead of silently rounding it; use {@link roundAudToCents} when rounding
 * is the intended, visible choice (e.g. migrating legacy float columns).
 */
export function audToCents(value: number | string, field = 'amountAud'): Cents {
  const { sign, whole, fraction } = parseDecimal(value, field);
  if (fraction.length > 2) {
    throw new MoneyError(
      'INVALID_AMOUNT',
      `${field} has more than 2 decimal places (${JSON.stringify(String(value))}); ` +
        'use roundAudToCents if rounding is intended.',
      { field, value },
    );
  }
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0') || '0');
  return assertSafeResult(BigInt(sign) * cents, field);
}

/** Dollars → cents with explicit half-up (away from zero) rounding. */
export function roundAudToCents(value: number | string, field = 'amountAud'): Cents {
  const { sign, whole, fraction } = parseDecimal(value, field);
  let cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
  const remainder = fraction.slice(2);
  if (remainder.length > 0 && remainder[0] >= '5') cents += 1n;
  return assertSafeResult(BigInt(sign) * cents, field);
}

/** Cents → dollars as a number. Display/storage boundary only. */
export function centsToAud(cents: Cents): number {
  assertCents(cents, 'cents', { allowNegative: true });
  return cents / 100;
}

/** "$1,234.56" / "-$1,234.56" (en-AU AUD). Display only. */
export function formatAudCents(cents: Cents): string {
  assertCents(cents, 'cents', { allowNegative: true });
  return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(cents / 100);
}

// ---------------------------------------------------------------------------
// GST
// ---------------------------------------------------------------------------

export interface GstSplit {
  /** GST-inclusive total. */
  totalCents: Cents;
  exGstCents: Cents;
  gstCents: Cents;
  gstRateBps: BasisPoints;
}

function assertGstRateBps(gstRateBps: number): BasisPoints {
  if (!Number.isSafeInteger(gstRateBps) || gstRateBps < 0 || gstRateBps > FULL_PERCENT_BPS) {
    throw new MoneyError(
      'INVALID_PERCENT_BPS',
      `gstRateBps must be integer basis points between 0 and ${FULL_PERCENT_BPS}, got ${String(gstRateBps)}.`,
      { field: 'gstRateBps', value: gstRateBps },
    );
  }
  return gstRateBps;
}

/**
 * Split a GST-inclusive total into ex-GST + GST. At 10% this is the familiar
 * `ex = total / 1.1`, but computed in exact integer arithmetic: ex-GST is
 * rounded half-up and GST is the remainder, so `exGst + gst === total`
 * always. Negative totals (credit notes) mirror positive ones exactly.
 */
export function splitGstInclusive(totalCents: Cents, gstRateBps: BasisPoints = GST_RATE_BPS): GstSplit {
  assertCents(totalCents, 'totalCents', { allowNegative: true });
  assertGstRateBps(gstRateBps);
  const exGstCents = assertSafeResult(
    divRoundHalfUp(
      BigInt(totalCents) * BigInt(FULL_PERCENT_BPS),
      BigInt(FULL_PERCENT_BPS + gstRateBps),
    ),
    'exGstCents',
  );
  return { totalCents, exGstCents, gstCents: totalCents - exGstCents, gstRateBps };
}

/** Add GST on top of an ex-GST amount. `exGst + gst === total` always. */
export function addGst(exGstCents: Cents, gstRateBps: BasisPoints = GST_RATE_BPS): GstSplit {
  assertCents(exGstCents, 'exGstCents', { allowNegative: true });
  assertGstRateBps(gstRateBps);
  const gstCents = assertSafeResult(
    divRoundHalfUp(BigInt(exGstCents) * BigInt(gstRateBps), BigInt(FULL_PERCENT_BPS)),
    'gstCents',
  );
  return {
    totalCents: assertSafeResult(BigInt(exGstCents) + BigInt(gstCents), 'totalCents'),
    exGstCents,
    gstCents,
    gstRateBps,
  };
}

/**
 * GST-split a sequence of GST-inclusive parts (e.g. progress invoices) so the
 * parts' ex-GST and GST columns sum exactly to the split of the whole, using
 * cumulative rounding. Splitting each part independently can drift by a cent.
 */
export function allocateGstAcrossParts(
  partTotalsCents: readonly Cents[],
  gstRateBps: BasisPoints = GST_RATE_BPS,
): GstSplit[] {
  assertGstRateBps(gstRateBps);
  const splits: GstSplit[] = [];
  let cumulativeTotal = 0;
  let allocatedExGst = 0;
  partTotalsCents.forEach((partTotal, index) => {
    assertCents(partTotal, `partTotalsCents[${index}]`, { allowNegative: true });
    cumulativeTotal = addCents(cumulativeTotal, partTotal);
    const cumulativeExGst = splitGstInclusive(cumulativeTotal, gstRateBps).exGstCents;
    const exGstCents = cumulativeExGst - allocatedExGst;
    allocatedExGst = cumulativeExGst;
    splits.push({ totalCents: partTotal, exGstCents, gstCents: partTotal - exGstCents, gstRateBps });
  });
  return splits;
}

// ---------------------------------------------------------------------------
// Quote total
// ---------------------------------------------------------------------------

export interface QuoteTotalInput {
  /** Positive line amounts (panels, inverter, battery, labour, other, …). */
  lineItemsCents: readonly Cents[];
  /** Positive discount magnitudes (STC value, battery STC value, state scheme, …). */
  discountsCents?: readonly Cents[];
  gstRateBps?: BasisPoints;
  /** Default true, matching existing `total_payable` semantics. */
  gstInclusive?: boolean;
}

export interface QuoteTotal {
  subtotalCents: Cents;
  /** Discounts as requested, before capping at the subtotal. */
  discountsRequestedCents: Cents;
  /** Discounts actually applied (never more than the subtotal). */
  discountsAppliedCents: Cents;
  /** Requested discount above the subtotal; reported, never hidden. */
  excessDiscountCents: Cents;
  totalPayableCents: Cents;
  exGstCents: Cents;
  gstCents: Cents;
  gstRateBps: BasisPoints;
  gstInclusive: boolean;
}

/**
 * Quote total in cents. Discounts cannot drive the payable below zero; any
 * excess is surfaced as `excessDiscountCents` rather than silently floored
 * away. Negative line items/discounts throw — use the opposite list instead.
 */
export function calculateQuoteTotalCents(input: QuoteTotalInput): QuoteTotal {
  const gstRateBps = assertGstRateBps(input.gstRateBps ?? GST_RATE_BPS);
  const gstInclusive = input.gstInclusive ?? true;
  input.lineItemsCents.forEach((amount, index) => assertCents(amount, `lineItemsCents[${index}]`));
  (input.discountsCents ?? []).forEach((amount, index) =>
    assertCents(amount, `discountsCents[${index}]`),
  );

  const subtotalCents = sumCents(input.lineItemsCents, 'lineItemsCents');
  const discountsRequestedCents = sumCents(input.discountsCents ?? [], 'discountsCents');
  const discountsAppliedCents = Math.min(discountsRequestedCents, subtotalCents);
  const excessDiscountCents = discountsRequestedCents - discountsAppliedCents;
  const netCents = subtotalCents - discountsAppliedCents;

  const split = gstInclusive ? splitGstInclusive(netCents, gstRateBps) : addGst(netCents, gstRateBps);
  return {
    subtotalCents,
    discountsRequestedCents,
    discountsAppliedCents,
    excessDiscountCents,
    totalPayableCents: split.totalCents,
    exGstCents: split.exGstCents,
    gstCents: split.gstCents,
    gstRateBps,
    gstInclusive,
  };
}

// ---------------------------------------------------------------------------
// Deposit
// ---------------------------------------------------------------------------

export interface DepositInput {
  contractTotalCents: Cents;
  /** Fixed deposit. Exactly one of this / `depositPercentBps` must be given. */
  depositCents?: Cents;
  /** Deposit as a percentage of the contract total, in basis points. */
  depositPercentBps?: BasisPoints;
  gstRateBps?: BasisPoints;
}

export interface DepositCalculation extends GstSplit {
  contractTotalCents: Cents;
  depositCents: Cents;
  /** Contract total still to invoice/collect after the deposit. */
  remainingAfterDepositCents: Cents;
}

/**
 * Deposit amount for a contract. A deposit above the contract total throws
 * `DEPOSIT_EXCEEDS_CONTRACT` — it is never silently capped, because a capped
 * deposit would quietly change what the customer agreed to pay.
 */
export function calculateDepositCents(input: DepositInput): DepositCalculation {
  const contractTotalCents = assertCents(input.contractTotalCents, 'contractTotalCents');
  const hasFixed = input.depositCents !== undefined;
  const hasPercent = input.depositPercentBps !== undefined;
  if (hasFixed === hasPercent) {
    throw new MoneyError(
      'INVALID_AMOUNT',
      'Provide exactly one of depositCents or depositPercentBps.',
      { depositCents: input.depositCents, depositPercentBps: input.depositPercentBps },
    );
  }
  const depositCents = hasFixed
    ? assertCents(input.depositCents as Cents, 'depositCents')
    : percentOfCents(contractTotalCents, assertPercentBps(input.depositPercentBps as number, 'depositPercentBps'));

  if (depositCents > contractTotalCents) {
    throw new MoneyError(
      'DEPOSIT_EXCEEDS_CONTRACT',
      `Deposit ${depositCents} cents exceeds contract total ${contractTotalCents} cents.`,
      { contractTotalCents, depositCents },
    );
  }
  const split = splitGstInclusive(depositCents, input.gstRateBps ?? GST_RATE_BPS);
  return {
    ...split,
    contractTotalCents,
    depositCents,
    remainingAfterDepositCents: contractTotalCents - depositCents,
  };
}

/**
 * Deposit allocation state. Persist this (or its fields) with the contract;
 * `allocateDeposit` is the only transition that marks the deposit allocated,
 * and it can succeed only once. This is what stops the deposit being
 * deducted twice — e.g. once as a deposit invoice and again off the final.
 */
export interface DepositAllocationState {
  contractTotalCents: Cents;
  depositCents: Cents;
  allocatedCents: Cents;
  allocationId: string | null;
  invoiceId: string | null;
}

export function createDepositAllocation(
  contractTotalCents: Cents,
  depositCents: Cents,
): DepositAllocationState {
  // Reuse the deposit guard so an over-contract deposit can never enter state.
  calculateDepositCents({ contractTotalCents, depositCents });
  return { contractTotalCents, depositCents, allocatedCents: 0, allocationId: null, invoiceId: null };
}

export interface AllocateDepositInput {
  /** Caller-generated idempotency key for this allocation (e.g. a UUID). */
  allocationId: string;
  invoiceId: string;
  /** Defaults to the full deposit; a partial allocation is rejected. */
  amountCents?: Cents;
}

/**
 * Allocate the deposit to an invoice, exactly once. Pure: returns a new
 * state, never mutates the input.
 *
 * - Replaying the identical allocation (same id, invoice and amount) returns
 *   the existing state unchanged, so a retried request is safe.
 * - Any different second allocation throws `DEPOSIT_ALREADY_ALLOCATED`.
 * - Allocating less/more than the full deposit throws
 *   `DEPOSIT_ALLOCATION_MISMATCH`; split deposits are deliberately not
 *   supported here — model them as progress invoices instead.
 * - To void/reissue a deposit invoice, `releaseDepositAllocation` first.
 */
export function allocateDeposit(
  state: DepositAllocationState,
  input: AllocateDepositInput,
): DepositAllocationState {
  assertCents(state.contractTotalCents, 'state.contractTotalCents');
  assertCents(state.depositCents, 'state.depositCents');
  assertCents(state.allocatedCents, 'state.allocatedCents');
  if (!input.allocationId?.trim() || !input.invoiceId?.trim()) {
    throw new MoneyError('INVALID_AMOUNT', 'allocationId and invoiceId are required.', { ...input });
  }
  const amountCents =
    input.amountCents === undefined
      ? state.depositCents
      : assertCents(input.amountCents, 'amountCents');

  if (state.allocationId !== null) {
    const isReplay =
      state.allocationId === input.allocationId &&
      state.invoiceId === input.invoiceId &&
      state.allocatedCents === amountCents;
    if (isReplay) return { ...state };
    throw new MoneyError(
      'DEPOSIT_ALREADY_ALLOCATED',
      `Deposit already allocated to invoice ${state.invoiceId} (allocation ${state.allocationId}); ` +
        'release it before allocating again.',
      {
        existingAllocationId: state.allocationId,
        existingInvoiceId: state.invoiceId,
        allocatedCents: state.allocatedCents,
        attemptedAllocationId: input.allocationId,
        attemptedInvoiceId: input.invoiceId,
      },
    );
  }
  if (amountCents !== state.depositCents) {
    throw new MoneyError(
      'DEPOSIT_ALLOCATION_MISMATCH',
      `Deposit must be allocated in full (${state.depositCents} cents), got ${amountCents} cents.`,
      { depositCents: state.depositCents, amountCents },
    );
  }
  return {
    ...state,
    allocatedCents: amountCents,
    allocationId: input.allocationId,
    invoiceId: input.invoiceId,
  };
}

/** Release a deposit allocation (e.g. its invoice was voided) so it can be re-allocated. */
export function releaseDepositAllocation(
  state: DepositAllocationState,
  allocationId: string,
): DepositAllocationState {
  if (state.allocationId === null) {
    throw new MoneyError('DEPOSIT_NOT_ALLOCATED', 'Deposit is not allocated; nothing to release.', {
      allocationId,
    });
  }
  if (state.allocationId !== allocationId) {
    throw new MoneyError(
      'DEPOSIT_ALLOCATION_MISMATCH',
      `Allocation ${allocationId} does not match the current allocation ${state.allocationId}.`,
      { allocationId, existingAllocationId: state.allocationId },
    );
  }
  return { ...state, allocatedCents: 0, allocationId: null, invoiceId: null };
}

// ---------------------------------------------------------------------------
// Ledger records
// ---------------------------------------------------------------------------

export type InvoiceKind = 'DEPOSIT' | 'PROGRESS' | 'FINAL' | 'FULL';
/** PAID/OVERDUE are accepted for compatibility with stored rows; both count as issued. */
export type MoneyInvoiceStatus = 'DRAFT' | 'SENT' | 'PAID' | 'OVERDUE' | 'VOID' | 'CANCELLED';

export interface MoneyInvoice {
  id: string;
  kind: InvoiceKind;
  /** GST-inclusive invoice total, positive. */
  totalCents: Cents;
  status: MoneyInvoiceStatus;
  dueDate?: string | null;
  issuedDate?: string | null;
}

export type MoneyPaymentStatus = 'RECORDED' | 'CLEARED' | 'PENDING' | 'VOID' | 'FAILED' | 'REVERSED';

export interface MoneyPayment {
  id: string;
  /** Positive amount received. */
  amountCents: Cents;
  /** Omit/null for an unallocated payment (e.g. deposit paid before invoicing). */
  invoiceId?: string | null;
  status?: MoneyPaymentStatus;
  receivedDate?: string | null;
}

export type MoneyAdjustmentKind = 'CREDIT' | 'REFUND';
export type MoneyAdjustmentStatus = 'ISSUED' | 'APPLIED' | 'DRAFT' | 'VOID';

/**
 * Credit note or refund record. CREDIT reduces the amount owed; REFUND
 * returns cash already paid. Both are positive magnitudes.
 */
export interface MoneyAdjustment {
  id: string;
  kind: MoneyAdjustmentKind;
  amountCents: Cents;
  invoiceId?: string | null;
  status?: MoneyAdjustmentStatus;
}

export interface ContractLedgerInput {
  contractTotalCents: Cents;
  /** Agreed deposit, if any. Used for deposit checks in the summary. */
  depositCents?: Cents;
  invoices?: readonly MoneyInvoice[];
  payments?: readonly MoneyPayment[];
  adjustments?: readonly MoneyAdjustment[];
}

const isVoidInvoice = (invoice: MoneyInvoice): boolean =>
  invoice.status === 'VOID' || invoice.status === 'CANCELLED';
const isDraftInvoice = (invoice: MoneyInvoice): boolean => invoice.status === 'DRAFT';
const isIssuedInvoice = (invoice: MoneyInvoice): boolean =>
  !isVoidInvoice(invoice) && !isDraftInvoice(invoice);
const isCountedPayment = (payment: MoneyPayment): boolean =>
  payment.status === undefined || payment.status === 'RECORDED' || payment.status === 'CLEARED';
const isCountedAdjustment = (adjustment: MoneyAdjustment): boolean =>
  adjustment.status === undefined ||
  adjustment.status === 'ISSUED' ||
  adjustment.status === 'APPLIED';

function validateLedgerAmounts(input: ContractLedgerInput): void {
  assertCents(input.contractTotalCents, 'contractTotalCents');
  if (input.depositCents !== undefined) assertCents(input.depositCents, 'depositCents');
  (input.invoices ?? []).forEach((invoice, index) =>
    assertCents(invoice.totalCents, `invoices[${index}].totalCents`),
  );
  (input.payments ?? []).forEach((payment, index) =>
    assertCents(payment.amountCents, `payments[${index}].amountCents`),
  );
  (input.adjustments ?? []).forEach((adjustment, index) =>
    assertCents(adjustment.amountCents, `adjustments[${index}].amountCents`),
  );
}

function countedTotals(input: ContractLedgerInput) {
  const invoices = input.invoices ?? [];
  const payments = (input.payments ?? []).filter(isCountedPayment);
  const adjustments = (input.adjustments ?? []).filter(isCountedAdjustment);
  const credits = adjustments.filter((a) => a.kind === 'CREDIT');
  const refunds = adjustments.filter((a) => a.kind === 'REFUND');
  return {
    invoices,
    payments,
    adjustments,
    credits,
    refunds,
    grossIssuedInvoicedCents: sumCents(
      invoices.filter(isIssuedInvoice).map((i) => i.totalCents),
      'grossIssuedInvoicedCents',
    ),
    grossDraftInvoicedCents: sumCents(
      invoices.filter(isDraftInvoice).map((i) => i.totalCents),
      'grossDraftInvoicedCents',
    ),
    creditsCents: sumCents(credits.map((a) => a.amountCents), 'creditsCents'),
    refundsCents: sumCents(refunds.map((a) => a.amountCents), 'refundsCents'),
    paymentsCents: sumCents(payments.map((p) => p.amountCents), 'paymentsCents'),
  };
}

// ---------------------------------------------------------------------------
// Contract money summary + ledger validation
// ---------------------------------------------------------------------------

export type MoneyIssueCode =
  | 'OVER_INVOICED'
  | 'OVER_CREDITED'
  | 'REFUNDS_EXCEED_PAYMENTS'
  | 'DUPLICATE_DEPOSIT_INVOICE'
  | 'DEPOSIT_EXCEEDS_CONTRACT'
  | 'DEPOSIT_INVOICE_MISMATCH'
  | 'DUPLICATE_RECORD_ID'
  | 'UNKNOWN_INVOICE_REFERENCE';

export interface MoneyIssue {
  code: MoneyIssueCode;
  message: string;
  /** Record ids involved, where applicable. */
  recordIds: string[];
  /** Offending excess/amount in cents, where applicable. */
  amountCents?: Cents;
}

export interface ContractMoneySummary {
  contractTotalCents: Cents;
  depositCents: Cents;
  /** Total of non-void DEPOSIT invoices (should be 0 or exactly the deposit). */
  depositAllocatedCents: Cents;
  grossIssuedInvoicedCents: Cents;
  grossDraftInvoicedCents: Cents;
  creditsCents: Cents;
  refundsCents: Cents;
  paymentsCents: Cents;
  /** Issued invoiced − credits. Basis for balance due. */
  netIssuedInvoicedCents: Cents;
  /** Issued + draft invoiced − credits. Basis for the contract cap. */
  netCommittedInvoicedCents: Cents;
  /** Payments − refunds. */
  netPaidCents: Cents;
  /** Still invoicable under the contract cap; 0 when fully invoiced/over. */
  remainingToInvoiceCents: Cents;
  /** Net invoiced above the contract total; 0 in a healthy ledger. */
  overInvoicedCents: Cents;
  /** Owed on issued invoices right now: max(0, net issued invoiced − net paid). */
  balanceDueCents: Cents;
  /** Paid above net issued invoiced (overpayment / refundable credit balance). */
  creditBalanceCents: Cents;
  /** Still to collect over the contract's life if fully invoiced. */
  remainingContractBalanceCents: Cents;
  invoicedPercentBps: BasisPoints;
  paidPercentBps: BasisPoints;
  isFullyInvoiced: boolean;
  isFullyPaid: boolean;
  issues: MoneyIssue[];
}

function percentBpsOf(partCents: Cents, wholeCents: Cents): BasisPoints {
  if (wholeCents <= 0) return partCents > 0 ? FULL_PERCENT_BPS : 0;
  const bps = divRoundHalfUp(BigInt(partCents) * BigInt(FULL_PERCENT_BPS), BigInt(wholeCents));
  if (bps < 0n) return 0;
  if (bps > BigInt(FULL_PERCENT_BPS)) return FULL_PERCENT_BPS;
  return Number(bps);
}

/** Non-throwing ledger-shape validation; see {@link ContractMoneySummary.issues}. */
export function validateContractLedger(input: ContractLedgerInput): MoneyIssue[] {
  validateLedgerAmounts(input);
  const totals = countedTotals(input);
  const issues: MoneyIssue[] = [];
  const depositCents = input.depositCents ?? 0;

  const seen = new Map<string, number>();
  for (const record of [
    ...(input.invoices ?? []),
    ...(input.payments ?? []),
    ...(input.adjustments ?? []),
  ]) {
    seen.set(record.id, (seen.get(record.id) ?? 0) + 1);
  }
  for (const [id, count] of seen) {
    if (count > 1) {
      issues.push({
        code: 'DUPLICATE_RECORD_ID',
        message: `Record id ${id} appears ${count} times; ids must be unique across the ledger.`,
        recordIds: [id],
      });
    }
  }

  const invoiceIds = new Set((input.invoices ?? []).map((i) => i.id));
  for (const record of [...(input.payments ?? []), ...(input.adjustments ?? [])]) {
    if (record.invoiceId != null && !invoiceIds.has(record.invoiceId)) {
      issues.push({
        code: 'UNKNOWN_INVOICE_REFERENCE',
        message: `Record ${record.id} references unknown invoice ${record.invoiceId}.`,
        recordIds: [record.id],
      });
    }
  }

  const netCommitted =
    totals.grossIssuedInvoicedCents + totals.grossDraftInvoicedCents - totals.creditsCents;
  if (netCommitted > input.contractTotalCents) {
    issues.push({
      code: 'OVER_INVOICED',
      message:
        `Net invoiced ${netCommitted} cents exceeds contract total ` +
        `${input.contractTotalCents} cents.`,
      recordIds: totals.invoices.filter((i) => !isVoidInvoice(i)).map((i) => i.id),
      amountCents: netCommitted - input.contractTotalCents,
    });
  }
  const grossInvoiced = totals.grossIssuedInvoicedCents + totals.grossDraftInvoicedCents;
  if (totals.creditsCents > grossInvoiced || totals.creditsCents > input.contractTotalCents) {
    issues.push({
      code: 'OVER_CREDITED',
      message:
        `Credits ${totals.creditsCents} cents exceed invoiced ${grossInvoiced} cents ` +
        `(contract ${input.contractTotalCents} cents).`,
      recordIds: totals.credits.map((a) => a.id),
      amountCents: totals.creditsCents - Math.min(grossInvoiced, input.contractTotalCents),
    });
  }
  if (totals.refundsCents > totals.paymentsCents) {
    issues.push({
      code: 'REFUNDS_EXCEED_PAYMENTS',
      message: `Refunds ${totals.refundsCents} cents exceed payments ${totals.paymentsCents} cents.`,
      recordIds: totals.refunds.map((a) => a.id),
      amountCents: totals.refundsCents - totals.paymentsCents,
    });
  }
  if (depositCents > input.contractTotalCents) {
    issues.push({
      code: 'DEPOSIT_EXCEEDS_CONTRACT',
      message: `Deposit ${depositCents} cents exceeds contract total ${input.contractTotalCents} cents.`,
      recordIds: [],
      amountCents: depositCents - input.contractTotalCents,
    });
  }
  const depositInvoices = totals.invoices.filter(
    (i) => i.kind === 'DEPOSIT' && !isVoidInvoice(i),
  );
  if (depositInvoices.length > 1) {
    issues.push({
      code: 'DUPLICATE_DEPOSIT_INVOICE',
      message:
        `${depositInvoices.length} non-void deposit invoices exist; the deposit ` +
        'must be allocated exactly once.',
      recordIds: depositInvoices.map((i) => i.id),
      amountCents: sumCents(depositInvoices.map((i) => i.totalCents), 'depositInvoices'),
    });
  } else if (
    depositInvoices.length === 1 &&
    input.depositCents !== undefined &&
    depositInvoices[0].totalCents !== depositCents
  ) {
    issues.push({
      code: 'DEPOSIT_INVOICE_MISMATCH',
      message:
        `Deposit invoice ${depositInvoices[0].id} is ${depositInvoices[0].totalCents} cents ` +
        `but the agreed deposit is ${depositCents} cents.`,
      recordIds: [depositInvoices[0].id],
      amountCents: depositInvoices[0].totalCents,
    });
  }
  return issues;
}

/**
 * Whole-contract money position: invoiced / credited / paid / balance due.
 * Ledger-shape problems are reported in `issues`, not thrown, so existing
 * data can be displayed honestly; use the `plan*` guards before writing.
 */
export function summarizeContractMoney(input: ContractLedgerInput): ContractMoneySummary {
  validateLedgerAmounts(input);
  const totals = countedTotals(input);
  const contractTotalCents = input.contractTotalCents;
  const depositCents = input.depositCents ?? 0;

  const netIssuedInvoicedCents = totals.grossIssuedInvoicedCents - totals.creditsCents;
  const netCommittedInvoicedCents =
    totals.grossIssuedInvoicedCents + totals.grossDraftInvoicedCents - totals.creditsCents;
  const netPaidCents = totals.paymentsCents - totals.refundsCents;
  const depositAllocatedCents = sumCents(
    totals.invoices
      .filter((i) => i.kind === 'DEPOSIT' && !isVoidInvoice(i))
      .map((i) => i.totalCents),
    'depositAllocatedCents',
  );

  return {
    contractTotalCents,
    depositCents,
    depositAllocatedCents,
    grossIssuedInvoicedCents: totals.grossIssuedInvoicedCents,
    grossDraftInvoicedCents: totals.grossDraftInvoicedCents,
    creditsCents: totals.creditsCents,
    refundsCents: totals.refundsCents,
    paymentsCents: totals.paymentsCents,
    netIssuedInvoicedCents,
    netCommittedInvoicedCents,
    netPaidCents,
    remainingToInvoiceCents: Math.max(0, contractTotalCents - netCommittedInvoicedCents),
    overInvoicedCents: Math.max(0, netCommittedInvoicedCents - contractTotalCents),
    balanceDueCents: Math.max(0, netIssuedInvoicedCents - netPaidCents),
    creditBalanceCents: Math.max(0, netPaidCents - netIssuedInvoicedCents),
    remainingContractBalanceCents: Math.max(
      0,
      contractTotalCents - totals.creditsCents - netPaidCents,
    ),
    invoicedPercentBps: percentBpsOf(netCommittedInvoicedCents, contractTotalCents),
    paidPercentBps: percentBpsOf(netPaidCents, contractTotalCents - totals.creditsCents),
    isFullyInvoiced: netCommittedInvoicedCents >= contractTotalCents,
    isFullyPaid:
      contractTotalCents - totals.creditsCents <= 0
        ? netPaidCents >= 0 && totals.creditsCents >= contractTotalCents
        : netPaidCents >= contractTotalCents - totals.creditsCents,
    issues: validateContractLedger(input),
  };
}

// ---------------------------------------------------------------------------
// Write-path planning guards: invoices, credits, refunds
// ---------------------------------------------------------------------------

export interface PlanInvoiceInput extends ContractLedgerInput {
  kind: InvoiceKind;
  /** Fixed amount. Mutually exclusive with `percentBps`. */
  amountCents?: Cents;
  /** Percentage of the contract total, in basis points. */
  percentBps?: BasisPoints;
  gstRateBps?: BasisPoints;
}

export interface PlannedInvoice extends GstSplit {
  kind: InvoiceKind;
  /** Net committed invoiced (issued + draft − credits) after this invoice. */
  netInvoicedAfterCents: Cents;
  remainingToInvoiceAfterCents: Cents;
  /** True when this invoice takes net invoiced exactly to the contract total. */
  completesContractTotal: boolean;
}

/**
 * Plan (validate + price) a deposit/progress/final/full invoice without
 * persisting anything. Throws instead of ever letting net invoiced exceed
 * the contract total:
 * - DEPOSIT: amount defaults to (and must equal) the agreed deposit, and no
 *   other non-void deposit invoice may exist — allocated exactly once.
 * - FINAL: with no amount/percent, invoices exactly the remaining balance.
 * - PROGRESS/FULL: amount or percent of contract total is required.
 * Zero-amount invoices are rejected.
 */
export function planInvoice(input: PlanInvoiceInput): PlannedInvoice {
  validateLedgerAmounts(input);
  const summary = summarizeContractMoney(input);
  const hasAmount = input.amountCents !== undefined;
  const hasPercent = input.percentBps !== undefined;
  if (hasAmount && hasPercent) {
    throw new MoneyError('INVALID_AMOUNT', 'Provide only one of amountCents or percentBps.', {
      amountCents: input.amountCents,
      percentBps: input.percentBps,
    });
  }

  let amountCents: Cents;
  if (input.kind === 'DEPOSIT') {
    const existing = (input.invoices ?? []).filter(
      (i) => i.kind === 'DEPOSIT' && !isVoidInvoice(i),
    );
    if (existing.length > 0) {
      throw new MoneyError(
        'DUPLICATE_DEPOSIT_INVOICE',
        `Deposit already allocated on invoice ${existing[0].id}; it must be allocated exactly once.`,
        { existingInvoiceIds: existing.map((i) => i.id) },
      );
    }
    if (input.depositCents === undefined && !hasAmount && !hasPercent) {
      throw new MoneyError(
        'INVALID_AMOUNT',
        'A deposit invoice needs depositCents (the agreed deposit) or an explicit amountCents.',
        {},
      );
    }
    amountCents = hasAmount
      ? assertCents(input.amountCents as Cents, 'amountCents', { allowZero: false })
      : hasPercent
        ? percentOfCents(
            input.contractTotalCents,
            assertPercentBps(input.percentBps as number, 'percentBps'),
          )
        : (input.depositCents as Cents);
    if (input.depositCents !== undefined && amountCents !== input.depositCents) {
      throw new MoneyError(
        'DEPOSIT_ALLOCATION_MISMATCH',
        `Deposit invoice ${amountCents} cents does not equal the agreed deposit ` +
          `${input.depositCents} cents.`,
        { depositCents: input.depositCents, amountCents },
      );
    }
    if (amountCents > input.contractTotalCents) {
      throw new MoneyError(
        'DEPOSIT_EXCEEDS_CONTRACT',
        `Deposit ${amountCents} cents exceeds contract total ${input.contractTotalCents} cents.`,
        { contractTotalCents: input.contractTotalCents, depositCents: amountCents },
      );
    }
  } else if (hasAmount) {
    amountCents = assertCents(input.amountCents as Cents, 'amountCents', { allowZero: false });
  } else if (hasPercent) {
    amountCents = percentOfCents(
      input.contractTotalCents,
      assertPercentBps(input.percentBps as number, 'percentBps'),
    );
  } else if (input.kind === 'FINAL') {
    amountCents = summary.remainingToInvoiceCents;
  } else {
    throw new MoneyError(
      'INVALID_AMOUNT',
      `A ${input.kind} invoice needs amountCents or percentBps.`,
      { kind: input.kind },
    );
  }

  if (amountCents <= 0) {
    throw new MoneyError(
      'INVALID_AMOUNT',
      input.kind === 'FINAL'
        ? 'Nothing remains to invoice; the contract total is already fully invoiced.'
        : 'Invoice amount must be greater than zero.',
      { kind: input.kind, amountCents, remainingToInvoiceCents: summary.remainingToInvoiceCents },
    );
  }
  if (amountCents > summary.remainingToInvoiceCents) {
    throw new MoneyError(
      'INVOICE_EXCEEDS_CONTRACT',
      `Invoice ${amountCents} cents would take net invoiced past the contract total ` +
        `${input.contractTotalCents} cents; only ${summary.remainingToInvoiceCents} cents remains.`,
      {
        contractTotalCents: input.contractTotalCents,
        netInvoicedCents: summary.netCommittedInvoicedCents,
        remainingToInvoiceCents: summary.remainingToInvoiceCents,
        attemptedCents: amountCents,
      },
    );
  }

  const split = splitGstInclusive(amountCents, input.gstRateBps ?? GST_RATE_BPS);
  const netInvoicedAfterCents = summary.netCommittedInvoicedCents + amountCents;
  return {
    ...split,
    kind: input.kind,
    netInvoicedAfterCents,
    remainingToInvoiceAfterCents: input.contractTotalCents - netInvoicedAfterCents,
    completesContractTotal: netInvoicedAfterCents === input.contractTotalCents,
  };
}

export interface ProgressScheduleStage {
  kind: InvoiceKind;
  percentBps: BasisPoints;
  totalCents: Cents;
  exGstCents: Cents;
  gstCents: Cents;
}

/**
 * A percentage progress schedule (e.g. 10% deposit / 40% progress / 50% final)
 * whose stage totals sum to the contract total to the cent, with GST columns
 * that also sum exactly. Percentages must total 100%.
 */
export function planProgressSchedule(input: {
  contractTotalCents: Cents;
  stages: readonly { kind: InvoiceKind; percentBps: BasisPoints }[];
  gstRateBps?: BasisPoints;
}): ProgressScheduleStage[] {
  assertCents(input.contractTotalCents, 'contractTotalCents');
  if (input.stages.length === 0) {
    throw new MoneyError('INVALID_AMOUNT', 'A progress schedule needs at least one stage.', {});
  }
  if (input.stages.filter((s) => s.kind === 'DEPOSIT').length > 1) {
    throw new MoneyError(
      'DUPLICATE_DEPOSIT_INVOICE',
      'A progress schedule may contain at most one DEPOSIT stage.',
      {},
    );
  }
  const totals = allocateByPercentBps(
    input.contractTotalCents,
    input.stages.map((s) => s.percentBps),
  );
  const splits = allocateGstAcrossParts(totals, input.gstRateBps ?? GST_RATE_BPS);
  return input.stages.map((stage, index) => ({
    kind: stage.kind,
    percentBps: stage.percentBps,
    totalCents: splits[index].totalCents,
    exGstCents: splits[index].exGstCents,
    gstCents: splits[index].gstCents,
  }));
}

export interface PlanCreditInput extends ContractLedgerInput {
  amountCents: Cents;
  /** When set, the credit is also capped at that invoice's uncredited total. */
  invoiceId?: string | null;
  gstRateBps?: BasisPoints;
}

export interface PlannedCredit extends GstSplit {
  /** Net committed invoiced after this credit. */
  netInvoicedAfterCents: Cents;
  /** Further credit that could still be issued after this one. */
  remainingCreditableCents: Cents;
}

/**
 * Plan a credit note. Credits may never exceed what has been invoiced
 * (issued + draft) nor the contract total, so net invoiced can never go
 * negative. A credit against a specific invoice is additionally capped at
 * that invoice's total minus credits already applied to it.
 */
export function planCredit(input: PlanCreditInput): PlannedCredit {
  validateLedgerAmounts(input);
  const amountCents = assertCents(input.amountCents, 'amountCents', { allowZero: false });
  const totals = countedTotals(input);
  const grossInvoiced = totals.grossIssuedInvoicedCents + totals.grossDraftInvoicedCents;
  const creditCap = Math.min(grossInvoiced, input.contractTotalCents);
  const remainingCreditable = creditCap - totals.creditsCents;

  if (input.invoiceId != null) {
    const invoice = (input.invoices ?? []).find((i) => i.id === input.invoiceId);
    if (!invoice || isVoidInvoice(invoice)) {
      throw new MoneyError('UNKNOWN_INVOICE', `Cannot credit unknown/void invoice ${input.invoiceId}.`, {
        invoiceId: input.invoiceId,
      });
    }
    const alreadyCredited = sumCents(
      totals.credits.filter((a) => a.invoiceId === invoice.id).map((a) => a.amountCents),
      'alreadyCreditedCents',
    );
    if (amountCents > invoice.totalCents - alreadyCredited) {
      throw new MoneyError(
        'CREDIT_EXCEEDS_INVOICE',
        `Credit ${amountCents} cents exceeds the uncredited balance of invoice ${invoice.id} ` +
          `(${invoice.totalCents - alreadyCredited} cents).`,
        {
          invoiceId: invoice.id,
          invoiceTotalCents: invoice.totalCents,
          alreadyCreditedCents: alreadyCredited,
          attemptedCents: amountCents,
        },
      );
    }
  }
  if (amountCents > remainingCreditable) {
    throw new MoneyError(
      'CREDIT_EXCEEDS_INVOICED',
      `Credit ${amountCents} cents exceeds the creditable balance ${Math.max(0, remainingCreditable)} cents ` +
        `(invoiced ${grossInvoiced} cents, already credited ${totals.creditsCents} cents, ` +
        `contract ${input.contractTotalCents} cents).`,
      {
        contractTotalCents: input.contractTotalCents,
        grossInvoicedCents: grossInvoiced,
        creditsCents: totals.creditsCents,
        remainingCreditableCents: Math.max(0, remainingCreditable),
        attemptedCents: amountCents,
      },
    );
  }

  const split = splitGstInclusive(amountCents, input.gstRateBps ?? GST_RATE_BPS);
  return {
    ...split,
    netInvoicedAfterCents: grossInvoiced - totals.creditsCents - amountCents,
    remainingCreditableCents: remainingCreditable - amountCents,
  };
}

export interface PlanRefundInput extends ContractLedgerInput {
  amountCents: Cents;
}

export interface PlannedRefund {
  amountCents: Cents;
  netPaidAfterCents: Cents;
  /** Further refund that could still be paid after this one. */
  remainingRefundableCents: Cents;
}

/**
 * Plan a cash refund. Refunds may never exceed payments actually received
 * (counted payments only — pending/void/failed payments are not refundable).
 * A refund re-opens balance due; it does not reduce the invoiced amount.
 */
export function planRefund(input: PlanRefundInput): PlannedRefund {
  validateLedgerAmounts(input);
  const amountCents = assertCents(input.amountCents, 'amountCents', { allowZero: false });
  const totals = countedTotals(input);
  const remainingRefundable = totals.paymentsCents - totals.refundsCents;
  if (amountCents > remainingRefundable) {
    throw new MoneyError(
      'REFUND_EXCEEDS_PAYMENTS',
      `Refund ${amountCents} cents exceeds payments received net of prior refunds ` +
        `(${Math.max(0, remainingRefundable)} cents).`,
      {
        paymentsCents: totals.paymentsCents,
        refundsCents: totals.refundsCents,
        remainingRefundableCents: Math.max(0, remainingRefundable),
        attemptedCents: amountCents,
      },
    );
  }
  return {
    amountCents,
    netPaidAfterCents: remainingRefundable - amountCents,
    remainingRefundableCents: remainingRefundable - amountCents,
  };
}

// ---------------------------------------------------------------------------
// ISO dates (YYYY-MM-DD, timezone-free)
// ---------------------------------------------------------------------------

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIsoDate(value: string, field: string): number {
  const match = typeof value === 'string' ? ISO_DATE_RE.exec(value) : null;
  if (!match) {
    throw new MoneyError('INVALID_DATE', `${field} must be a YYYY-MM-DD date, got ${JSON.stringify(value)}.`, {
      field,
      value,
    });
  }
  const [, year, month, day] = match;
  const utcMs = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const roundTrip = new Date(utcMs).toISOString().slice(0, 10);
  if (roundTrip !== value) {
    throw new MoneyError('INVALID_DATE', `${field} is not a real calendar date: ${value}.`, {
      field,
      value,
    });
  }
  return utcMs;
}

const DAY_MS = 86_400_000;

/** Whole days from `fromDate` to `toDate` (negative when `toDate` is earlier). */
export function daysBetweenIsoDates(fromDate: string, toDate: string): number {
  return Math.round((parseIsoDate(toDate, 'toDate') - parseIsoDate(fromDate, 'fromDate')) / DAY_MS);
}

export function addDaysToIsoDate(date: string, days: number): string {
  if (!Number.isSafeInteger(days)) {
    throw new MoneyError('INVALID_DATE', `days must be an integer, got ${String(days)}.`, { days });
  }
  return new Date(parseIsoDate(date, 'date') + days * DAY_MS).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Allocating payments/credits to invoices
// ---------------------------------------------------------------------------

export interface LedgerRecordsInput {
  invoices?: readonly MoneyInvoice[];
  payments?: readonly MoneyPayment[];
  adjustments?: readonly MoneyAdjustment[];
}

export interface InvoiceAllocation {
  invoiceId: string;
  totalCents: Cents;
  creditCents: Cents;
  /** Total after credits: what this invoice actually asks the customer for. */
  effectiveTotalCents: Cents;
  paidCents: Cents;
  balanceCents: Cents;
}

export interface PaymentAllocationResult {
  /** One entry per issued (non-draft, non-void) invoice, in input order. */
  allocations: InvoiceAllocation[];
  /** Counted credits that could not be applied to any issued invoice. */
  unallocatedCreditCents: Cents;
  /** Net payments above everything owed on issued invoices (overpayment). */
  unallocatedPaymentCents: Cents;
}

function fifoOrder(invoices: MoneyInvoice[]): MoneyInvoice[] {
  return [...invoices].sort((a, b) => {
    const dueA = a.dueDate ?? '9999-12-31';
    const dueB = b.dueDate ?? '9999-12-31';
    if (dueA !== dueB) return dueA < dueB ? -1 : 1;
    const issuedA = a.issuedDate ?? '9999-12-31';
    const issuedB = b.issuedDate ?? '9999-12-31';
    if (issuedA !== issuedB) return issuedA < issuedB ? -1 : 1;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Deterministically allocate credits and payments to issued invoices.
 *
 * Order: explicit `invoiceId` allocations first; unallocated credits, then
 * unallocated payments, fill the oldest-due invoices first (FIFO). Explicit
 * payments above an invoice's effective total spill into the unallocated
 * pool. Refunds reduce their invoice's paid amount (unallocated refunds
 * reduce the leftover pool first, then the most recently due allocations).
 *
 * Strict by design: duplicate ids, references to unknown/draft/void
 * invoices, a credit larger than its invoice, and refunds above payments all
 * throw. Use `validateContractLedger` first if the data may be broken.
 */
export function allocatePaymentsAndCredits(input: LedgerRecordsInput): PaymentAllocationResult {
  const invoices = input.invoices ?? [];
  const payments = (input.payments ?? []).filter(isCountedPayment);
  const adjustments = (input.adjustments ?? []).filter(isCountedAdjustment);
  invoices.forEach((invoice, index) => assertCents(invoice.totalCents, `invoices[${index}].totalCents`));
  payments.forEach((payment, index) => assertCents(payment.amountCents, `payments[${index}].amountCents`));
  adjustments.forEach((adjustment, index) =>
    assertCents(adjustment.amountCents, `adjustments[${index}].amountCents`),
  );

  const seen = new Set<string>();
  for (const record of [...invoices, ...(input.payments ?? []), ...(input.adjustments ?? [])]) {
    if (seen.has(record.id)) {
      throw new MoneyError('DUPLICATE_RECORD_ID', `Duplicate record id ${record.id}.`, {
        recordId: record.id,
      });
    }
    seen.add(record.id);
  }

  const issued = invoices.filter(isIssuedInvoice);
  const issuedById = new Map(issued.map((i) => [i.id, i]));
  const requireIssued = (invoiceId: string, recordId: string): MoneyInvoice => {
    const invoice = issuedById.get(invoiceId);
    if (!invoice) {
      throw new MoneyError(
        'UNKNOWN_INVOICE',
        `Record ${recordId} references invoice ${invoiceId}, which is unknown, draft or void.`,
        { recordId, invoiceId },
      );
    }
    return invoice;
  };

  const ordered = fifoOrder(issued);
  const creditByInvoice = new Map<string, number>(issued.map((i) => [i.id, 0]));
  const paidByInvoice = new Map<string, number>(issued.map((i) => [i.id, 0]));

  // Credits: explicit first (capped by the invoice), then FIFO.
  let unallocatedCreditCents = 0;
  for (const credit of adjustments.filter((a) => a.kind === 'CREDIT')) {
    if (credit.invoiceId != null) {
      const invoice = requireIssued(credit.invoiceId, credit.id);
      const next = (creditByInvoice.get(invoice.id) ?? 0) + credit.amountCents;
      if (next > invoice.totalCents) {
        throw new MoneyError(
          'CREDIT_EXCEEDS_INVOICE',
          `Credits against invoice ${invoice.id} exceed its total ${invoice.totalCents} cents.`,
          { invoiceId: invoice.id, invoiceTotalCents: invoice.totalCents, attemptedCents: next },
        );
      }
      creditByInvoice.set(invoice.id, next);
    } else {
      unallocatedCreditCents += credit.amountCents;
    }
  }
  for (const invoice of ordered) {
    if (unallocatedCreditCents === 0) break;
    const room = invoice.totalCents - (creditByInvoice.get(invoice.id) ?? 0);
    const applied = Math.min(room, unallocatedCreditCents);
    creditByInvoice.set(invoice.id, (creditByInvoice.get(invoice.id) ?? 0) + applied);
    unallocatedCreditCents -= applied;
  }

  const effectiveTotal = (invoice: MoneyInvoice): number =>
    invoice.totalCents - (creditByInvoice.get(invoice.id) ?? 0);

  // Payments: explicit first (spill above effective total), then FIFO pool.
  let paymentPool = 0;
  for (const payment of payments) {
    if (payment.invoiceId != null) {
      const invoice = requireIssued(payment.invoiceId, payment.id);
      paidByInvoice.set(invoice.id, (paidByInvoice.get(invoice.id) ?? 0) + payment.amountCents);
    } else {
      paymentPool += payment.amountCents;
    }
  }
  for (const invoice of ordered) {
    const paid = paidByInvoice.get(invoice.id) ?? 0;
    if (paid > effectiveTotal(invoice)) {
      paymentPool += paid - effectiveTotal(invoice);
      paidByInvoice.set(invoice.id, effectiveTotal(invoice));
    }
  }
  for (const invoice of ordered) {
    if (paymentPool === 0) break;
    const room = effectiveTotal(invoice) - (paidByInvoice.get(invoice.id) ?? 0);
    const applied = Math.min(room, paymentPool);
    paidByInvoice.set(invoice.id, (paidByInvoice.get(invoice.id) ?? 0) + applied);
    paymentPool -= applied;
  }

  // Refunds: explicit first, then pool, then most-recently-due allocations.
  const totalPayments = sumCents(payments.map((p) => p.amountCents), 'paymentsCents');
  const refunds = adjustments.filter((a) => a.kind === 'REFUND');
  const totalRefunds = sumCents(refunds.map((a) => a.amountCents), 'refundsCents');
  if (totalRefunds > totalPayments) {
    throw new MoneyError(
      'REFUND_EXCEEDS_PAYMENTS',
      `Refunds ${totalRefunds} cents exceed payments ${totalPayments} cents.`,
      { paymentsCents: totalPayments, refundsCents: totalRefunds },
    );
  }
  let unallocatedRefundCents = 0;
  for (const refund of refunds) {
    if (refund.invoiceId != null) {
      const invoice = requireIssued(refund.invoiceId, refund.id);
      const paid = paidByInvoice.get(invoice.id) ?? 0;
      const applied = Math.min(paid, refund.amountCents);
      paidByInvoice.set(invoice.id, paid - applied);
      unallocatedRefundCents += refund.amountCents - applied;
    } else {
      unallocatedRefundCents += refund.amountCents;
    }
  }
  const fromPool = Math.min(paymentPool, unallocatedRefundCents);
  paymentPool -= fromPool;
  unallocatedRefundCents -= fromPool;
  for (const invoice of [...ordered].reverse()) {
    if (unallocatedRefundCents === 0) break;
    const paid = paidByInvoice.get(invoice.id) ?? 0;
    const applied = Math.min(paid, unallocatedRefundCents);
    paidByInvoice.set(invoice.id, paid - applied);
    unallocatedRefundCents -= applied;
  }

  return {
    allocations: issued.map((invoice) => {
      const creditCents = creditByInvoice.get(invoice.id) ?? 0;
      const paidCents = paidByInvoice.get(invoice.id) ?? 0;
      const effective = invoice.totalCents - creditCents;
      return {
        invoiceId: invoice.id,
        totalCents: invoice.totalCents,
        creditCents,
        effectiveTotalCents: effective,
        paidCents,
        balanceCents: Math.max(0, effective - paidCents),
      };
    }),
    unallocatedCreditCents,
    unallocatedPaymentCents: paymentPool,
  };
}

// ---------------------------------------------------------------------------
// Per-invoice status: paid / partial / overdue / reminder-ready
// ---------------------------------------------------------------------------

export type DerivedInvoiceStatus =
  | 'VOID'
  | 'DRAFT'
  | 'PAID'
  | 'OVERDUE'
  | 'PARTIALLY_PAID'
  | 'SENT';

export interface DeriveInvoiceStatusInput {
  invoice: MoneyInvoice;
  /** Allocated paid amount for this invoice (see allocatePaymentsAndCredits). */
  paidCents?: Cents;
  /** Allocated credit amount for this invoice. */
  creditCents?: Cents;
  /** "Today" as YYYY-MM-DD. Required — this module never reads the clock. */
  asOfDate: string;
  lastReminderDate?: string | null;
  /** Remind this many days before the due date. Default 3. */
  reminderLeadDays?: number;
  /** Minimum days between reminders. Default 7. */
  reminderIntervalDays?: number;
}

export interface DerivedInvoiceMoneyStatus {
  invoiceId: string;
  status: DerivedInvoiceStatus;
  totalCents: Cents;
  creditCents: Cents;
  effectiveTotalCents: Cents;
  paidCents: Cents;
  /** Still owed on this invoice (0 for void invoices). */
  balanceDueCents: Cents;
  /** Owed and actually demandable now (0 for draft/void/paid). */
  amountDueNowCents: Cents;
  overpaidCents: Cents;
  isPartiallyPaid: boolean;
  isOverdue: boolean;
  daysOverdue: number;
  /** Null when the invoice has no due date. Negative once overdue. */
  daysUntilDue: number | null;
  reminderReady: boolean;
  reminderReason: 'OVERDUE' | 'DUE_SOON' | null;
  /** Earliest date a reminder should go out; `asOfDate` when ready now. */
  nextReminderDate: string | null;
}

function assertNonNegativeDays(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MoneyError('INVALID_DATE', `${field} must be a non-negative integer, got ${String(value)}.`, {
      field,
      value,
    });
  }
  return value;
}

/**
 * Derive an invoice's money status as of a date. Due today is not overdue.
 * A reminder is ready when an issued invoice still has a balance, is overdue
 * or due within `reminderLeadDays`, and at least `reminderIntervalDays` have
 * passed since `lastReminderDate`. Draft/void/paid invoices and invoices
 * without a due date are never reminder-ready.
 */
export function deriveInvoiceMoneyStatus(
  input: DeriveInvoiceStatusInput,
): DerivedInvoiceMoneyStatus {
  const { invoice } = input;
  assertCents(invoice.totalCents, 'invoice.totalCents');
  const paidCents = assertCents(input.paidCents ?? 0, 'paidCents');
  const creditCents = assertCents(input.creditCents ?? 0, 'creditCents');
  if (creditCents > invoice.totalCents) {
    throw new MoneyError(
      'CREDIT_EXCEEDS_INVOICE',
      `Credit ${creditCents} cents exceeds invoice ${invoice.id} total ${invoice.totalCents} cents.`,
      { invoiceId: invoice.id, invoiceTotalCents: invoice.totalCents, creditCents },
    );
  }
  parseIsoDate(input.asOfDate, 'asOfDate');
  if (invoice.dueDate != null) parseIsoDate(invoice.dueDate, 'invoice.dueDate');
  if (input.lastReminderDate != null) parseIsoDate(input.lastReminderDate, 'lastReminderDate');
  const reminderLeadDays = assertNonNegativeDays(input.reminderLeadDays ?? 3, 'reminderLeadDays');
  const reminderIntervalDays = assertNonNegativeDays(
    input.reminderIntervalDays ?? 7,
    'reminderIntervalDays',
  );

  const effectiveTotalCents = invoice.totalCents - creditCents;
  const base = {
    invoiceId: invoice.id,
    totalCents: invoice.totalCents,
    creditCents,
    effectiveTotalCents,
    paidCents,
  };

  if (isVoidInvoice(invoice)) {
    return {
      ...base,
      status: 'VOID',
      balanceDueCents: 0,
      amountDueNowCents: 0,
      overpaidCents: 0,
      isPartiallyPaid: false,
      isOverdue: false,
      daysOverdue: 0,
      daysUntilDue: invoice.dueDate ? daysBetweenIsoDates(input.asOfDate, invoice.dueDate) : null,
      reminderReady: false,
      reminderReason: null,
      nextReminderDate: null,
    };
  }

  const balanceDueCents = Math.max(0, effectiveTotalCents - paidCents);
  const overpaidCents = Math.max(0, paidCents - effectiveTotalCents);
  const isPartiallyPaid = paidCents > 0 && balanceDueCents > 0;
  const daysUntilDue = invoice.dueDate
    ? daysBetweenIsoDates(input.asOfDate, invoice.dueDate)
    : null;

  if (isDraftInvoice(invoice)) {
    return {
      ...base,
      status: 'DRAFT',
      balanceDueCents,
      amountDueNowCents: 0,
      overpaidCents,
      isPartiallyPaid,
      isOverdue: false,
      daysOverdue: 0,
      daysUntilDue,
      reminderReady: false,
      reminderReason: null,
      nextReminderDate: null,
    };
  }

  const isOverdue = balanceDueCents > 0 && daysUntilDue !== null && daysUntilDue < 0;
  const status: DerivedInvoiceStatus =
    balanceDueCents === 0
      ? 'PAID'
      : isOverdue
        ? 'OVERDUE'
        : isPartiallyPaid
          ? 'PARTIALLY_PAID'
          : 'SENT';

  let reminderReady = false;
  let reminderReason: DerivedInvoiceMoneyStatus['reminderReason'] = null;
  let nextReminderDate: string | null = null;
  if (balanceDueCents > 0 && invoice.dueDate && daysUntilDue !== null) {
    let earliest = addDaysToIsoDate(invoice.dueDate, -reminderLeadDays);
    if (input.lastReminderDate) {
      const afterInterval = addDaysToIsoDate(input.lastReminderDate, reminderIntervalDays);
      if (afterInterval > earliest) earliest = afterInterval;
    }
    reminderReady = input.asOfDate >= earliest;
    if (reminderReady) {
      reminderReason = isOverdue ? 'OVERDUE' : 'DUE_SOON';
      nextReminderDate = input.asOfDate;
    } else {
      nextReminderDate = earliest;
    }
  }

  return {
    ...base,
    status,
    balanceDueCents,
    amountDueNowCents: balanceDueCents,
    overpaidCents,
    isPartiallyPaid,
    isOverdue,
    daysOverdue: isOverdue && daysUntilDue !== null ? -daysUntilDue : 0,
    daysUntilDue,
    reminderReady,
    reminderReason,
    nextReminderDate,
  };
}

export interface DeriveInvoiceStatusesInput extends LedgerRecordsInput {
  asOfDate: string;
  /** Last reminder date per invoice id, for reminder-interval gating. */
  lastReminderDates?: Readonly<Record<string, string | null | undefined>>;
  reminderLeadDays?: number;
  reminderIntervalDays?: number;
}

/**
 * Convenience for reminder jobs / invoice lists: allocate the ledger, then
 * derive every invoice's status (input order). Filter `reminderReady` for
 * the send list. Strict like {@link allocatePaymentsAndCredits}.
 */
export function deriveInvoiceStatuses(
  input: DeriveInvoiceStatusesInput,
): DerivedInvoiceMoneyStatus[] {
  const { allocations } = allocatePaymentsAndCredits(input);
  const byId = new Map(allocations.map((a) => [a.invoiceId, a]));
  return (input.invoices ?? []).map((invoice) => {
    const allocation = byId.get(invoice.id);
    return deriveInvoiceMoneyStatus({
      invoice,
      paidCents: allocation?.paidCents ?? 0,
      creditCents: allocation?.creditCents ?? 0,
      asOfDate: input.asOfDate,
      lastReminderDate: input.lastReminderDates?.[invoice.id] ?? null,
      reminderLeadDays: input.reminderLeadDays,
      reminderIntervalDays: input.reminderIntervalDays,
    });
  });
}

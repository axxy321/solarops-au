import { describe, expect, it } from 'vitest';
import {
  MoneyError,
  addCents,
  addDaysToIsoDate,
  addGst,
  allocateByPercentBps,
  allocateDeposit,
  allocateGstAcrossParts,
  allocatePaymentsAndCredits,
  audToCents,
  calculateDepositCents,
  calculateQuoteTotalCents,
  centsToAud,
  createDepositAllocation,
  daysBetweenIsoDates,
  deriveInvoiceMoneyStatus,
  deriveInvoiceStatuses,
  formatAudCents,
  percentOfCents,
  planCredit,
  planInvoice,
  planProgressSchedule,
  planRefund,
  releaseDepositAllocation,
  roundAudToCents,
  splitGstInclusive,
  subtractCents,
  sumCents,
  summarizeContractMoney,
  validateContractLedger,
  type MoneyInvoice,
} from '../src/shared/money.ts';

const inv = (partial: Partial<MoneyInvoice> & { id: string }): MoneyInvoice => ({
  kind: 'PROGRESS',
  totalCents: 100_000,
  status: 'SENT',
  dueDate: '2026-12-20',
  ...partial,
});

function expectMoneyError(fn: () => unknown, code: string): MoneyError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(MoneyError);
    expect((err as MoneyError).code).toBe(code);
    return err as MoneyError;
  }
  throw new Error(`Expected MoneyError ${code}, but nothing was thrown`);
}

describe('cents primitives', () => {
  it('sums, adds and subtracts integer cents exactly', () => {
    expect(sumCents([10, 20, 30])).toBe(60);
    expect(sumCents([])).toBe(0);
    expect(addCents(105, 250)).toBe(355);
    expect(subtractCents(100, 250)).toBe(-150);
  });

  it('rejects float, NaN, infinite and unsafe cents instead of rounding them', () => {
    for (const bad of [10.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expectMoneyError(() => sumCents([bad]), 'INVALID_CENTS');
    }
    expectMoneyError(() => addCents(1.1, 2), 'INVALID_CENTS');
  });

  it('detects overflow beyond the safe integer range', () => {
    expectMoneyError(() => addCents(Number.MAX_SAFE_INTEGER, 1), 'AMOUNT_OVERFLOW');
  });

  it('percentOfCents rounds half-up and validates basis points', () => {
    expect(percentOfCents(999_999, 1000)).toBe(100_000); // 10% of $9,999.99
    expect(percentOfCents(105, 5000)).toBe(53); // 52.5 -> 53
    expect(percentOfCents(-105, 5000)).toBe(-53); // mirrors for credit notes
    expect(percentOfCents(100_000, 0)).toBe(0);
    expect(percentOfCents(100_000, 10_000)).toBe(100_000);
    expectMoneyError(() => percentOfCents(100, 10_001), 'INVALID_PERCENT_BPS');
    expectMoneyError(() => percentOfCents(100, -1), 'INVALID_PERCENT_BPS');
    expectMoneyError(() => percentOfCents(100, 12.5), 'INVALID_PERCENT_BPS');
  });

  it('allocateByPercentBps parts always sum back to the total', () => {
    const parts = allocateByPercentBps(10_001, [3333, 3333, 3334]);
    expect(parts).toEqual([3333, 3334, 3334]);
    expect(sumCents(parts)).toBe(10_001);
    expect(allocateByPercentBps(100_000, [10_000])).toEqual([100_000]);
    expect(allocateByPercentBps(0, [5000, 5000])).toEqual([0, 0]);
    expectMoneyError(() => allocateByPercentBps(100, [5000, 4999]), 'INVALID_PERCENT_BPS');
    expectMoneyError(() => allocateByPercentBps(100, []), 'INVALID_PERCENT_BPS');
  });
});

describe('dollar boundary conversion', () => {
  it('audToCents parses exact decimals from strings and numbers', () => {
    expect(audToCents('1234.56')).toBe(123_456);
    expect(audToCents(1234.56)).toBe(123_456);
    expect(audToCents('0.1')).toBe(10);
    expect(audToCents('-5')).toBe(-500);
    expect(audToCents(' 7.5 ')).toBe(750);
    expect(audToCents(0)).toBe(0);
  });

  it('audToCents rejects >2dp and non-decimal input rather than silently rounding', () => {
    expectMoneyError(() => audToCents('1.005'), 'INVALID_AMOUNT');
    expectMoneyError(() => audToCents('$1,234.56'), 'INVALID_AMOUNT');
    expectMoneyError(() => audToCents('abc'), 'INVALID_AMOUNT');
    expectMoneyError(() => audToCents(Number.NaN), 'INVALID_AMOUNT');
  });

  it('roundAudToCents rounds half-up only when explicitly asked', () => {
    expect(roundAudToCents('1.005')).toBe(101);
    expect(roundAudToCents('1.004')).toBe(100);
    expect(roundAudToCents('-1.005')).toBe(-101);
    expect(roundAudToCents(2.675)).toBe(268);
  });

  it('centsToAud and formatAudCents are display-boundary conversions', () => {
    expect(centsToAud(123_456)).toBe(1234.56);
    expect(formatAudCents(123_456)).toContain('1,234.56');
    expect(formatAudCents(-500)).toContain('5.00');
    expect(formatAudCents(0)).toContain('0.00');
  });
});

describe('GST split', () => {
  it('splits a GST-inclusive total at 10% with ex + gst === total', () => {
    expect(splitGstInclusive(11_000)).toMatchObject({ exGstCents: 10_000, gstCents: 1_000 });
    expect(splitGstInclusive(100)).toMatchObject({ exGstCents: 91, gstCents: 9 });
    expect(splitGstInclusive(5)).toMatchObject({ exGstCents: 5, gstCents: 0 });
    expect(splitGstInclusive(6)).toMatchObject({ exGstCents: 5, gstCents: 1 });
    expect(splitGstInclusive(0)).toMatchObject({ exGstCents: 0, gstCents: 0 });
    for (const total of [1, 7, 99, 101, 12_345, 999_999]) {
      const split = splitGstInclusive(total);
      expect(split.exGstCents + split.gstCents).toBe(total);
    }
  });

  it('negative (credit note) splits mirror positive splits exactly', () => {
    expect(splitGstInclusive(-11_000)).toMatchObject({ exGstCents: -10_000, gstCents: -1_000 });
    expect(splitGstInclusive(-100)).toMatchObject({ exGstCents: -91, gstCents: -9 });
  });

  it('supports a zero GST rate and rejects invalid rates', () => {
    expect(splitGstInclusive(10_000, 0)).toMatchObject({ exGstCents: 10_000, gstCents: 0 });
    expectMoneyError(() => splitGstInclusive(100, -100), 'INVALID_PERCENT_BPS');
    expectMoneyError(() => splitGstInclusive(100.5), 'INVALID_CENTS');
  });

  it('addGst adds GST on top of an ex-GST amount', () => {
    expect(addGst(10_000)).toMatchObject({ totalCents: 11_000, gstCents: 1_000 });
    expect(addGst(9_999)).toMatchObject({ totalCents: 10_999, gstCents: 1_000 });
    // Round-trip: splitting the result returns the original ex-GST amount.
    expect(splitGstInclusive(addGst(12_345).totalCents).exGstCents).toBe(12_345);
  });

  it('allocateGstAcrossParts keeps column sums exact where independent splits drift', () => {
    // Independently, two 5c parts each split to ex 5 / gst 0 (total ex 10),
    // but the 10c whole splits to ex 9 / gst 1.
    const parts = allocateGstAcrossParts([5, 5]);
    expect(parts.map((p) => p.exGstCents)).toEqual([5, 4]);
    expect(parts.map((p) => p.gstCents)).toEqual([0, 1]);

    const thirds = allocateGstAcrossParts([3333, 3333, 3334]);
    expect(sumCents(thirds.map((p) => p.exGstCents))).toBe(splitGstInclusive(10_000).exGstCents);
    expect(sumCents(thirds.map((p) => p.gstCents))).toBe(splitGstInclusive(10_000).gstCents);
    expect(allocateGstAcrossParts([])).toEqual([]);
  });
});

describe('quote total', () => {
  it('totals line items minus discounts, GST-inclusive by default', () => {
    const quote = calculateQuoteTotalCents({
      lineItemsCents: [600_000, 200_000, 100_000],
      discountsCents: [150_000, 50_000],
    });
    expect(quote).toMatchObject({
      subtotalCents: 900_000,
      discountsRequestedCents: 200_000,
      discountsAppliedCents: 200_000,
      excessDiscountCents: 0,
      totalPayableCents: 700_000,
      exGstCents: 636_364,
      gstCents: 63_636,
    });
  });

  it('reports excess discount instead of silently flooring it away', () => {
    const quote = calculateQuoteTotalCents({
      lineItemsCents: [100_000],
      discountsCents: [80_000, 50_000],
    });
    expect(quote.totalPayableCents).toBe(0);
    expect(quote.discountsAppliedCents).toBe(100_000);
    expect(quote.excessDiscountCents).toBe(30_000);
    expect(quote.gstCents).toBe(0);
  });

  it('supports GST-exclusive pricing when asked', () => {
    const quote = calculateQuoteTotalCents({
      lineItemsCents: [100_000],
      gstInclusive: false,
    });
    expect(quote).toMatchObject({ exGstCents: 100_000, gstCents: 10_000, totalPayableCents: 110_000 });
  });

  it('rejects negative lines/discounts and float cents', () => {
    expectMoneyError(() => calculateQuoteTotalCents({ lineItemsCents: [-1] }), 'INVALID_CENTS');
    expectMoneyError(
      () => calculateQuoteTotalCents({ lineItemsCents: [100], discountsCents: [-1] }),
      'INVALID_CENTS',
    );
    expectMoneyError(() => calculateQuoteTotalCents({ lineItemsCents: [10.5] }), 'INVALID_CENTS');
    expect(calculateQuoteTotalCents({ lineItemsCents: [] }).totalPayableCents).toBe(0);
  });
});

describe('deposit calculation', () => {
  it('accepts a fixed deposit or a percentage, with GST split and remainder', () => {
    expect(calculateDepositCents({ contractTotalCents: 1_100_000, depositCents: 110_000 }))
      .toMatchObject({
        depositCents: 110_000,
        exGstCents: 100_000,
        gstCents: 10_000,
        remainingAfterDepositCents: 990_000,
      });
    expect(calculateDepositCents({ contractTotalCents: 999_999, depositPercentBps: 1000 }))
      .toMatchObject({ depositCents: 100_000, remainingAfterDepositCents: 899_999 });
    expect(calculateDepositCents({ contractTotalCents: 100_000, depositCents: 0 }).depositCents).toBe(0);
    expect(
      calculateDepositCents({ contractTotalCents: 100_000, depositPercentBps: 10_000 }).depositCents,
    ).toBe(100_000);
  });

  it('never silently caps a deposit above the contract total', () => {
    const err = expectMoneyError(
      () => calculateDepositCents({ contractTotalCents: 100_000, depositCents: 100_001 }),
      'DEPOSIT_EXCEEDS_CONTRACT',
    );
    expect(err.details).toMatchObject({ contractTotalCents: 100_000, depositCents: 100_001 });
  });

  it('requires exactly one of fixed amount / percentage', () => {
    expectMoneyError(() => calculateDepositCents({ contractTotalCents: 100 }), 'INVALID_AMOUNT');
    expectMoneyError(
      () => calculateDepositCents({ contractTotalCents: 100, depositCents: 10, depositPercentBps: 1000 }),
      'INVALID_AMOUNT',
    );
  });
});

describe('deposit allocation exactly once', () => {
  it('allocates the full deposit once and is pure (input state untouched)', () => {
    const initial = createDepositAllocation(1_100_000, 110_000);
    const allocated = allocateDeposit(initial, { allocationId: 'a1', invoiceId: 'inv-dep' });
    expect(allocated).toMatchObject({
      allocatedCents: 110_000,
      allocationId: 'a1',
      invoiceId: 'inv-dep',
    });
    expect(initial.allocatedCents).toBe(0);
    expect(initial.allocationId).toBeNull();
  });

  it('replaying the identical allocation is idempotent; a different one throws', () => {
    const allocated = allocateDeposit(createDepositAllocation(100_000, 10_000), {
      allocationId: 'a1',
      invoiceId: 'inv-1',
    });
    expect(allocateDeposit(allocated, { allocationId: 'a1', invoiceId: 'inv-1' })).toEqual(allocated);
    expectMoneyError(
      () => allocateDeposit(allocated, { allocationId: 'a2', invoiceId: 'inv-2' }),
      'DEPOSIT_ALREADY_ALLOCATED',
    );
    // Same id but a different invoice is not a replay.
    expectMoneyError(
      () => allocateDeposit(allocated, { allocationId: 'a1', invoiceId: 'inv-2' }),
      'DEPOSIT_ALREADY_ALLOCATED',
    );
  });

  it('rejects partial or over allocation of the deposit', () => {
    const state = createDepositAllocation(100_000, 10_000);
    expectMoneyError(
      () => allocateDeposit(state, { allocationId: 'a1', invoiceId: 'i1', amountCents: 9_999 }),
      'DEPOSIT_ALLOCATION_MISMATCH',
    );
    expectMoneyError(
      () => allocateDeposit(state, { allocationId: 'a1', invoiceId: 'i1', amountCents: 10_001 }),
      'DEPOSIT_ALLOCATION_MISMATCH',
    );
  });

  it('release allows re-allocation (void/reissue); wrong release id throws', () => {
    const allocated = allocateDeposit(createDepositAllocation(100_000, 10_000), {
      allocationId: 'a1',
      invoiceId: 'inv-1',
    });
    expectMoneyError(() => releaseDepositAllocation(allocated, 'nope'), 'DEPOSIT_ALLOCATION_MISMATCH');
    const released = releaseDepositAllocation(allocated, 'a1');
    expect(released).toMatchObject({ allocatedCents: 0, allocationId: null, invoiceId: null });
    expectMoneyError(() => releaseDepositAllocation(released, 'a1'), 'DEPOSIT_NOT_ALLOCATED');
    const reallocated = allocateDeposit(released, { allocationId: 'a2', invoiceId: 'inv-2' });
    expect(reallocated.invoiceId).toBe('inv-2');
  });

  it('a zero deposit still allocates exactly once; over-contract deposit cannot enter state', () => {
    const allocated = allocateDeposit(createDepositAllocation(100_000, 0), {
      allocationId: 'a1',
      invoiceId: 'inv-1',
    });
    expect(allocated.allocatedCents).toBe(0);
    expectMoneyError(
      () => allocateDeposit(allocated, { allocationId: 'a2', invoiceId: 'inv-2' }),
      'DEPOSIT_ALREADY_ALLOCATED',
    );
    expectMoneyError(() => createDepositAllocation(100, 101), 'DEPOSIT_EXCEEDS_CONTRACT');
  });
});

describe('contract money summary', () => {
  it('computes invoiced/credited/paid/balance across a partial lifecycle', () => {
    const summary = summarizeContractMoney({
      contractTotalCents: 1_100_000,
      depositCents: 110_000,
      invoices: [
        inv({ id: 'dep', kind: 'DEPOSIT', totalCents: 110_000 }),
        inv({ id: 'prog', totalCents: 440_000 }),
        inv({ id: 'final', kind: 'FINAL', totalCents: 550_000, status: 'DRAFT' }),
      ],
      payments: [
        { id: 'p1', amountCents: 110_000, invoiceId: 'dep' },
        { id: 'p2', amountCents: 200_000, invoiceId: 'prog' },
      ],
      adjustments: [
        { id: 'c1', kind: 'CREDIT', amountCents: 11_000, invoiceId: 'prog' },
        { id: 'r1', kind: 'REFUND', amountCents: 10_000 },
      ],
    });
    expect(summary).toMatchObject({
      depositAllocatedCents: 110_000,
      grossIssuedInvoicedCents: 550_000,
      grossDraftInvoicedCents: 550_000,
      creditsCents: 11_000,
      refundsCents: 10_000,
      paymentsCents: 310_000,
      netIssuedInvoicedCents: 539_000,
      netCommittedInvoicedCents: 1_089_000,
      netPaidCents: 300_000,
      remainingToInvoiceCents: 11_000,
      overInvoicedCents: 0,
      // Balance due counts issued invoices only, never the draft final.
      balanceDueCents: 239_000,
      creditBalanceCents: 0,
      remainingContractBalanceCents: 789_000,
      invoicedPercentBps: 9900,
      paidPercentBps: 2755,
      isFullyInvoiced: false,
      isFullyPaid: false,
      issues: [],
    });
  });

  it('excludes void invoices, pending/void payments and draft/void adjustments', () => {
    const summary = summarizeContractMoney({
      contractTotalCents: 100_000,
      invoices: [
        inv({ id: 'a', totalCents: 60_000 }),
        inv({ id: 'b', totalCents: 40_000, status: 'VOID' }),
        inv({ id: 'c', totalCents: 40_000, status: 'CANCELLED' }),
      ],
      payments: [
        { id: 'p1', amountCents: 60_000, status: 'CLEARED' },
        { id: 'p2', amountCents: 5_000, status: 'PENDING' },
        { id: 'p3', amountCents: 5_000, status: 'REVERSED' },
      ],
      adjustments: [
        { id: 'x1', kind: 'CREDIT', amountCents: 1_000, status: 'DRAFT' },
        { id: 'x2', kind: 'REFUND', amountCents: 1_000, status: 'VOID' },
      ],
    });
    expect(summary).toMatchObject({
      grossIssuedInvoicedCents: 60_000,
      paymentsCents: 60_000,
      creditsCents: 0,
      refundsCents: 0,
      balanceDueCents: 0,
      remainingToInvoiceCents: 40_000,
      issues: [],
    });
  });

  it('reports overpayment as a credit balance, never a negative balance due', () => {
    const summary = summarizeContractMoney({
      contractTotalCents: 100_000,
      invoices: [inv({ id: 'a', totalCents: 100_000 })],
      payments: [{ id: 'p1', amountCents: 150_000 }],
    });
    expect(summary.balanceDueCents).toBe(0);
    expect(summary.creditBalanceCents).toBe(50_000);
    expect(summary.isFullyInvoiced).toBe(true);
    expect(summary.isFullyPaid).toBe(true);
    expect(summary.remainingContractBalanceCents).toBe(0);
  });

  it('empty ledger: nothing invoiced, paid or due', () => {
    const summary = summarizeContractMoney({ contractTotalCents: 100_000 });
    expect(summary).toMatchObject({
      remainingToInvoiceCents: 100_000,
      balanceDueCents: 0,
      invoicedPercentBps: 0,
      paidPercentBps: 0,
      isFullyInvoiced: false,
      isFullyPaid: false,
      issues: [],
    });
  });

  it('fully credited contract counts as fully paid with nothing to collect', () => {
    const summary = summarizeContractMoney({
      contractTotalCents: 100_000,
      invoices: [inv({ id: 'a', totalCents: 100_000 })],
      adjustments: [{ id: 'c1', kind: 'CREDIT', amountCents: 100_000 }],
    });
    expect(summary.balanceDueCents).toBe(0);
    expect(summary.remainingContractBalanceCents).toBe(0);
    expect(summary.isFullyPaid).toBe(true);
  });

  it('rejects negative or float record amounts', () => {
    expectMoneyError(
      () => summarizeContractMoney({ contractTotalCents: 100, invoices: [inv({ id: 'a', totalCents: -1 })] }),
      'INVALID_CENTS',
    );
    expectMoneyError(
      () =>
        summarizeContractMoney({
          contractTotalCents: 100,
          payments: [{ id: 'p', amountCents: 1.5 }],
        }),
      'INVALID_CENTS',
    );
  });
});

describe('ledger validation issues (non-throwing)', () => {
  it('flags over-invoicing with the excess amount', () => {
    const issues = validateContractLedger({
      contractTotalCents: 100_000,
      invoices: [inv({ id: 'a', totalCents: 60_000 }), inv({ id: 'b', totalCents: 60_000 })],
    });
    expect(issues).toContainEqual(
      expect.objectContaining({ code: 'OVER_INVOICED', amountCents: 20_000 }),
    );
    const summary = summarizeContractMoney({
      contractTotalCents: 100_000,
      invoices: [inv({ id: 'a', totalCents: 120_000 })],
    });
    expect(summary.overInvoicedCents).toBe(20_000);
    expect(summary.remainingToInvoiceCents).toBe(0);
  });

  it('flags over-crediting, excess refunds, duplicate deposit and mismatch', () => {
    const issues = validateContractLedger({
      contractTotalCents: 100_000,
      depositCents: 10_000,
      invoices: [
        inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 10_000 }),
        inv({ id: 'd2', kind: 'DEPOSIT', totalCents: 10_000 }),
      ],
      payments: [{ id: 'p1', amountCents: 5_000 }],
      adjustments: [
        { id: 'c1', kind: 'CREDIT', amountCents: 30_000 },
        { id: 'r1', kind: 'REFUND', amountCents: 6_000 },
      ],
    });
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('OVER_CREDITED');
    expect(codes).toContain('REFUNDS_EXCEED_PAYMENTS');
    expect(codes).toContain('DUPLICATE_DEPOSIT_INVOICE');

    const mismatch = validateContractLedger({
      contractTotalCents: 100_000,
      depositCents: 10_000,
      invoices: [inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 9_000 })],
    });
    expect(mismatch.map((i) => i.code)).toContain('DEPOSIT_INVOICE_MISMATCH');
  });

  it('flags duplicate ids, unknown references and an over-contract deposit', () => {
    const issues = validateContractLedger({
      contractTotalCents: 100_000,
      depositCents: 100_001,
      invoices: [inv({ id: 'a' })],
      payments: [{ id: 'a', amountCents: 1, invoiceId: 'missing' }],
    });
    const codes = issues.map((i) => i.code);
    expect(codes).toContain('DUPLICATE_RECORD_ID');
    expect(codes).toContain('UNKNOWN_INVOICE_REFERENCE');
    expect(codes).toContain('DEPOSIT_EXCEEDS_CONTRACT');
  });

  it('a void deposit invoice does not count as a duplicate', () => {
    const issues = validateContractLedger({
      contractTotalCents: 100_000,
      depositCents: 10_000,
      invoices: [
        inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 10_000, status: 'VOID' }),
        inv({ id: 'd2', kind: 'DEPOSIT', totalCents: 10_000 }),
      ],
    });
    expect(issues).toEqual([]);
  });
});

describe('planInvoice', () => {
  const base = { contractTotalCents: 1_100_000, depositCents: 110_000 };

  it('plans a deposit invoice for exactly the agreed deposit', () => {
    const planned = planInvoice({ ...base, kind: 'DEPOSIT' });
    expect(planned).toMatchObject({
      kind: 'DEPOSIT',
      totalCents: 110_000,
      exGstCents: 100_000,
      gstCents: 10_000,
      netInvoicedAfterCents: 110_000,
      remainingToInvoiceAfterCents: 990_000,
      completesContractTotal: false,
    });
  });

  it('refuses a second deposit invoice and a mismatched deposit amount', () => {
    expectMoneyError(
      () =>
        planInvoice({
          ...base,
          kind: 'DEPOSIT',
          invoices: [inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 110_000 })],
        }),
      'DUPLICATE_DEPOSIT_INVOICE',
    );
    expectMoneyError(
      () => planInvoice({ ...base, kind: 'DEPOSIT', amountCents: 100_000 }),
      'DEPOSIT_ALLOCATION_MISMATCH',
    );
    // A void deposit invoice may be reissued.
    expect(
      planInvoice({
        ...base,
        kind: 'DEPOSIT',
        invoices: [inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 110_000, status: 'VOID' })],
      }).totalCents,
    ).toBe(110_000);
  });

  it('plans progress invoices by amount or percent of contract', () => {
    const invoices = [inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 110_000 })];
    expect(planInvoice({ ...base, kind: 'PROGRESS', amountCents: 440_000, invoices }))
      .toMatchObject({ totalCents: 440_000, remainingToInvoiceAfterCents: 550_000 });
    expect(planInvoice({ ...base, kind: 'PROGRESS', percentBps: 4000, invoices }).totalCents)
      .toBe(440_000);
    expectMoneyError(
      () => planInvoice({ ...base, kind: 'PROGRESS', amountCents: 1, percentBps: 1 }),
      'INVALID_AMOUNT',
    );
    expectMoneyError(() => planInvoice({ ...base, kind: 'PROGRESS' }), 'INVALID_AMOUNT');
    expectMoneyError(
      () => planInvoice({ ...base, kind: 'PROGRESS', amountCents: 0 }),
      'INVALID_AMOUNT',
    );
  });

  it('FINAL with no amount invoices exactly the remaining balance', () => {
    const planned = planInvoice({
      ...base,
      kind: 'FINAL',
      invoices: [
        inv({ id: 'd1', kind: 'DEPOSIT', totalCents: 110_000 }),
        inv({ id: 'p1', totalCents: 440_000 }),
      ],
    });
    expect(planned).toMatchObject({
      totalCents: 550_000,
      remainingToInvoiceAfterCents: 0,
      completesContractTotal: true,
    });
  });

  it('prevents invoicing beyond the contract total, drafts included', () => {
    const err = expectMoneyError(
      () =>
        planInvoice({
          ...base,
          kind: 'PROGRESS',
          amountCents: 50_001,
          invoices: [
            inv({ id: 'a', totalCents: 600_000 }),
            inv({ id: 'b', totalCents: 450_000, status: 'DRAFT' }),
          ],
        }),
      'INVOICE_EXCEEDS_CONTRACT',
    );
    expect(err.details).toMatchObject({ remainingToInvoiceCents: 50_000, attemptedCents: 50_001 });
    // Exactly the remainder is allowed.
    expect(
      planInvoice({
        ...base,
        kind: 'FINAL',
        amountCents: 50_000,
        invoices: [inv({ id: 'a', totalCents: 1_050_000 })],
      }).completesContractTotal,
    ).toBe(true);
    // Nothing left: FINAL is rejected, not planned as a $0 invoice.
    expectMoneyError(
      () =>
        planInvoice({
          ...base,
          kind: 'FINAL',
          invoices: [inv({ id: 'a', kind: 'FULL', totalCents: 1_100_000 })],
        }),
      'INVALID_AMOUNT',
    );
  });

  it('a credit frees cap room for a corrected re-issue (net basis)', () => {
    const ledger = {
      ...base,
      invoices: [inv({ id: 'a', kind: 'FULL', totalCents: 1_100_000 })],
      adjustments: [{ id: 'c1', kind: 'CREDIT' as const, amountCents: 10_000 }],
    };
    expect(planInvoice({ ...ledger, kind: 'PROGRESS', amountCents: 10_000 }).totalCents).toBe(10_000);
    expectMoneyError(
      () => planInvoice({ ...ledger, kind: 'PROGRESS', amountCents: 10_001 }),
      'INVOICE_EXCEEDS_CONTRACT',
    );
  });
});

describe('planProgressSchedule', () => {
  it('10/40/50 schedule sums to the contract and GST columns sum exactly', () => {
    const stages = planProgressSchedule({
      contractTotalCents: 999_999,
      stages: [
        { kind: 'DEPOSIT', percentBps: 1000 },
        { kind: 'PROGRESS', percentBps: 4000 },
        { kind: 'FINAL', percentBps: 5000 },
      ],
    });
    expect(stages.map((s) => s.totalCents)).toEqual([100_000, 400_000, 499_999]);
    expect(sumCents(stages.map((s) => s.totalCents))).toBe(999_999);
    expect(sumCents(stages.map((s) => s.exGstCents))).toBe(909_090);
    expect(sumCents(stages.map((s) => s.gstCents))).toBe(90_909);
    for (const stage of stages) {
      expect(stage.exGstCents + stage.gstCents).toBe(stage.totalCents);
    }
  });

  it('rejects schedules not totalling 100%, empty schedules and two deposits', () => {
    expectMoneyError(
      () =>
        planProgressSchedule({
          contractTotalCents: 100,
          stages: [{ kind: 'PROGRESS', percentBps: 5000 }],
        }),
      'INVALID_PERCENT_BPS',
    );
    expectMoneyError(
      () => planProgressSchedule({ contractTotalCents: 100, stages: [] }),
      'INVALID_AMOUNT',
    );
    expectMoneyError(
      () =>
        planProgressSchedule({
          contractTotalCents: 100,
          stages: [
            { kind: 'DEPOSIT', percentBps: 5000 },
            { kind: 'DEPOSIT', percentBps: 5000 },
          ],
        }),
      'DUPLICATE_DEPOSIT_INVOICE',
    );
  });
});

describe('planCredit / planRefund', () => {
  const ledger = {
    contractTotalCents: 1_100_000,
    invoices: [inv({ id: 'a', totalCents: 550_000 }), inv({ id: 'b', totalCents: 550_000, status: 'DRAFT' })],
    payments: [{ id: 'p1', amountCents: 300_000 }],
    adjustments: [{ id: 'c1', kind: 'CREDIT' as const, amountCents: 50_000, invoiceId: 'a' }],
  };

  it('plans a credit within invoiced and contract caps, with GST split', () => {
    const planned = planCredit({ ...ledger, amountCents: 11_000, invoiceId: 'a' });
    expect(planned).toMatchObject({
      totalCents: 11_000,
      exGstCents: 10_000,
      gstCents: 1_000,
      netInvoicedAfterCents: 1_039_000,
      remainingCreditableCents: 1_039_000,
    });
  });

  it('prevents crediting beyond the invoice, beyond invoiced, or beyond contract', () => {
    // Invoice a: 550k total, 50k already credited -> 500k max.
    expectMoneyError(
      () => planCredit({ ...ledger, amountCents: 500_001, invoiceId: 'a' }),
      'CREDIT_EXCEEDS_INVOICE',
    );
    // Globally: 1.1m invoiced, 50k credited -> 1.05m max.
    expectMoneyError(() => planCredit({ ...ledger, amountCents: 1_050_001 }), 'CREDIT_EXCEEDS_INVOICED');
    expect(planCredit({ ...ledger, amountCents: 1_050_000 }).remainingCreditableCents).toBe(0);
    // Nothing invoiced yet: no credit possible.
    expectMoneyError(
      () => planCredit({ contractTotalCents: 100_000, amountCents: 1 }),
      'CREDIT_EXCEEDS_INVOICED',
    );
    expectMoneyError(
      () => planCredit({ ...ledger, amountCents: 1, invoiceId: 'missing' }),
      'UNKNOWN_INVOICE',
    );
    expectMoneyError(() => planCredit({ ...ledger, amountCents: 0 }), 'INVALID_AMOUNT');
    expectMoneyError(() => planCredit({ ...ledger, amountCents: -5 }), 'INVALID_CENTS');
  });

  it('plans refunds only up to payments actually received', () => {
    expect(planRefund({ ...ledger, amountCents: 100_000 })).toMatchObject({
      amountCents: 100_000,
      netPaidAfterCents: 200_000,
      remainingRefundableCents: 200_000,
    });
    const withRefund = {
      ...ledger,
      adjustments: [...ledger.adjustments, { id: 'r1', kind: 'REFUND' as const, amountCents: 250_000 }],
    };
    expectMoneyError(() => planRefund({ ...withRefund, amountCents: 50_001 }), 'REFUND_EXCEEDS_PAYMENTS');
    expect(planRefund({ ...withRefund, amountCents: 50_000 }).remainingRefundableCents).toBe(0);
    // Pending payments are not refundable cash.
    expectMoneyError(
      () =>
        planRefund({
          contractTotalCents: 100_000,
          payments: [{ id: 'p', amountCents: 10_000, status: 'PENDING' }],
          amountCents: 1,
        }),
      'REFUND_EXCEEDS_PAYMENTS',
    );
  });
});

describe('allocatePaymentsAndCredits', () => {
  it('applies unallocated payments FIFO by due date, regardless of input order', () => {
    const result = allocatePaymentsAndCredits({
      invoices: [
        inv({ id: 'later', totalCents: 100_000, dueDate: '2027-01-20' }),
        inv({ id: 'earlier', totalCents: 100_000, dueDate: '2026-12-20' }),
      ],
      payments: [{ id: 'p1', amountCents: 150_000 }],
    });
    // Allocations come back in input order with FIFO amounts applied.
    expect(result.allocations).toEqual([
      expect.objectContaining({ invoiceId: 'later', paidCents: 50_000, balanceCents: 50_000 }),
      expect.objectContaining({ invoiceId: 'earlier', paidCents: 100_000, balanceCents: 0 }),
    ]);
    expect(result.unallocatedPaymentCents).toBe(0);
  });

  it('explicit payments spill above the effective total into the pool', () => {
    const result = allocatePaymentsAndCredits({
      invoices: [
        inv({ id: 'a', totalCents: 100_000, dueDate: '2026-12-20' }),
        inv({ id: 'b', totalCents: 100_000, dueDate: '2027-01-20' }),
      ],
      payments: [{ id: 'p1', amountCents: 130_000, invoiceId: 'a' }],
      adjustments: [{ id: 'c1', kind: 'CREDIT', amountCents: 10_000, invoiceId: 'a' }],
    });
    expect(result.allocations).toEqual([
      expect.objectContaining({
        invoiceId: 'a',
        creditCents: 10_000,
        effectiveTotalCents: 90_000,
        paidCents: 90_000,
        balanceCents: 0,
      }),
      expect.objectContaining({ invoiceId: 'b', paidCents: 40_000, balanceCents: 60_000 }),
    ]);
  });

  it('unallocated credits fill FIFO and leftover credit/payment is reported', () => {
    const result = allocatePaymentsAndCredits({
      invoices: [inv({ id: 'a', totalCents: 50_000 })],
      payments: [{ id: 'p1', amountCents: 80_000 }],
      adjustments: [{ id: 'c1', kind: 'CREDIT', amountCents: 60_000 }],
    });
    expect(result.allocations[0]).toMatchObject({
      creditCents: 50_000,
      effectiveTotalCents: 0,
      paidCents: 0,
      balanceCents: 0,
    });
    expect(result.unallocatedCreditCents).toBe(10_000);
    expect(result.unallocatedPaymentCents).toBe(80_000);
  });

  it('refunds reduce paid amounts: explicit first, then pool, then latest due', () => {
    const explicit = allocatePaymentsAndCredits({
      invoices: [inv({ id: 'a', totalCents: 100_000 })],
      payments: [{ id: 'p1', amountCents: 100_000, invoiceId: 'a' }],
      adjustments: [{ id: 'r1', kind: 'REFUND', amountCents: 30_000, invoiceId: 'a' }],
    });
    expect(explicit.allocations[0]).toMatchObject({ paidCents: 70_000, balanceCents: 30_000 });

    const unallocated = allocatePaymentsAndCredits({
      invoices: [
        inv({ id: 'early', totalCents: 100_000, dueDate: '2026-12-20' }),
        inv({ id: 'late', totalCents: 100_000, dueDate: '2027-01-20' }),
      ],
      payments: [{ id: 'p1', amountCents: 200_000 }],
      adjustments: [{ id: 'r1', kind: 'REFUND', amountCents: 40_000 }],
    });
    expect(unallocated.allocations).toEqual([
      expect.objectContaining({ invoiceId: 'early', paidCents: 100_000 }),
      expect.objectContaining({ invoiceId: 'late', paidCents: 60_000, balanceCents: 40_000 }),
    ]);
  });

  it('excludes draft/void invoices and is strict about broken references', () => {
    const result = allocatePaymentsAndCredits({
      invoices: [
        inv({ id: 'draft', status: 'DRAFT' }),
        inv({ id: 'void', status: 'VOID' }),
        inv({ id: 'live', totalCents: 10_000 }),
      ],
      payments: [{ id: 'p1', amountCents: 10_000 }],
    });
    expect(result.allocations.map((a) => a.invoiceId)).toEqual(['live']);

    expectMoneyError(
      () =>
        allocatePaymentsAndCredits({
          invoices: [inv({ id: 'a' })],
          payments: [{ id: 'p1', amountCents: 1, invoiceId: 'missing' }],
        }),
      'UNKNOWN_INVOICE',
    );
    expectMoneyError(
      () =>
        allocatePaymentsAndCredits({
          invoices: [inv({ id: 'a', status: 'DRAFT' })],
          payments: [{ id: 'p1', amountCents: 1, invoiceId: 'a' }],
        }),
      'UNKNOWN_INVOICE',
    );
    expectMoneyError(
      () =>
        allocatePaymentsAndCredits({
          invoices: [inv({ id: 'a' }), inv({ id: 'a' })],
        }),
      'DUPLICATE_RECORD_ID',
    );
    expectMoneyError(
      () =>
        allocatePaymentsAndCredits({
          invoices: [inv({ id: 'a', totalCents: 10_000 })],
          adjustments: [{ id: 'c1', kind: 'CREDIT', amountCents: 10_001, invoiceId: 'a' }],
        }),
      'CREDIT_EXCEEDS_INVOICE',
    );
    expectMoneyError(
      () =>
        allocatePaymentsAndCredits({
          invoices: [inv({ id: 'a' })],
          adjustments: [{ id: 'r1', kind: 'REFUND', amountCents: 1 }],
        }),
      'REFUND_EXCEEDS_PAYMENTS',
    );
  });
});

describe('ISO date helpers', () => {
  it('adds days and diffs dates across month/year boundaries', () => {
    expect(addDaysToIsoDate('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDaysToIsoDate('2026-12-20', -3)).toBe('2026-12-17');
    expect(daysBetweenIsoDates('2026-12-20', '2026-12-25')).toBe(5);
    expect(daysBetweenIsoDates('2026-12-25', '2026-12-20')).toBe(-5);
    expect(daysBetweenIsoDates('2026-12-20', '2026-12-20')).toBe(0);
  });

  it('rejects malformed and impossible dates', () => {
    expectMoneyError(() => addDaysToIsoDate('2026-02-30', 1), 'INVALID_DATE');
    expectMoneyError(() => daysBetweenIsoDates('20/12/2026', '2026-12-20'), 'INVALID_DATE');
    expectMoneyError(() => addDaysToIsoDate('2026-12-20', 1.5), 'INVALID_DATE');
  });
});

describe('deriveInvoiceMoneyStatus', () => {
  const invoice = inv({ id: 'a', totalCents: 100_000, dueDate: '2026-12-20' });

  it('paid in full (including via credit) is PAID and never reminder-ready', () => {
    const paid = deriveInvoiceMoneyStatus({
      invoice,
      paidCents: 100_000,
      asOfDate: '2026-12-25', // past due, but paid
    });
    expect(paid).toMatchObject({
      status: 'PAID',
      balanceDueCents: 0,
      amountDueNowCents: 0,
      isOverdue: false,
      reminderReady: false,
      nextReminderDate: null,
    });
    const credited = deriveInvoiceMoneyStatus({
      invoice,
      paidCents: 90_000,
      creditCents: 10_000,
      asOfDate: '2026-12-25',
    });
    expect(credited).toMatchObject({ status: 'PAID', effectiveTotalCents: 90_000 });
    const overpaid = deriveInvoiceMoneyStatus({ invoice, paidCents: 110_000, asOfDate: '2026-12-01' });
    expect(overpaid).toMatchObject({ status: 'PAID', overpaidCents: 10_000 });
  });

  it('partial payment before due date is PARTIALLY_PAID with a due-soon reminder window', () => {
    const early = deriveInvoiceMoneyStatus({
      invoice,
      paidCents: 40_000,
      asOfDate: '2026-12-10',
    });
    expect(early).toMatchObject({
      status: 'PARTIALLY_PAID',
      balanceDueCents: 60_000,
      amountDueNowCents: 60_000,
      isPartiallyPaid: true,
      isOverdue: false,
      daysUntilDue: 10,
      reminderReady: false,
      nextReminderDate: '2026-12-17', // due date minus default 3-day lead
    });
    const dueSoon = deriveInvoiceMoneyStatus({
      invoice,
      paidCents: 40_000,
      asOfDate: '2026-12-18',
    });
    expect(dueSoon).toMatchObject({
      status: 'PARTIALLY_PAID',
      reminderReady: true,
      reminderReason: 'DUE_SOON',
      nextReminderDate: '2026-12-18',
    });
  });

  it('due today is not overdue; the day after is, with days counted', () => {
    const dueToday = deriveInvoiceMoneyStatus({ invoice, asOfDate: '2026-12-20' });
    expect(dueToday).toMatchObject({
      status: 'SENT',
      isOverdue: false,
      daysOverdue: 0,
      daysUntilDue: 0,
      reminderReady: true,
      reminderReason: 'DUE_SOON',
    });
    const overdue = deriveInvoiceMoneyStatus({
      invoice,
      paidCents: 40_000,
      asOfDate: '2026-12-25',
    });
    expect(overdue).toMatchObject({
      status: 'OVERDUE',
      isPartiallyPaid: true,
      isOverdue: true,
      daysOverdue: 5,
      daysUntilDue: -5,
      balanceDueCents: 60_000,
      reminderReady: true,
      reminderReason: 'OVERDUE',
    });
  });

  it('reminder interval gates repeat reminders', () => {
    const gated = deriveInvoiceMoneyStatus({
      invoice,
      asOfDate: '2026-12-25',
      lastReminderDate: '2026-12-22',
      reminderIntervalDays: 7,
    });
    expect(gated).toMatchObject({
      status: 'OVERDUE',
      reminderReady: false,
      reminderReason: null,
      nextReminderDate: '2026-12-29',
    });
    const readyAgain = deriveInvoiceMoneyStatus({
      invoice,
      asOfDate: '2026-12-29',
      lastReminderDate: '2026-12-22',
      reminderIntervalDays: 7,
    });
    expect(readyAgain.reminderReady).toBe(true);
    expect(readyAgain.reminderReason).toBe('OVERDUE');
  });

  it('draft, void and no-due-date invoices are never reminder-ready', () => {
    const draft = deriveInvoiceMoneyStatus({
      invoice: inv({ id: 'd', status: 'DRAFT', dueDate: '2026-12-01' }),
      asOfDate: '2026-12-25',
    });
    expect(draft).toMatchObject({
      status: 'DRAFT',
      balanceDueCents: 100_000,
      amountDueNowCents: 0,
      isOverdue: false,
      reminderReady: false,
    });
    const voided = deriveInvoiceMoneyStatus({
      invoice: inv({ id: 'v', status: 'VOID', dueDate: '2026-12-01' }),
      asOfDate: '2026-12-25',
    });
    expect(voided).toMatchObject({ status: 'VOID', balanceDueCents: 0, reminderReady: false });
    const noDue = deriveInvoiceMoneyStatus({
      invoice: inv({ id: 'n', dueDate: null }),
      asOfDate: '2026-12-25',
    });
    expect(noDue).toMatchObject({
      status: 'SENT',
      daysUntilDue: null,
      reminderReady: false,
      nextReminderDate: null,
    });
  });

  it('validates dates, amounts and credit cap', () => {
    expectMoneyError(
      () => deriveInvoiceMoneyStatus({ invoice, asOfDate: '2026-02-30' }),
      'INVALID_DATE',
    );
    expectMoneyError(
      () => deriveInvoiceMoneyStatus({ invoice, paidCents: -1, asOfDate: '2026-12-01' }),
      'INVALID_CENTS',
    );
    expectMoneyError(
      () => deriveInvoiceMoneyStatus({ invoice, creditCents: 100_001, asOfDate: '2026-12-01' }),
      'CREDIT_EXCEEDS_INVOICE',
    );
    expectMoneyError(
      () => deriveInvoiceMoneyStatus({ invoice, asOfDate: '2026-12-01', reminderLeadDays: -1 }),
      'INVALID_DATE',
    );
  });
});

describe('end-to-end lifecycle (coordinator integration shape)', () => {
  it('quote -> deposit -> schedule -> invoices/payments/credit -> reminders -> settled', () => {
    const quote = calculateQuoteTotalCents({
      lineItemsCents: [800_000, 300_000, 200_000],
      discountsCents: [200_000],
    });
    expect(quote.totalPayableCents).toBe(1_100_000);

    const deposit = calculateDepositCents({
      contractTotalCents: quote.totalPayableCents,
      depositPercentBps: 1000,
    });
    const schedule = planProgressSchedule({
      contractTotalCents: quote.totalPayableCents,
      stages: [
        { kind: 'DEPOSIT', percentBps: 1000 },
        { kind: 'PROGRESS', percentBps: 4000 },
        { kind: 'FINAL', percentBps: 5000 },
      ],
    });
    expect(schedule[0].totalCents).toBe(deposit.depositCents);

    // Deposit allocated exactly once, then invoiced via the plan guard.
    const allocation = allocateDeposit(
      createDepositAllocation(quote.totalPayableCents, deposit.depositCents),
      { allocationId: 'alloc-1', invoiceId: 'inv-dep' },
    );
    expect(allocation.allocatedCents).toBe(110_000);

    const invoices: MoneyInvoice[] = [
      inv({ id: 'inv-dep', kind: 'DEPOSIT', totalCents: schedule[0].totalCents, dueDate: '2026-12-10' }),
      inv({ id: 'inv-prog', totalCents: schedule[1].totalCents, dueDate: '2026-12-20' }),
      inv({ id: 'inv-final', kind: 'FINAL', totalCents: schedule[2].totalCents, status: 'DRAFT', dueDate: '2027-01-20' }),
    ];
    const ledger = {
      contractTotalCents: quote.totalPayableCents,
      depositCents: deposit.depositCents,
      invoices,
      payments: [
        { id: 'pay-dep', amountCents: 110_000, invoiceId: 'inv-dep' },
        { id: 'pay-part', amountCents: 200_000 },
      ],
      adjustments: [{ id: 'cred-1', kind: 'CREDIT' as const, amountCents: 11_000, invoiceId: 'inv-prog' }],
    };

    const summary = summarizeContractMoney(ledger);
    expect(summary).toMatchObject({
      balanceDueCents: 229_000, // (110k + 440k - 11k credit) - 310k paid
      remainingToInvoiceCents: 11_000, // draft final reserves, credit frees 11k
      issues: [],
    });

    const statuses = deriveInvoiceStatuses({ ...ledger, asOfDate: '2026-12-25' });
    expect(statuses.map((s) => [s.invoiceId, s.status, s.reminderReady])).toEqual([
      ['inv-dep', 'PAID', false],
      ['inv-prog', 'OVERDUE', true],
      ['inv-final', 'DRAFT', false],
    ]);
    expect(statuses[1]).toMatchObject({ balanceDueCents: 229_000, daysOverdue: 5 });

    // Settling everything: issue the final, pay the rest, balance hits zero
    // and no invoice can be planned beyond the contract.
    const settled = {
      ...ledger,
      invoices: invoices.map((i) => ({ ...i, status: 'SENT' as const })),
      payments: [...ledger.payments, { id: 'pay-rest', amountCents: 779_000 }],
    };
    const settledSummary = summarizeContractMoney(settled);
    expect(settledSummary).toMatchObject({
      balanceDueCents: 0,
      creditBalanceCents: 0,
      remainingContractBalanceCents: 0,
      isFullyPaid: true,
      issues: [],
    });
    expectMoneyError(
      () => planInvoice({ ...settled, kind: 'PROGRESS', amountCents: 11_001 }),
      'INVOICE_EXCEEDS_CONTRACT',
    );
    // The 11k freed by the credit is exactly what remains invoicable.
    expect(planInvoice({ ...settled, kind: 'FINAL' }).totalCents).toBe(11_000);
  });
});

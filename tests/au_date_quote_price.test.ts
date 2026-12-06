import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auDateInputToIso,
  auDateTimeInputToIso,
  formatDateAU,
  isoToAuDateInput,
  isoToAuDateTimeInput,
  maskAuDateInput,
  maskAuDateTimeInput,
} from '../src/lib/formatDate.ts';
import { calculateQuote, getQuotePriceBlocker } from '../src/shared/compliance.ts';

/**
 * Retest fixes:
 * 1. Native type="date" renders MM/DD/YYYY in US-locale browsers, so all
 *    date fields are dd/mm/yyyy text inputs storing ISO internally, and
 *    Reference "Effective From" displays dd/mm/yyyy.
 * 2. Quote v1 was created at $0.00 — zero/negative totals are now blocked
 *    in the UI and on the server.
 */
describe('AU date input parsing (dd/mm/yyyy <-> ISO)', () => {
  it('parses dd/mm/yyyy as day-first, not US month-first', () => {
    expect(auDateInputToIso('06/01/2026')).toBe('2026-01-06');
    expect(auDateInputToIso('31/12/2026')).toBe('2026-12-31');
    expect(auDateInputToIso('1/2/2026')).toBe('2026-02-01');
  });

  it('rejects impossible and incomplete dates', () => {
    expect(auDateInputToIso('31/02/2026')).toBeNull();
    expect(auDateInputToIso('29/02/2026')).toBeNull(); // 2026 not a leap year
    expect(auDateInputToIso('29/02/2028')).toBe('2028-02-29');
    expect(auDateInputToIso('06/13/2026')).toBeNull(); // US-style month 13
    expect(auDateInputToIso('06/01')).toBeNull();
    expect(auDateInputToIso('')).toBeNull();
  });

  it('accepts pasted ISO and round-trips', () => {
    expect(auDateInputToIso('2026-01-06')).toBe('2026-01-06');
    expect(isoToAuDateInput('2026-01-01')).toBe('01/01/2026');
    expect(isoToAuDateInput('')).toBe('');
    expect(isoToAuDateInput(null)).toBe('');
    expect(isoToAuDateInput('not-a-date')).toBe('');
  });

  it('masks typed digits with slashes', () => {
    expect(maskAuDateInput('06012026')).toBe('06/01/2026');
    expect(maskAuDateInput('0601')).toBe('06/01');
    expect(maskAuDateInput('06')).toBe('06');
    expect(maskAuDateInput('2026-01-06')).toBe('06/01/2026');
  });

  it('handles dd/mm/yyyy hh:mm datetimes', () => {
    expect(auDateTimeInputToIso('06/01/2026 14:30')).toBe('2026-01-06T14:30');
    expect(auDateTimeInputToIso('06/01/2026 24:00')).toBeNull();
    expect(isoToAuDateTimeInput('2026-01-06T09:05')).toBe('06/01/2026 09:05');
    expect(maskAuDateTimeInput('060120261430')).toBe('06/01/2026 14:30');
  });

  it('Reference Effective From displays dd/mm/yyyy', () => {
    expect(formatDateAU('2026-01-01')).toBe('01/01/2026');
  });
});

describe('no native date inputs remain in the app', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });

  it('src has no type="date" or type="datetime-local" inputs', () => {
    const offenders = walk('src')
      .filter((f) => f.endsWith('.tsx') && !f.endsWith('AuDateInput.tsx'))
      .filter((f) => /type="(date|datetime-local)"/.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('Reference page formats effective dates with formatDateAU', () => {
    const src = readFileSync('src/pages/ReferenceAdminPage.tsx', 'utf8');
    expect(src).toContain('formatDateAU(z.effective_from)');
    expect(src).not.toContain('{z.effective_from}');
    expect(src).not.toContain('Effective {b.effective_from}');
  });
});

describe('getQuotePriceBlocker ($0 quote prevention)', () => {
  it('blocks a $0.00 system price (all costs zero)', () => {
    const calc = calculateQuote({
      systemKw: 6.6,
      batteryKwh: 0,
      panelCost: 0,
      inverterCost: 0,
      batteryCost: 0,
      labourCost: 0,
      otherCost: 0,
      stateSchemeValue: 0,
      stcPriceAud: null,
      postcode: '2000',
      state: 'NSW',
      installYear: 2026,
      zoneRows: [],
      deemingRows: [],
      batteryFactorRows: [],
    });
    expect(calc.totalPayable).toBe(0);
    expect(getQuotePriceBlocker(calc)).toMatch(/positive system price/);
  });

  it('blocks when discounts wipe out the total payable', () => {
    expect(getQuotePriceBlocker({ subtotal: 1000, totalPayable: 0 })).toMatch(/Total Payable is \$0\.00/);
    expect(getQuotePriceBlocker({ subtotal: 1000, totalPayable: -5 })).toMatch(/Total Payable/);
  });

  it('allows a positive price and total', () => {
    expect(getQuotePriceBlocker({ subtotal: 12000, totalPayable: 9500 })).toBeNull();
  });

  it('server quote route enforces the blocker', () => {
    const src = readFileSync('server/routes.ts', 'utf8');
    expect(src).toContain('getQuotePriceBlocker(calc)');
    expect(src).toMatch(/priceBlocker.*422|422.*priceBlocker/s);
  });
});

import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { generateQuotePdf } from '../server/pdf.ts';
import {
  calculateQuote,
  resolveQuotePricingDate,
} from '../src/shared/compliance.ts';
import { evaluatePreLodgementChecks } from '../src/shared/preLodgement.ts';
import type {
  Company,
  JobBundle,
  Quote,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceZoneRating,
} from '../src/shared/types.ts';
import { createQuoteSchema } from '../src/shared/validators.ts';

// Round 17: a quote may carry an optional expected install / certification
// date, and its STCs are then priced at the CER factor in force on that
// exact date instead of 1 June of the install year. The battery factor
// steps down on fixed dates (8.4 Jan–Apr 2026, 6.8 May–Dec 2026, 5.7 from
// 1 Jan 2027), so a February install priced at the June factor under-counts
// by 22 STCs on a 13.5 kWh battery — and the pre-lodgement re-check would
// then FAIL a correct quote. Also: a quote must not be saved when the CER
// reference data does not cover the priced date — the STC counts would
// silently be 0 for the missing piece.

const ZONE_ROWS: ReferenceZoneRating[] = [
  { id: 'z3', postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
];
const DEEMING_ROWS: ReferenceDeeming[] = [
  { id: 'd26', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: '2026-12-31', updated_by_name: 'CER', updated_at: '2026-01-01' },
  { id: 'd27', install_year: 2027, deeming_years: 4, effective_from: '2027-01-01', effective_to: '2027-12-31', updated_by_name: 'CER', updated_at: '2027-01-01' },
];
const TAPER = [
  { upToKwh: 14, multiplier: 1 },
  { upToKwh: 28, multiplier: 0.6 },
  { upToKwh: 50, multiplier: 0.15 },
];
const BATTERY_ROWS: ReferenceBatteryFactor[] = [
  { id: 'b26a', effective_from: '2026-01-01', effective_to: '2026-04-30', stc_per_kwh: 8.4, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1 }], notes: '', updated_by_name: 'CER', updated_at: '2026-01-01' },
  { id: 'b26b', effective_from: '2026-05-01', effective_to: '2026-12-31', stc_per_kwh: 6.8, max_kwh_tier_rules_json: TAPER, notes: '', updated_by_name: 'CER', updated_at: '2026-05-01' },
  { id: 'b27a', effective_from: '2027-01-01', effective_to: '2027-06-30', stc_per_kwh: 5.7, max_kwh_tier_rules_json: TAPER, notes: '', updated_by_name: 'CER', updated_at: '2027-01-01' },
];

function quoteCalc(asOfDate?: string, installYear = 2026) {
  return calculateQuote({
    systemKw: 6.6,
    batteryKwh: 13.5,
    panelCost: 3000,
    inverterCost: 2200,
    batteryCost: 8500,
    labourCost: 2500,
    otherCost: 300,
    stateSchemeValue: 0,
    stcPriceAud: 38,
    postcode: '2300',
    state: 'NSW',
    installYear,
    asOfDate,
    zoneRows: ZONE_ROWS,
    deemingRows: DEEMING_ROWS,
    batteryFactorRows: BATTERY_ROWS,
  });
}

describe('resolveQuotePricingDate', () => {
  it('falls back to 1 June of the install year with no expected date', () => {
    expect(resolveQuotePricingDate(2026, null)).toEqual({ installYear: 2026, asOfDate: '2026-06-01' });
    expect(resolveQuotePricingDate(2027, undefined)).toEqual({ installYear: 2027, asOfDate: '2027-06-01' });
    expect(resolveQuotePricingDate(2026, '')).toEqual({ installYear: 2026, asOfDate: '2026-06-01' });
  });

  it('uses the exact expected date, and the install year follows it', () => {
    expect(resolveQuotePricingDate(2026, '2026-02-15')).toEqual({ installYear: 2026, asOfDate: '2026-02-15' });
    // A January 2027 expected date on a 2026-year quote prices as 2027:
    // the date is the precise fact, the year field is only the fallback.
    expect(resolveQuotePricingDate(2026, '2027-01-10')).toEqual({ installYear: 2027, asOfDate: '2027-01-10' });
  });
});

describe('quote STCs priced as of the exact expected install date', () => {
  it('prices a February 2026 battery install at the 8.4 factor (113 STCs), not the June 6.8 factor (91)', () => {
    const feb = quoteCalc('2026-02-15');
    expect(feb.batteryStcCount).toBe(113);
    expect(feb.asOfDate).toBe('2026-02-15');
    expect(feb.batteryFormula).toContain('8.4');
    const june = quoteCalc(undefined, 2026);
    expect(june.asOfDate).toBe('2026-06-01');
    expect(june.batteryStcCount).toBe(91);
    expect(june.batteryFormula).toContain('6.8');
  });

  it('prices a January 2027 install at the 5.7 factor (76 STCs) with 2027 deeming', () => {
    // The install year follows the date (resolveQuotePricingDate does this
    // in the server and the form); passing 2026 with a 2027 date would
    // keep 2026 deeming, which is why the year is derived, not trusted.
    const jan = quoteCalc('2027-01-01', 2027);
    expect(jan.batteryStcCount).toBe(76);
    expect(jan.stcCount).toBe(36); // 6.6 kW x 1.382 x 4 deeming years
  });

  it('keeps solar STCs identical for February and June 2026 (same deeming year)', () => {
    expect(quoteCalc('2026-02-15').stcCount).toBe(45);
    expect(quoteCalc(undefined, 2026).stcCount).toBe(45);
  });
});

describe('calculateQuote missingReference guard', () => {
  const base = {
    systemKw: 6.6,
    batteryKwh: 13.5,
    panelCost: 3000,
    inverterCost: 2200,
    batteryCost: 8500,
    labourCost: 2500,
    otherCost: 300,
    stateSchemeValue: 0,
    stcPriceAud: 38,
    postcode: '2300',
    state: 'NSW',
    installYear: 2026,
    zoneRows: ZONE_ROWS,
    deemingRows: DEEMING_ROWS,
    batteryFactorRows: BATTERY_ROWS,
  };

  it('is empty when every reference row is present', () => {
    expect(calculateQuote(base).missingReference).toEqual([]);
  });

  it('names the missing zone rating and deeming years', () => {
    expect(calculateQuote({ ...base, zoneRows: [] }).missingReference).toEqual(['CER zone rating']);
    expect(calculateQuote({ ...base, deemingRows: [] }).missingReference).toEqual(['CER deeming years']);
  });

  it('names the missing battery factor only when a battery is priced', () => {
    expect(calculateQuote({ ...base, batteryFactorRows: [] }).missingReference).toEqual([
      'battery STC factor',
    ]);
    expect(
      calculateQuote({ ...base, batteryKwh: 0, batteryFactorRows: [] }).missingReference,
    ).toEqual([]);
  });

  it('flags a year the reference data does not cover (e.g. 2031, past the seeded schedule)', () => {
    const out = calculateQuote({ ...base, installYear: 2031, asOfDate: '2031-06-01' });
    expect(out.missingReference).toContain('CER deeming years');
    expect(out.missingReference).toContain('battery STC factor');
    expect(out.stcCount).toBe(0);
    expect(out.batteryStcCount).toBe(0);
  });
});

describe('createQuoteSchema expected_install_date', () => {
  const base = {
    panel_cost: 3000,
    inverter_cost: 2200,
    battery_cost: 8500,
    labour_cost: 2500,
    other_cost: 300,
    state_scheme_value: 0,
    install_year: 2026,
    valid_until: '2026-12-31',
  };

  it('accepts a valid expected install date', () => {
    const parsed = createQuoteSchema.safeParse({ ...base, expected_install_date: '2026-02-15' });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.expected_install_date).toBe('2026-02-15');
  });

  it('accepts a quote with no expected install date (year fallback)', () => {
    expect(createQuoteSchema.safeParse(base).success).toBe(true);
    expect(createQuoteSchema.safeParse({ ...base, expected_install_date: null }).success).toBe(true);
  });

  it('rejects a non-ISO date and dates outside 2026–2035', () => {
    expect(createQuoteSchema.safeParse({ ...base, expected_install_date: '15/02/2026' }).success).toBe(false);
    expect(createQuoteSchema.safeParse({ ...base, expected_install_date: '2036-01-15' }).success).toBe(false);
    expect(createQuoteSchema.safeParse({ ...base, expected_install_date: '2025-12-31' }).success).toBe(false);
  });
});

describe('pre-lodgement re-check agrees with an exactly-dated quote', () => {
  // The quote was priced with expected install date 2026-02-15 (113
  // battery STCs at the 8.4 factor). The re-check recomputes from the
  // recorded install date: it must PASS when the install happened on that
  // date and FAIL when it slipped to December (91 STCs at 6.8).
  function bundleFor(installDate: string) {
    return {
      job: { job_number: 'SO-1001', site_address: '42 Pacific Hwy', suburb: 'Newcastle', state: 'NSW', postcode: '2300' },
      survey: { meter_number: '12345678901' },
      design: { system_kw: 6.6, panel_qty: 15, inverter_qty: 1, battery_qty: 1, battery_kwh: 13.5, designer_accreditation_no: 'SAA123' },
      quotes: [{ status: 'ACCEPTED', stc_count: 45, battery_stc_count: 113 }],
      contract: null,
      dnsp: null,
      install: {
        install_date: installDate,
        installer_accreditation_no: 'SAA123',
        commissioning_checklist_json: null,
        installer_signature_name: '',
        installer_signed_at: null,
      },
      equipment: [],
      photos: [],
    };
  }

  it('passes the battery formula check when the install date matches the priced date', () => {
    const result = evaluatePreLodgementChecks({
      bundle: bundleFor('2026-02-15'),
      baseValidation: [],
      zoneRows: ZONE_ROWS,
      deemingRows: DEEMING_ROWS,
      batteryFactorRows: BATTERY_ROWS,
      crossJobSerials: [],
      today: '2026-12-08',
    });
    const check = result.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(check?.status).toBe('PASS');
    expect(check?.detail).toContain('113');
  });

  it('fails the battery formula check when the install slipped to December (91, not 113)', () => {
    const result = evaluatePreLodgementChecks({
      bundle: bundleFor('2026-12-31'),
      baseValidation: [],
      zoneRows: ZONE_ROWS,
      deemingRows: DEEMING_ROWS,
      batteryFactorRows: BATTERY_ROWS,
      crossJobSerials: [],
      today: '2027-01-05',
    });
    const check = result.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(check?.status).toBe('FAIL');
    expect(check?.detail).toContain('91');
  });
});

// pdf-lib writes visible text as hex strings inside Flate-compressed
// content streams, so a plain byte search finds nothing. Inflate the
// streams and decode the <hex> Tj strings to recover the visible text
// (same approach as tests/round14_stc_pack.test.ts).
function extractPdfText(buf: Uint8Array): string {
  const raw = Buffer.from(buf).toString('latin1');
  const parts: string[] = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRe.exec(raw)) !== null) {
    let data: Buffer;
    try {
      data = inflateSync(Buffer.from(m[1], 'latin1'));
    } catch {
      continue;
    }
    const s = data.toString('latin1');
    const hexRe = /<([0-9A-Fa-f]+)>\s*Tj/g;
    let h: RegExpExecArray | null;
    while ((h = hexRe.exec(s)) !== null) {
      parts.push(Buffer.from(h[1], 'hex').toString('latin1'));
    }
  }
  return parts.join(' ');
}

const TEST_COMPANY: Company = {
  id: 'c1',
  name: 'Southern Cross Solar Pty Ltd',
  abn: '51824753556',
  phone: '02 4900 1122',
  email: 'ops@southerncrosssolar.test',
  address: '10 Industrial Dr',
  suburb: 'Mayfield',
  state: 'NSW',
  postcode: '2304',
  saa_cec_details: 'SAA Accredited',
  netcc_number: 'NETCC-9981',
  netcc_status: 'APPROVED',
  stc_price_aud: 38,
  paddle_customer_id: null,
  paddle_subscription_id: null,
  subscription_plan: 'TEAM',
  subscription_status: 'ACTIVE',
  xero_connected: false,
  xero_tenant_id: null,
  logo_url: null,
  next_job_seq: 1002,
  next_invoice_seq: 1002,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

function quotePdfFixtures(expectedInstallDate: string | null, asOfDate?: string): { bundle: JobBundle; quote: Quote } {
  const bundle = {
    job: {
      id: 'j1', company_id: 'c1', customer_id: 'cust-1', job_number: 'SO-1001',
      status: 'EVIDENCE_REVIEW', source: 'Direct', site_address: '42 Pacific Hwy',
      suburb: 'Newcastle', state: 'NSW', postcode: '2300', dnsps_name: 'Ausgrid',
      phase_type: 'SINGLE', existing_system_kw: 0, notes: '',
      assigned_installer_id: null, assigned_designer_id: null,
      scheduled_date: null, archived_at: null,
      created_at: '2026-11-01T00:00:00Z', created_by: 'user-1',
    },
    customer: null,
    design: null,
  } as unknown as JobBundle;
  const quote: Quote = {
    id: 'q1',
    company_id: 'c1',
    job_id: 'j1',
    version: 1,
    system_kw: 6.6,
    panel_cost: 3000,
    inverter_cost: 2200,
    battery_cost: 8500,
    labour_cost: 2500,
    other_cost: 300,
    subtotal: 16500,
    stc_count: 45,
    stc_price_used: 38,
    stc_value: 1710,
    battery_stc_count: 113,
    battery_stc_value: 4294,
    state_scheme_value: 0,
    total_discount: 6004,
    total_payable: 10496,
    calculation_breakdown_json: {
      zone: 3,
      zoneRating: 1.382,
      deemingYears: 5,
      installYear: 2026,
      expectedInstallDate,
      asOfDate,
      solarFormula: '6.6 kW x 1.382 x 5 = 45 STCs',
      batteryFormula: '13.5 kWh x 8.4 = 113 Battery STCs',
      stcPricePending: false,
    },
    valid_until: '2026-12-31',
    status: 'ACCEPTED',
    pdf_url: '',
    sent_at: '2026-11-26T00:00:00Z',
    accepted_at: '2026-11-28T00:00:00Z',
    created_at: '2026-11-26T00:00:00Z',
  };
  return { bundle, quote };
}

describe('quote PDF records the priced-as-of date', () => {
  it('shows the expected install date and the exact as-of date', async () => {
    const { bundle, quote } = quotePdfFixtures('2026-02-15', '2026-02-15');
    const text = extractPdfText(await generateQuotePdf(TEST_COMPANY, bundle, quote));
    expect(text).toContain('Expected Install Date');
    expect(text).toContain('2026-02-15');
    expect(text).toContain('STCs Priced As Of');
  });

  it('says so honestly for quotes created before the field existed', async () => {
    const { bundle, quote } = quotePdfFixtures(null, undefined);
    const text = extractPdfText(await generateQuotePdf(TEST_COMPANY, bundle, quote));
    expect(text).toContain('Not specified');
    expect(text).toContain('1 June 2026');
  });
});

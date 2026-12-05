import { describe, expect, it } from 'vitest';
import {
  addBusinessDays,
  calculateQuote,
  calculateSolarStcs,
  evaluateDnspExportLimit,
  evaluateStcEvidencePack,
  hasPermission,
  isDuplicateSerial,
  validateJobStageTransition,
} from '../src/shared/compliance.ts';
import type {
  JobBundle,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceDnsp,
  ReferenceZoneRating,
} from '../src/shared/types.ts';

const ZONE_FIXTURES: ReferenceZoneRating[] = [
  { id: 'z1', postcode_prefix_or_state: 'NT', zone: 1, rating: 1.622, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
  { id: 'z3', postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
  { id: 'z4', postcode_prefix_or_state: '3', zone: 4, rating: 1.185, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
];

const DEEMING_FIXTURES: ReferenceDeeming[] = [
  { id: 'd26', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: '2026-12-31', updated_by_name: 'CER', updated_at: '2026-01-01' },
  { id: 'd27', install_year: 2027, deeming_years: 4, effective_from: '2027-01-01', effective_to: '2027-12-31', updated_by_name: 'CER', updated_at: '2026-01-01' },
];

const BATTERY_FIXTURES: ReferenceBatteryFactor[] = [
  {
    id: 'b26',
    effective_from: '2026-01-01',
    effective_to: null,
    stc_per_kwh: 8.4,
    max_kwh_tier_rules_json: [
      { upToKwh: 14, multiplier: 1.0 },
      { upToKwh: 28, multiplier: 0.6 },
    ],
    notes: 'Test battery factor',
    updated_by_name: 'CER',
    updated_at: '2026-01-01',
  },
];

const AUSGRID_REF: ReferenceDnsp = {
  id: 'dnsp-1',
  dnsps_name: 'Ausgrid',
  state: 'NSW',
  standard_export_limit_single_kw: 5,
  standard_export_limit_three_kw: 15,
  portal_url: 'https://www.ausgrid.com.au',
  required_docs_json: ['SLD'],
  typical_days_min: 10,
  typical_days_max: 20,
  effective_from: '2026-01-01',
  effective_to: null,
  updated_by_name: 'Seed',
  updated_at: '2026-01-01',
};

function createBaseBundle(status: JobBundle['job']['status'] = 'LEAD'): JobBundle {
  return {
    job: {
      id: 'job-1',
      company_id: 'comp-1',
      customer_id: 'cust-1',
      job_number: 'SO-1001',
      status,
      source: 'Direct',
      site_address: '42 Pacific Hwy',
      suburb: 'Newcastle',
      state: 'NSW',
      postcode: '2300',
      dnsps_name: 'Ausgrid',
      phase_type: 'SINGLE',
      existing_system_kw: 0,
      notes: '',
      assigned_installer_id: null,
      assigned_designer_id: null,
      scheduled_date: null,
      archived_at: null,
      created_at: '2026-03-01T00:00:00Z',
      created_by: 'user-1',
    },
    customer: null,
    survey: null,
    design: null,
    quotes: [],
    contract: null,
    dnsp: null,
    install: null,
    equipment: [],
    photos: [],
    stcClaim: null,
    stateSchemes: [],
    handover: null,
    invoices: [],
    services: [],
    complaints: [],
    auditLogs: [],
  };
}

describe('CER STC Calculation Engine (Section 6 Module 4)', () => {
  it('calculates 6.6 kW, Zone 3, 2026 = 45 STCs', () => {
    const res = calculateSolarStcs(6.6, 1.382, 5);
    expect(res.stcCount).toBe(45);
    expect(res.formula).toBe('6.6 kW x 1.382 x 5 = 45 STCs');
  });

  it('calculates 6.6 kW, Zone 4, 2026 = 39 STCs', () => {
    const res = calculateSolarStcs(6.6, 1.185, 5);
    expect(res.stcCount).toBe(39);
  });

  it('calculates 10 kW, Zone 3, 2027 = 55 STCs', () => {
    const res = calculateSolarStcs(10, 1.382, 4);
    expect(res.stcCount).toBe(55);
  });
});

describe('Quote Total Calculation', () => {
  it('computes subtotal, STC discount, battery STC discount, state scheme, and total payable', () => {
    const out = calculateQuote({
      systemKw: 6.6,
      batteryKwh: 10,
      panelCost: 3000,
      inverterCost: 2200,
      batteryCost: 8500,
      labourCost: 2500,
      otherCost: 300,
      stateSchemeValue: 1200,
      stcPriceAud: 39.5,
      postcode: '2300',
      state: 'NSW',
      installYear: 2026,
      zoneRows: ZONE_FIXTURES,
      deemingRows: DEEMING_FIXTURES,
      batteryFactorRows: BATTERY_FIXTURES,
    });

    expect(out.subtotal).toBe(16500);
    expect(out.stcCount).toBe(45);
    expect(out.stcValue).toBe(1777.5);
    expect(out.batteryStcCount).toBe(84);
    expect(out.batteryStcValue).toBe(3318);
    expect(out.totalDiscount).toBe(6295.5);
    expect(out.totalPayable).toBe(10204.5);
    expect(out.stcPricePending).toBe(false);
  });

  it('marks stcPricePending when admin has not set a real trader STC price', () => {
    const out = calculateQuote({
      systemKw: 6.6,
      batteryKwh: 0,
      panelCost: 3000,
      inverterCost: 2000,
      batteryCost: 0,
      labourCost: 2000,
      otherCost: 0,
      stateSchemeValue: 0,
      stcPriceAud: null,
      postcode: '3000',
      state: 'VIC',
      installYear: 2026,
      zoneRows: ZONE_FIXTURES,
      deemingRows: DEEMING_FIXTURES,
      batteryFactorRows: BATTERY_FIXTURES,
    });

    expect(out.stcCount).toBe(39);
    expect(out.stcPricePending).toBe(true);
    expect(out.stcValue).toBe(0);
    expect(out.totalPayable).toBe(7000);
  });
});

describe('DNSP Export Limit Warning Logic', () => {
  it('warns when single-phase export exceeds standard 5 kW limit', () => {
    const res = evaluateDnspExportLimit(8, 'SINGLE', AUSGRID_REF);
    expect(res.requiresAssessment).toBe(true);
    expect(res.standardLimitKw).toBe(5);
    expect(res.warning).toBe('Requires assessment, typical 40 to 65 business days');
  });

  it('allows three-phase export within 15 kW without warning', () => {
    const res = evaluateDnspExportLimit(10, 'THREE', AUSGRID_REF);
    expect(res.requiresAssessment).toBe(false);
    expect(res.warning).toBeNull();
  });
});

describe('Job Compliance State Machine Blocking Logic', () => {
  it('blocks skipping stages directly from LEAD to STC_READY', () => {
    const bundle = createBaseBundle('LEAD');
    const check = validateJobStageTransition('STC_READY', bundle);
    expect(check.allowed).toBe(false);
    expect(check.reasons.some((r) => r.includes('Cannot skip stages'))).toBe(true);
  });

  it('blocks moving from SURVEY to QUOTE when survey is incomplete', () => {
    const bundle = createBaseBundle('SURVEY');
    const check = validateJobStageTransition('QUOTE', bundle);
    expect(check.allowed).toBe(false);
    expect(check.reasons[0]).toContain('Site Survey must be completed');
  });

  it('blocks moving from EVIDENCE_REVIEW to STC_READY when photos or serials are missing', () => {
    const bundle = createBaseBundle('EVIDENCE_REVIEW');
    const validation = evaluateStcEvidencePack(bundle);
    expect(validation.some((v) => v.status === 'FAIL')).toBe(true);
    const check = validateJobStageTransition('STC_READY', bundle);
    expect(check.allowed).toBe(false);
  });

  it('blocks moving from HANDOVER_DONE to INVOICED without generated handover pack', () => {
    const bundle = createBaseBundle('HANDOVER_DONE');
    const check = validateJobStageTransition('INVOICED', bundle);
    expect(check.allowed).toBe(false);
    expect(check.reasons[0]).toContain('Handover Pack');
  });
});

describe('Serial Duplicate Check, NETCC SLA & RBAC', () => {
  it('detects duplicate serial numbers case-insensitively with whitespace trimmed', () => {
    expect(isDuplicateSerial(['SN-ABC-001', 'SN-ABC-002'], '  sn-abc-001 ')).toBe(true);
    expect(isDuplicateSerial(['SN-ABC-001'], 'SN-ABC-999')).toBe(false);
  });

  it('adds 15 business days skipping weekends for NETCC complaints', () => {
    const monday = new Date('2026-03-02T00:00:00Z');
    const due = addBusinessDays(monday, 15);
    expect(due.toISOString().slice(0, 10)).toBe('2026-03-23');
  });

  it('enforces Section 4 role permissions accurately', () => {
    expect(hasPermission('SALES', 'stc:approve')).toBe(false);
    expect(hasPermission('SALES', 'jobs:delete')).toBe(false);
    expect(hasPermission('DESIGNER', 'jobs:status_to_install')).toBe(false);
    expect(hasPermission('INSTALLER', 'quotes:edit')).toBe(false);
    expect(hasPermission('OFFICE', 'design:edit')).toBe(false);
    expect(hasPermission('OWNER', 'company:delete')).toBe(true);
  });
});

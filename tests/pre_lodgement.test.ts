import { describe, expect, it } from 'vitest';
import { jan2027DeadlineAtRisk } from '../src/shared/batteryStc.ts';
import { evaluateStcEvidencePack } from '../src/shared/compliance.ts';
import { computeRebateAlerts } from '../src/shared/growth.ts';
import {
  evaluatePreLodgementChecks,
  findCrossJobSerialReuse,
} from '../src/shared/preLodgement.ts';
import type {
  JobBundle,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceZoneRating,
} from '../src/shared/types.ts';

const TODAY = '2026-12-08';

const ZONE_ROWS: ReferenceZoneRating[] = [
  { id: 'z3', postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
];
const DEEMING_ROWS: ReferenceDeeming[] = [
  { id: 'd26', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: '2026-12-31', updated_by_name: 'CER', updated_at: '2026-01-01' },
];
const BATTERY_ROWS: ReferenceBatteryFactor[] = [
  { id: 'b26', effective_from: '2026-05-01', effective_to: '2026-12-31', stc_per_kwh: 6.8, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: '', updated_by_name: 'CER', updated_at: '2026-05-01' },
  { id: 'b27', effective_from: '2027-01-01', effective_to: '2027-06-30', stc_per_kwh: 5.7, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: '', updated_by_name: 'CER', updated_at: '2027-01-01' },
];

const PHOTO_CATEGORIES = [
  'INSTALLER_SETUP',
  'INSTALLER_MID',
  'INSTALLER_COMMISSIONING',
  'COMPLETION',
  'SERIAL_LABEL',
  'LABELLING_METER_BOX',
  'LABELLING_SWITCHBOARD',
  'LABELLING_BATTERY',
] as const;

function photo(category: (typeof PHOTO_CATEGORIES)[number], overrides: Record<string, unknown> = {}) {
  return {
    id: `photo-${category}`,
    company_id: 'comp-1',
    job_id: 'job-1',
    category,
    storage_path: `evidence/${category}.jpg`,
    gps_lat: -32.9,
    gps_lng: 151.7,
    taken_at: '2026-12-06T10:00:00.000Z',
    uploaded_by: 'user-1',
    has_gps: true,
    has_timestamp: true,
    created_at: '2026-12-06T10:00:00.000Z',
    ...overrides,
  };
}

/** A complete job: every one of the 26 checks should PASS. */
function completeBundle(): JobBundle {
  const equipment = [
    ...Array.from({ length: 15 }, (_, i) => ({
      id: `eq-panel-${i + 1}`,
      company_id: 'comp-1',
      job_id: 'job-1',
      type: 'PANEL' as const,
      brand: 'PanelCo',
      model: 'PC-440',
      serial_number: `PANEL-${String(i + 1).padStart(3, '0')}`,
      quantity: 1,
      photo_url: '',
      scanned_at: '2026-12-06T10:00:00.000Z',
      scanned_by: 'user-1',
    })),
    {
      id: 'eq-inv-1', company_id: 'comp-1', job_id: 'job-1', type: 'INVERTER' as const,
      brand: 'InvCo', model: 'INV-5K', serial_number: 'INV-001', quantity: 1, photo_url: '',
      scanned_at: '2026-12-06T10:00:00.000Z', scanned_by: 'user-1',
    },
    {
      id: 'eq-bat-1', company_id: 'comp-1', job_id: 'job-1', type: 'BATTERY' as const,
      brand: 'BatCo', model: 'BAT-13.5', serial_number: 'BAT-001', quantity: 1, photo_url: '',
      scanned_at: '2026-12-06T10:00:00.000Z', scanned_by: 'user-1',
    },
  ];
  return {
    job: {
      id: 'job-1', company_id: 'comp-1', customer_id: 'cust-1', job_number: 'SO-1001',
      status: 'EVIDENCE_REVIEW', source: 'Direct', site_address: '42 Pacific Hwy',
      suburb: 'Newcastle', state: 'NSW', postcode: '2300', dnsps_name: 'Ausgrid',
      phase_type: 'SINGLE', existing_system_kw: 0, notes: '',
      assigned_installer_id: 'acc-1', assigned_designer_id: 'acc-1',
      scheduled_date: '2026-12-06', archived_at: null,
      created_at: '2026-11-01T00:00:00Z', created_by: 'user-1',
    },
    customer: null,
    survey: {
      id: 'survey-1', company_id: 'comp-1', job_id: 'job-1', roof_type: 'Tile',
      roof_pitch: 22, roof_azimuth: 'N', shading_notes: '', switchboard_photo_url: '',
      meter_number: '12345678901', phase_type: 'SINGLE', surveyor_id: 'user-1',
      survey_date: '2026-11-20', photos_json: [], is_complete: true,
      created_at: '2026-11-20T00:00:00Z', updated_at: '2026-11-20T00:00:00Z',
    },
    design: {
      id: 'design-1', company_id: 'comp-1', job_id: 'job-1', system_kw: 6.6,
      panel_model: 'PC-440', panel_qty: 15, panel_kw_each: 0.44,
      inverter_model: 'INV-5K', inverter_kw: 5, inverter_qty: 1,
      battery_model: 'BAT-13.5', battery_kwh: 13.5, battery_qty: 1,
      string_config: '', export_limit_kw: 5, single_line_diagram_url: '',
      designer_id: 'acc-1', designer_accreditation_no: 'SAA123',
      design_date: '2026-11-25', created_at: '2026-11-25T00:00:00Z', updated_at: '2026-11-25T00:00:00Z',
    },
    quotes: [{
      id: 'quote-1', company_id: 'comp-1', job_id: 'job-1', version: 1,
      system_kw: 6.6, panel_cost: 3000, inverter_cost: 2200, battery_cost: 8500,
      labour_cost: 2500, other_cost: 300, subtotal: 16500, stc_count: 45,
      stc_price_used: 38, stc_value: 1710, battery_stc_count: 91, battery_stc_value: 3458,
      state_scheme_value: 0, total_discount: 5168, total_payable: 11332,
      calculation_breakdown_json: {
        zone: 3, zoneRating: 1.382, deemingYears: 5, installYear: 2026,
        solarFormula: '6.6 kW x 1.382 x 5 = 45 STCs',
        batteryFormula: '13.5 kWh x 6.8 x 1 = 91 Battery STCs', stcPricePending: false,
      },
      valid_until: '2026-12-31', status: 'ACCEPTED', pdf_url: '',
      sent_at: '2026-11-26T00:00:00Z', accepted_at: '2026-11-28T00:00:00Z',
      created_at: '2026-11-26T00:00:00Z',
    }],
    contract: {
      id: 'contract-1', company_id: 'comp-1', job_id: 'job-1', quote_id: 'quote-1',
      contract_pdf_url: '', signed_at: '2026-11-28T00:00:00Z', signer_name: 'Test Customer',
      signer_email: 'test@example.com', consent_checked: true, deposit_amount: 1000,
      deposit_paid: true, deposit_paid_at: '2026-11-28T00:00:00Z',
      deposit_waived: false, deposit_waived_reason: '', terms_version: '1',
      created_at: '2026-11-28T00:00:00Z',
    },
    dnsp: {
      id: 'dnsp-1', company_id: 'comp-1', job_id: 'job-1', dnsps_name: 'Ausgrid',
      application_ref: 'AG-1', submitted_at: '2026-11-29T00:00:00Z', status: 'APPROVED',
      not_required_reason: '', export_limit_requested_kw: 5, export_limit_approved_kw: 5,
      approval_pdf_url: '', required_docs_checked_json: {}, notes: '',
      created_at: '2026-11-29T00:00:00Z', updated_at: '2026-11-29T00:00:00Z',
    },
    install: {
      id: 'install-1', company_id: 'comp-1', job_id: 'job-1', install_date: '2026-12-06',
      installer_id: 'acc-1', installer_accreditation_no: 'SAA123', designer_id: 'acc-1',
      commissioning_notes: '', install_photos_required_checklist_json: {},
      commissioning_checklist_json: { isolators: true, labels: true, earthing: true, testing: true, monitoring: true },
      stc_documents_json: {
        designer_installer_statement: true, retailer_statement: true,
        electrical_safety_certificate: true, wa_notice_of_completion: false,
        assignment_form_or_owner_rights: true,
      },
      installer_signature_name: 'Installer One', installer_signature_data: 'sig',
      installer_signed_at: '2026-12-06T12:00:00.000Z', is_complete: true,
      created_at: '2026-12-06T00:00:00Z', updated_at: '2026-12-06T00:00:00Z',
    },
    equipment,
    photos: PHOTO_CATEGORIES.map((category) => photo(category)),
    stcClaim: null,
    stateSchemes: [],
    handover: null,
    invoices: [],
    services: [],
    complaints: [],
    auditLogs: [],
    installerAccreditation: {
      id: 'acc-1', company_id: 'comp-1', user_id: 'user-1', full_name: 'Installer One',
      saa_accreditation_no: 'SAA123', accreditation_type: 'INSTALL',
      expiry_date: '2028-06-30', licence_number: '', is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    designerAccreditation: null,
  };
}

function evaluate(bundle: JobBundle, overrides: Record<string, unknown> = {}) {
  return evaluatePreLodgementChecks({
    bundle,
    baseValidation: evaluateStcEvidencePack(bundle),
    zoneRows: ZONE_ROWS,
    deemingRows: DEEMING_ROWS,
    batteryFactorRows: BATTERY_ROWS,
    crossJobSerials: [],
    today: TODAY,
    ...overrides,
  });
}

describe('pre-lodgement 26-check panel', () => {
  it('has exactly 26 checks and all pass on a complete job', () => {
    const result = evaluate(completeBundle());
    expect(result.total).toBe(26);
    expect(result.checks).toHaveLength(26);
    expect(result.failed).toBe(0);
    expect(result.notChecked).toBe(0);
    expect(result.warnings).toBe(0);
    expect(result.passed).toBe(26);
    expect(result.readyToLodge).toBe(true);
  });

  it('never fakes a pass: missing install date is NOT_CHECKED, missing NMI is FAIL', () => {
    const bundle = completeBundle();
    bundle.install = { ...bundle.install!, install_date: null };
    bundle.survey = { ...bundle.survey!, meter_number: '' };
    const result = evaluate(bundle);
    const byKey = new Map(result.checks.map((c) => [c.key, c]));
    expect(byKey.get('install_date_recorded')?.status).toBe('NOT_CHECKED');
    expect(byKey.get('install_date_not_future')?.status).toBe('NOT_CHECKED');
    expect(byKey.get('within_12_month_window')?.status).toBe('NOT_CHECKED');
    expect(byKey.get('accreditation_current_on_install_date')?.status).toBe('NOT_CHECKED');
    expect(byKey.get('nmi_present')?.status).toBe('FAIL');
    expect(result.readyToLodge).toBe(false);
  });

  it('fails a future install date and an install older than 12 months, labelled verify-in-REC-Registry', () => {
    const future = completeBundle();
    future.install = { ...future.install!, install_date: '2026-12-20' };
    const futureResult = evaluate(future);
    expect(futureResult.checks.find((c) => c.key === 'install_date_not_future')?.status).toBe('FAIL');

    const old = completeBundle();
    old.install = { ...old.install!, install_date: '2025-11-01' };
    const oldResult = evaluate(old);
    const windowCheck = oldResult.checks.find((c) => c.key === 'within_12_month_window');
    expect(windowCheck?.status).toBe('FAIL');
    expect(windowCheck?.detail).toMatch(/REC Registry/);
    expect(windowCheck?.detail).toMatch(/12-month/);
  });

  it('fails accreditation that expired before the install date', () => {
    const bundle = completeBundle();
    bundle.installerAccreditation = { ...bundle.installerAccreditation!, expiry_date: '2026-12-01' };
    const result = evaluate(bundle);
    expect(result.checks.find((c) => c.key === 'accreditation_current_on_install_date')?.status).toBe('FAIL');
  });

  it('fails duplicate serials within the job', () => {
    const bundle = completeBundle();
    bundle.equipment = [
      ...bundle.equipment,
      { ...bundle.equipment[0], id: 'eq-dup' },
    ];
    const result = evaluate(bundle);
    const check = result.checks.find((c) => c.key === 'serials_unique_within_job');
    expect(check?.status).toBe('FAIL');
    expect(check?.detail).toMatch(/PANEL-001/);
    expect(result.readyToLodge).toBe(false);
  });

  it('warns (never blocks) when a serial is also on another job in the same company', () => {
    const bundle = completeBundle();
    const result = evaluate(bundle, {
      crossJobSerials: [{ serial_number: 'bat-001', job_id: 'job-2', job_number: 'SO-1002' }],
    });
    const check = result.checks.find((c) => c.key === 'serials_not_reused_on_other_job');
    expect(check?.status).toBe('WARN');
    expect(check?.detail).toMatch(/SO-1002/);
    expect(check?.blocksLodgement).toBe(false);
    expect(result.warnings).toBe(1);
    expect(result.readyToLodge).toBe(true);
  });

  it('reports NOT_CHECKED (not a fake PASS) when other-job serials were not loaded', () => {
    const result = evaluate(completeBundle(), { crossJobSerials: null });
    expect(result.checks.find((c) => c.key === 'serials_not_reused_on_other_job')?.status).toBe('NOT_CHECKED');
  });

  it('findCrossJobSerialReuse matches case-insensitively and dedupes per job', () => {
    const reuse = findCrossJobSerialReuse(['BAT-001', 'PANEL-002'], [
      { serial_number: 'bat-001', job_id: 'job-2', job_number: 'SO-1002' },
      { serial_number: 'BAT-001', job_id: 'job-2', job_number: 'SO-1002' },
      { serial_number: 'PANEL-999', job_id: 'job-3', job_number: 'SO-1003' },
    ]);
    expect(reuse).toHaveLength(1);
    expect(reuse[0].job_number).toBe('SO-1002');
  });

  it('fails photos missing a geotag or timestamp, per category', () => {
    const bundle = completeBundle();
    bundle.photos = PHOTO_CATEGORIES.map((category) =>
      category === 'COMPLETION'
        ? photo(category, { has_gps: false, gps_lat: null, gps_lng: null, has_timestamp: false, taken_at: null })
        : photo(category),
    );
    const result = evaluate(bundle);
    expect(result.checks.find((c) => c.key === 'photos_geotagged')?.status).toBe('FAIL');
    expect(result.checks.find((c) => c.key === 'photos_timestamped')?.status).toBe('FAIL');
    expect(result.checks.find((c) => c.key === 'photos_geotagged')?.detail).toMatch(/COMPLETION/);
  });

  it('fails when the recorded STC count does not match the formula', () => {
    const solar = completeBundle();
    solar.quotes = [{ ...solar.quotes[0], stc_count: 44 }];
    const solarResult = evaluate(solar);
    const solarCheck = solarResult.checks.find((c) => c.key === 'solar_stc_count_matches_formula');
    expect(solarCheck?.status).toBe('FAIL');
    expect(solarCheck?.detail).toMatch(/45/);

    const battery = completeBundle();
    battery.quotes = [{ ...battery.quotes[0], battery_stc_count: 76 }];
    const batteryResult = evaluate(battery);
    const batteryCheck = batteryResult.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(batteryCheck?.status).toBe('FAIL');
    expect(batteryCheck?.detail).toMatch(/91/);
  });

  it('reports NOT_CHECKED for STC formula checks when reference data is missing', () => {
    const result = evaluate(completeBundle(), { zoneRows: [], deemingRows: [], batteryFactorRows: [] });
    expect(result.checks.find((c) => c.key === 'solar_stc_count_matches_formula')?.status).toBe('NOT_CHECKED');
    expect(result.checks.find((c) => c.key === 'battery_stc_count_matches_formula')?.status).toBe('NOT_CHECKED');
  });

  it('splits the CER documents into separate statement checks', () => {
    const bundle = completeBundle();
    bundle.install = {
      ...bundle.install!,
      stc_documents_json: {
        designer_installer_statement: false,
        retailer_statement: true,
        electrical_safety_certificate: true,
        wa_notice_of_completion: false,
        assignment_form_or_owner_rights: true,
      },
    };
    const result = evaluate(bundle);
    expect(result.checks.find((c) => c.key === 'designer_installer_statement')?.status).toBe('FAIL');
    expect(result.checks.find((c) => c.key === 'retailer_statement')?.status).toBe('PASS');
  });

  it('passes battery-labelling and battery-formula checks as not-applicable with no battery', () => {
    const bundle = completeBundle();
    bundle.design = { ...bundle.design!, battery_kwh: 0, battery_qty: 0 };
    bundle.equipment = bundle.equipment.filter((eq) => eq.type !== 'BATTERY');
    bundle.photos = bundle.photos.filter((p) => !String(p.category).startsWith('LABELLING'));
    const result = evaluate(bundle);
    expect(result.checks.find((c) => c.key === 'battery_labelling_photos')?.status).toBe('PASS');
    expect(result.checks.find((c) => c.key === 'battery_stc_count_matches_formula')?.status).toBe('PASS');
    expect(result.total).toBe(26);
  });
});

describe('Jan 2027 deadline banner math', () => {
  it('13.5 kWh with no install date: 91 → 76, 15 STCs at risk', () => {
    const risk = jan2027DeadlineAtRisk(13.5, null);
    expect(risk).not.toBeNull();
    expect(risk?.currentStcs).toBe(91);
    expect(risk?.nextStcs).toBe(76);
    expect(risk?.stcsAtRisk).toBe(15);
    expect(risk?.currentFactor).toBe(6.8);
    expect(risk?.nextFactor).toBe(5.7);
    expect(risk?.installDateStatus).toBe('blank');
    expect(risk?.message).toMatch(/Confirm the install date in writing/);
    expect(risk?.message).toMatch(/not changed automatically/);
  });

  it('13.5 kWh with a December 2026 install date: same 91 → 76', () => {
    const risk = jan2027DeadlineAtRisk(13.5, '2026-12-15');
    expect(risk?.currentStcs).toBe(91);
    expect(risk?.nextStcs).toBe(76);
    expect(risk?.stcsAtRisk).toBe(15);
    expect(risk?.installDateStatus).toBe('december-2026');
  });

  it('no risk for an install dated before December 2026 or in 2027, or with no battery', () => {
    expect(jan2027DeadlineAtRisk(13.5, '2026-11-20')).toBeNull();
    expect(jan2027DeadlineAtRisk(13.5, '2027-01-05')).toBeNull();
    expect(jan2027DeadlineAtRisk(0, null)).toBeNull();
    expect(jan2027DeadlineAtRisk(13.5, undefined)).not.toBeNull();
  });

  it('10 kWh in December 2026: 68 → 57, 11 STCs at risk', () => {
    const risk = jan2027DeadlineAtRisk(10, '2026-12-31');
    expect(risk?.currentStcs).toBe(68);
    expect(risk?.nextStcs).toBe(57);
    expect(risk?.stcsAtRisk).toBe(11);
  });
});

describe('rebate alerts carry the install date for the Jan 2027 banner', () => {
  it('includes installDate from installDatesByJobId', () => {
    const alerts = computeRebateAlerts({
      jobs: [{ id: 'job-1', status: 'SCHEDULED', customer_id: 'cust-1', job_number: 'SO-1001', suburb: 'Newcastle', state: 'NSW' }],
      designs: [{ job_id: 'job-1', battery_kwh: 13.5 }],
      quotes: [],
      customers: [{ id: 'cust-1', first_name: 'Test', last_name: 'Customer' }],
      stcPriceAud: 38,
      now: '2026-12-08T00:00:00Z',
      installDatesByJobId: { 'job-1': '2026-12-15' },
    });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].installDate).toBe('2026-12-15');
    expect(alerts[0].currentStcs).toBe(91);
    expect(alerts[0].nextStcs).toBe(76);
  });
});

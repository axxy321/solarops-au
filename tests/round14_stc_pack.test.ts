import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildEvidencePack } from '../server/evidencePack.ts';
import { generateStcPackPdf } from '../server/pdf.ts';
import { evaluateStcEvidencePack, summarizeReferenceHealth } from '../src/shared/compliance.ts';
import { evaluatePreLodgementChecks } from '../src/shared/preLodgement.ts';
import type {
  Company,
  JobBundle,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceZoneRating,
  StcClaim,
} from '../src/shared/types.ts';

// pdf-lib writes visible text as hex strings inside Flate-compressed
// content streams, so a plain byte search finds nothing. Inflate the
// streams and decode the <hex> Tj strings to recover the visible text.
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

// Minimal stored-ZIP reader (packs are method-0 stored entries).
function readStoredZip(zip: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  let off = 0;
  while (off + 30 <= zip.length && zip.readUInt32LE(off) === 0x04034b50) {
    const nameLen = zip.readUInt16LE(off + 26);
    const extraLen = zip.readUInt16LE(off + 28);
    const size = zip.readUInt32LE(off + 18);
    const name = zip.toString('utf8', off + 30, off + 30 + nameLen);
    const start = off + 30 + nameLen + extraLen;
    entries.set(name, zip.subarray(start, start + size));
    off = start + size;
  }
  return entries;
}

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

/** 6.6 kW solar + 13.5 kWh battery, quote priced at the Dec-2026 factors (45 solar, 91 battery). */
function bundleFor(installDate: string | null): JobBundle {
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
      calculation_breakdown_json: {}, valid_until: '2026-12-31', status: 'ACCEPTED', pdf_url: '',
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
      id: 'install-1', company_id: 'comp-1', job_id: 'job-1', install_date: installDate,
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
    equipment: [],
    photos: [],
    stcClaim: null,
    stateSchemes: [],
    handover: null,
    invoices: [],
    services: [],
    complaints: [],
    auditLogs: [],
    installerAccreditation: null,
    designerAccreditation: null,
  } as unknown as JobBundle;
}

function evaluate(bundle: JobBundle, today: string) {
  return evaluatePreLodgementChecks({
    bundle,
    baseValidation: evaluateStcEvidencePack(bundle),
    zoneRows: ZONE_ROWS,
    deemingRows: DEEMING_ROWS,
    batteryFactorRows: BATTERY_ROWS,
    crossJobSerials: [],
    today,
  });
}

const TEST_COMPANY = { id: 'c1', name: 'Southern Cross Solar Pty Ltd', abn: '51824753556' } as Company;
const TEST_CLAIM = {
  id: 'claim-1', company_id: 'c1', job_id: 'job-1', claim_type: 'BOTH',
  stc_count: 136, stc_price_used: 38, stc_value: 5168, claim_status: 'NOT_READY',
  rec_registry_ref: '', submitted_at: null, approved_at: null, failure_reason: '',
  evidence_pack_pdf_url: '', validation_results_json: [], checked_by: 'u1',
  checked_at: '2026-12-06T00:00:00Z', created_at: '2026-12-06T00:00:00Z',
  updated_at: '2026-12-06T00:00:00Z',
} as StcClaim;

describe('Round 14: exact install-date battery factor in pre-lodgement formula checks', () => {
  it('uses the factor in force on the exact install date, not 1 June (Feb 2026 install: 8.4, not 6.8)', () => {
    // 13.5 kWh x 8.4 = 113 STCs. The old mid-year as-of (2026-06-01) gave
    // 6.8 -> 91, which would have wrongly failed a correctly priced quote.
    const bundle = bundleFor('2026-02-15');
    bundle.quotes[0]!.battery_stc_count = 113;
    const result = evaluate(bundle, '2026-02-15');
    const battery = result.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(battery?.status).toBe('PASS');
    expect(battery?.detail).toContain('as of 2026-02-15');
    expect(battery?.detail).toContain('113');
  });

  it('catches a quote priced at the old factor across the 1 Jan 2027 step-down (Dec 91 PASS, Jan 76 FAIL)', () => {
    const dec = evaluate(bundleFor('2026-12-31'), '2026-12-31');
    expect(dec.checks.find((c) => c.key === 'battery_stc_count_matches_formula')?.status).toBe('PASS');
    const jan = evaluate(bundleFor('2027-01-01'), '2027-01-01');
    const battery = jan.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(battery?.status).toBe('FAIL');
    expect(battery?.detail).toContain('76');
    expect(battery?.detail).toContain('as of 2027-01-01');
  });

  it('falls back to 1 June of the install year only when no install date is recorded', () => {
    const result = evaluate(bundleFor(null), '2026-12-08');
    const battery = result.checks.find((c) => c.key === 'battery_stc_count_matches_formula');
    expect(battery?.status).toBe('PASS');
    expect(battery?.detail).toContain('as of 2026-06-01');
  });
});

describe('Round 14: STC pack PDF and ZIP embed the full 26-check panel', () => {
  it('PDF renders all 26 pre-lodgement checks with summary and sign-off line', async () => {
    const bundle = bundleFor('2026-12-06');
    const preLodgement = evaluate(bundle, '2026-12-06');
    expect(preLodgement.total).toBe(26);
    const pdf = await generateStcPackPdf(
      TEST_COMPANY, bundle, TEST_CLAIM, evaluateStcEvidencePack(bundle), preLodgement,
    );
    const text = extractPdfText(pdf);
    expect(text).toContain('Pre-Lodgement Checks (26)');
    expect(text).toContain('Pre-Lodgement Result');
    expect(text).toContain('(26 checks)');
    expect(text).toContain('passed /');
    expect(text).toContain('Battery STC count matches formula');
    expect(text).toContain('Solar STC count matches formula');
    expect(text).toContain('Human Sign-Off');
    expect(text).toContain('Not signed off');
  });

  it('PDF says honestly when the panel was not evaluated instead of faking checks', async () => {
    const bundle = bundleFor('2026-12-06');
    const pdf = await generateStcPackPdf(
      TEST_COMPANY, bundle, TEST_CLAIM, evaluateStcEvidencePack(bundle),
    );
    const text = extractPdfText(pdf);
    expect(text).toContain('Pre-Lodgement Checks (26)');
    expect(text).toContain('was not evaluated for this export');
    expect(text).not.toContain('Pre-Lodgement Result');
  });

  it('ZIP embeds pre-lodgement-checks.json and the manifest carries the full panel', () => {
    const bundle = bundleFor('2026-12-06');
    const preLodgement = evaluate(bundle, '2026-12-06');
    const { zip, manifest } = buildEvidencePack({
      bundle,
      companyName: 'Test Solar Co',
      validation: evaluateStcEvidencePack(bundle),
      photoFiles: [],
      preLodgement,
      generatedAt: new Date('2026-12-06T02:00:00Z'),
    });
    const entries = readStoredZip(zip);
    expect(entries.has('pre-lodgement-checks.json')).toBe(true);
    expect(manifest.files).toContain('pre-lodgement-checks.json');
    const embedded = JSON.parse(entries.get('pre-lodgement-checks.json')!.toString());
    expect(embedded.total).toBe(26);
    expect(embedded.checks).toHaveLength(26);
    expect(manifest.preLodgement?.total).toBe(26);
    expect(manifest.preLodgement?.passed).toBe(preLodgement.passed);
    expect(manifest.notes.join(' ')).toMatch(/26-check panel embedded/);
  });

  it('ZIP without a panel says so in the manifest instead of embedding stale checks', () => {
    const bundle = bundleFor('2026-12-06');
    const { zip, manifest } = buildEvidencePack({
      bundle,
      companyName: 'Test Solar Co',
      validation: evaluateStcEvidencePack(bundle),
      photoFiles: [],
      generatedAt: new Date('2026-12-06T02:00:00Z'),
    });
    expect(readStoredZip(zip).has('pre-lodgement-checks.json')).toBe(false);
    expect(manifest.preLodgement).toBeNull();
    expect(manifest.notes.join(' ')).toMatch(/not evaluated for this export/);
  });
});

describe('Round 14: reference-data health summary for /api/health', () => {
  it('reports the factor in force today and the next step-down', () => {
    const s = summarizeReferenceHealth(ZONE_ROWS, DEEMING_ROWS, BATTERY_ROWS, '2026-12-08');
    expect(s.zoneRows).toBe(1);
    expect(s.deemingRows).toBe(2);
    expect(s.batteryFactorRows).toBe(3);
    expect(s.batteryFactorToday).toEqual({ stcPerKwh: 6.8, effectiveFrom: '2026-05-01', effectiveTo: '2026-12-31' });
    expect(s.nextBatteryStepDown).toEqual({ effectiveFrom: '2027-01-01', stcPerKwh: 5.7 });
  });

  it('reports null factor and null step-down outside the schedule instead of inventing one', () => {
    const s = summarizeReferenceHealth(ZONE_ROWS, DEEMING_ROWS, BATTERY_ROWS, '2031-01-01');
    expect(s.batteryFactorToday).toBeNull();
    expect(s.nextBatteryStepDown).toBeNull();
    const empty = summarizeReferenceHealth([], [], [], '2026-12-08');
    expect(empty).toEqual({
      zoneRows: 0, deemingRows: 0, batteryFactorRows: 0,
      batteryFactorToday: null, nextBatteryStepDown: null,
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  calculateQuote,
  evaluateStcEvidencePack,
  isDuplicateSerial,
  validateJobStageTransition,
} from '../src/shared/compliance.ts';
import {
  createCompanySchema,
  createJobSchema,
  customerSchema,
} from '../src/shared/validators.ts';
import {
  generateHandoverPdf,
  generateInvoicePdf,
  generateStcPackPdf,
} from '../server/pdf.ts';
import {
  FORCED_INSTALL_PHOTO_CATEGORIES,
  type Company,
  type EvidencePhoto,
  type JobBundle,
  type ReferenceBatteryFactor,
  type ReferenceDeeming,
  type ReferenceZoneRating,
} from '../src/shared/types.ts';

const ZONES: ReferenceZoneRating[] = [
  { id: 'z3', postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2026-01-01', effective_to: null, updated_by_name: 'CER', updated_at: '2026-01-01' },
];
const DEEMING: ReferenceDeeming[] = [
  { id: 'd26', install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: '2026-12-31', updated_by_name: 'CER', updated_at: '2026-01-01' },
];
const BATTERY: ReferenceBatteryFactor[] = [
  { id: 'b26', effective_from: '2026-01-01', effective_to: null, stc_per_kwh: 8.4, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }], notes: '', updated_by_name: 'CER', updated_at: '2026-01-01' },
];

const TEST_COMPANY: Company = {
  id: 'comp-flow',
  name: 'Hunter Valley Solar Pty Ltd',
  abn: '51824753556',
  phone: '02 4900 1234',
  email: 'ops@huntervalleysolar.test',
  address: '15 Steel River Blvd',
  suburb: 'Mayfield West',
  state: 'NSW',
  postcode: '2304',
  saa_cec_details: 'SAA A981234',
  netcc_number: 'NETCC-4421',
  netcc_status: 'APPROVED',
  stc_price_aud: 39.5,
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

describe('5 Critical Compliance Workflows (End-to-End Domain Verification)', () => {
  it('Flow 1: Onboarding -> Customer -> Job validation enforces real AU fields', () => {
    const companyValid = createCompanySchema.safeParse({
      full_name: 'Liam Carter',
      name: 'Hunter Valley Solar Pty Ltd',
      abn: '51824753556',
      phone: '02 4900 1234',
      email: 'ops@huntervalleysolar.test',
      address: '15 Steel River Blvd',
      suburb: 'Mayfield West',
      state: 'NSW',
      postcode: '2304',
      saa_cec_details: 'SAA A981234',
      netcc_number: 'NETCC-4421',
    });
    expect(companyValid.success).toBe(true);

    const badAbn = createCompanySchema.safeParse({
      full_name: 'Liam Carter',
      name: 'Hunter Valley Solar Pty Ltd',
      abn: '123',
      phone: '02 4900 1234',
      email: 'ops@huntervalleysolar.test',
      address: '15 Steel River Blvd',
      suburb: 'Mayfield West',
      state: 'NSW',
      postcode: '2304',
    });
    expect(badAbn.success).toBe(false);

    const customerValid = customerSchema.safeParse({
      first_name: 'Sarah',
      last_name: 'Mitchell',
      email: 'sarah.mitchell@homeowner.test',
      phone: '0412 345 678',
      address: '22 King St',
      suburb: 'Newcastle',
      state: 'NSW',
      postcode: '2300',
      property_type: 'RESIDENTIAL',
    });
    expect(customerValid.success).toBe(true);

    const jobValid = createJobSchema.safeParse({
      customer_id: '11111111-1111-4111-8111-111111111111',
      site_address: '22 King St',
      suburb: 'Newcastle',
      state: 'NSW',
      postcode: '2300',
      dnsps_name: 'Ausgrid',
      phase_type: 'SINGLE',
      existing_system_kw: 0,
    });
    expect(jobValid.success).toBe(true);
  });

  it('Flows 2, 3, 4 & 5: Full Lead -> Survey -> Quote -> Contract -> DNSP -> Install -> 8/8 STC Pack PDF -> Handover PDF -> 10% GST Invoice', async () => {
    const bundle: JobBundle = {
      job: {
        id: 'job-e2e',
        company_id: TEST_COMPANY.id,
        customer_id: 'cust-e2e',
        job_number: 'SO-1001',
        status: 'LEAD',
        source: 'Referral',
        site_address: '22 King St',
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
        created_by: 'u1',
      },
      customer: {
        id: 'cust-e2e',
        company_id: TEST_COMPANY.id,
        first_name: 'Sarah',
        last_name: 'Mitchell',
        email: 'sarah.mitchell@homeowner.test',
        phone: '0412 345 678',
        address: '22 King St',
        suburb: 'Newcastle',
        state: 'NSW',
        postcode: '2300',
        property_type: 'RESIDENTIAL',
        notes: '',
        deleted_at: null,
        created_at: '2026-03-01T00:00:00Z',
      },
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
      installerAccreditation: {
        id: 'acc-1',
        company_id: TEST_COMPANY.id,
        user_id: 'u-inst',
        full_name: 'Liam Carter',
        saa_accreditation_no: 'SAA-112233',
        accreditation_type: 'INSTALL',
        expiry_date: '2028-12-31',
        licence_number: 'EC-88412',
        is_active: true,
        created_at: '2026-01-01T00:00:00Z',
      },
    };

    // Lead -> Survey
    expect(validateJobStageTransition('SURVEY', bundle).allowed).toBe(true);
    bundle.job.status = 'SURVEY';

    // Blocked from Quote until survey completed
    expect(validateJobStageTransition('QUOTE', bundle).allowed).toBe(false);
    bundle.survey = {
      id: 'sv-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      roof_type: 'COLORBOND',
      roof_pitch: 22,
      roof_azimuth: 'North',
      shading_notes: 'Clear north roof',
      switchboard_photo_url: 'company/job/sb.jpg',
      meter_number: '4102345678',
      phase_type: 'SINGLE',
      surveyor_id: 'u1',
      survey_date: '2026-03-02',
      photos_json: [],
      is_complete: true,
      created_at: '2026-03-02T00:00:00Z',
      updated_at: '2026-03-02T00:00:00Z',
    };
    expect(validateJobStageTransition('QUOTE', bundle).allowed).toBe(true);
    bundle.job.status = 'QUOTE';

    // Design & Quote calculation (6.6kW NSW Zone 3 2026 = 45 STCs)
    bundle.design = {
      id: 'des-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      system_kw: 6.6,
      panel_model: 'Jinko Tiger Neo 440W',
      panel_qty: 15,
      panel_kw_each: 0.44,
      inverter_model: 'Fronius Primo GEN24 5.0',
      inverter_kw: 5,
      inverter_qty: 1,
      battery_model: '',
      battery_kwh: 0,
      battery_qty: 0,
      string_config: '2 strings',
      export_limit_kw: 5,
      single_line_diagram_url: 'SLD-SO-1001.pdf',
      designer_id: 'u1',
      designer_accreditation_no: 'A981234',
      design_date: '2026-03-03',
      created_at: '2026-03-03T00:00:00Z',
      updated_at: '2026-03-03T00:00:00Z',
    };

    const quoteCalc = calculateQuote({
      systemKw: 6.6,
      batteryKwh: 0,
      panelCost: 3000,
      inverterCost: 2200,
      batteryCost: 0,
      labourCost: 2400,
      otherCost: 0,
      stateSchemeValue: 0,
      stcPriceAud: 39.5,
      postcode: '2300',
      state: 'NSW',
      installYear: 2026,
      zoneRows: ZONES,
      deemingRows: DEEMING,
      batteryFactorRows: BATTERY,
    });
    expect(quoteCalc.stcCount).toBe(45);

    expect(validateJobStageTransition('CONTRACT', bundle).allowed).toBe(false);
    bundle.quotes = [
      {
        id: 'q-1',
        company_id: TEST_COMPANY.id,
        job_id: bundle.job.id,
        version: 1,
        system_kw: 6.6,
        panel_cost: 3000,
        inverter_cost: 2200,
        battery_cost: 0,
        labour_cost: 2400,
        other_cost: 0,
        subtotal: quoteCalc.subtotal,
        stc_count: quoteCalc.stcCount,
        stc_price_used: 39.5,
        stc_value: quoteCalc.stcValue,
        battery_stc_count: 0,
        battery_stc_value: 0,
        state_scheme_value: 0,
        total_discount: quoteCalc.totalDiscount,
        total_payable: quoteCalc.totalPayable,
        calculation_breakdown_json: {
          zone: quoteCalc.zone,
          zoneRating: quoteCalc.zoneRating,
          deemingYears: quoteCalc.deemingYears,
          installYear: 2026,
          solarFormula: quoteCalc.solarFormula,
          batteryFormula: quoteCalc.batteryFormula,
          stcPricePending: quoteCalc.stcPricePending,
        },
        valid_until: '2026-04-03',
        status: 'ACCEPTED',
        pdf_url: '',
        sent_at: '2026-03-03T01:00:00Z',
        accepted_at: '2026-03-04T00:00:00Z',
        created_at: '2026-03-03T00:00:00Z',
      },
    ];
    expect(validateJobStageTransition('CONTRACT', bundle).allowed).toBe(true);
    bundle.job.status = 'CONTRACT';

    // Blocked from DNSP_PENDING until signed contract + deposit paid
    expect(validateJobStageTransition('DNSP_PENDING', bundle).allowed).toBe(false);
    bundle.contract = {
      id: 'ct-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      quote_id: 'q-1',
      contract_pdf_url: '',
      signed_at: '2026-03-04T02:00:00Z',
      signer_name: 'Sarah Mitchell',
      signer_email: 'sarah.mitchell@homeowner.test',
      consent_checked: true,
      deposit_amount: 582.25,
      deposit_paid: true,
      deposit_paid_at: '2026-03-04T03:00:00Z',
      deposit_waived: false,
      deposit_waived_reason: '',
      terms_version: 'v1.0-AU-NETCC',
      created_at: '2026-03-04T02:00:00Z',
    };
    expect(validateJobStageTransition('DNSP_PENDING', bundle).allowed).toBe(true);
    bundle.job.status = 'DNSP_PENDING';

    // DNSP_PENDING -> DNSP_APPROVED -> SCHEDULED -> INSTALLING
    expect(validateJobStageTransition('DNSP_APPROVED', bundle).allowed).toBe(false);
    bundle.dnsp = {
      id: 'dnsp-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      dnsps_name: 'Ausgrid',
      application_ref: 'AUS-2026-9912',
      submitted_at: '2026-03-05T00:00:00Z',
      status: 'APPROVED',
      not_required_reason: '',
      export_limit_requested_kw: 5,
      export_limit_approved_kw: 5,
      approval_pdf_url: 'AUS-approval.pdf',
      required_docs_checked_json: { SLD: true },
      notes: '',
      created_at: '2026-03-05T00:00:00Z',
      updated_at: '2026-03-10T00:00:00Z',
    };
    expect(validateJobStageTransition('DNSP_APPROVED', bundle).allowed).toBe(true);
    bundle.job.status = 'DNSP_APPROVED';

    bundle.job.assigned_installer_id = 'u-inst';
    bundle.job.scheduled_date = '2026-03-15';
    expect(validateJobStageTransition('SCHEDULED', bundle).allowed).toBe(true);
    bundle.job.status = 'SCHEDULED';
    expect(validateJobStageTransition('INSTALLING', bundle).allowed).toBe(true);
    bundle.job.status = 'INSTALLING';

    // Flow 3: Installer uploads 6 forced GPS photos + serials + commissioning checks
    const panelSerials = Array.from({ length: 15 }, (_, i) => `JINKO-2026-${String(i + 1).padStart(3, '0')}`);
    expect(isDuplicateSerial(panelSerials, 'jinko-2026-001')).toBe(true);
    bundle.equipment = [
      ...panelSerials.map((serial, idx) => ({
        id: `eq-p-${idx}`,
        company_id: TEST_COMPANY.id,
        job_id: bundle.job.id,
        type: 'PANEL' as const,
        brand: 'Jinko',
        model: 'Tiger Neo 440W',
        serial_number: serial,
        quantity: 1,
        photo_url: '',
        scanned_at: '2026-03-15T09:00:00Z',
        scanned_by: 'u-inst',
      })),
      {
        id: 'eq-inv-1',
        company_id: TEST_COMPANY.id,
        job_id: bundle.job.id,
        type: 'INVERTER',
        brand: 'Fronius',
        model: 'Primo GEN24 5.0',
        serial_number: 'FRON-2026-5001',
        quantity: 1,
        photo_url: '',
        scanned_at: '2026-03-15T09:10:00Z',
        scanned_by: 'u-inst',
      },
    ];
    bundle.photos = FORCED_INSTALL_PHOTO_CATEGORIES.map((category, idx): EvidencePhoto => ({
      id: `ph-${idx}`,
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      category,
      storage_path: `company/job/${category}.jpg`,
      taken_at: '2026-03-15T10:00:00Z',
      gps_lat: -32.9283,
      gps_lng: 151.7817,
      uploaded_by: 'u-inst',
      has_gps: true,
      has_timestamp: true,
      created_at: '2026-03-15T10:00:00Z',
    }));
    bundle.install = {
      id: 'inst-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      install_date: '2026-03-15',
      installer_id: 'u-inst',
      installer_accreditation_no: 'SAA-112233',
      designer_id: 'u1',
      commissioning_notes: 'Commissioned without issues',
      install_photos_required_checklist_json: {},
      commissioning_checklist_json: {
        isolators: true,
        labels: true,
        earthing: true,
        testing: true,
        monitoring: true,
      },
      stc_documents_json: { designer_installer_statement:true, retailer_statement:true, electrical_safety_certificate:true, wa_notice_of_completion:true, assignment_form_or_owner_rights:true },
      installer_signature_name: 'Liam Carter',
      installer_signature_data: 'signed',
      installer_signed_at: '2026-03-15T15:25:00Z',
      is_complete: true,
      created_at: '2026-03-15T07:30:00Z',
      updated_at: '2026-03-15T15:30:00Z',
    };

    expect(validateJobStageTransition('EVIDENCE_REVIEW', bundle).allowed).toBe(true);
    bundle.job.status = 'EVIDENCE_REVIEW';

    // Flow 4: STC 8/8 PASS + Real PDF
    const checks = evaluateStcEvidencePack(bundle);
    expect(checks).toHaveLength(9);
    expect(checks.every((c) => c.status === 'PASS')).toBe(true);
    expect(validateJobStageTransition('STC_READY', bundle).allowed).toBe(true);
    bundle.job.status = 'STC_READY';

    bundle.stcClaim = {
      id: 'stc-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      claim_type: 'SOLAR',
      stc_count: 45,
      stc_price_used: 39.5,
      stc_value: 1777.5,
      claim_status: 'SUBMITTED',
      rec_registry_ref: 'REC-2026-88441',
      submitted_at: '2026-03-16T00:00:00Z',
      approved_at: null,
      failure_reason: '',
      evidence_pack_pdf_url: '',
      validation_results_json: checks,
      checked_by: 'u1',
      checked_at: '2026-03-16T00:00:00Z',
      created_at: '2026-03-16T00:00:00Z',
      updated_at: '2026-03-16T00:00:00Z',
    };
    const stcPdf = await generateStcPackPdf(TEST_COMPANY, bundle, bundle.stcClaim, checks);
    expect(Buffer.from(stcPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');

    expect(validateJobStageTransition('STC_SUBMITTED', bundle).allowed).toBe(true);
    bundle.job.status = 'STC_SUBMITTED';

    // Flow 5: Handover PDF -> 10% GST Tax Invoice
    expect(validateJobStageTransition('HANDOVER_DONE', bundle).allowed).toBe(false);
    bundle.handover = {
      id: 'ho-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      handover_pdf_url: '',
      generated_at: '2026-03-17T00:00:00Z',
      sent_at: null,
      warranty_years: 10,
      monitoring_platform: 'Fronius Solar.web',
      monitoring_username: 'customer@example.com',
      service_contact: '02 4900 1234',
      next_service_due: '2027-03-17',
      manuals_list_json: ['Fronius Primo Manual', 'Jinko Datasheet'],
      created_at: '2026-03-17T00:00:00Z',
      updated_at: '2026-03-17T00:00:00Z',
    };
    expect(validateJobStageTransition('HANDOVER_DONE', bundle).allowed).toBe(true);
    bundle.job.status = 'HANDOVER_DONE';

    const handoverPdf = await generateHandoverPdf(TEST_COMPANY, bundle, bundle.handover);
    expect(Buffer.from(handoverPdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');

    // 10% Australian GST inclusive breakdown
    const totalIncGst = quoteCalc.totalPayable;
    const gst = Math.round((totalIncGst / 11) * 100) / 100;
    const exGst = Math.round((totalIncGst - gst) * 100) / 100;
    expect(Math.round((exGst + gst) * 100) / 100).toBe(totalIncGst);

    const invoice = {
      id: 'inv-1',
      company_id: TEST_COMPANY.id,
      job_id: bundle.job.id,
      invoice_number: 'INV-1001',
      amount: exGst,
      gst,
      total: totalIncGst,
      status: 'DRAFT' as const,
      due_date: '2026-03-24',
      xero_invoice_id: null,
      payment_method: '',
      paid_at: null,
      created_at: '2026-03-17T00:00:00Z',
      updated_at: '2026-03-17T00:00:00Z',
    };
    bundle.invoices = [invoice];
    expect(validateJobStageTransition('INVOICED', bundle).allowed).toBe(true);

    const invoicePdf = await generateInvoicePdf(TEST_COMPANY, bundle, invoice);
    expect(Buffer.from(invoicePdf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  });
});

import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  generateContractPdf,
  generateHandoverPdf,
  generateInvoicePdf,
  generateQuotePdf,
  generateStcPackPdf,
} from '../server/pdf.ts';
import { evaluateStcEvidencePack } from '../src/shared/compliance.ts';
import type { Company, Contract, HandoverRecord, InvoiceRecord, JobBundle, Quote, StcClaim } from '../src/shared/types.ts';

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

const TEST_QUOTE: Quote = {
  id: 'q1',
  company_id: 'c1',
  job_id: 'j1',
  version: 1,
  system_kw: 6.6,
  panel_cost: 3000,
  inverter_cost: 2200,
  battery_cost: 0,
  labour_cost: 2400,
  other_cost: 0,
  subtotal: 7600,
  stc_count: 45,
  stc_price_used: 39.5,
  stc_value: 1777.5,
  battery_stc_count: 0,
  battery_stc_value: 0,
  state_scheme_value: 0,
  total_discount: 1777.5,
  total_payable: 5822.5,
  calculation_breakdown_json: {
    zone: 3,
    zoneRating: 1.382,
    deemingYears: 5,
    installYear: 2026,
    solarFormula: '6.6 kW x 1.382 x 5 = 45 STCs',
    batteryFormula: 'No battery included',
    stcPricePending: false,
  },
  valid_until: '2026-04-01',
  status: 'ACCEPTED',
  pdf_url: '',
  sent_at: '2026-03-02T00:00:00Z',
  accepted_at: '2026-03-03T00:00:00Z',
  created_at: '2026-03-01T00:00:00Z',
};

const TEST_CONTRACT: Contract = {
  id: 'ct1',
  company_id: 'c1',
  job_id: 'j1',
  quote_id: 'q1',
  contract_pdf_url: '',
  signed_at: '2026-03-03T01:00:00Z',
  signer_name: 'Alex Homeowner',
  signer_email: 'alex@homeowner.test',
  consent_checked: true,
  deposit_amount: 582,
  deposit_paid: true,
  deposit_paid_at: '2026-03-03T02:00:00Z',
  deposit_waived: false,
  deposit_waived_reason: '',
  terms_version: 'v1.0-AU-NETCC',
  created_at: '2026-03-03T01:00:00Z',
};

const TEST_HANDOVER: HandoverRecord = {
  id: 'h1',
  company_id: 'c1',
  job_id: 'j1',
  handover_pdf_url: '',
  generated_at: '2026-03-20T00:00:00Z',
  sent_at: null,
  warranty_years: 10,
  monitoring_platform: 'Fronius Solar.web',
  monitoring_username: 'customer@example.com',
  service_contact: '02 4900 1122',
  next_service_due: '2027-03-20',
  manuals_list_json: ['Fronius Primo GEN24 Manual', 'Jinko Tiger Neo Datasheet'],
  created_at: '2026-03-20T00:00:00Z',
  updated_at: '2026-03-20T00:00:00Z',
};

const TEST_INVOICE: InvoiceRecord = {
  id: 'inv1',
  company_id: 'c1',
  job_id: 'j1',
  invoice_number: 'INV-1001',
  amount: 5293.18,
  gst: 529.32,
  total: 5822.5,
  status: 'DRAFT',
  due_date: '2026-03-27',
  xero_invoice_id: null,
  payment_method: '',
  paid_at: null,
  created_at: '2026-03-20T00:00:00Z',
  updated_at: '2026-03-20T00:00:00Z',
};

const TEST_STC: StcClaim = {
  id: 'stc1',
  company_id: 'c1',
  job_id: 'j1',
  claim_type: 'SOLAR',
  stc_count: 45,
  stc_price_used: 39.5,
  stc_value: 1777.5,
  claim_status: 'READY',
  rec_registry_ref: 'REC-2026-0001',
  submitted_at: null,
  approved_at: null,
  failure_reason: '',
  evidence_pack_pdf_url: '',
  validation_results_json: [],
  checked_by: 'u1',
  checked_at: '2026-03-19T00:00:00Z',
  created_at: '2026-03-19T00:00:00Z',
  updated_at: '2026-03-19T00:00:00Z',
};

const TEST_BUNDLE: JobBundle = {
  job: {
    id: 'j1',
    company_id: 'c1',
    customer_id: 'cu1',
    job_number: 'SO-1001',
    status: 'HANDOVER_DONE',
    source: 'Referral',
    site_address: '88 Darby St',
    suburb: 'Cooks Hill',
    state: 'NSW',
    postcode: '2300',
    dnsps_name: 'Ausgrid',
    phase_type: 'SINGLE',
    existing_system_kw: 0,
    notes: '',
    assigned_installer_id: null,
    assigned_designer_id: null,
    scheduled_date: '2026-03-18',
    archived_at: null,
    created_at: '2026-03-01T00:00:00Z',
    created_by: 'u1',
  },
  customer: {
    id: 'cu1',
    company_id: 'c1',
    first_name: 'Alex',
    last_name: 'Homeowner',
    email: 'alex@homeowner.test',
    phone: '0412 000 111',
    address: '88 Darby St',
    suburb: 'Cooks Hill',
    state: 'NSW',
    postcode: '2300',
    property_type: 'RESIDENTIAL',
    notes: '',
    deleted_at: null,
    created_at: '2026-03-01T00:00:00Z',
  },
  survey: null,
  design: {
    id: 'd1',
    company_id: 'c1',
    job_id: 'j1',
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
    designer_id: null,
    designer_accreditation_no: 'A771234',
    design_date: '2026-03-01',
    created_at: '2026-03-01T00:00:00Z',
    updated_at: '2026-03-01T00:00:00Z',
  },
  quotes: [TEST_QUOTE],
  contract: TEST_CONTRACT,
  dnsp: null,
  install: null,
  equipment: [
    {
      id: 'e1',
      company_id: 'c1',
      job_id: 'j1',
      type: 'PANEL' as const,
      brand: 'Jinko',
      model: 'Tiger Neo 440W',
      serial_number: 'SN-PANEL-001',
      quantity: 1,
      photo_url: '',
      scanned_at: '2026-03-18T10:00:00Z',
      scanned_by: 'u1',
    },
  ],
  photos: [],
  stcClaim: TEST_STC,
  stateSchemes: [],
  handover: TEST_HANDOVER,
  invoices: [TEST_INVOICE],
  services: [],
  complaints: [],
  auditLogs: [],
};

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

describe('Server-Side PDF Generation (pdf-lib)', () => {
  it('generates valid Quote, Contract, STC Pack, Handover, and Tax Invoice PDFs', async () => {
    const quotePdf = await generateQuotePdf(TEST_COMPANY, TEST_BUNDLE, TEST_QUOTE);
    const contractPdf = await generateContractPdf(TEST_COMPANY, TEST_BUNDLE, TEST_QUOTE, TEST_CONTRACT);
    const stcPdf = await generateStcPackPdf(
      TEST_COMPANY,
      TEST_BUNDLE,
      TEST_STC,
      evaluateStcEvidencePack(TEST_BUNDLE)
    );
    const handoverPdf = await generateHandoverPdf(TEST_COMPANY, TEST_BUNDLE, TEST_HANDOVER);
    const invoicePdf = await generateInvoicePdf(TEST_COMPANY, TEST_BUNDLE, TEST_INVOICE);

    for (const buf of [quotePdf, contractPdf, stcPdf, handoverPdf, invoicePdf]) {
      expect(buf.byteLength).toBeGreaterThan(800);
      expect(Buffer.from(buf.slice(0, 5)).toString('ascii')).toBe('%PDF-');
    }
  });

  it('prints real job data in each PDF (company, ABN, job number, specs, serials)', async () => {
    const quotePdf = await generateQuotePdf(TEST_COMPANY, TEST_BUNDLE, TEST_QUOTE);
    const contractPdf = await generateContractPdf(TEST_COMPANY, TEST_BUNDLE, TEST_QUOTE, TEST_CONTRACT);
    const stcPdf = await generateStcPackPdf(
      TEST_COMPANY,
      TEST_BUNDLE,
      TEST_STC,
      evaluateStcEvidencePack(TEST_BUNDLE)
    );
    const handoverPdf = await generateHandoverPdf(TEST_COMPANY, TEST_BUNDLE, TEST_HANDOVER);
    const invoicePdf = await generateInvoicePdf(TEST_COMPANY, TEST_BUNDLE, TEST_INVOICE);

    const quote = extractPdfText(quotePdf);
    const contract = extractPdfText(contractPdf);
    const stc = extractPdfText(stcPdf);
    const handover = extractPdfText(handoverPdf);
    const invoice = extractPdfText(invoicePdf);

    // Every PDF carries the issuing company, ABN and job number.
    for (const text of [quote, contract, stc, handover, invoice]) {
      expect(text).toContain('Southern Cross Solar Pty Ltd');
      expect(text).toContain('51824753556');
      expect(text).toContain('SO-1001');
    }

    // Quote: customer, system spec, STC formula.
    expect(quote).toContain('Alex Homeowner');
    expect(quote).toContain('15 x Jinko Tiger Neo 440W');
    expect(quote).toContain('6.6 kW x 1.382 x 5 = 45 STCs');
    expect(quote).toContain('Fronius Primo GEN24 5.0');

    // Contract: signer and terms version.
    expect(contract).toContain('Alex Homeowner');
    expect(contract).toContain('v1.0-AU-NETCC');

    // STC pack: claim count, REC ref, recorded serial.
    expect(stc).toContain('45 STCs');
    expect(stc).toContain('REC-2026-0001');
    expect(stc).toContain('SN-PANEL-001');

    // Handover: warranty, monitoring details, manual, serial.
    expect(handover).toContain('10 Years');
    expect(handover).toContain('Monitoring Platform Fronius Solar.web');
    expect(handover).toContain('Monitoring Password Not stored in SolarOps');
    expect(handover).toContain('Fronius Primo GEN24 Manual');
    expect(handover).toContain('SN-PANEL-001');

    // Tax invoice: number, GST line, total.
    expect(invoice).toContain('INV-1001');
    expect(invoice).toContain('GST (10%)');
    expect(invoice).toContain('$5,822.50');
  });
});

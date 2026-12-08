import { PDFDocument, StandardFonts, rgb, PDFFont, PDFPage } from 'pdf-lib';
import type {
  Company,
  Contract,
  HandoverRecord,
  InvoiceRecord,
  JobBundle,
  Quote,
  StcClaim,
  StcValidationItem,
} from '../src/shared/types.ts';
import type { PreLodgementResult } from '../src/shared/preLodgement.ts';

const NAVY = rgb(0.043, 0.122, 0.227);
const AMBER = rgb(0.851, 0.467, 0.024);
const SLATE = rgb(0.2, 0.255, 0.333);
const MUTED = rgb(0.45, 0.5, 0.56);
const BORDER = rgb(0.84, 0.87, 0.91);
const PASS_GREEN = rgb(0.086, 0.639, 0.29);
const FAIL_RED = rgb(0.863, 0.149, 0.149);

function sanitizeText(val: unknown): string {
  return String(val ?? '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .trim();
}

function money(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return 'To be confirmed';
  return `$${Number(n).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

class PdfBuilder {
  doc!: PDFDocument;
  page!: PDFPage;
  fontRegular!: PDFFont;
  fontBold!: PDFFont;
  fontMono!: PDFFont;
  y = 780;
  readonly margin = 46;
  readonly pageWidth = 595.28;
  readonly pageHeight = 841.89;

  async init() {
    this.doc = await PDFDocument.create();
    this.fontRegular = await this.doc.embedFont(StandardFonts.Helvetica);
    this.fontBold = await this.doc.embedFont(StandardFonts.HelveticaBold);
    this.fontMono = await this.doc.embedFont(StandardFonts.Courier);
    this.addPage();
  }

  addPage() {
    this.page = this.doc.addPage([this.pageWidth, this.pageHeight]);
    this.y = this.pageHeight - 52;
  }

  ensureSpace(needed: number) {
    if (this.y - needed < 56) {
      this.addPage();
    }
  }

  drawHeader(company: Company, docTitle: string, docSubtitle: string) {
    this.page.drawRectangle({
      x: 0,
      y: this.pageHeight - 92,
      width: this.pageWidth,
      height: 92,
      color: NAVY,
    });
    this.page.drawRectangle({
      x: 0,
      y: this.pageHeight - 96,
      width: this.pageWidth,
      height: 4,
      color: AMBER,
    });

    this.page.drawText(sanitizeText(company.name), {
      x: this.margin,
      y: this.pageHeight - 38,
      size: 16,
      font: this.fontBold,
      color: rgb(1, 1, 1),
    });
    this.page.drawText(
      sanitizeText(
        `ABN ${company.abn} | ${company.address}, ${company.suburb} ${company.state} ${company.postcode}`
      ),
      {
        x: this.margin,
        y: this.pageHeight - 56,
        size: 8.5,
        font: this.fontRegular,
        color: rgb(0.82, 0.87, 0.93),
      }
    );
    this.page.drawText(
      sanitizeText(
        `${company.phone} | ${company.email}${company.netcc_number ? ` | NETCC #${company.netcc_number}` : ''}`
      ),
      {
        x: this.margin,
        y: this.pageHeight - 70,
        size: 8.5,
        font: this.fontRegular,
        color: rgb(0.82, 0.87, 0.93),
      }
    );

    const titleWidth = this.fontBold.widthOfTextAtSize(sanitizeText(docTitle), 14);
    this.page.drawText(sanitizeText(docTitle), {
      x: this.pageWidth - this.margin - titleWidth,
      y: this.pageHeight - 40,
      size: 14,
      font: this.fontBold,
      color: rgb(1, 1, 1),
    });
    const subWidth = this.fontMono.widthOfTextAtSize(sanitizeText(docSubtitle), 9);
    this.page.drawText(sanitizeText(docSubtitle), {
      x: this.pageWidth - this.margin - subWidth,
      y: this.pageHeight - 58,
      size: 9,
      font: this.fontMono,
      color: rgb(0.96, 0.72, 0.25),
    });

    this.y = this.pageHeight - 120;
  }

  sectionTitle(title: string) {
    this.ensureSpace(34);
    this.y -= 8;
    this.page.drawText(sanitizeText(title), {
      x: this.margin,
      y: this.y,
      size: 11,
      font: this.fontBold,
      color: NAVY,
    });
    this.y -= 6;
    this.page.drawLine({
      start: { x: this.margin, y: this.y },
      end: { x: this.pageWidth - this.margin, y: this.y },
      thickness: 0.75,
      color: BORDER,
    });
    this.y -= 14;
  }

  kvRow(label: string, value: string, valueColor = SLATE) {
    this.ensureSpace(16);
    this.page.drawText(sanitizeText(label), {
      x: this.margin,
      y: this.y,
      size: 9,
      font: this.fontBold,
      color: MUTED,
    });
    this.page.drawText(sanitizeText(value), {
      x: this.margin + 175,
      y: this.y,
      size: 9.5,
      font: this.fontRegular,
      color: valueColor,
    });
    this.y -= 15;
  }

  paragraph(text: string, size = 9, color = SLATE) {
    const clean = sanitizeText(text);
    const maxChars = 92;
    const words = clean.split(/\s+/);
    let line = '';
    for (const w of words) {
      if ((line + ' ' + w).trim().length > maxChars) {
        this.ensureSpace(14);
        this.page.drawText(line.trim(), { x: this.margin, y: this.y, size, font: this.fontRegular, color });
        this.y -= 13;
        line = w;
      } else {
        line = `${line} ${w}`.trim();
      }
    }
    if (line) {
      this.ensureSpace(14);
      this.page.drawText(line.trim(), { x: this.margin, y: this.y, size, font: this.fontRegular, color });
      this.y -= 14;
    }
  }

  tableRow(cols: string[], widths: number[], isHeader = false, rowColor = SLATE) {
    this.ensureSpace(18);
    let x = this.margin;
    const font = isHeader ? this.fontBold : this.fontRegular;
    const size = isHeader ? 8.5 : 8.5;
    cols.forEach((col, i) => {
      const text = sanitizeText(col).slice(0, Math.floor(widths[i] / 4.8));
      this.page.drawText(text, {
        x,
        y: this.y,
        size,
        font,
        color: isHeader ? NAVY : rowColor,
      });
      x += widths[i];
    });
    this.y -= isHeader ? 16 : 14;
    if (isHeader) {
      this.page.drawLine({
        start: { x: this.margin, y: this.y + 4 },
        end: { x: this.pageWidth - this.margin, y: this.y + 4 },
        thickness: 0.6,
        color: BORDER,
      });
    }
  }

  footer(note: string) {
    const pages = this.doc.getPages();
    pages.forEach((p, idx) => {
      p.drawLine({
        start: { x: this.margin, y: 36 },
        end: { x: this.pageWidth - this.margin, y: 36 },
        thickness: 0.5,
        color: BORDER,
      });
      p.drawText(sanitizeText(`${note} | Page ${idx + 1} of ${pages.length}`), {
        x: this.margin,
        y: 22,
        size: 7.5,
        font: this.fontRegular,
        color: MUTED,
      });
    });
  }

  async save(): Promise<Uint8Array> {
    return this.doc.save();
  }
}

export async function generateQuotePdf(
  company: Company,
  bundle: JobBundle,
  quote: Quote
): Promise<Uint8Array> {
  const b = new PdfBuilder();
  await b.init();
  b.drawHeader(company, 'SOLAR & BATTERY QUOTE', `${bundle.job.job_number} / Rev v${quote.version}`);

  const cust = bundle.customer;
  b.sectionTitle('Customer & Installation Site');
  b.kvRow('Customer', cust ? `${cust.first_name} ${cust.last_name}` : 'Recorded on Job');
  b.kvRow('Contact', cust ? `${cust.email} | ${cust.phone}` : '-');
  b.kvRow('Site Address', `${bundle.job.site_address}, ${bundle.job.suburb} ${bundle.job.state} ${bundle.job.postcode}`);
  b.kvRow('DNSP & Supply', `${bundle.job.dnsps_name || 'To be confirmed'} (${bundle.job.phase_type} Phase)`);
  b.kvRow('Quote Valid Until', quote.valid_until || '14 days from issue');

  b.sectionTitle('System Specification');
  const d = bundle.design;
  b.kvRow('Solar PV System Size', `${quote.system_kw} kW`);
  b.kvRow('Solar Modules', d ? `${d.panel_qty} x ${d.panel_model} (${d.panel_kw_each} kW each)` : 'Refer design');
  b.kvRow('Inverter', d ? `${d.inverter_qty} x ${d.inverter_model} (${d.inverter_kw} kW)` : 'Refer design');
  if (d && d.battery_kwh > 0) {
    b.kvRow('Battery Storage', `${d.battery_qty} x ${d.battery_model} (${d.battery_kwh} kWh)`);
  }
  b.kvRow('Export Limit', d ? `${d.export_limit_kw} kW` : 'Standard DNSP limit');
  b.kvRow('SAA Accredited Designer', d?.designer_accreditation_no || 'To be assigned');

  b.sectionTitle('STC Calculation & Pricing Breakdown (AUD)');
  const bd = quote.calculation_breakdown_json;
  b.kvRow('Solar STC Formula', bd?.solarFormula || `${quote.stc_count} STCs`);
  if (quote.battery_stc_count > 0) {
    b.kvRow('Battery STC Formula', bd?.batteryFormula || `${quote.battery_stc_count} Battery STCs`);
  }
  // The date the STCs were priced as of: the expected install date when
  // the installer entered one, else 1 June of the install year. The factor
  // steps down on fixed dates, so the priced-as-of date is what makes the
  // formulas above reproducible — and the pre-lodgement re-check recomputes
  // them against the recorded install date before lodging.
  b.kvRow('Expected Install Date', bd?.expectedInstallDate || 'Not specified');
  b.kvRow('STCs Priced As Of', bd?.asOfDate || `1 June ${bd?.installYear ?? ''}`);
  b.kvRow(
    'STC Trader Price Used',
    quote.stc_price_used !== null ? `${money(quote.stc_price_used)} / STC` : 'STC value to be confirmed'
  );

  b.y -= 6;
  b.tableRow(['Line Item', 'Amount (AUD)'], [380, 120], true);
  b.tableRow(['Solar Panels', money(quote.panel_cost)], [380, 120]);
  b.tableRow(['Inverter(s)', money(quote.inverter_cost)], [380, 120]);
  if (Number(quote.battery_cost) > 0) {
    b.tableRow(['Battery Storage', money(quote.battery_cost)], [380, 120]);
  }
  b.tableRow(['Installation Labour & Compliance', money(quote.labour_cost)], [380, 120]);
  if (Number(quote.other_cost) > 0) {
    b.tableRow(['Other / Site Adders', money(quote.other_cost)], [380, 120]);
  }
  b.tableRow(['Gross Subtotal (incl. GST)', money(quote.subtotal)], [380, 120], true);
  b.tableRow(
    [
      `Less: Solar STCs (${quote.stc_count} STCs)`,
      bd?.stcPricePending ? 'STC value to be confirmed' : `-${money(quote.stc_value)}`,
    ],
    [380, 120]
  );
  if (quote.battery_stc_count > 0) {
    b.tableRow(
      [
        `Less: Battery STCs (${quote.battery_stc_count} STCs)`,
        bd?.stcPricePending ? 'STC value to be confirmed' : `-${money(quote.battery_stc_value)}`,
      ],
      [380, 120]
    );
  }
  if (Number(quote.state_scheme_value) > 0) {
    b.tableRow(['Less: State Scheme Incentive', `-${money(quote.state_scheme_value)}`], [380, 120]);
  }
  b.tableRow(['TOTAL PAYABLE (AUD)', money(quote.total_payable)], [380, 120], true, NAVY);

  b.sectionTitle('NETCC Consumer Protection & Acceptance');
  b.paragraph(
    company.netcc_number
      ? `This quotation is issued in accordance with the New Energy Tech Consumer Code (NETCC Approved Seller #${company.netcc_number}). System design complies with AS/NZS 5033, AS/NZS 4777.2, and AS/NZS 3000. Cooling-off rights apply under Australian Consumer Law.`
      : 'This quotation is subject to site inspection verification, DNSP connection approval, AS/NZS 5033, AS/NZS 4777.2, and Australian Consumer Law.'
  );
  b.y -= 10;
  b.kvRow('Customer Signature', '________________________________________   Date: ____ / ____ / 20____');
  b.kvRow('Full Name', cust ? `${cust.first_name} ${cust.last_name}` : '________________________________________');

  b.footer(`Generated by SolarOps AU for ${company.name} | Job ${bundle.job.job_number}`);
  return b.save();
}

export async function generateContractPdf(
  company: Company,
  bundle: JobBundle,
  quote: Quote,
  contract: Contract
): Promise<Uint8Array> {
  const b = new PdfBuilder();
  await b.init();
  b.drawHeader(company, 'INSTALLATION CONTRACT', `${bundle.job.job_number} / ${contract.terms_version}`);

  const cust = bundle.customer;
  b.sectionTitle('Parties & Site Details');
  b.kvRow('Installer / Seller', `${company.name} (ABN ${company.abn})`);
  b.kvRow('Customer', cust ? `${cust.first_name} ${cust.last_name}` : contract.signer_name);
  b.kvRow('Site Address', `${bundle.job.site_address}, ${bundle.job.suburb} ${bundle.job.state} ${bundle.job.postcode}`);
  b.kvRow('Accepted Quote', `Version v${quote.version} — ${quote.system_kw} kW System`);
  b.kvRow('Total Contract Price', money(quote.total_payable));
  b.kvRow('Deposit Required', money(contract.deposit_amount));
  b.kvRow(
    'Deposit Status',
    contract.deposit_paid
      ? `Paid on ${contract.deposit_paid_at?.slice(0, 10) || 'Recorded'}`
      : contract.deposit_waived
      ? `Waived (${contract.deposit_waived_reason})`
      : 'Unpaid'
  );

  b.sectionTitle('Australian Consumer & Compliance Terms');
  b.paragraph(
    '1. The Seller agrees to supply and install the Solar PV and/or Battery Energy Storage System specified in the accepted quotation in strict compliance with AS/NZS 3000, AS/NZS 5033, AS/NZS 4777.2, and AS/NZS 5139 (where battery is included).'
  );
  b.paragraph(
    '2. Installation is conditional upon DNSP network connection approval. Where the customer assigns Small-scale Technology Certificates (STCs) to the Seller or registered agent, the customer confirms eligibility under the Renewable Energy (Electricity) Act 2000.'
  );
  b.paragraph(
    '3. Cooling-Off & Complaints: Under Australian Consumer Law and NETCC standards, complaints are acknowledged within 15 business days with final resolution within 25 business days.'
  );

  b.sectionTitle('Electronic Execution Record');
  b.kvRow('Signer Legal Name', contract.signer_name || 'Pending customer execution');
  b.kvRow('Signer Email', contract.signer_email || '-');
  b.kvRow('Consent Confirmed', contract.consent_checked ? 'YES — Electronic consent checked' : 'Pending');
  b.kvRow('Signed Timestamp (UTC)', contract.signed_at || 'Not yet signed');

  b.footer(`SolarOps AU Contract Record | ${company.name} | Job ${bundle.job.job_number}`);
  return b.save();
}

export async function generateStcPackPdf(
  company: Company,
  bundle: JobBundle,
  stcClaim: StcClaim,
  validationItems: StcValidationItem[],
  preLodgement: PreLodgementResult | null = null,
): Promise<Uint8Array> {
  const b = new PdfBuilder();
  await b.init();
  b.drawHeader(company, 'CER STC EVIDENCE PACK', `${bundle.job.job_number} / ${stcClaim.stc_count} STCs`);

  const cust = bundle.customer;
  b.sectionTitle('STC Claim Summary');
  b.kvRow('Job Number', bundle.job.job_number);
  b.kvRow('Installation Site', `${bundle.job.site_address}, ${bundle.job.suburb} ${bundle.job.state} ${bundle.job.postcode}`);
  b.kvRow('System Owner', cust ? `${cust.first_name} ${cust.last_name} (${cust.email})` : '-');
  b.kvRow('Claim Type', stcClaim.claim_type);
  b.kvRow('Calculated STCs', `${stcClaim.stc_count} STCs`);
  b.kvRow('STC Price Used', stcClaim.stc_price_used !== null ? money(stcClaim.stc_price_used) : 'Not set');
  b.kvRow('STC Claim Value', stcClaim.stc_price_used !== null ? money(stcClaim.stc_value) : 'To be confirmed');
  b.kvRow('REC Registry Ref', stcClaim.rec_registry_ref || 'Not yet submitted');
  b.kvRow('Claim Status', stcClaim.claim_status);

  b.sectionTitle('Accreditations & Approvals');
  b.kvRow('SAA Designer Accreditation', bundle.design?.designer_accreditation_no || 'Missing');
  b.kvRow('SAA Installer Accreditation', bundle.install?.installer_accreditation_no || 'Missing');
  b.kvRow(
    'DNSP Approval',
    bundle.dnsp
      ? `${bundle.dnsp.dnsps_name} | ${bundle.dnsp.status} | Ref: ${bundle.dnsp.application_ref || 'N/A'}`
      : 'Missing'
  );
  b.kvRow('Contract Signed At', bundle.contract?.signed_at || 'Missing');

  b.sectionTitle('Compliance Audit Checklist');
  b.tableRow(['Compliance Check', 'Status', 'Evidence Detail'], [185, 55, 260], true);
  for (const item of validationItems) {
    b.tableRow(
      [item.label, item.status, item.detail],
      [185, 55, 260],
      false,
      item.status === 'PASS' ? PASS_GREEN : FAIL_RED
    );
  }

  // Full 26-check pre-lodgement panel, not just the 9-item validation
  // above: the STC agent receiving this pack needs the same checks the
  // installer sees on the job, including the human sign-off. Rendered as
  // wrapped paragraphs (not the truncating table above) so the full detail
  // of every check survives. Passing all 26 does NOT guarantee CER
  // acceptance — the 12-month creation window, current CER rules and REC
  // Registry state must still be verified before lodging.
  b.sectionTitle(`Pre-Lodgement Checks (${preLodgement ? preLodgement.total : 26})`);
  if (!preLodgement) {
    b.paragraph(
      'Pre-lodgement panel was not evaluated for this export. Review the 26-check panel on the job before lodging — this pack alone does not confirm lodgement readiness.',
    );
  } else {
    b.kvRow(
      'Pre-Lodgement Result',
      `${preLodgement.passed} passed / ${preLodgement.failed} failed / ${preLodgement.notChecked} not checked / ${preLodgement.warnings} warnings (${preLodgement.total} checks)`,
      preLodgement.failed > 0 ? FAIL_RED : PASS_GREEN,
    );
    b.kvRow('Ready To Lodge', preLodgement.readyToLodge ? 'YES — no check failed' : 'NO — failed checks must be resolved first');
    b.kvRow(
      'Human Sign-Off',
      preLodgement.signoff
        ? `${preLodgement.signoff.signedBy} at ${preLodgement.signoff.signedAt} (${preLodgement.signoff.passed} passed, ${preLodgement.signoff.failed} failed at sign-off)`
        : 'Not signed off',
    );
    for (const check of preLodgement.checks) {
      const color = check.status === 'PASS' ? PASS_GREEN : check.status === 'FAIL' ? FAIL_RED : AMBER;
      b.paragraph(`${check.status} — ${check.label}: ${check.detail}`, 9, color);
    }
  }

  b.sectionTitle(`Equipment Serial Number Register (${bundle.equipment.length} Items)`);
  if (bundle.equipment.length === 0) {
    b.paragraph('No equipment serials recorded.');
  } else {
    b.tableRow(['Type', 'Brand / Model', 'Serial Number', 'Scanned At'], [75, 165, 155, 105], true);
    for (const eq of bundle.equipment) {
      b.tableRow(
        [eq.type, `${eq.brand} ${eq.model}`, eq.serial_number, eq.scanned_at.slice(0, 16).replace('T', ' ')],
        [75, 165, 155, 105]
      );
    }
  }

  b.sectionTitle(`Site Photo Evidence Manifest (${bundle.photos.length} Photos)`);
  if (bundle.photos.length === 0) {
    b.paragraph('No evidence photos uploaded.');
  } else {
    b.tableRow(['Category', 'GPS Coordinates', 'Taken At (UTC)', 'GPS Status'], [120, 165, 130, 85], true);
    for (const p of bundle.photos) {
      const gps = p.has_gps && p.gps_lat !== null && p.gps_lng !== null ? `${p.gps_lat.toFixed(5)}, ${p.gps_lng.toFixed(5)}` : 'GPS missing';
      b.tableRow(
        [p.category, gps, p.taken_at ? p.taken_at.slice(0, 16).replace('T', ' ') : 'Missing', p.has_gps ? 'VERIFIED' : 'WARNING'],
        [120, 165, 130, 85]
      );
    }
  }

  b.sectionTitle('Installer On-Site Declaration & Commissioning');
  const chk = bundle.install?.commissioning_checklist_json;
  b.kvRow(
    'Commissioning Checklist',
    chk
      ? `Isolators:${chk.isolators ? 'OK' : 'NO'} | Labels:${chk.labels ? 'OK' : 'NO'} | Earthing:${chk.earthing ? 'OK' : 'NO'} | Testing:${chk.testing ? 'OK' : 'NO'} | Monitoring:${chk.monitoring ? 'OK' : 'NO'}`
      : 'Incomplete'
  );
  b.kvRow('Installer Sign-Off', bundle.install?.installer_signature_name || 'Pending');
  b.kvRow('Signed At (UTC)', bundle.install?.installer_signed_at || 'Pending');

  b.footer(`SolarOps AU STC Evidence Pack | ${company.name} | ABN ${company.abn}`);
  return b.save();
}

export async function generateHandoverPdf(
  company: Company,
  bundle: JobBundle,
  handover: HandoverRecord
): Promise<Uint8Array> {
  const b = new PdfBuilder();
  await b.init();
  b.drawHeader(company, 'CUSTOMER HANDOVER PACK', `${bundle.job.job_number}`);

  const cust = bundle.customer;
  b.sectionTitle('Installation Summary');
  b.kvRow('Customer', cust ? `${cust.first_name} ${cust.last_name}` : '-');
  b.kvRow('Site Address', `${bundle.job.site_address}, ${bundle.job.suburb} ${bundle.job.state} ${bundle.job.postcode}`);
  b.kvRow('Install Date', bundle.install?.install_date || bundle.job.scheduled_date || 'Recorded');
  b.kvRow('System Capacity', bundle.design ? `${bundle.design.system_kw} kW Solar${bundle.design.battery_kwh > 0 ? ` + ${bundle.design.battery_kwh} kWh Battery` : ''}` : '-');
  b.kvRow('DNSP & Approved Export', bundle.dnsp ? `${bundle.dnsp.dnsps_name} (${bundle.dnsp.export_limit_approved_kw ?? bundle.dnsp.export_limit_requested_kw} kW)` : '-');
  b.kvRow('As-Built SLD Reference', bundle.design?.single_line_diagram_url || 'Attached in job dossier');

  b.sectionTitle('As-Built Equipment & Serial Numbers');
  if (bundle.equipment.length === 0) {
    b.paragraph('No serials captured.');
  } else {
    b.tableRow(['Category', 'Brand / Model', 'Serial Number'], [90, 210, 200], true);
    for (const eq of bundle.equipment) {
      b.tableRow([eq.type, `${eq.brand} ${eq.model}`, eq.serial_number], [90, 210, 200]);
    }
  }

  b.sectionTitle('Commissioning & Compliance Verification');
  b.kvRow('SAA Accredited Installer', bundle.install?.installer_accreditation_no || '-');
  b.kvRow('SAA Accredited Designer', bundle.design?.designer_accreditation_no || '-');
  b.kvRow('Commissioning Notes', bundle.install?.commissioning_notes || 'System tested and commissioned per AS/NZS 5033 & AS/NZS 4777.2.');

  b.sectionTitle('Warranty, Monitoring & Ongoing Service');
  b.kvRow('Workmanship Warranty', `${handover.warranty_years} Years`);
  b.kvRow('Monitoring Platform', handover.monitoring_platform || 'Provided separately by installer');
  b.kvRow('Monitoring Username', handover.monitoring_username || 'Customer-managed');
  b.kvRow('Monitoring Password', 'Not stored in SolarOps — customer sets/receives it separately');
  b.kvRow('Service & Support Contact', handover.service_contact || `${company.phone} / ${company.email}`);
  b.kvRow('Next Recommended Service', handover.next_service_due || '12 months from commissioning');

  if (handover.manuals_list_json && handover.manuals_list_json.length > 0) {
    b.sectionTitle('Included Equipment Manuals & Datasheets');
    for (const m of handover.manuals_list_json) {
      b.paragraph(`- ${m}`);
    }
  }

  b.footer(`SolarOps AU Customer Handover Pack | ${company.name} | ABN ${company.abn}`);
  return b.save();
}

export async function generateInvoicePdf(
  company: Company,
  bundle: JobBundle,
  invoice: InvoiceRecord
): Promise<Uint8Array> {
  const b = new PdfBuilder();
  await b.init();
  b.drawHeader(company, 'TAX INVOICE', `${invoice.invoice_number}`);

  const cust = bundle.customer;
  b.sectionTitle('Invoice Details');
  b.kvRow('Tax Invoice Number', invoice.invoice_number);
  b.kvRow('Job Reference', bundle.job.job_number);
  b.kvRow('Bill To', cust ? `${cust.first_name} ${cust.last_name}` : '-');
  b.kvRow('Site Address', `${bundle.job.site_address}, ${bundle.job.suburb} ${bundle.job.state} ${bundle.job.postcode}`);
  b.kvRow('Invoice Status', invoice.status);
  b.kvRow('Due Date', invoice.due_date || 'Upon receipt');
  if (invoice.xero_invoice_id) {
    b.kvRow('Xero Invoice ID', invoice.xero_invoice_id);
  }
  if (invoice.paid_at) {
    b.kvRow('Paid On', `${invoice.paid_at.slice(0, 10)} (${invoice.payment_method || 'Recorded'})`);
  }

  b.sectionTitle('Summary of Charges (AUD)');
  b.tableRow(['Description', 'Amount (AUD)'], [380, 120], true);
  b.tableRow(
    [
      `Solar & Battery Supply & Installation — Job ${bundle.job.job_number} (ex GST)`,
      money(invoice.amount),
    ],
    [380, 120]
  );
  b.tableRow(['GST (10%)', money(invoice.gst)], [380, 120]);
  if (invoice.gross_amount !== null && invoice.gross_amount !== undefined) {
    b.kvRow('Invoice Type', invoice.invoice_kind || 'FINAL');
    b.kvRow('Gross Amount (incl. GST)', money(Number(invoice.gross_amount)));
  }
  if (Number(invoice.deposit_applied || 0) > 0) {
    b.tableRow(['Less deposit already paid', `-${money(Number(invoice.deposit_applied))}`], [380, 120]);
  }
  b.tableRow(['TOTAL DUE (incl. GST)', money(invoice.total)], [380, 120], true, NAVY);
  if (Number(invoice.amount_paid || 0) > 0) {
    b.kvRow('Amount Paid', money(Number(invoice.amount_paid)));
  }
  if (invoice.balance_due !== null && invoice.balance_due !== undefined) {
    b.kvRow('Balance Due', money(Number(invoice.balance_due)));
  }
  const paymentLines = [
    company.payment_account_name ? `Account name: ${company.payment_account_name}` : '',
    company.payment_bank_name ? `Bank: ${company.payment_bank_name}` : '',
    company.payment_bsb ? `BSB: ${company.payment_bsb}` : '',
    company.payment_account_number ? `Account number: ${company.payment_account_number}` : '',
    company.payment_link_url ? `Pay online: ${company.payment_link_url}` : '',
    `Reference: ${company.payment_reference_prefix || ''}${invoice.invoice_number}`,
  ].filter(Boolean);
  if (paymentLines.length > 1) {
    b.sectionTitle('Payment Details');
    for (const line of paymentLines) b.kvRow('', line);
  }

  b.footer(`Tax Invoice issued by ${company.name} | ABN ${company.abn}`);
  return b.save();
}

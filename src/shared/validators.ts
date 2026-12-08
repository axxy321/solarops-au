import { z } from 'zod';
import { containsPasswordLikeText } from './monitoring.ts';

const auStateEnum = z.enum(['NSW', 'QLD', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT']);
const postcodeSchema = z.string().regex(/^\d{4}$/, 'Australian postcode must be 4 digits');

/**
 * Australian ABN format/checksum validation only.
 *
 * This is the published weighted mod-89 checksum: subtract 1 from the
 * first digit, multiply by [10,1,3,5,7,9,11,13,15,17,19], and require
 * the total to divide exactly by 89. It proves the number is a
 * well-formed ABN; it does NOT prove the ABN is registered, active, or
 * belongs to this business — that would require ABN Lookup, which is
 * not configured. UI copy must say checksum/format, never "verified
 * with ABN Lookup".
 */
export const ABN_CHECKSUM_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19] as const;
export const ABN_INVALID_MESSAGE =
  'Enter a valid Australian ABN: 11 digits passing the ABN checksum (format/checksum check only, not an ABN Lookup registration check).';

export function normalizeAbn(value: unknown): string {
  return String(value ?? '').replace(/[\s-]+/g, '');
}

export function isValidAbnChecksum(value: unknown): boolean {
  const abn = normalizeAbn(value);
  if (!/^\d{11}$/.test(abn)) return false;
  const digits = abn.split('').map(Number);
  digits[0] -= 1;
  const total = digits.reduce((sum, digit, i) => sum + digit * ABN_CHECKSUM_WEIGHTS[i], 0);
  return total % 89 === 0;
}

const abnSchema = z
  .string()
  .transform((v) => normalizeAbn(v))
  .refine((v) => isValidAbnChecksum(v), ABN_INVALID_MESSAGE);

export const createCompanySchema = z.object({
  full_name: z.string().trim().min(2, 'Your full name is required'),
  name: z.string().trim().min(2, 'Business name is required'),
  abn: abnSchema,
  phone: z.string().trim().min(8, 'Valid Australian phone number is required'),
  email: z.string().trim().email('Valid business email is required'),
  address: z.string().trim().min(3, 'Street address is required'),
  suburb: z.string().trim().min(2, 'Suburb is required'),
  state: auStateEnum,
  postcode: postcodeSchema,
  saa_cec_details: z.string().trim().optional().default(''),
  netcc_number: z.string().trim().optional().default(''),
  netcc_status: z.enum(['NOT_REGISTERED', 'PENDING', 'APPROVED']).optional().default('NOT_REGISTERED'),
});

export const updateCompanySchema = createCompanySchema.omit({ full_name: true }).partial().extend({
  stc_price_aud: z.number().min(0).max(100).nullable().optional(),
  payment_bank_name: z.string().trim().max(120).optional(),
  payment_account_name: z.string().trim().max(160).optional(),
  payment_bsb: z.string().trim().max(20).optional(),
  payment_account_number: z.string().trim().max(40).optional(),
  payment_reference_prefix: z.string().trim().max(40).optional(),
  payment_link_url: z.string().trim().url().or(z.literal('')).optional(),
  // Per-company Xero chart-of-accounts codes. No defaults: each installer
  // must enter codes from their own Xero organisation.
  xero_sales_account_code: z.string().trim().max(50).optional(),
  xero_bank_account_code: z.string().trim().max(50).optional(),
});

export const inviteMemberSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  role: z.enum(['ADMIN', 'SALES', 'DESIGNER', 'INSTALLER', 'OFFICE', 'VIEWER']),
});

export const accreditationSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name is required'),
  saa_accreditation_no: z.string().trim().min(3, 'SAA accreditation number is required'),
  accreditation_type: z.enum(['DESIGN', 'INSTALL', 'BATTERY', 'DESIGN_INSTALL']),
  expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expiry date must be YYYY-MM-DD'),
  licence_number: z.string().trim().min(2, 'Electrical/contractor licence number is required'),
  user_id: z.string().uuid().nullable().optional(),
});

export const equipmentLibrarySchema = z.object({
  type: z.enum(['PANEL', 'INVERTER', 'BATTERY', 'OTHER']),
  brand: z.string().trim().min(1, 'Brand is required'),
  model: z.string().trim().min(1, 'Model is required'),
  capacity_value: z.number().min(0),
  cec_approved: z.boolean().default(true),
  cec_listing_ref: z.string().trim().optional().default(''),
  unit_cost_aud: z.number().min(0),
  warranty_years: z.number().int().min(1).max(30).default(10),
});

export const priceBookSchema = z.object({
  category: z.enum(['LABOUR', 'TRAVEL', 'ADDER', 'OTHER']),
  name: z.string().trim().min(2, 'Item name is required'),
  unit: z.string().trim().min(1, 'Unit is required'),
  unit_price_aud: z.number().min(0),
  gst_applicable: z.boolean().default(true),
});

export const customerSchema = z.object({
  first_name: z.string().trim().min(1, 'First name is required'),
  last_name: z.string().trim().min(1, 'Last name is required'),
  email: z.string().trim().email('Valid customer email is required'),
  phone: z.string().trim().min(8, 'Valid phone number is required'),
  address: z.string().trim().min(3, 'Address is required'),
  suburb: z.string().trim().min(2, 'Suburb is required'),
  state: auStateEnum,
  postcode: postcodeSchema,
  property_type: z.enum(['RESIDENTIAL', 'COMMERCIAL', 'STRATA', 'RURAL']).default('RESIDENTIAL'),
  notes: z.string().optional().default(''),
});

/**
 * Customer edits reuse the create schema's field rules, but every field
 * is optional and NOTHING has a default (round 3, bug 9). A naive
 * `customerSchema.partial()` would still apply the create defaults —
 * `property_type: 'RESIDENTIAL'`, `notes: ''` — so editing just an
 * address would silently reset the property type and wipe the notes.
 * Written out explicitly so a partial update only ever writes the
 * fields the client actually sent.
 */
export const updateCustomerSchema = z.object({
  first_name: z.string().trim().min(1, 'First name is required').optional(),
  last_name: z.string().trim().min(1, 'Last name is required').optional(),
  email: z.string().trim().email('Valid customer email is required').optional(),
  phone: z.string().trim().min(8, 'Valid phone number is required').optional(),
  address: z.string().trim().min(3, 'Address is required').optional(),
  suburb: z.string().trim().min(2, 'Suburb is required').optional(),
  state: auStateEnum.optional(),
  postcode: postcodeSchema.optional(),
  property_type: z.enum(['RESIDENTIAL', 'COMMERCIAL', 'STRATA', 'RURAL']).optional(),
  notes: z.string().optional(),
});

export const createJobSchema = z.object({
  customer_id: z.string().uuid('Customer selection is required'),
  source: z.string().trim().optional().default('Direct'),
  site_address: z.string().trim().min(3, 'Site address is required'),
  suburb: z.string().trim().min(2, 'Suburb is required'),
  state: auStateEnum,
  postcode: postcodeSchema,
  dnsps_name: z.string().trim().optional().default(''),
  phase_type: z.enum(['SINGLE', 'THREE']).default('SINGLE'),
  existing_system_kw: z.number().min(0).default(0),
  notes: z.string().optional().default(''),
});

export interface SurveyCompletionInput {
  roof_type?: string | null;
  roof_pitch?: number | null;
  roof_azimuth?: string | null;
  meter_number?: string | null;
  phase_type?: string | null;
  survey_date?: string | null;
}

/** Reasons a survey cannot yet be marked complete. Partial saving is allowed. */
export function surveyCompletionBlockers(
  input: SurveyCompletionInput,
  hasSavedDesign?: boolean
): string[] {
  const blockers: string[] = [];
  if (!input.roof_type?.trim() || input.roof_type.trim().length < 2) blockers.push('Roof type is required');
  if (input.roof_pitch === null || input.roof_pitch === undefined || !Number.isFinite(Number(input.roof_pitch)) || Number(input.roof_pitch) < 0 || Number(input.roof_pitch) > 85) {
    blockers.push('Roof pitch (0–85 degrees) is required');
  }
  if (!input.roof_azimuth?.trim()) blockers.push('Roof azimuth / orientation is required');
  if (!input.meter_number?.trim() || input.meter_number.trim().length < 3) {
    blockers.push('Meter / NMI number is required');
  }
  if (input.phase_type !== 'SINGLE' && input.phase_type !== 'THREE') blockers.push('Supply phase is required');
  if (!input.survey_date || !/^\d{4}-\d{2}-\d{2}$/.test(input.survey_date)) blockers.push('Survey date is required');
  if (hasSavedDesign === false) blockers.push('System design is not saved yet — save the design first');
  return blockers;
}

export const siteSurveySchema = z
  .object({
    roof_type: z.string().trim().optional().default(''),
    roof_pitch: z.number().min(0).max(85).nullable().optional().default(null),
    roof_azimuth: z.string().trim().optional().default(''),
    shading_notes: z.string().optional().default(''),
    switchboard_photo_url: z.string().optional().default(''),
    meter_number: z.string().trim().optional().default(''),
    phase_type: z.enum(['SINGLE', 'THREE']).default('SINGLE'),
    survey_date: z
      .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal(''), z.null()])
      .optional()
      .default(null)
      .transform((v) => v || null),
    is_complete: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    if (!value.is_complete) return;
    for (const message of surveyCompletionBlockers(value)) {
      ctx.addIssue({ code: 'custom', message: `Survey cannot be marked complete: ${message}.` });
    }
  });

export const designSchema = z.object({
  panel_model: z.string().trim().min(2, 'Panel model is required'),
  panel_qty: z.number().int().min(1, 'At least 1 panel required'),
  panel_kw_each: z.number().min(0.1).max(2),
  inverter_model: z.string().trim().min(2, 'Inverter model is required'),
  inverter_kw: z.number().min(0.5).max(200),
  inverter_qty: z.number().int().min(1).default(1),
  battery_model: z.string().trim().optional().default(''),
  battery_kwh: z.number().min(0).default(0),
  battery_qty: z.number().int().min(0).default(0),
  string_config: z.string().trim().optional().default(''),
  export_limit_kw: z.number().min(0).default(5),
  single_line_diagram_url: z.string().optional().default(''),
  designer_id: z.string().uuid().nullable().optional(),
  designer_accreditation_no: z.string().trim().min(2, 'Designer SAA accreditation number is required'),
  design_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const createQuoteSchema = z.object({
  panel_cost: z.number().min(0),
  inverter_cost: z.number().min(0),
  battery_cost: z.number().min(0).default(0),
  labour_cost: z.number().min(0),
  other_cost: z.number().min(0).default(0),
  state_scheme_value: z.number().min(0).default(0),
  install_year: z.number().int().min(2026).max(2035).default(new Date().getFullYear()),
  /**
   * Optional expected install / certification date. When given, the quote's
   * STCs are priced at the CER factor in force on this exact date and the
   * install year is taken from it; when blank, STCs price as of 1 June of
   * install_year. A quote is priced before the install date exists, so the
   * date is expected, not confirmed — the pre-lodgement re-check still
   * recomputes against the recorded install date before lodging.
   */
  expected_install_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected install date must be YYYY-MM-DD')
    .refine(
      (d) => {
        const y = Number(d.slice(0, 4));
        return y >= 2026 && y <= 2035;
      },
      { message: 'Expected install date must be between 2026 and 2035' },
    )
    .nullable()
    .optional(),
  valid_until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const signContractSchema = z.object({
  quote_id: z.string().uuid(),
  signer_name: z.string().trim().min(2, 'Customer full legal name is required'),
  signer_email: z.string().trim().email('Valid signer email is required'),
  consent_checked: z.literal(true, { message: 'Customer consent checkbox must be ticked' }),
  deposit_amount: z.number().min(0),
  terms_version: z.string().trim().default('v1.0-AU-NETCC'),
});

export const updateDepositSchema = z.object({
  deposit_paid: z.boolean(),
  deposit_paid_at: z.string().nullable().optional(),
  deposit_waived: z.boolean().default(false),
  deposit_waived_reason: z.string().trim().optional().default(''),
});

export const dnspSchema = z.object({
  dnsps_name: z.string().trim().min(2, 'DNSP name is required'),
  application_ref: z.string().trim().optional().default(''),
  status: z.enum(['NOT_STARTED', 'SUBMITTED', 'WAITING_INFO', 'APPROVED', 'REJECTED', 'NOT_REQUIRED']),
  not_required_reason: z.string().trim().optional().default(''),
  export_limit_requested_kw: z.number().min(0),
  export_limit_approved_kw: z.number().min(0).nullable().optional(),
  required_docs_checked_json: z.record(z.string(), z.boolean()).default({}),
  notes: z.string().optional().default(''),
});

export const scheduleInstallSchema = z.object({
  assigned_installer_id: z.string().uuid('Accredited installer is required'),
  scheduled_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Scheduled date required'),
});

export const installUpdateSchema = z.object({
  commissioning_notes: z.string().optional().default(''),
  commissioning_checklist_json: z.object({
    isolators: z.boolean(),
    labels: z.boolean(),
    earthing: z.boolean(),
    testing: z.boolean(),
    monitoring: z.boolean(),
  }),
  installer_signature_name: z.string().trim().optional().default(''),
  installer_signature_data: z.string().optional().default(''),
  stc_documents_json: z.object({
    designer_installer_statement: z.boolean(),
    retailer_statement: z.boolean(),
    electrical_safety_certificate: z.boolean(),
    wa_notice_of_completion: z.boolean(),
    assignment_form_or_owner_rights: z.boolean(),
  }).optional(),
});

export const serialItemSchema = z.object({
  type: z.enum(['PANEL', 'INVERTER', 'BATTERY', 'OTHER']),
  brand: z.string().trim().min(1, 'Brand is required'),
  model: z.string().trim().min(1, 'Model is required'),
  serial_number: z.string().trim().min(3, 'Serial number is required'),
  quantity: z.number().int().min(1).default(1),
});

export const stcUpdateSchema = z.object({
  claim_type: z.enum(['SOLAR', 'BATTERY', 'BOTH']).default('SOLAR'),
  rec_registry_ref: z.string().trim().optional().default(''),
  claim_status: z.enum(['NOT_READY', 'READY', 'SUBMITTED', 'APPROVED', 'FAILED']),
  failure_reason: z.string().trim().optional().default(''),
  /** Human pre-lodgement sign-off: the signer reviewed all 26 checks in the panel. */
  pre_lodgement_signoff: z.boolean().optional().default(false),
});

export const stateSchemeUpsertSchema = z.object({
  scheme_name: z.string().trim().min(2),
  eligible: z.boolean(),
  ineligible_reason: z.string().trim().optional().default(''),
  amount: z.number().min(0).default(0),
  status: z.enum(['NOT_STARTED', 'APPLIED', 'APPROVED', 'REJECTED', 'NOT_APPLICABLE']).default('NOT_STARTED'),
  application_ref: z.string().trim().optional().default(''),
  scheme_details_json: z.record(z.string(), z.unknown()).default({}),
  notes: z.string().optional().default(''),
});

const monitoringNonSecret = (label: string) =>
  z
    .string()
    .trim()
    .max(200)
    .optional()
    .default('')
    .refine((value) => !containsPasswordLikeText(value), {
      message: `${label} must not contain a password or secret. Passwords are never stored in SolarOps.`,
    });

export const handoverSchema = z.object({
  warranty_years: z.number().int().min(1).max(30).default(10),
  // Non-secret only. The legacy monitoring_login_details field is not
  // accepted here; Zod strips it and the route never persists it.
  monitoring_platform: monitoringNonSecret('Monitoring platform'),
  monitoring_username: monitoringNonSecret('Monitoring username'),
  service_contact: z.string().trim().min(3, 'Service contact is required'),
  next_service_due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  manuals_list_json: z.array(z.string()).default([]),
});

export const invoiceCreateSchema = z.object({
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  kind: z.enum(['DEPOSIT','PROGRESS','FINAL']).default('FINAL'),
  gross_amount: z.number().positive().optional(),
  apply_deposit: z.boolean().default(true),
  notes: z.string().trim().max(500).optional().default(''),
});

export const invoicePaySchema = z.object({
  payment_method: z.string().trim().min(2, 'Payment method is required'),
  paid_at: z.string().min(10),
  amount: z.number().positive().optional(),
  reference: z.string().trim().max(160).optional().default(''),
});
export const invoiceCreditSchema = z.object({
  kind: z.enum(['CREDIT','REFUND']),
  amount: z.number().positive(),
  reason: z.string().trim().min(3),
  reference: z.string().trim().max(160).optional().default(''),
  invoice_id: z.string().uuid().nullable().optional(),
});
export const acceptanceLinkSchema = z.object({
  purpose: z.enum(['QUOTE','CONTRACT']),
  quote_id: z.string().uuid().optional(),
  recipient_email: z.string().trim().email().optional(),
  expires_in_days: z.number().int().min(1).max(30).default(14),
});
export const publicAcceptanceSchema = z.object({
  signer_name: z.string().trim().min(2),
  signer_email: z.string().trim().email(),
  consent_checked: z.literal(true),
});
export const leadTaskSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  job_id: z.string().uuid().nullable().optional(),
  assigned_user_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2),
  due_at: z.string().min(10),
  notes: z.string().optional().default(''),
});
export const communicationLogSchema = z.object({
  customer_id: z.string().uuid().nullable().optional(),
  job_id: z.string().uuid().nullable().optional(),
  channel: z.enum(['EMAIL','SMS','PHONE','NOTE','PORTAL']),
  direction: z.enum(['OUTBOUND','INBOUND','INTERNAL']).default('OUTBOUND'),
  subject: z.string().trim().max(200).optional().default(''),
  body: z.string().trim().min(1).max(5000),
  recipient: z.string().trim().max(200).optional().default(''),
});
export const scheduleEventSchema = z.object({
  job_id: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(2),
  starts_at: z.string().min(10),
  ends_at: z.string().min(10),
  crew_user_ids: z.array(z.string().uuid()).default([]),
  location: z.string().trim().max(300).optional().default(''),
  notes: z.string().optional().default(''),
});
export const inventoryItemSchema = z.object({
  equipment_library_id: z.string().uuid().nullable().optional(),
  sku: z.string().trim().max(80).optional().default(''),
  name: z.string().trim().min(2),
  quantity_on_hand: z.number().int().min(0).default(0),
  unit_cost_aud: z.number().min(0).default(0),
  reorder_level: z.number().int().min(0).default(0),
  supplier: z.string().trim().max(160).optional().default(''),
});
export const inventoryReservationSchema = z.object({
  inventory_item_id: z.string().uuid(),
  job_id: z.string().uuid(),
  quantity: z.number().int().positive(),
});
export const memberUpdateSchema = z.object({
  role: z.enum(['OWNER','ADMIN','SALES','DESIGNER','INSTALLER','OFFICE','VIEWER']).optional(),
  is_active: z.boolean().optional(),
});
export const dataRequestSchema = z.object({
  kind: z.enum(['EXPORT','DELETE']),
  notes: z.string().trim().max(1000).optional().default(''),
});

export const serviceCreateSchema = z.object({
  job_id: z.string().uuid(),
  service_type: z.enum(['WARRANTY_CHECK', 'BATTERY_HEALTH', 'INVERTER_REPLACEMENT']),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().optional().default(''),
  assigned_user_id: z.string().uuid().nullable().optional(),
  scheduled_at: z.string().nullable().optional(),
  estimated_cost_aud: z.number().min(0).optional(),
  actual_cost_aud: z.number().min(0).optional(),
  warranty_claim_ref: z.string().trim().max(120).optional(),
});

export const complaintCreateSchema = z.object({
  job_id: z.string().uuid().nullable().optional(),
  category: z.string().trim().min(2, 'Complaint category is required'),
  description: z.string().trim().min(5, 'Complaint description is required'),
  coordinator_name: z.string().trim().min(2, 'Assigned coordinator name is required'),
});

export const referenceZoneSchema = z.object({
  postcode_prefix_or_state: z.string().trim().min(1),
  zone: z.number().int().min(1).max(4),
  rating: z.number().min(0.5).max(3),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const referenceDeemingSchema = z.object({
  install_year: z.number().int().min(2020).max(2040),
  deeming_years: z.number().int().min(0).max(15),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const referenceBatterySchema = z.object({
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  stc_per_kwh: z.number().min(0).max(50),
  max_kwh_tier_rules_json: z
    .array(z.object({ upToKwh: z.number().positive(), multiplier: z.number().min(0).max(2) }))
    .default([]),
  notes: z.string().optional().default(''),
});

export const referenceDnspSchema = z.object({
  dnsps_name: z.string().trim().min(2),
  state: auStateEnum,
  standard_export_limit_single_kw: z.number().min(0),
  standard_export_limit_three_kw: z.number().min(0),
  portal_url: z.string().trim().optional().default(''),
  required_docs_json: z.array(z.string()).default([]),
  typical_days_min: z.number().int().min(1).max(120),
  typical_days_max: z.number().int().min(1).max(180),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
});

export const referenceStateSchemeSchema = z.object({
  scheme_name: z.string().trim().min(2),
  state: auStateEnum,
  description: z.string().trim().min(4),
  eligibility_rules_json: z.record(z.string(), z.unknown()).default({}),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effective_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  is_active: z.boolean(),
});

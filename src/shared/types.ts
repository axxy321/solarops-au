export type UserRole =
  | 'OWNER'
  | 'ADMIN'
  | 'SALES'
  | 'DESIGNER'
  | 'INSTALLER'
  | 'OFFICE'
  | 'VIEWER';

export type JobStatus =
  | 'LEAD'
  | 'SURVEY'
  | 'QUOTE'
  | 'CONTRACT'
  | 'DNSP_PENDING'
  | 'DNSP_APPROVED'
  | 'SCHEDULED'
  | 'INSTALLING'
  | 'EVIDENCE_REVIEW'
  | 'STC_READY'
  | 'STC_SUBMITTED'
  | 'HANDOVER_DONE'
  | 'INVOICED'
  | 'PAID'
  | 'SERVICE'
  | 'CANCELLED';

export type QuoteStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'DECLINED';
export type DnspStatus = 'NOT_STARTED' | 'SUBMITTED' | 'WAITING_INFO' | 'APPROVED' | 'REJECTED' | 'NOT_REQUIRED';
export type EquipmentType = 'PANEL' | 'INVERTER' | 'BATTERY' | 'OTHER';
export type PhotoCategory =
  | 'ROOF'
  | 'MID_INSTALL'
  | 'TESTING'
  | 'INSTALLER_SELFIE'
  | 'SWITCHBOARD'
  | 'SERIAL_LABEL'
  | 'COMMISSIONING'
  | 'INSTALLER_SETUP'
  | 'INSTALLER_MID'
  | 'INSTALLER_COMMISSIONING'
  | 'COMPLETION'
  | 'LABELLING_METER_BOX'
  | 'LABELLING_SWITCHBOARD'
  | 'LABELLING_BATTERY';

export type StcClaimType = 'SOLAR' | 'BATTERY' | 'BOTH';
export type StcClaimStatus = 'NOT_READY' | 'READY' | 'SUBMITTED' | 'APPROVED' | 'FAILED';
export type InvoiceStatus = 'DRAFT' | 'SENT' | 'PARTIALLY_PAID' | 'PAID' | 'OVERDUE' | 'VOID';
export type ServiceType = 'WARRANTY_CHECK' | 'BATTERY_HEALTH' | 'INVERTER_REPLACEMENT';
export type ServiceStatus = 'OPEN' | 'SCHEDULED' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
export type ComplaintStatus = 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
export type PhaseType = 'SINGLE' | 'THREE';
export type AustralianState = 'NSW' | 'QLD' | 'VIC' | 'SA' | 'WA' | 'TAS' | 'ACT' | 'NT';

export const JOB_STAGE_ORDER: JobStatus[] = [
  'LEAD',
  'SURVEY',
  'QUOTE',
  'CONTRACT',
  'DNSP_PENDING',
  'DNSP_APPROVED',
  'SCHEDULED',
  'INSTALLING',
  'EVIDENCE_REVIEW',
  'STC_READY',
  'STC_SUBMITTED',
  'HANDOVER_DONE',
  'INVOICED',
  'PAID',
  'SERVICE',
];

export const FORCED_INSTALL_PHOTO_CATEGORIES: PhotoCategory[] = [
  'INSTALLER_SETUP',
  'INSTALLER_MID',
  'INSTALLER_COMMISSIONING',
  'COMPLETION',
  'SERIAL_LABEL',
];

export const BATTERY_LABELLING_PHOTO_CATEGORIES: PhotoCategory[] = [
  'LABELLING_METER_BOX',
  'LABELLING_SWITCHBOARD',
  'LABELLING_BATTERY',
];

export function requiredStcPhotoCategories(hasBattery: boolean): PhotoCategory[] {
  return hasBattery
    ? [...FORCED_INSTALL_PHOTO_CATEGORIES, ...BATTERY_LABELLING_PHOTO_CATEGORIES]
    : [...FORCED_INSTALL_PHOTO_CATEGORIES];
}

export interface StcDocumentsChecklist {
  designer_installer_statement: boolean;
  retailer_statement: boolean;
  electrical_safety_certificate: boolean;
  wa_notice_of_completion: boolean;
  assignment_form_or_owner_rights: boolean;
}

export interface BillingAccess {
  allowed: boolean;
  code: string;
  reason: string;
  status: string;
  planId: string | null;
  accessUntil: string | null;
  grandfathered?: boolean;
  warning?: string;
}

export interface Company {
  id: string;
  name: string;
  abn: string;
  phone: string;
  email: string;
  address: string;
  suburb: string;
  state: string;
  postcode: string;
  saa_cec_details: string;
  netcc_number: string;
  netcc_status: string;
  stc_price_aud: number | null;
  paddle_customer_id: string | null;
  paddle_subscription_id: string | null;
  subscription_plan: string;
  subscription_status: string;
  xero_connected: boolean;
  xero_tenant_id: string | null;
  logo_url: string | null;
  next_job_seq: number;
  next_invoice_seq: number;
  payment_bank_name?: string;
  payment_account_name?: string;
  payment_bsb?: string;
  payment_account_number?: string;
  payment_reference_prefix?: string;
  payment_link_url?: string;
  xero_sales_account_code?: string;
  xero_bank_account_code?: string;
  trial_started_at?: string | null;
  trial_ends_at?: string | null;
  subscription_current_period_end?: string | null;
  subscription_cancel_at?: string | null;
  subscription_past_due_since?: string | null;
  billing_grace_until?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CompanyUser {
  id: string;
  company_id: string;
  auth_id: string;
  full_name: string;
  email: string;
  role: UserRole;
  phone: string;
  is_active: boolean;
  created_at: string;
}

export interface TeamInvite {
  id: string;
  company_id: string;
  email: string;
  role: UserRole;
  invited_by: string | null;
  token: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED';
  expires_at: string;
  created_at: string;
}

export interface Accreditation {
  id: string;
  company_id: string;
  user_id: string | null;
  full_name: string;
  saa_accreditation_no: string;
  accreditation_type: 'DESIGN' | 'INSTALL' | 'BATTERY' | 'DESIGN_INSTALL';
  expiry_date: string;
  licence_number: string;
  is_active: boolean;
  created_at: string;
}

export interface EquipmentLibraryItem {
  id: string;
  company_id: string;
  type: EquipmentType;
  brand: string;
  model: string;
  capacity_value: number;
  cec_approved: boolean;
  cec_listing_ref: string;
  unit_cost_aud: number;
  warranty_years: number;
  is_active: boolean;
  created_at: string;
}

export interface PriceBookItem {
  id: string;
  company_id: string;
  category: 'LABOUR' | 'TRAVEL' | 'ADDER' | 'OTHER';
  name: string;
  unit: string;
  unit_price_aud: number;
  gst_applicable: boolean;
  is_active: boolean;
  created_at: string;
}

export interface Customer {
  id: string;
  company_id: string;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  address: string;
  suburb: string;
  state: string;
  postcode: string;
  property_type: string;
  notes: string;
  deleted_at: string | null;
  created_at: string;
}

export interface Job {
  id: string;
  company_id: string;
  customer_id: string;
  job_number: string;
  status: JobStatus;
  source: string;
  site_address: string;
  suburb: string;
  state: string;
  postcode: string;
  dnsps_name: string;
  phase_type: PhaseType;
  existing_system_kw: number;
  notes: string;
  assigned_installer_id: string | null;
  assigned_designer_id: string | null;
  scheduled_date: string | null;
  archived_at: string | null;
  created_at: string;
  created_by: string | null;
  customer?: Customer;
}

export interface SiteSurvey {
  id: string;
  company_id: string;
  job_id: string;
  roof_type: string;
  roof_pitch: number;
  roof_azimuth: string;
  shading_notes: string;
  switchboard_photo_url: string;
  meter_number: string;
  phase_type: PhaseType;
  surveyor_id: string | null;
  survey_date: string | null;
  photos_json: Array<{ storage_path: string; caption?: string; gps_lat?: number; gps_lng?: number; taken_at?: string }>;
  is_complete: boolean;
  created_at: string;
  updated_at: string;
}

export interface Design {
  id: string;
  company_id: string;
  job_id: string;
  system_kw: number;
  panel_model: string;
  panel_qty: number;
  panel_kw_each: number;
  inverter_model: string;
  inverter_kw: number;
  inverter_qty: number;
  battery_model: string;
  battery_kwh: number;
  battery_qty: number;
  string_config: string;
  export_limit_kw: number;
  single_line_diagram_url: string;
  designer_id: string | null;
  designer_accreditation_no: string;
  design_date: string | null;
  created_at: string;
  updated_at: string;
}

export interface QuoteCalculationBreakdown {
  zone: number | null;
  zoneRating: number | null;
  deemingYears: number | null;
  installYear: number;
  /** Expected install / certification date the quote was priced as of, when the installer entered one. Absent on quotes created before this field existed. */
  expectedInstallDate?: string | null;
  /** The date the STCs were priced as of: the expected install date, else 1 June of the install year. Absent on quotes created before this field existed. */
  asOfDate?: string;
  solarFormula: string;
  batteryFormula: string;
  stcPricePending: boolean;
}

export interface Quote {
  id: string;
  company_id: string;
  job_id: string;
  version: number;
  system_kw: number;
  panel_cost: number;
  inverter_cost: number;
  battery_cost: number;
  labour_cost: number;
  other_cost: number;
  subtotal: number;
  stc_count: number;
  stc_price_used: number | null;
  stc_value: number;
  battery_stc_count: number;
  battery_stc_value: number;
  state_scheme_value: number;
  total_discount: number;
  total_payable: number;
  calculation_breakdown_json: QuoteCalculationBreakdown;
  valid_until: string | null;
  status: QuoteStatus;
  pdf_url: string;
  sent_at: string | null;
  accepted_at: string | null;
  snapshot_json?: Record<string, unknown> | null;
  snapshot_hash?: string | null;
  snapshot_version?: string | null;
  accepted_via?: 'CUSTOMER_LINK' | 'STAFF_RECORDED' | null;
  accepted_by_name?: string | null;
  created_at: string;
}

export interface Contract {
  id: string;
  company_id: string;
  job_id: string;
  quote_id: string | null;
  contract_pdf_url: string;
  signed_at: string | null;
  signer_name: string;
  signer_email: string;
  consent_checked: boolean;
  deposit_amount: number;
  deposit_paid: boolean;
  deposit_paid_at: string | null;
  deposit_waived: boolean;
  deposit_waived_reason: string;
  terms_version: string;
  snapshot_json?: Record<string, unknown> | null;
  snapshot_hash?: string | null;
  snapshot_version?: string | null;
  accepted_via?: 'CUSTOMER_LINK' | 'STAFF_RECORDED' | null;
  created_at: string;
}

export interface DnspApplication {
  id: string;
  company_id: string;
  job_id: string;
  dnsps_name: string;
  application_ref: string;
  submitted_at: string | null;
  status: DnspStatus;
  not_required_reason: string;
  export_limit_requested_kw: number;
  export_limit_approved_kw: number | null;
  approval_pdf_url: string;
  required_docs_checked_json: Record<string, boolean>;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CommissioningChecklist {
  isolators: boolean;
  labels: boolean;
  earthing: boolean;
  testing: boolean;
  monitoring: boolean;
}

export interface InstallRecord {
  id: string;
  company_id: string;
  job_id: string;
  install_date: string | null;
  installer_id: string | null;
  installer_accreditation_no: string;
  designer_id: string | null;
  commissioning_notes: string;
  install_photos_required_checklist_json: Record<string, boolean>;
  commissioning_checklist_json: CommissioningChecklist;
  stc_documents_json?: Partial<StcDocumentsChecklist> | null;
  installer_signature_name: string;
  installer_signature_data: string;
  installer_signed_at: string | null;
  is_complete: boolean;
  created_at: string;
  updated_at: string;
}

export interface EquipmentItem {
  id: string;
  company_id: string;
  job_id: string;
  type: EquipmentType;
  brand: string;
  model: string;
  serial_number: string;
  quantity: number;
  photo_url: string;
  scanned_at: string;
  scanned_by: string | null;
}

export interface EvidencePhoto {
  id: string;
  company_id: string;
  job_id: string;
  category: PhotoCategory;
  storage_path: string;
  signed_url?: string;
  gps_lat: number | null;
  gps_lng: number | null;
  taken_at: string | null;
  uploaded_by: string | null;
  has_gps: boolean;
  has_timestamp: boolean;
  created_at: string;
}

export interface StcValidationItem {
  key: string;
  label: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

export interface StcClaim {
  id: string;
  company_id: string;
  job_id: string;
  claim_type: StcClaimType;
  stc_count: number;
  stc_price_used: number | null;
  stc_value: number;
  claim_status: StcClaimStatus;
  rec_registry_ref: string;
  submitted_at: string | null;
  approved_at: string | null;
  failure_reason: string;
  evidence_pack_pdf_url: string;
  validation_results_json: StcValidationItem[];
  checked_by: string | null;
  checked_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StateSchemeRecord {
  id: string;
  company_id: string;
  job_id: string;
  scheme_name: string;
  eligible: boolean;
  ineligible_reason: string;
  amount: number;
  status: string;
  application_ref: string;
  scheme_details_json: Record<string, unknown>;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface HandoverRecord {
  id: string;
  company_id: string;
  job_id: string;
  handover_pdf_url: string;
  generated_at: string | null;
  sent_at: string | null;
  warranty_years: number;
  monitoring_platform: string;
  monitoring_username: string;
  service_contact: string;
  next_service_due: string | null;
  manuals_list_json: string[];
  created_at: string;
  updated_at: string;
}

export interface InvoiceRecord {
  id: string;
  company_id: string;
  job_id: string;
  invoice_number: string;
  amount: number;
  gst: number;
  total: number;
  status: InvoiceStatus;
  due_date: string | null;
  xero_invoice_id: string | null;
  payment_method: string;
  paid_at: string | null;
  invoice_kind?: 'DEPOSIT' | 'PROGRESS' | 'FINAL';
  gross_amount?: number | null;
  deposit_applied?: number;
  amount_paid?: number;
  balance_due?: number | null;
  reminder_count?: number;
  last_reminder_at?: string | null;
  xero_sync_status?: string;
  created_at: string;
  updated_at: string;
}

export interface InvoicePayment { id:string; company_id:string; job_id:string; invoice_id:string; amount:number; payment_method:string; reference:string; paid_at:string; created_at:string }
export interface InvoiceCredit { id:string; company_id:string; job_id:string; invoice_id:string|null; kind:'CREDIT'|'REFUND'; amount:number; reason:string; reference:string; created_at:string }
export interface LeadTask { id:string; company_id:string; customer_id:string|null; job_id:string|null; assigned_user_id:string|null; title:string; due_at:string; status:'OPEN'|'DONE'|'CANCELLED'; notes:string; completed_at:string|null; created_at:string }
export interface CommunicationLog { id:string; company_id:string; customer_id:string|null; job_id:string|null; channel:string; direction:string; subject:string; body:string; recipient:string; status:string; created_at:string }
export interface ScheduleEvent { id:string; company_id:string; job_id:string|null; title:string; starts_at:string; ends_at:string; crew_user_ids:string[]; location:string; notes:string; created_at:string }
export interface InventoryItem { id:string; company_id:string; equipment_library_id:string|null; sku:string; name:string; quantity_on_hand:number; quantity_reserved:number; unit_cost_aud:number; reorder_level:number; supplier:string; created_at:string }
export interface InventoryReservation { id:string; company_id:string; inventory_item_id:string; job_id:string; quantity:number; status:'RESERVED'|'CONSUMED'|'RELEASED'; created_at:string }

export interface ServiceRecord {
  id: string;
  company_id: string;
  job_id: string;
  service_type: ServiceType;
  due_date: string;
  status: ServiceStatus;
  notes: string;
  completed_at: string | null;
  assigned_user_id?: string | null;
  scheduled_at?: string | null;
  estimated_cost_aud?: number;
  actual_cost_aud?: number;
  warranty_claim_ref?: string;
  created_at: string;
}

export interface ComplaintRecord {
  id: string;
  company_id: string;
  job_id: string | null;
  raised_at: string;
  category: string;
  description: string;
  status: ComplaintStatus;
  response_due_date: string;
  final_due_date: string;
  resolved_at: string | null;
  coordinator_name: string;
  resolution_notes: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  company_id: string;
  job_id: string | null;
  user_id: string | null;
  user_name: string;
  action: string;
  old_value_json: unknown;
  new_value_json: unknown;
  created_at: string;
}

export interface ReferenceZoneRating {
  id: string;
  postcode_prefix_or_state: string;
  zone: number;
  rating: number;
  effective_from: string;
  effective_to: string | null;
  updated_by_name: string;
  updated_at: string;
}

export interface ReferenceDeeming {
  id: string;
  install_year: number;
  deeming_years: number;
  effective_from: string;
  effective_to: string | null;
  updated_by_name: string;
  updated_at: string;
}

export interface BatteryTierRule {
  upToKwh: number;
  multiplier: number;
}

export interface ReferenceBatteryFactor {
  id: string;
  effective_from: string;
  effective_to: string | null;
  stc_per_kwh: number;
  max_kwh_tier_rules_json: BatteryTierRule[];
  notes: string;
  updated_by_name: string;
  updated_at: string;
}

export interface ReferenceDnsp {
  id: string;
  dnsps_name: string;
  state: string;
  standard_export_limit_single_kw: number;
  standard_export_limit_three_kw: number;
  portal_url: string;
  required_docs_json: string[];
  typical_days_min: number;
  typical_days_max: number;
  effective_from: string;
  effective_to: string | null;
  updated_by_name: string;
  updated_at: string;
}

export interface ReferenceStateScheme {
  id: string;
  scheme_name: string;
  state: string;
  description: string;
  eligibility_rules_json: Record<string, unknown>;
  effective_from: string;
  effective_to: string | null;
  is_active: boolean;
  updated_by_name: string;
  updated_at: string;
}

export interface JobBundle {
  job: Job;
  customer: Customer | null;
  survey: SiteSurvey | null;
  design: Design | null;
  quotes: Quote[];
  contract: Contract | null;
  dnsp: DnspApplication | null;
  install: InstallRecord | null;
  equipment: EquipmentItem[];
  photos: EvidencePhoto[];
  stcClaim: StcClaim | null;
  stateSchemes: StateSchemeRecord[];
  handover: HandoverRecord | null;
  invoices: InvoiceRecord[];
  services: ServiceRecord[];
  complaints: ComplaintRecord[];
  auditLogs: AuditLog[];
  installerAccreditation?: Accreditation | null;
  designerAccreditation?: Accreditation | null;
}

import type { EmailSenderStatus, OperatorPublicConfig, XeroReadiness } from './readiness.ts';

export type { EmailSenderStatus, OperatorPublicConfig, XeroReadiness };

export interface PublicAppConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseConfigured: boolean;
  paddleClientToken: string;
  paddleEnvironment: 'sandbox' | 'production';
  paddleConfigured: boolean;
  resendConfigured: boolean;
  smtpConfigured: boolean;
  emailConfigured: boolean;
  xeroConfigured: boolean;
  aiConfigured: boolean;
  operator: OperatorPublicConfig;
  email: EmailSenderStatus;
  xeroReadiness: XeroReadiness;
}

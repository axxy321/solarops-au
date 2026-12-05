-- ============================================================================
-- SolarOps AU — Complete Production PostgreSQL Schema & Row Level Security
-- Target: Supabase Postgres + Supabase Auth + Supabase Storage
-- Zero mock/seed companies, users, customers, or jobs.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Enums
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('OWNER', 'ADMIN', 'SALES', 'DESIGNER', 'INSTALLER', 'OFFICE', 'VIEWER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE job_status AS ENUM (
    'LEAD', 'SURVEY', 'QUOTE', 'CONTRACT', 'DNSP_PENDING', 'DNSP_APPROVED',
    'SCHEDULED', 'INSTALLING', 'EVIDENCE_REVIEW', 'STC_READY', 'STC_SUBMITTED',
    'HANDOVER_DONE', 'INVOICED', 'PAID', 'SERVICE', 'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE quote_status AS ENUM ('DRAFT', 'SENT', 'ACCEPTED', 'DECLINED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE dnsp_status AS ENUM ('NOT_STARTED', 'SUBMITTED', 'WAITING_INFO', 'APPROVED', 'REJECTED', 'NOT_REQUIRED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE equipment_type AS ENUM ('PANEL', 'INVERTER', 'BATTERY', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE photo_category AS ENUM (
    'ROOF', 'MID_INSTALL', 'TESTING', 'INSTALLER_SELFIE', 'SWITCHBOARD', 'SERIAL_LABEL', 'COMMISSIONING'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE stc_claim_type AS ENUM ('SOLAR', 'BATTERY', 'BOTH');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE stc_claim_status AS ENUM ('NOT_READY', 'READY', 'SUBMITTED', 'APPROVED', 'FAILED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE invoice_status AS ENUM ('DRAFT', 'SENT', 'PAID', 'OVERDUE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE service_type AS ENUM ('WARRANTY_CHECK', 'BATTERY_HEALTH', 'INVERTER_REPLACEMENT');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE service_status AS ENUM ('OPEN', 'DONE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE complaint_status AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================================
-- 1. Core Multi-Tenant & Team Tables
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  abn TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  suburb TEXT NOT NULL,
  state TEXT NOT NULL,
  postcode TEXT NOT NULL,
  saa_cec_details TEXT DEFAULT '',
  netcc_number TEXT DEFAULT '',
  netcc_status TEXT DEFAULT 'NOT_REGISTERED',
  stc_price_aud NUMERIC(10, 2),
  paddle_customer_id TEXT,
  paddle_subscription_id TEXT,
  subscription_plan TEXT DEFAULT 'FREE_TRIAL',
  subscription_status TEXT DEFAULT 'INACTIVE',
  xero_connected BOOLEAN NOT NULL DEFAULT FALSE,
  xero_tenant_id TEXT,
  logo_url TEXT,
  next_job_seq INTEGER NOT NULL DEFAULT 1001,
  next_invoice_seq INTEGER NOT NULL DEFAULT 1001,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  auth_id UUID NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'OWNER',
  phone TEXT DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, auth_id)
);

CREATE INDEX IF NOT EXISTS idx_users_auth_id ON public.users(auth_id);
CREATE INDEX IF NOT EXISTS idx_users_company_id ON public.users(company_id);

CREATE TABLE IF NOT EXISTS public.team_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role user_role NOT NULL,
  invited_by UUID REFERENCES public.users(id),
  token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '14 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_team_invites_company ON public.team_invites(company_id);

CREATE TABLE IF NOT EXISTS public.accreditations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  full_name TEXT NOT NULL,
  saa_accreditation_no TEXT NOT NULL,
  accreditation_type TEXT NOT NULL CHECK (accreditation_type IN ('DESIGN', 'INSTALL', 'BATTERY', 'DESIGN_INSTALL')),
  expiry_date DATE NOT NULL,
  licence_number TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_accreditations_company ON public.accreditations(company_id);

CREATE TABLE IF NOT EXISTS public.equipment_library (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  type equipment_type NOT NULL,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  capacity_value NUMERIC(10, 3) NOT NULL DEFAULT 0,
  cec_approved BOOLEAN NOT NULL DEFAULT TRUE,
  cec_listing_ref TEXT DEFAULT '',
  unit_cost_aud NUMERIC(12, 2) NOT NULL DEFAULT 0,
  warranty_years INTEGER NOT NULL DEFAULT 10,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_equipment_library_company ON public.equipment_library(company_id);

CREATE TABLE IF NOT EXISTS public.price_book_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('LABOUR', 'TRAVEL', 'ADDER', 'OTHER')),
  name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'each',
  unit_price_aud NUMERIC(12, 2) NOT NULL DEFAULT 0,
  gst_applicable BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_price_book_company ON public.price_book_items(company_id);

-- ============================================================================
-- 2. Customers & Jobs (ONE JOB = ONE RECORD)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  address TEXT NOT NULL,
  suburb TEXT NOT NULL,
  state TEXT NOT NULL,
  postcode TEXT NOT NULL,
  property_type TEXT NOT NULL DEFAULT 'RESIDENTIAL',
  notes TEXT DEFAULT '',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_company ON public.customers(company_id);

CREATE TABLE IF NOT EXISTS public.jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  job_number TEXT NOT NULL,
  status job_status NOT NULL DEFAULT 'LEAD',
  source TEXT DEFAULT '',
  site_address TEXT NOT NULL,
  suburb TEXT NOT NULL,
  state TEXT NOT NULL,
  postcode TEXT NOT NULL,
  dnsps_name TEXT DEFAULT '',
  phase_type TEXT NOT NULL DEFAULT 'SINGLE' CHECK (phase_type IN ('SINGLE', 'THREE')),
  existing_system_kw NUMERIC(8, 2) NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  assigned_installer_id UUID REFERENCES public.accreditations(id) ON DELETE SET NULL,
  assigned_designer_id UUID REFERENCES public.accreditations(id) ON DELETE SET NULL,
  scheduled_date DATE,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES public.users(id),
  UNIQUE (company_id, job_number)
);

CREATE INDEX IF NOT EXISTS idx_jobs_company_status ON public.jobs(company_id, status);
CREATE INDEX IF NOT EXISTS idx_jobs_customer ON public.jobs(customer_id);

-- ============================================================================
-- 3. Compliance Workflow Tables (Modules 3 to 12)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.site_surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  roof_type TEXT NOT NULL DEFAULT '',
  roof_pitch NUMERIC(5, 2) DEFAULT 22,
  roof_azimuth TEXT DEFAULT '',
  shading_notes TEXT DEFAULT '',
  switchboard_photo_url TEXT DEFAULT '',
  meter_number TEXT DEFAULT '',
  phase_type TEXT NOT NULL DEFAULT 'SINGLE',
  surveyor_id UUID REFERENCES public.users(id),
  survey_date DATE,
  photos_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_complete BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.designs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  system_kw NUMERIC(8, 3) NOT NULL DEFAULT 0,
  panel_model TEXT NOT NULL DEFAULT '',
  panel_qty INTEGER NOT NULL DEFAULT 0,
  panel_kw_each NUMERIC(6, 4) NOT NULL DEFAULT 0,
  inverter_model TEXT NOT NULL DEFAULT '',
  inverter_kw NUMERIC(8, 2) NOT NULL DEFAULT 0,
  inverter_qty INTEGER NOT NULL DEFAULT 1,
  battery_model TEXT DEFAULT '',
  battery_kwh NUMERIC(8, 2) NOT NULL DEFAULT 0,
  battery_qty INTEGER NOT NULL DEFAULT 0,
  string_config TEXT DEFAULT '',
  export_limit_kw NUMERIC(8, 2) NOT NULL DEFAULT 5,
  single_line_diagram_url TEXT DEFAULT '',
  designer_id UUID REFERENCES public.accreditations(id) ON DELETE SET NULL,
  designer_accreditation_no TEXT DEFAULT '',
  design_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  system_kw NUMERIC(8, 3) NOT NULL,
  panel_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  inverter_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  battery_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  labour_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  other_cost NUMERIC(12, 2) NOT NULL DEFAULT 0,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  stc_count INTEGER NOT NULL DEFAULT 0,
  stc_price_used NUMERIC(10, 2),
  stc_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  battery_stc_count INTEGER NOT NULL DEFAULT 0,
  battery_stc_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  state_scheme_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_discount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_payable NUMERIC(12, 2) NOT NULL DEFAULT 0,
  calculation_breakdown_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  valid_until DATE,
  status quote_status NOT NULL DEFAULT 'DRAFT',
  pdf_url TEXT DEFAULT '',
  sent_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, version)
);

CREATE INDEX IF NOT EXISTS idx_quotes_job ON public.quotes(job_id);

CREATE TABLE IF NOT EXISTS public.contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  quote_id UUID REFERENCES public.quotes(id) ON DELETE SET NULL,
  contract_pdf_url TEXT DEFAULT '',
  signed_at TIMESTAMPTZ,
  signer_name TEXT DEFAULT '',
  signer_email TEXT DEFAULT '',
  consent_checked BOOLEAN NOT NULL DEFAULT FALSE,
  deposit_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deposit_paid BOOLEAN NOT NULL DEFAULT FALSE,
  deposit_paid_at TIMESTAMPTZ,
  deposit_waived BOOLEAN NOT NULL DEFAULT FALSE,
  deposit_waived_reason TEXT DEFAULT '',
  terms_version TEXT NOT NULL DEFAULT 'v1.0-AU-NETCC',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.dnsps_applications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  dnsps_name TEXT NOT NULL DEFAULT '',
  application_ref TEXT DEFAULT '',
  submitted_at TIMESTAMPTZ,
  status dnsp_status NOT NULL DEFAULT 'NOT_STARTED',
  not_required_reason TEXT DEFAULT '',
  export_limit_requested_kw NUMERIC(8, 2) NOT NULL DEFAULT 5,
  export_limit_approved_kw NUMERIC(8, 2),
  approval_pdf_url TEXT DEFAULT '',
  required_docs_checked_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.installs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  install_date DATE,
  installer_id UUID REFERENCES public.accreditations(id) ON DELETE SET NULL,
  installer_accreditation_no TEXT DEFAULT '',
  designer_id UUID REFERENCES public.accreditations(id) ON DELETE SET NULL,
  commissioning_notes TEXT DEFAULT '',
  install_photos_required_checklist_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  commissioning_checklist_json JSONB NOT NULL DEFAULT '{"isolators":false,"labels":false,"earthing":false,"testing":false,"monitoring":false}'::jsonb,
  installer_signature_name TEXT DEFAULT '',
  installer_signature_data TEXT DEFAULT '',
  installer_signed_at TIMESTAMPTZ,
  is_complete BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.equipment_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  type equipment_type NOT NULL,
  brand TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  serial_number TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  photo_url TEXT DEFAULT '',
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  scanned_by UUID REFERENCES public.users(id),
  UNIQUE (job_id, serial_number)
);

CREATE INDEX IF NOT EXISTS idx_equipment_items_job ON public.equipment_items(job_id);

CREATE TABLE IF NOT EXISTS public.evidence_photos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  category photo_category NOT NULL,
  storage_path TEXT NOT NULL,
  gps_lat DOUBLE PRECISION,
  gps_lng DOUBLE PRECISION,
  taken_at TIMESTAMPTZ,
  uploaded_by UUID REFERENCES public.users(id),
  has_gps BOOLEAN NOT NULL DEFAULT FALSE,
  has_timestamp BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_photos_job ON public.evidence_photos(job_id);

CREATE TABLE IF NOT EXISTS public.stc_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  claim_type stc_claim_type NOT NULL DEFAULT 'SOLAR',
  stc_count INTEGER NOT NULL DEFAULT 0,
  stc_price_used NUMERIC(10, 2),
  stc_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  claim_status stc_claim_status NOT NULL DEFAULT 'NOT_READY',
  rec_registry_ref TEXT DEFAULT '',
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  failure_reason TEXT DEFAULT '',
  evidence_pack_pdf_url TEXT DEFAULT '',
  validation_results_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  checked_by UUID REFERENCES public.users(id),
  checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.state_schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  scheme_name TEXT NOT NULL,
  eligible BOOLEAN NOT NULL DEFAULT FALSE,
  ineligible_reason TEXT DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'NOT_STARTED',
  application_ref TEXT DEFAULT '',
  scheme_details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_state_schemes_job ON public.state_schemes(job_id);

CREATE TABLE IF NOT EXISTS public.handovers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL UNIQUE REFERENCES public.jobs(id) ON DELETE CASCADE,
  handover_pdf_url TEXT DEFAULT '',
  generated_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  warranty_years INTEGER NOT NULL DEFAULT 10,
  monitoring_login_details TEXT DEFAULT '',
  service_contact TEXT DEFAULT '',
  next_service_due DATE,
  manuals_list_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  gst NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status invoice_status NOT NULL DEFAULT 'DRAFT',
  due_date DATE,
  xero_invoice_id TEXT,
  payment_method TEXT DEFAULT '',
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (company_id, invoice_number)
);

CREATE INDEX IF NOT EXISTS idx_invoices_company ON public.invoices(company_id);

CREATE TABLE IF NOT EXISTS public.services (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID NOT NULL REFERENCES public.jobs(id) ON DELETE CASCADE,
  service_type service_type NOT NULL,
  due_date DATE NOT NULL,
  status service_status NOT NULL DEFAULT 'OPEN',
  notes TEXT DEFAULT '',
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_services_company ON public.services(company_id);

CREATE TABLE IF NOT EXISTS public.complaints (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  raised_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status complaint_status NOT NULL DEFAULT 'OPEN',
  response_due_date DATE NOT NULL,
  final_due_date DATE NOT NULL,
  resolved_at TIMESTAMPTZ,
  coordinator_name TEXT NOT NULL,
  resolution_notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_complaints_company ON public.complaints(company_id);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  job_id UUID REFERENCES public.jobs(id) ON DELETE SET NULL,
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  old_value_json JSONB,
  new_value_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_job ON public.audit_logs(company_id, job_id, created_at DESC);

-- ============================================================================
-- 4. Reference Compliance Tables (Admin-Editable, Date-Effective)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.reference_zone_ratings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  postcode_prefix_or_state TEXT NOT NULL,
  zone INTEGER NOT NULL CHECK (zone BETWEEN 1 AND 4),
  rating NUMERIC(6, 4) NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  updated_by_name TEXT DEFAULT 'CER Reference Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reference_deeming (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  install_year INTEGER NOT NULL UNIQUE,
  deeming_years INTEGER NOT NULL CHECK (deeming_years >= 0),
  effective_from DATE NOT NULL,
  effective_to DATE,
  updated_by_name TEXT DEFAULT 'CER Reference Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reference_battery_factors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  effective_from DATE NOT NULL,
  effective_to DATE,
  stc_per_kwh NUMERIC(8, 4) NOT NULL,
  max_kwh_tier_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT DEFAULT '',
  updated_by_name TEXT DEFAULT 'CER Reference Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reference_dnsps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dnsps_name TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  standard_export_limit_single_kw NUMERIC(6, 2) NOT NULL,
  standard_export_limit_three_kw NUMERIC(6, 2) NOT NULL,
  portal_url TEXT DEFAULT '',
  required_docs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  typical_days_min INTEGER NOT NULL DEFAULT 10,
  typical_days_max INTEGER NOT NULL DEFAULT 30,
  effective_from DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to DATE,
  updated_by_name TEXT DEFAULT 'AU DNSP Reference Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.reference_state_schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  scheme_name TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL,
  description TEXT NOT NULL,
  eligibility_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  effective_from DATE NOT NULL,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT DEFAULT 'AU State Scheme Reference Seed',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 5. Row Level Security (Strict company_id Multi-Tenant Isolation)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_user_company_ids()
RETURNS SETOF UUID
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT company_id FROM public.users
  WHERE auth_id = auth.uid() AND is_active = TRUE;
$$;

CREATE OR REPLACE FUNCTION public.is_company_admin(target_company_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE auth_id = auth.uid()
      AND company_id = target_company_id
      AND is_active = TRUE
      AND role IN ('OWNER', 'ADMIN')
  );
$$;

-- Enable RLS on all tables
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accreditations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment_library ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_book_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_surveys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.designs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dnsps_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.equipment_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evidence_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stc_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.state_schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.handovers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_zone_ratings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_deeming ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_battery_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_dnsps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reference_state_schemes ENABLE ROW LEVEL SECURITY;

-- Company-scoped policies
DROP POLICY IF EXISTS "companies_member_select" ON public.companies;
CREATE POLICY "companies_member_select" ON public.companies FOR SELECT
  USING (id IN (SELECT public.current_user_company_ids()));

DROP POLICY IF EXISTS "companies_admin_update" ON public.companies;
CREATE POLICY "companies_admin_update" ON public.companies FOR UPDATE
  USING (public.is_company_admin(id));

DROP POLICY IF EXISTS "users_member_select" ON public.users;
CREATE POLICY "users_member_select" ON public.users FOR SELECT
  USING (auth_id = auth.uid() OR company_id IN (SELECT public.current_user_company_ids()));

DROP POLICY IF EXISTS "users_admin_manage" ON public.users;
CREATE POLICY "users_admin_manage" ON public.users FOR ALL
  USING (public.is_company_admin(company_id));

-- Macro-style uniform tenant isolation policies for all tenant tables
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'team_invites', 'accreditations', 'equipment_library', 'price_book_items',
    'customers', 'jobs', 'site_surveys', 'designs', 'quotes', 'contracts',
    'dnsps_applications', 'installs', 'equipment_items', 'evidence_photos',
    'stc_claims', 'state_schemes', 'handovers', 'invoices', 'services',
    'complaints', 'audit_logs'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%s_tenant_isolation" ON public.%I;', tbl, tbl);
    EXECUTE format(
      'CREATE POLICY "%s_tenant_isolation" ON public.%I FOR ALL USING (company_id IN (SELECT public.current_user_company_ids())) WITH CHECK (company_id IN (SELECT public.current_user_company_ids()));',
      tbl, tbl
    );
  END LOOP;
END $$;

-- Reference tables: authenticated read, OWNER/ADMIN write
DO $$
DECLARE
  rtbl TEXT;
BEGIN
  FOREACH rtbl IN ARRAY ARRAY[
    'reference_zone_ratings', 'reference_deeming', 'reference_battery_factors',
    'reference_dnsps', 'reference_state_schemes'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "%s_auth_read" ON public.%I;', rtbl, rtbl);
    EXECUTE format('CREATE POLICY "%s_auth_read" ON public.%I FOR SELECT TO authenticated USING (TRUE);', rtbl, rtbl);
    EXECUTE format('DROP POLICY IF EXISTS "%s_admin_write" ON public.%I;', rtbl, rtbl);
    EXECUTE format(
      'CREATE POLICY "%s_admin_write" ON public.%I FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.users WHERE auth_id = auth.uid() AND is_active = TRUE AND role IN (''OWNER'', ''ADMIN''))) WITH CHECK (EXISTS (SELECT 1 FROM public.users WHERE auth_id = auth.uid() AND is_active = TRUE AND role IN (''OWNER'', ''ADMIN'')));',
      rtbl, rtbl
    );
  END LOOP;
END $$;

-- Private Storage Bucket for Evidence Photos & PDFs (signed URLs only)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'solarops-private',
  'solarops-private',
  FALSE,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "solarops_private_tenant_access" ON storage.objects;
CREATE POLICY "solarops_private_tenant_access" ON storage.objects FOR ALL TO authenticated
USING (
  bucket_id = 'solarops-private'
  AND (storage.foldername(name))[1]::uuid IN (SELECT public.current_user_company_ids())
)
WITH CHECK (
  bucket_id = 'solarops-private'
  AND (storage.foldername(name))[1]::uuid IN (SELECT public.current_user_company_ids())
);

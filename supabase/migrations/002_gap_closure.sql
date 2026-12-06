-- SolarOps AU gap-closure migration 002
-- Apply AFTER 001_initial_schema.sql and seed_reference_data.sql.
-- Safe to re-run. Code tolerates pre-migration for core reads/invoice creation,
-- but payments/credits/acceptance links/P1 tables require this migration.

create extension if not exists pgcrypto;

-- Enum additions (Postgres requires these outside a transaction in some tools;
-- Supabase SQL editor handles them; IF NOT EXISTS keeps re-runs safe).
alter type invoice_status add value if not exists 'PARTIALLY_PAID';
alter type invoice_status add value if not exists 'VOID';
alter type service_status add value if not exists 'SCHEDULED';
alter type service_status add value if not exists 'IN_PROGRESS';
alter type service_status add value if not exists 'CANCELLED';

alter table public.companies
  add column if not exists payment_bank_name text not null default '',
  add column if not exists payment_account_name text not null default '',
  add column if not exists payment_bsb text not null default '',
  add column if not exists payment_account_number text not null default '',
  add column if not exists payment_reference_prefix text not null default '',
  add column if not exists payment_link_url text not null default '',
  add column if not exists trial_started_at timestamptz,
  add column if not exists trial_ends_at timestamptz,
  add column if not exists subscription_current_period_end timestamptz,
  add column if not exists subscription_cancel_at timestamptz,
  add column if not exists subscription_past_due_since timestamptz,
  add column if not exists billing_grace_until timestamptz;

alter table public.quotes
  add column if not exists snapshot_json jsonb,
  add column if not exists snapshot_hash text,
  add column if not exists snapshot_version text,
  add column if not exists accepted_via text check (accepted_via in ('CUSTOMER_LINK','STAFF_RECORDED')),
  add column if not exists accepted_by_name text,
  add column if not exists accepted_ip text,
  add column if not exists accepted_user_agent text;

alter table public.contracts
  add column if not exists snapshot_json jsonb,
  add column if not exists snapshot_hash text,
  add column if not exists snapshot_version text,
  add column if not exists accepted_via text check (accepted_via in ('CUSTOMER_LINK','STAFF_RECORDED')),
  add column if not exists accepted_ip text,
  add column if not exists accepted_user_agent text;

alter table public.invoices
  add column if not exists invoice_kind text not null default 'FINAL' check (invoice_kind in ('DEPOSIT','PROGRESS','FINAL')),
  add column if not exists gross_amount numeric(12,2),
  add column if not exists deposit_applied numeric(12,2) not null default 0,
  add column if not exists amount_paid numeric(12,2) not null default 0,
  add column if not exists balance_due numeric(12,2),
  add column if not exists reminder_count integer not null default 0,
  add column if not exists last_reminder_at timestamptz,
  add column if not exists xero_sync_status text not null default 'NOT_SYNCED',
  add column if not exists xero_synced_at timestamptz,
  add column if not exists xero_sync_error text not null default '';

alter table public.services
  add column if not exists assigned_user_id uuid references public.users(id) on delete set null,
  add column if not exists scheduled_at timestamptz,
  add column if not exists estimated_cost_aud numeric(12,2) not null default 0,
  add column if not exists actual_cost_aud numeric(12,2) not null default 0,
  add column if not exists warranty_claim_ref text not null default '';

alter table public.jobs
  add column if not exists scheduled_start_at timestamptz,
  add column if not exists scheduled_end_at timestamptz,
  add column if not exists crew_user_ids jsonb not null default '[]'::jsonb;

create table if not exists public.invoice_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  payment_method text not null default '',
  reference text not null default '',
  paid_at timestamptz not null default now(),
  recorded_by uuid references public.users(id) on delete set null,
  xero_payment_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.invoice_credits (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  invoice_id uuid references public.invoices(id) on delete set null,
  kind text not null check (kind in ('CREDIT','REFUND')),
  amount numeric(12,2) not null check (amount > 0),
  reason text not null default '',
  reference text not null default '',
  recorded_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.acceptance_links (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  quote_id uuid references public.quotes(id) on delete cascade,
  contract_id uuid references public.contracts(id) on delete set null,
  purpose text not null check (purpose in ('QUOTE','CONTRACT')),
  token_hash text not null unique,
  snapshot_json jsonb not null,
  snapshot_hash text not null,
  snapshot_version text not null default 'v1',
  recipient_email text not null default '',
  expires_at timestamptz not null,
  used_at timestamptz,
  accepted_by_name text,
  accepted_ip text,
  accepted_user_agent text,
  revoked_at timestamptz,
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.integration_tokens (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  provider text not null check (provider in ('XERO')),
  tenant_id text not null,
  encrypted_payload text not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(company_id, provider)
);

create table if not exists public.data_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  requested_by uuid references public.users(id) on delete set null,
  kind text not null check (kind in ('EXPORT','DELETE')),
  status text not null default 'REQUESTED' check (status in ('REQUESTED','IN_PROGRESS','COMPLETED','REJECTED')),
  notes text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lead_tasks (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete cascade,
  assigned_user_id uuid references public.users(id) on delete set null,
  title text not null,
  due_at timestamptz not null,
  status text not null default 'OPEN' check (status in ('OPEN','DONE','CANCELLED')),
  notes text not null default '',
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.communication_logs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  job_id uuid references public.jobs(id) on delete set null,
  channel text not null check (channel in ('EMAIL','SMS','PHONE','NOTE','PORTAL')),
  direction text not null default 'OUTBOUND' check (direction in ('OUTBOUND','INBOUND','INTERNAL')),
  subject text not null default '',
  body text not null default '',
  recipient text not null default '',
  status text not null default 'LOGGED',
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.schedule_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  job_id uuid references public.jobs(id) on delete cascade,
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  crew_user_ids jsonb not null default '[]'::jsonb,
  location text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table if not exists public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  equipment_library_id uuid references public.equipment_library(id) on delete set null,
  sku text not null default '',
  name text not null,
  quantity_on_hand integer not null default 0 check (quantity_on_hand >= 0),
  quantity_reserved integer not null default 0 check (quantity_reserved >= 0),
  unit_cost_aud numeric(12,2) not null default 0,
  reorder_level integer not null default 0,
  supplier text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.inventory_reservations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  inventory_item_id uuid not null references public.inventory_items(id) on delete cascade,
  job_id uuid not null references public.jobs(id) on delete cascade,
  quantity integer not null check (quantity > 0),
  status text not null default 'RESERVED' check (status in ('RESERVED','CONSUMED','RELEASED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes
create index if not exists idx_invoice_payments_company_job on public.invoice_payments(company_id, job_id);
create index if not exists idx_invoice_credits_company_job on public.invoice_credits(company_id, job_id);
create index if not exists idx_acceptance_links_company_job on public.acceptance_links(company_id, job_id);
create index if not exists idx_lead_tasks_company_due on public.lead_tasks(company_id, status, due_at);
create index if not exists idx_communication_logs_company_job on public.communication_logs(company_id, job_id, created_at desc);
create index if not exists idx_schedule_events_company_time on public.schedule_events(company_id, starts_at, ends_at);
create index if not exists idx_inventory_items_company on public.inventory_items(company_id);
create index if not exists idx_inventory_reservations_company_job on public.inventory_reservations(company_id, job_id);

-- RLS: tenant isolation for all new tenant tables. integration_tokens is
-- service-role only (no authenticated policy) because it holds encrypted secrets.
do $$
declare tbl text;
begin
  foreach tbl in array array[
    'invoice_payments','invoice_credits','acceptance_links','data_requests',
    'lead_tasks','communication_logs','schedule_events','inventory_items',
    'inventory_reservations'
  ] loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('drop policy if exists "%s_tenant_isolation" on public.%I', tbl, tbl);
    execute format(
      'create policy "%s_tenant_isolation" on public.%I for all using (company_id in (select public.current_user_company_ids())) with check (company_id in (select public.current_user_company_ids()))',
      tbl, tbl
    );
  end loop;
end $$;

alter table public.integration_tokens enable row level security;
-- Intentionally no authenticated/anon policy: only service-role API code may access.

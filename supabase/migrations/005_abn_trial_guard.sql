-- SolarOps AU migration 005 — ABN uniqueness + one-trial-per-ABN/owner guard
-- Apply AFTER 001-004. Safe to re-run.
--
-- What this does:
--   1. Adds companies.abn_normalized (digits only, generated) and stores
--      existing ABNs normalized, so "51 824 753 556" and "51824753556"
--      are the same ABN everywhere.
--   2. Fails loudly BEFORE adding the unique index if existing companies
--      already share a normalized ABN, so the operator resolves the
--      duplicate deliberately instead of the index creation erroring
--      mid-migration. With no duplicates (current live data: one
--      company), the unique index is safe.
--   3. Creates trial_claims: a persistent ledger of who has consumed
--      the 14-day free trial. Unique per normalized ABN, owner auth id,
--      owner email and business email, so deleting/recreating a
--      workspace cannot reset the trial. Backfilled from existing
--      companies + their earliest OWNER member.
--
-- Note: ABN validity here is format/checksum only (enforced in app
-- code). Nothing in this migration claims ABN Lookup registration.

create extension if not exists pgcrypto;

-- 1. Normalized ABN -------------------------------------------------------
alter table public.companies
  add column if not exists abn_normalized text
  generated always as (regexp_replace(coalesce(abn, ''), '[^0-9]', '', 'g')) stored;

update public.companies
set abn = regexp_replace(abn, '[^0-9]', '', 'g')
where abn <> regexp_replace(abn, '[^0-9]', '', 'g');

-- 2. Duplicate preflight, then unique index -------------------------------
do $$
declare
  dupes text;
begin
  select string_agg(normalized_abn || ' x' || n, ', ')
  into dupes
  from (
    select abn_normalized as normalized_abn, count(*) as n
    from public.companies
    where abn_normalized <> ''
    group by abn_normalized
    having count(*) > 1
  ) d;
  if dupes is not null then
    raise exception
      'Migration 005 stopped: duplicate normalized ABNs already exist (%). Resolve them (merge/delete the duplicate workspaces) and re-run.',
      dupes;
  end if;
end $$;

create unique index if not exists companies_abn_normalized_unique
  on public.companies (abn_normalized)
  where abn_normalized <> '';

-- 3. Trial claims ledger ---------------------------------------------------
create table if not exists public.trial_claims (
  id uuid primary key default gen_random_uuid(),
  normalized_abn text not null unique
    check (normalized_abn ~ '^[0-9]{11}$'),
  owner_auth_id uuid not null unique,
  owner_email text not null unique
    check (owner_email = lower(owner_email)),
  business_email text unique
    check (business_email is null or business_email = lower(business_email)),
  company_id uuid references public.companies(id) on delete set null,
  claimed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Server-only table: service role bypasses RLS; no anon/authenticated
-- policies are granted.
alter table public.trial_claims enable row level security;

-- Backfill: every existing company has consumed its one trial for its
-- ABN and its earliest OWNER. ON CONFLICT DO NOTHING keeps the earliest
-- claim when legacy duplicates exist.
insert into public.trial_claims (
  normalized_abn, owner_auth_id, owner_email, business_email, company_id, claimed_at
)
select
  c.abn_normalized,
  o.auth_id,
  lower(o.email),
  nullif(lower(c.email), ''),
  c.id,
  coalesce(c.trial_started_at, c.created_at)
from public.companies c
join lateral (
  select u.auth_id, u.email
  from public.users u
  where u.company_id = c.id and u.role = 'OWNER'
  order by u.created_at asc
  limit 1
) o on true
where c.abn_normalized ~ '^[0-9]{11}$'
order by c.created_at asc
on conflict do nothing;

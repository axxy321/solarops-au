-- SolarOps AU migration 003: per-company Xero account codes
-- Apply AFTER 001_initial_schema.sql, seed_reference_data.sql and
-- 002_gap_closure.sql. Safe to re-run.
--
-- Each installer company stores the sales/bank account codes from its own
-- Xero chart of accounts. There are deliberately no default codes: a code
-- that is correct in one Xero organisation can be wrong in another.
-- Code tolerates pre-migration by falling back to the legacy
-- XERO_SALES_ACCOUNT_CODE / XERO_BANK_ACCOUNT_CODE environment variables,
-- and Settings saves report migrationRequired instead of pretending the
-- company codes were stored.

alter table public.companies
  add column if not exists xero_sales_account_code text not null default '',
  add column if not exists xero_bank_account_code text not null default '';

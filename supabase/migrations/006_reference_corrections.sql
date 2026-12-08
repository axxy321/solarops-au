-- ============================================================================
-- SolarOps AU — 006: reference-data corrections (Round 23)
--
-- Matches the Round 22 guide corrections in the seeded reference data:
--   * CER zone ratings are effective 2020-01-01 (unchanged since), not
--     2026-01-01. Ratings themselves are unchanged (1.622 / 1.536 / 1.382 /
--     1.185). Only zone-rating rows are touched — deeming and battery-factor
--     schedule dates are genuinely 2026 and stay as they are.
--   * Ausgrid standard export limit is 10 kW single phase / 30 kW three
--     phase, not 5 / 15. Other networks stay at 5 / 15 as seeded.
--
-- Why a migration, not just the seed: server/referenceSeed.ts only inserts
-- zone rows when reference_zone_ratings is empty, so correcting the seed
-- values in code does not fix rows already in the live database. The DNSP
-- upsert in the seed would fix Ausgrid on the next seed run, but this
-- migration fixes both tables explicitly and is idempotent (safe to re-run).
--
-- Apply in the Supabase SQL Editor (project "Solaaarrrr"), then verify:
--   SELECT effective_from FROM public.reference_zone_ratings LIMIT 1;
--     -- expect 2020-01-01 on every zone row
--   SELECT standard_export_limit_single_kw, standard_export_limit_three_kw
--     FROM public.reference_dnsps WHERE dnsps_name = 'Ausgrid';
--     -- expect 10.0 / 30.0
-- ============================================================================

UPDATE public.reference_zone_ratings
SET effective_from = '2020-01-01'
WHERE effective_from = '2026-01-01';

UPDATE public.reference_dnsps
SET standard_export_limit_single_kw = 10.0,
    standard_export_limit_three_kw = 30.0
WHERE dnsps_name = 'Ausgrid';

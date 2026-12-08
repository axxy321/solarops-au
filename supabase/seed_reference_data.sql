-- ============================================================================
-- SolarOps AU — Real Australian Compliance Reference Data Seed ONLY
-- NEVER seeds companies, users, customers, or jobs.
-- ============================================================================

-- 1. Clean Energy Regulator (CER) Postcode Zone Ratings
DELETE FROM public.reference_zone_ratings;
INSERT INTO public.reference_zone_ratings (postcode_prefix_or_state, zone, rating, effective_from, effective_to, updated_by_name) VALUES
  ('NT', 1, 1.622, '2020-01-01', NULL, 'CER Official Table'),
  ('08', 1, 1.622, '2020-01-01', NULL, 'CER Official Table'),
  ('48', 2, 1.536, '2020-01-01', NULL, 'CER Official Table'),
  ('67', 1, 1.622, '2020-01-01', NULL, 'CER Official Table'),
  ('28', 2, 1.536, '2020-01-01', NULL, 'CER Official Table'),
  ('44', 2, 1.536, '2020-01-01', NULL, 'CER Official Table'),
  ('57', 2, 1.536, '2020-01-01', NULL, 'CER Official Table'),
  ('NSW', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('QLD', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('SA', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('WA', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('ACT', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('2', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('4', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('5', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('6', 3, 1.382, '2020-01-01', NULL, 'CER Official Table'),
  ('VIC', 4, 1.185, '2020-01-01', NULL, 'CER Official Table'),
  ('TAS', 4, 1.185, '2020-01-01', NULL, 'CER Official Table'),
  ('3', 4, 1.185, '2020-01-01', NULL, 'CER Official Table'),
  ('7', 4, 1.185, '2020-01-01', NULL, 'CER Official Table');

-- 2. CER Deeming Period Schedule (2026-2030)
INSERT INTO public.reference_deeming (install_year, deeming_years, effective_from, effective_to, updated_by_name) VALUES
  (2026, 5, '2026-01-01', '2026-12-31', 'CER Official Schedule'),
  (2027, 4, '2027-01-01', '2027-12-31', 'CER Official Schedule'),
  (2028, 3, '2028-01-01', '2028-12-31', 'CER Official Schedule'),
  (2029, 2, '2029-01-01', '2029-12-31', 'CER Official Schedule'),
  (2030, 1, '2030-01-01', '2030-12-31', 'CER Official Schedule')
ON CONFLICT (install_year) DO UPDATE SET
  deeming_years = EXCLUDED.deeming_years,
  effective_from = EXCLUDED.effective_from,
  effective_to = EXCLUDED.effective_to;

-- 3. Battery STC Reference Factor (Admin-Editable, Date-Effective)
DELETE FROM public.reference_battery_factors;
INSERT INTO public.reference_battery_factors (effective_from, effective_to, stc_per_kwh, max_kwh_tier_rules_json, notes, updated_by_name) VALUES
  ('2025-07-01','2025-12-31',9.3,'[{"upToKwh":50,"multiplier":1.0}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2026-01-01','2026-04-30',8.4,'[{"upToKwh":50,"multiplier":1.0}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2026-05-01','2026-12-31',6.8,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2027-01-01','2027-06-30',5.7,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2027-07-01','2027-12-31',5.2,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2028-01-01','2028-06-30',4.6,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2028-07-01','2028-12-31',4.1,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2029-01-01','2029-06-30',3.6,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2029-07-01','2029-12-31',3.1,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2030-01-01','2030-06-30',2.6,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule'),
  ('2030-07-01','2030-12-31',2.1,'[{"upToKwh":14,"multiplier":1.0},{"upToKwh":28,"multiplier":0.6},{"upToKwh":50,"multiplier":0.15}]','CER battery STC factor schedule; usable capacity, first 50 kWh only.','CER Official Schedule');

-- 4. Australian DNSP Reference Table (Editable by Admin)
INSERT INTO public.reference_dnsps (
  dnsps_name, state, standard_export_limit_single_kw, standard_export_limit_three_kw,
  portal_url, required_docs_json, typical_days_min, typical_days_max, updated_by_name
) VALUES
  ('Ausgrid', 'NSW', 10.0, 30.0, 'https://www.ausgrid.com.au/Connections', '["Single Line Diagram (SLD)", "Inverter AS/NZS 4777.2 Compliance Certificate", "Customer Authority Form", "Site Switchboard Photo"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Endeavour Energy', 'NSW', 5.0, 15.0, 'https://www.endeavourenergy.com.au/connections', '["Single Line Diagram (SLD)", "Inverter Datasheet & Compliance", "Customer Authorisation", "NMI Verification"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Essential Energy', 'NSW', 5.0, 15.0, 'https://www.essentialenergy.com.au/our-network/connecting-to-the-network', '["Single Line Diagram (SLD)", "Essential Connections Application", "Inverter Settings Confirmation", "NMI Details"]'::jsonb, 10, 25, 'AU DNSP Reference Seed'),
  ('Energex', 'QLD', 5.0, 15.0, 'https://www.energex.com.au/our-services/connections', '["Single Line Diagram (SLD)", "Dynamic Connection / Export Limit Form", "Inverter CEC Listing", "NMI Confirmation"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Ergon Energy', 'QLD', 5.0, 15.0, 'https://www.ergon.com.au/network/connections', '["Single Line Diagram (SLD)", "Micro-EG Connection Application", "Inverter AS/NZS 4777.2 Certificate"]'::jsonb, 10, 25, 'AU DNSP Reference Seed'),
  ('SA Power Networks', 'SA', 5.0, 15.0, 'https://www.sapowernetworks.com.au/connections', '["Single Line Diagram (SLD)", "SmartApply Flexible Exports Selection", "Relevant Agent Registration"]'::jsonb, 5, 15, 'AU DNSP Reference Seed'),
  ('CitiPower', 'VIC', 5.0, 15.0, 'https://www.powercor.com.au/connections', '["Single Line Diagram (SLD)", "Pre-Approval Application", "Inverter Settings Sheet"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Powercor', 'VIC', 5.0, 15.0, 'https://www.powercor.com.au/connections', '["Single Line Diagram (SLD)", "Pre-Approval Application", "Inverter Settings Sheet"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('United Energy', 'VIC', 5.0, 15.0, 'https://www.unitedenergy.com.au/connections', '["Single Line Diagram (SLD)", "Pre-Approval Application", "Export Limit Confirmation"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Jemena', 'VIC', 5.0, 15.0, 'https://www.jemena.com.au/electricity/connections', '["Single Line Diagram (SLD)", "Solar Pre-Approval Form", "Inverter AS/NZS 4777.2 Proof"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('AusNet Services', 'VIC', 5.0, 15.0, 'https://www.ausnetservices.com.au/connections', '["Single Line Diagram (SLD)", "Solar Pre-Approval Application", "Customer Consent"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Evoenergy', 'ACT', 5.0, 15.0, 'https://www.evoenergy.com.au/connections', '["Single Line Diagram (SLD)", "Embedded Generation Application", "Inverter Compliance"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('TasNetworks', 'TAS', 5.0, 15.0, 'https://www.tasnetworks.com.au/connections', '["Single Line Diagram (SLD)", "Basic Micro-EG Application", "Switchboard Photo"]'::jsonb, 10, 20, 'AU DNSP Reference Seed'),
  ('Western Power', 'WA', 5.0, 15.0, 'https://www.westernpower.com.au/connections', '["Single Line Diagram (SLD)", "DER Connection Application", "DEBS / Inverter Compliance"]'::jsonb, 10, 30, 'AU DNSP Reference Seed')
ON CONFLICT (dnsps_name) DO NOTHING;

-- 5. Australian State Schemes Reference Table
INSERT INTO public.reference_state_schemes (
  scheme_name, state, description, eligibility_rules_json, effective_from, effective_to, is_active, updated_by_name
) VALUES
  (
    'NSW_PDRS',
    'NSW',
    'NSW Peak Demand Reduction Scheme (BESS1 / BESS2 Battery & VPP Incentives). Check current rules before quoting.',
    '{"requiresState": "NSW", "requiresBattery": true, "minBatteryKwh": 2, "maxBatteryKwh": 28, "activities": ["BESS1_INSTALL", "BESS2_VPP_CONNECT"], "note": "Check current NSW Climate and Energy Action / ACP rules before quoting."}'::jsonb,
    '2026-01-01',
    NULL,
    TRUE,
    'AU State Scheme Reference Seed'
  ),
  (
    'VIC_SOLAR_HOMES',
    'VIC',
    'Solar Victoria Solar Homes Program (Solar PV Rebate & Interest-Free Loan). Check current rules before quoting.',
    '{"requiresState": "VIC", "requiresIncomeEligibility": true, "maxHouseholdIncomeAud": 210000, "maxPropertyValueAud": 3000000, "rebateNote": "Check current Solar Victoria rebate cap and eligibility before quoting."}'::jsonb,
    '2026-01-01',
    NULL,
    TRUE,
    'AU State Scheme Reference Seed'
  ),
  (
    'QLD_OTHER',
    'QLD',
    'Queensland State / Local Battery & Solar Schemes (verify active status before quoting).',
    '{"requiresState": "QLD", "note": "Check current Queensland Energy and Climate Plan scheme availability before quoting."}'::jsonb,
    '2026-01-01',
    NULL,
    FALSE,
    'AU State Scheme Reference Seed'
  )
ON CONFLICT (scheme_name) DO NOTHING;

-- STC accuracy: CER battery factor schedule, CER photo categories, documents checklist.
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
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'INSTALLER_SETUP';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'INSTALLER_MID';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'INSTALLER_COMMISSIONING';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'COMPLETION';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'LABELLING_METER_BOX';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'LABELLING_SWITCHBOARD';
ALTER TYPE photo_category ADD VALUE IF NOT EXISTS 'LABELLING_BATTERY';
ALTER TABLE public.installs ADD COLUMN IF NOT EXISTS stc_documents_json JSONB NOT NULL DEFAULT '{}'::jsonb;

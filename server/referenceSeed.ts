import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Official Australian compliance reference seed (mirrors supabase/seed_reference_data.sql).
 * Contains ONLY public regulatory tables (CER zone ratings, deeming schedule,
 * editable battery factor, 14 AU DNSPs, and AU state schemes).
 * NEVER contains fake companies, users, customers, or jobs.
 */
export const ZONE_ROWS = [
  { postcode_prefix_or_state: 'NT', zone: 1, rating: 1.622, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '08', zone: 1, rating: 1.622, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '48', zone: 2, rating: 1.536, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '67', zone: 1, rating: 1.622, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '28', zone: 2, rating: 1.536, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '44', zone: 2, rating: 1.536, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '57', zone: 2, rating: 1.536, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'NSW', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'QLD', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'SA', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'WA', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'ACT', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '2', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '4', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '5', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '6', zone: 3, rating: 1.382, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'VIC', zone: 4, rating: 1.185, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: 'TAS', zone: 4, rating: 1.185, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '3', zone: 4, rating: 1.185, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
  { postcode_prefix_or_state: '7', zone: 4, rating: 1.185, effective_from: '2020-01-01', effective_to: null, updated_by_name: 'CER Official Table' },
];

const DEEMING_ROWS = [
  { install_year: 2026, deeming_years: 5, effective_from: '2026-01-01', effective_to: '2026-12-31', updated_by_name: 'CER Official Schedule' },
  { install_year: 2027, deeming_years: 4, effective_from: '2027-01-01', effective_to: '2027-12-31', updated_by_name: 'CER Official Schedule' },
  { install_year: 2028, deeming_years: 3, effective_from: '2028-01-01', effective_to: '2028-12-31', updated_by_name: 'CER Official Schedule' },
  { install_year: 2029, deeming_years: 2, effective_from: '2029-01-01', effective_to: '2029-12-31', updated_by_name: 'CER Official Schedule' },
  { install_year: 2030, deeming_years: 1, effective_from: '2030-01-01', effective_to: '2030-12-31', updated_by_name: 'CER Official Schedule' },
];

const BATTERY_ROWS = [
  { effective_from: '2025-07-01', effective_to: '2025-12-31', stc_per_kwh: 9.3, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1.0 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2026-01-01', effective_to: '2026-04-30', stc_per_kwh: 8.4, max_kwh_tier_rules_json: [{ upToKwh: 50, multiplier: 1.0 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2026-05-01', effective_to: '2026-12-31', stc_per_kwh: 6.8, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2027-01-01', effective_to: '2027-06-30', stc_per_kwh: 5.7, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2027-07-01', effective_to: '2027-12-31', stc_per_kwh: 5.2, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2028-01-01', effective_to: '2028-06-30', stc_per_kwh: 4.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2028-07-01', effective_to: '2028-12-31', stc_per_kwh: 4.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2029-01-01', effective_to: '2029-06-30', stc_per_kwh: 3.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2029-07-01', effective_to: '2029-12-31', stc_per_kwh: 3.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2030-01-01', effective_to: '2030-06-30', stc_per_kwh: 2.6, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
  { effective_from: '2030-07-01', effective_to: '2030-12-31', stc_per_kwh: 2.1, max_kwh_tier_rules_json: [{ upToKwh: 14, multiplier: 1.0 }, { upToKwh: 28, multiplier: 0.6 }, { upToKwh: 50, multiplier: 0.15 }], notes: 'CER battery STC factor schedule; usable capacity, first 50 kWh only.', updated_by_name: 'CER Official Schedule' },
];

export const DNSP_ROWS = [
  { dnsps_name: 'Ausgrid', state: 'NSW', standard_export_limit_single_kw: 10.0, standard_export_limit_three_kw: 30.0, portal_url: 'https://www.ausgrid.com.au/Connections', required_docs_json: ['Single Line Diagram (SLD)', 'Inverter AS/NZS 4777.2 Compliance Certificate', 'Customer Authority Form', 'Site Switchboard Photo'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Endeavour Energy', state: 'NSW', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.endeavourenergy.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Inverter Datasheet & Compliance', 'Customer Authorisation', 'NMI Verification'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Essential Energy', state: 'NSW', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.essentialenergy.com.au/our-network/connecting-to-the-network', required_docs_json: ['Single Line Diagram (SLD)', 'Essential Connections Application', 'Inverter Settings Confirmation', 'NMI Details'], typical_days_min: 10, typical_days_max: 25, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Energex', state: 'QLD', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.energex.com.au/our-services/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Dynamic Connection / Export Limit Form', 'Inverter CEC Listing', 'NMI Confirmation'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Ergon Energy', state: 'QLD', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.ergon.com.au/network/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Micro-EG Connection Application', 'Inverter AS/NZS 4777.2 Certificate'], typical_days_min: 10, typical_days_max: 25, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'SA Power Networks', state: 'SA', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.sapowernetworks.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'SmartApply Flexible Exports Selection', 'Relevant Agent Registration'], typical_days_min: 5, typical_days_max: 15, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'CitiPower', state: 'VIC', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.powercor.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Pre-Approval Application', 'Inverter Settings Sheet'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Powercor', state: 'VIC', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.powercor.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Pre-Approval Application', 'Inverter Settings Sheet'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'United Energy', state: 'VIC', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.unitedenergy.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Pre-Approval Application', 'Export Limit Confirmation'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Jemena', state: 'VIC', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.jemena.com.au/electricity/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Solar Pre-Approval Form', 'Inverter AS/NZS 4777.2 Proof'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'AusNet Services', state: 'VIC', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.ausnetservices.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Solar Pre-Approval Application', 'Customer Consent'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Evoenergy', state: 'ACT', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.evoenergy.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Embedded Generation Application', 'Inverter Compliance'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'TasNetworks', state: 'TAS', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.tasnetworks.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'Basic Micro-EG Application', 'Switchboard Photo'], typical_days_min: 10, typical_days_max: 20, updated_by_name: 'AU DNSP Reference Seed' },
  { dnsps_name: 'Western Power', state: 'WA', standard_export_limit_single_kw: 5.0, standard_export_limit_three_kw: 15.0, portal_url: 'https://www.westernpower.com.au/connections', required_docs_json: ['Single Line Diagram (SLD)', 'DER Connection Application', 'DEBS / Inverter Compliance'], typical_days_min: 10, typical_days_max: 30, updated_by_name: 'AU DNSP Reference Seed' },
];

const SCHEME_ROWS = [
  {
    scheme_name: 'NSW_PDRS',
    state: 'NSW',
    description: 'NSW Peak Demand Reduction Scheme (BESS1 / BESS2 Battery & VPP Incentives). Check current rules before quoting.',
    eligibility_rules_json: {
      requiresState: 'NSW',
      requiresBattery: true,
      minBatteryKwh: 2,
      maxBatteryKwh: 28,
      activities: ['BESS1_INSTALL', 'BESS2_VPP_CONNECT'],
      note: 'Check current NSW Climate and Energy Action / ACP rules before quoting.',
    },
    effective_from: '2026-01-01',
    effective_to: null,
    is_active: true,
    updated_by_name: 'AU State Scheme Reference Seed',
  },
  {
    scheme_name: 'VIC_SOLAR_HOMES',
    state: 'VIC',
    description: 'Solar Victoria Solar Homes Program (Solar PV Rebate & Interest-Free Loan). Check current rules before quoting.',
    eligibility_rules_json: {
      requiresState: 'VIC',
      requiresIncomeEligibility: true,
      maxHouseholdIncomeAud: 210000,
      maxPropertyValueAud: 3000000,
      rebateNote: 'Check current Solar Victoria rebate cap and eligibility before quoting.',
    },
    effective_from: '2026-01-01',
    effective_to: null,
    is_active: true,
    updated_by_name: 'AU State Scheme Reference Seed',
  },
  {
    scheme_name: 'QLD_OTHER',
    state: 'QLD',
    description: 'Queensland State / Local Battery & Solar Schemes (verify active status before quoting).',
    eligibility_rules_json: {
      requiresState: 'QLD',
      note: 'Check current Queensland Energy and Climate Plan scheme availability before quoting.',
    },
    effective_from: '2026-01-01',
    effective_to: null,
    is_active: false,
    updated_by_name: 'AU State Scheme Reference Seed',
  },
];

export async function seedOfficialReferenceDataIfEmpty(admin: SupabaseClient): Promise<{
  seededTables: string[];
  errors: Record<string, string>;
}> {
  const seededTables: string[] = [];
  const errors: Record<string, string> = {};

  const [zRes, dRes, bRes, dnspRes, sRes] = await Promise.all([
    admin.from('reference_zone_ratings').select('id').limit(1),
    admin.from('reference_deeming').select('id').limit(1),
    admin.from('reference_battery_factors').select('id').limit(1),
    admin.from('reference_dnsps').select('id').limit(1),
    admin.from('reference_state_schemes').select('id').limit(1),
  ]);

  if (!zRes.error && (zRes.data?.length ?? 0) === 0) {
    const { error } = await admin.from('reference_zone_ratings').insert(ZONE_ROWS);
    if (error) errors.reference_zone_ratings = error.message;
    else seededTables.push('reference_zone_ratings');
  } else if (zRes.error) {
    errors.reference_zone_ratings = zRes.error.message;
  }

  if (!dRes.error && (dRes.data?.length ?? 0) === 0) {
    const { error } = await admin.from('reference_deeming').upsert(DEEMING_ROWS, { onConflict: 'install_year' });
    if (error) errors.reference_deeming = error.message;
    else seededTables.push('reference_deeming');
  } else if (dRes.error) {
    errors.reference_deeming = dRes.error.message;
  }

  if (!bRes.error && (bRes.data?.length ?? 0) === 0) {
    const { error } = await admin.from('reference_battery_factors').insert(BATTERY_ROWS);
    if (error) errors.reference_battery_factors = error.message;
    else seededTables.push('reference_battery_factors');
  } else if (bRes.error) {
    errors.reference_battery_factors = bRes.error.message;
  }

  if (!dnspRes.error && (dnspRes.data?.length ?? 0) === 0) {
    const { error } = await admin.from('reference_dnsps').upsert(DNSP_ROWS, { onConflict: 'dnsps_name' });
    if (error) errors.reference_dnsps = error.message;
    else seededTables.push('reference_dnsps');
  } else if (dnspRes.error) {
    errors.reference_dnsps = dnspRes.error.message;
  }

  if (!sRes.error && (sRes.data?.length ?? 0) === 0) {
    const { error } = await admin.from('reference_state_schemes').upsert(SCHEME_ROWS, { onConflict: 'scheme_name' });
    if (error) errors.reference_state_schemes = error.message;
    else seededTables.push('reference_state_schemes');
  } else if (sRes.error) {
    errors.reference_state_schemes = sRes.error.message;
  }

  return { seededTables, errors };
}

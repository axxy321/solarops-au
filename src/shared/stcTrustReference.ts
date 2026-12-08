// Seeded STC reference data shown on the public STC Trust page.
// Moved out of src/pages/StcTrustPage.tsx in Round 27 so the prerender
// script can generate the static /stc-trust HTML (zone ratings, deeming
// schedule, battery factor, rule log) from the same data the React page
// renders — previously the prerender carried 3 bullets while the page
// showed the full tables. No value change.

/**
 * Public STC worked-examples page.
 *
 * There is no public reference-data endpoint (GET /reference requires an
 * authenticated company session), so the values below are a static copy of
 * the seeded reference data in server/referenceSeed.ts /
 * supabase/seed_reference_data.sql. They are labelled as seeded values with
 * their effective dates, not presented as a live CER feed. In-app quotes
 * read the admin-editable reference tables, so if those tables are updated
 * the in-app figure is the one to check against the CER.
 */

export const STC_TRUST_REFERENCE = {
  zoneRatings: [
    { zone: 1, rating: 1.622, effectiveFrom: '2020-01-01', effectiveTo: null },
    { zone: 2, rating: 1.536, effectiveFrom: '2020-01-01', effectiveTo: null },
    { zone: 3, rating: 1.382, effectiveFrom: '2020-01-01', effectiveTo: null },
    { zone: 4, rating: 1.185, effectiveFrom: '2020-01-01', effectiveTo: null },
  ],
  deeming: [
    { installYear: 2026, deemingYears: 5, effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' },
    { installYear: 2027, deemingYears: 4, effectiveFrom: '2027-01-01', effectiveTo: '2027-12-31' },
    { installYear: 2028, deemingYears: 3, effectiveFrom: '2028-01-01', effectiveTo: '2028-12-31' },
    { installYear: 2029, deemingYears: 2, effectiveFrom: '2029-01-01', effectiveTo: '2029-12-31' },
    { installYear: 2030, deemingYears: 1, effectiveFrom: '2030-01-01', effectiveTo: '2030-12-31' },
  ],
  battery: {
    stcPerKwh: 6.8,
    effectiveFrom: '2026-05-01',
    effectiveTo: '2026-12-31' as string | null,
    tiers: [
      { upToKwh: 14, multiplier: 1.0 },
      { upToKwh: 28, multiplier: 0.6 },
      { upToKwh: 50, multiplier: 0.15 },
    ],
    seedNote:
      'CER schedule: 8.4 Jan-Apr 2026 (no taper), 6.8 May-Dec 2026, 5.7 Jan-Jun 2027, 5.2 Jul-Dec 2027; taper from 1 May 2026, first 50 usable kWh only.',
  },
} as const;

/**
 * Rule-change log derived from the seeded reference data and its effective
 * dates. Entries are the seeded values taking effect, not a claim that
 * SolarOps AU monitors or republishes CER rule changes in real time.
 */
export const STC_RULE_CHANGE_LOG = [
  {
    effectiveFrom: '2020-01-01',
    item: 'CER zone ratings (seeded)',
    detail:
      'Zone 1 = 1.622, Zone 2 = 1.536, Zone 3 = 1.382, Zone 4 = 1.185, effective 2020-01-01 (unchanged since). No end date in the seed data.',
  },
  {
    effectiveFrom: '2026-05-01',
    item: 'Battery STC factor (CER schedule)',
    detail:
      '6.8 STCs per usable kWh May-Dec 2026, tiered first 14 kWh × 1.0, 14-28 × 0.6, 28-50 × 0.15. Jan-Apr 2026 was 8.4 without taper; Jan-Jun 2027 is 5.7.',
  },
  ...STC_TRUST_REFERENCE.deeming.map((row) => ({
    effectiveFrom: row.effectiveFrom,
    item: `Deeming period — ${row.installYear} installs`,
    detail: `${row.deemingYears} deeming year${row.deemingYears === 1 ? '' : 's'}, effective ${row.effectiveFrom} to ${row.effectiveTo}.`,
  })),
] as const;

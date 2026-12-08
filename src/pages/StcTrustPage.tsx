import React from 'react';
import { Link } from 'react-router-dom';
import { calculateBatteryStcs, calculateSolarStcs } from '../shared/compliance.ts';
import type { ReferenceBatteryFactor } from '../shared/types.ts';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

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

const DEEMING_2026 = STC_TRUST_REFERENCE.deeming[0];
const ZONE_3 = STC_TRUST_REFERENCE.zoneRatings[2];
const ZONE_4 = STC_TRUST_REFERENCE.zoneRatings[3];

export const SOLAR_WORKED_EXAMPLES = [ZONE_3, ZONE_4].map((zone) => {
  const calc = calculateSolarStcs(6.6, zone.rating, DEEMING_2026.deemingYears);
  return {
    systemKw: 6.6,
    zone: zone.zone,
    zoneRating: zone.rating,
    installYear: DEEMING_2026.installYear,
    deemingYears: DEEMING_2026.deemingYears,
    raw: 6.6 * zone.rating * DEEMING_2026.deemingYears,
    stcCount: calc.stcCount,
    formula: calc.formula,
  };
});

const BATTERY_FACTOR_ROW: ReferenceBatteryFactor = {
  id: 'seeded-reference',
  effective_from: STC_TRUST_REFERENCE.battery.effectiveFrom,
  effective_to: STC_TRUST_REFERENCE.battery.effectiveTo,
  stc_per_kwh: STC_TRUST_REFERENCE.battery.stcPerKwh,
  max_kwh_tier_rules_json: STC_TRUST_REFERENCE.battery.tiers.map((tier) => ({ ...tier })),
  notes: STC_TRUST_REFERENCE.battery.seedNote,
  updated_by_name: 'CER Reference Seed',
  updated_at: STC_TRUST_REFERENCE.battery.effectiveFrom,
};

export const BATTERY_WORKED_EXAMPLES = [13.5, 40].map((usableKwh) => {
  const calc = calculateBatteryStcs(usableKwh, BATTERY_FACTOR_ROW);
  return { usableKwh, stcCount: calc.batteryStcCount, formula: calc.formula };
});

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

function formatRaw(value: number): string {
  return value.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export const StcTrustPage: React.FC = () => (
  <div className="min-h-screen bg-white text-slate-900">
    <SkipLink />
    <header className="border-b border-slate-200">
      <div className="mx-auto flex h-16 max-w-[1024px] items-center justify-between gap-6 px-6 lg:px-10">
        <Link to="/" aria-label="SolarOps AU home">
          <Logo />
        </Link>
        <nav aria-label="STC trust page" className="flex items-center gap-6 text-sm font-medium text-slate-600">
          <a href="/#pricing" className="hidden hover:text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">
            Pricing
          </a>
          <Link to="/privacy" className="hidden hover:text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">
            Privacy
          </Link>
          <Link to="/terms" className="hidden hover:text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">
            Terms
          </Link>
          <Link
            to="/login"
            className="inline-flex items-center justify-center rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]"
          >
            Sign In
          </Link>
        </nav>
      </div>
    </header>

    <main id="main-content" className="mx-auto max-w-[1024px] px-6 py-14 lg:px-10 lg:py-20">
      <p className="text-xs font-semibold text-amber-700">STC maths, in the open</p>
      <h1 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight text-[#0B1F3A] sm:text-4xl">
        Check our STC worked examples before you trust a quote.
      </h1>
      <p className="mt-4 max-w-3xl leading-relaxed text-slate-600">
        SolarOps AU calculates solar STCs the CER way — system size × zone rating × deeming
        years, rounded down — using reference tables, not numbers buried in a spreadsheet.
        The examples below use the seeded reference values and their effective dates so you
        can redo the arithmetic yourself. For the same arithmetic as a step-by-step guide,
        see the{' '}
        <Link to="/guides/stc-calculator-worked-examples" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
          STC calculator worked examples guide
        </Link>
        .
      </p>

      <div
        role="note"
        className="mt-8 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm leading-relaxed text-amber-900"
      >
        <strong>Verify before you quote or submit.</strong> These are seeded reference values
        with the effective dates shown, not a live feed from the Clean Energy Regulator (CER).
        The installer or retailer remains responsible for verifying the current CER rules,
        the correct postcode zone (including zone exceptions), the installation date and
        deeming year, usable battery capacity, and eligibility before quoting or submitting.
        An STC count is not a price, a payment, or a guarantee that certificates will be
        created or accepted by a trader or registry.
      </div>

      <section aria-labelledby="solar-examples" className="mt-14">
        <h2 id="solar-examples" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
          Solar worked examples — 6.6 kW installed in 2026
        </h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
          Formula: <span className="font-mono">floor(system kW × zone rating × deeming years)</span>.
          For 2026 installs the seeded deeming period is {DEEMING_2026.deemingYears} years
          (effective {DEEMING_2026.effectiveFrom} to {DEEMING_2026.effectiveTo}). Zone ratings
          below are effective from 2020-01-01 (unchanged since) with no end date in the seed data.
        </p>

        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {SOLAR_WORKED_EXAMPLES.map((example) => (
            <article key={example.zone} className="rounded-xl border border-slate-200 p-6">
              <h3 className="font-bold text-[#0B1F3A]">
                6.6 kW · Zone {example.zone} · 2026
              </h3>
              <dl className="mt-4 space-y-2 text-sm text-slate-600">
                <div className="flex justify-between gap-4">
                  <dt>Zone rating</dt>
                  <dd className="font-mono tabular-nums text-slate-900">{example.zoneRating}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Deeming years (2026)</dt>
                  <dd className="font-mono tabular-nums text-slate-900">{example.deemingYears}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Before rounding down</dt>
                  <dd className="font-mono tabular-nums text-slate-900">{formatRaw(example.raw)}</dd>
                </div>
              </dl>
              <p className="mt-5 border-t border-slate-100 pt-4 font-mono text-sm tabular-nums text-[#0B1F3A]">
                floor(6.6 × {example.zoneRating} × {example.deemingYears}) ={' '}
                <strong>{example.stcCount} STCs</strong>
              </p>
            </article>
          ))}
        </div>

        <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[520px] text-left text-sm">
            <caption className="px-5 py-4 text-left font-bold text-[#0B1F3A]">
              Seeded CER zone ratings and deeming schedule
            </caption>
            <thead className="bg-slate-50 text-xs text-slate-500">
              <tr>
                <th scope="col" className="px-5 py-3 font-semibold">Reference item</th>
                <th scope="col" className="px-5 py-3 font-semibold">Seeded value</th>
                <th scope="col" className="px-5 py-3 font-semibold">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-600">
              {STC_TRUST_REFERENCE.zoneRatings.map((row) => (
                <tr key={row.zone}>
                  <td className="px-5 py-3">Zone {row.zone} rating</td>
                  <td className="px-5 py-3 font-mono tabular-nums">{row.rating}</td>
                  <td className="px-5 py-3">
                    {row.effectiveFrom}
                    {row.effectiveTo ? ` to ${row.effectiveTo}` : ' (no end date seeded)'}
                  </td>
                </tr>
              ))}
              {STC_TRUST_REFERENCE.deeming.map((row) => (
                <tr key={row.installYear}>
                  <td className="px-5 py-3">Deeming — {row.installYear} installs</td>
                  <td className="px-5 py-3 font-mono tabular-nums">{row.deemingYears} years</td>
                  <td className="px-5 py-3">
                    {row.effectiveFrom} to {row.effectiveTo}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="battery-factor" className="mt-14">
        <h2 id="battery-factor" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
          Battery factor in the reference data
        </h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
          The seeded, admin-editable battery factor is{' '}
          <strong className="text-slate-900">
            {STC_TRUST_REFERENCE.battery.stcPerKwh} STCs per usable kWh
          </strong>
          , effective {STC_TRUST_REFERENCE.battery.effectiveFrom} to {STC_TRUST_REFERENCE.battery.effectiveTo}, applied in tiers: first 14 usable kWh × 1.0, the next tranche to 28 kWh
          × 0.6, and 28–50 kWh × 0.15. Run any capacity and date in the{' '}
          <Link to="/calculator" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
            battery STC calculator
          </Link>{' '}
          to see STCs now vs after the next step-down. The seed data itself carries the warning:{' '}
          <em>&ldquo;{STC_TRUST_REFERENCE.battery.seedNote}&rdquo;</em> Treat the examples
          below as arithmetic on that seeded factor — the installer must verify the current
          CER battery factor, effective dates, usable capacity and eligibility before quoting.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-5 md:grid-cols-2">
          {BATTERY_WORKED_EXAMPLES.map((example) => (
            <article key={example.usableKwh} className="rounded-xl border border-slate-200 p-6">
              <h3 className="font-bold text-[#0B1F3A]">{example.usableKwh} kWh usable battery</h3>
              <p className="mt-4 font-mono text-sm tabular-nums text-slate-600">{example.formula}</p>
              <p className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-600">
                Result on the seeded factor:{' '}
                <strong className="text-[#0B1F3A]">{example.stcCount} battery STCs</strong>,
                rounded down.
              </p>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="rule-log" className="mt-14">
        <h2 id="rule-log" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
          Reference-data log
        </h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
          This log is derived from the seeded reference data and its effective dates. It is a
          static snapshot on this page, not a live CER feed: the in-app reference tables can
          be updated by a platform admin, and quotes are calculated from those tables. If the
          CER changes a rule, the installer must check the current CER requirement rather than
          rely on this page.
        </p>
        <ol className="mt-6 divide-y divide-slate-200 border-y border-slate-200">
          {STC_RULE_CHANGE_LOG.map((entry) => (
            <li
              key={`${entry.effectiveFrom}-${entry.item}`}
              className="grid grid-cols-1 gap-1 py-4 sm:grid-cols-12 sm:gap-6"
            >
              <span className="font-mono text-sm tabular-nums text-slate-500 sm:col-span-3">
                {entry.effectiveFrom}
              </span>
              <span className="text-sm font-bold text-[#0B1F3A] sm:col-span-3">{entry.item}</span>
              <span className="text-sm leading-relaxed text-slate-600 sm:col-span-6">
                {entry.detail}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="submission-limits" className="mt-14 rounded-xl bg-slate-50 p-6">
        <h2 id="submission-limits" className="font-bold text-[#0B1F3A]">
          What SolarOps AU does not do
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          SolarOps AU prepares the evidence pack and records the job; it does not auto-submit
          DNSP, STC or state-scheme applications. Submissions are made manually by the
          installer or retailer in the relevant DNSP portal, registry, scheme administrator
          or STC trader system, and the installer or retailer remains responsible for their
          accuracy, eligibility and deadlines. SolarOps AU does not claim NETCC approval;
          NETCC obligations remain with the relevant retailer or Approved Seller.
        </p>
        <div className="mt-5 flex flex-wrap gap-5 text-sm font-semibold">
          <Link to="/login?mode=signup" className="text-[#0B1F3A] underline underline-offset-4">
            Start the founding pilot — $5/job
          </Link>
          <Link to="/" className="text-slate-600 underline underline-offset-4">
            Back to SolarOps AU
          </Link>
        </div>
      </section>
    </main>

    <footer className="border-t border-slate-200 py-10">
      <div className="mx-auto flex max-w-[1024px] flex-col gap-4 px-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between lg:px-10">
        <p>
          SolarOps AU · Built and operated from India for Australian solar &amp; battery
          installers · Pricing in AUD · Support from India
        </p>
        <nav aria-label="Footer" className="flex flex-wrap gap-5 font-medium text-slate-600">
          <Link to="/" className="hover:text-[#0B1F3A]">Home</Link>
          <Link to="/privacy" className="hover:text-[#0B1F3A]">Privacy</Link>
          <Link to="/terms" className="hover:text-[#0B1F3A]">Terms</Link>
        </nav>
      </div>
    </footer>
  </div>
);

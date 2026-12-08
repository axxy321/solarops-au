import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AuDateInput } from '../components/AuDateInput.tsx';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import {
  STC_CLEARING_HOUSE_CAP_AUD,
  calculatePublicBatteryStcs,
  compareBatteryStepDown,
  valueAtClearingHouseCap,
} from '../shared/batteryStc.ts';

// Default install date is the visitor's local today (en-CA yields
// yyyy-mm-dd), not a hardcoded date that goes stale.
const TODAY = new Date().toLocaleDateString('en-CA');

/**
 * Public battery STC calculator. Estimates only: figures come from the
 * CER factor schedule already seeded in the repo (see src/shared/batteryStc.ts),
 * not a live CER feed. Verify the current factor, usable capacity and
 * eligibility in the REC Registry before quoting or submitting. Dollar
 * figures use the $40 clearing-house cap (excluding GST) only and are labelled as such —
 * never a guaranteed price.
 */

const WORKED = [
  { kwh: 13.5, dec2026: 91, jan2027: 76 },
  { kwh: 20, dec2026: 119, jan2027: 100 },
] as const;

const FAQS = [
  {
    q: 'What sets the battery STC factor — the quote date or the install date?',
    a: 'The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule, not the date the quote was written. A job quoted in December 2026 but installed and certified in January 2027 uses the January 2027 factor of 5.7, not 6.8. Verify the exact date rule in the REC Registry before relying on it.',
  },
  {
    q: 'How many STCs does a 13.5 kWh battery get in December 2026 vs January 2027?',
    a: '13.5 kWh usable: 91 STCs at the December 2026 factor of 6.8, and 76 STCs at the January 2027 factor of 5.7 — 15 STCs at risk if certification slips past 31 December 2026. A 20 kWh battery is 119 STCs in December 2026 vs 100 in January 2027, 19 at risk.',
  },
  {
    q: 'Does the taper change in January 2027?',
    a: 'No. Only the factor changes (6.8 to 5.7). The taper stays the same: first 14 usable kWh at 100%, 14–28 kWh at 60%, 28–50 kWh at 15%, and only the first 50 usable kWh count.',
  },
  {
    q: 'Is the dollar figure on this page what the customer will be paid?',
    a: 'No. The dollar figure is the STC count multiplied by the $40 clearing-house cap (excluding GST) — the maximum the CER clearing house pays, not a market price and not a guarantee. STCs trade at the market price on the day, which can be lower. Quote STC counts, not guaranteed dollars.',
  },
] as const;

function money(n: number): string {
  return `$${n.toLocaleString('en-AU')}`;
}

export const CalculatorPage: React.FC = () => {
  const [kwhInput, setKwhInput] = useState('13.5');
  const [dateInput, setDateInput] = useState(TODAY);
  const kwh = Number(kwhInput);
  const validKwh = Number.isFinite(kwh) && kwh > 0 && kwh <= 200;
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(dateInput);

  const result = useMemo(() => {
    if (!validKwh || !validDate) return null;
    return compareBatteryStepDown(kwh, dateInput);
  }, [kwh, dateInput, validKwh, validDate]);

  const single = useMemo(() => {
    if (!validKwh || !validDate) return null;
    return calculatePublicBatteryStcs(kwh, dateInput);
  }, [kwh, dateInput, validKwh, validDate]);

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <SkipLink />
      <header className="border-b border-slate-200">
        <div className="mx-auto flex h-16 max-w-[1024px] items-center justify-between gap-6 px-6 lg:px-10">
          <Link to="/" aria-label="SolarOps AU home"><Logo /></Link>
          <nav aria-label="Calculator page" className="flex items-center gap-6 text-sm font-medium text-slate-600">
            <Link to="/guides" className="hidden hover:text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">Guides</Link>
            <Link to="/stc-trust" className="hidden hover:text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">STC Maths</Link>
            <Link to="/login" className="inline-flex items-center justify-center rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]">Sign In</Link>
          </nav>
        </div>
      </header>

      <main id="main-content" className="mx-auto max-w-[1024px] px-6 py-14 lg:px-10 lg:py-20">
        <p className="text-xs font-semibold text-amber-700">Battery STC calculator</p>
        <h1 className="mt-3 max-w-3xl text-3xl font-bold tracking-tight text-[#0B1F3A] sm:text-4xl">
          How many battery STCs — and how many are at risk after the next step-down?
        </h1>
        <p className="mt-4 max-w-3xl leading-relaxed text-slate-600">
          Enter the battery&rsquo;s usable capacity and the installation date (the date the
          battery is certified for compliance).
          The calculator uses the CER battery factor schedule already published in our
          reference data: 6.8 STCs per usable kWh from May to December 2026, 5.7 from
          January to June 2027, 5.2 from July to December 2027 — tiered 14 kWh at 100%,
          14–28 kWh at 60%, 28–50 kWh at 15%, first 50 usable kWh only.
        </p>

        <div role="note" className="mt-8 rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm leading-relaxed text-amber-900">
          <strong>Estimate only — verify before you quote or submit.</strong> These figures
          are arithmetic on a seeded CER schedule snapshot, not a live feed from the Clean
          Energy Regulator. The installer or retailer remains responsible for verifying the
          current CER factor, the correct installation date (the date the battery is
          certified for compliance), usable battery capacity and eligibility in the REC Registry. An STC count is not a price, a
          payment, or a guarantee that certificates will be created or accepted.
        </div>

        <section aria-labelledby="calc" className="mt-12">
          <h2 id="calc" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">Calculate</h2>
          <div className="mt-6 grid gap-5 md:grid-cols-2">
            <div>
              <label htmlFor="usable-kwh" className="text-sm font-semibold text-[#0B1F3A]">Usable battery capacity (kWh)</label>
              <input
                id="usable-kwh" type="number" min="0.1" max="200" step="0.1" inputMode="decimal"
                value={kwhInput} onChange={(e) => setKwhInput(e.target.value)}
                className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                aria-describedby="kwh-help"
              />
              <p id="kwh-help" className="mt-2 text-xs text-slate-500">Usable kWh from the battery datasheet, not nominal. Only the first 50 usable kWh count for STCs.</p>
            </div>
            <div>
              <label htmlFor="install-date" className="text-sm font-semibold text-[#0B1F3A]">Installation date (the date the battery is certified for compliance)</label>
              <AuDateInput
                id="install-date"
                value={dateInput} onChange={(iso) => setDateInput(iso)}
                className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                aria-label="Installation date, the date the battery is certified for compliance, dd/mm/yyyy"
                aria-describedby="date-help"
              />
              <p id="date-help" className="mt-2 text-xs text-slate-500">Enter as dd/mm/yyyy. The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule — verify the exact rule in the REC Registry.</p>
              {!validDate && <p className="mt-2 text-xs font-semibold text-red-700">Enter the install date as dd/mm/yyyy.</p>}
            </div>
          </div>

          {!validKwh && <p className="mt-4 text-sm font-semibold text-red-700">Enter a usable capacity between 0.1 and 200 kWh.</p>}
          {validKwh && validDate && !single && (
            <p className="mt-4 text-sm font-semibold text-red-700">No CER factor is scheduled for that date in our reference data (schedule covers 1 July 2025 to 31 December 2030). Verify the current CER schedule.</p>
          )}

          {result && (
            <div className="mt-8 grid gap-5 md:grid-cols-3" aria-live="polite">
              <article className="rounded-xl border border-slate-200 p-6">
                <h3 className="text-sm font-semibold text-slate-500">STCs at {result.now.date}</h3>
                <p className="mt-2 text-4xl font-bold tabular-nums text-[#0B1F3A]">{result.now.stcCount}</p>
                <p className="mt-2 font-mono text-xs tabular-nums text-slate-600">{result.now.formula}</p>
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  Factor {result.now.factor} STCs/kWh, effective {result.now.effectiveFrom} to {result.now.effectiveTo ?? '—'}.
                </p>
              </article>
              <article className="rounded-xl border border-slate-200 p-6">
                <h3 className="text-sm font-semibold text-slate-500">STCs after {result.nextStepDown.effectiveFrom}</h3>
                <p className="mt-2 text-4xl font-bold tabular-nums text-[#0B1F3A]">{result.afterNext.stcCount}</p>
                <p className="mt-2 font-mono text-xs tabular-nums text-slate-600">{result.afterNext.formula}</p>
                <p className="mt-3 text-xs leading-relaxed text-slate-500">
                  Factor steps down to {result.nextStepDown.factor} STCs/kWh on {result.nextStepDown.effectiveFrom}.
                </p>
              </article>
              <article className="rounded-xl border border-amber-300 bg-amber-50 p-6">
                <h3 className="text-sm font-semibold text-amber-800">STCs at risk if certification slips</h3>
                <p className="mt-2 text-4xl font-bold tabular-nums text-amber-900">{result.stcsAtRisk}</p>
                <p className="mt-3 text-xs leading-relaxed text-amber-800">
                  {result.now.stcCount} STCs now vs {result.afterNext.stcCount} after {result.nextStepDown.effectiveFrom} — the same battery, certified one step-down later.
                </p>
                <p className="mt-3 border-t border-amber-200 pt-3 text-xs leading-relaxed text-amber-800">
                  At the ${STC_CLEARING_HOUSE_CAP_AUD} clearing-house cap (excluding GST) only (not a guaranteed price):{' '}
                  <strong>{money(valueAtClearingHouseCap(result.stcsAtRisk))}</strong> of cap value at risk,{' '}
                  {money(valueAtClearingHouseCap(result.now.stcCount))} now vs{' '}
                  {money(valueAtClearingHouseCap(result.afterNext.stcCount))} after. STCs trade at the market price, which can be lower.
                </p>
              </article>
            </div>
          )}
          {single && !result && (
            <div className="mt-8 rounded-xl border border-slate-200 p-6" aria-live="polite">
              <h3 className="text-sm font-semibold text-slate-500">STCs at {single.date}</h3>
              <p className="mt-2 text-4xl font-bold tabular-nums text-[#0B1F3A]">{single.stcCount}</p>
              <p className="mt-2 font-mono text-xs tabular-nums text-slate-600">{single.formula}</p>
              <p className="mt-3 text-xs leading-relaxed text-slate-500">This is the last factor in the schedule — no later step-down is published in our reference data.</p>
            </div>
          )}
        </section>

        <section aria-labelledby="worked" className="mt-14">
          <h2 id="worked" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">
            Worked examples — December 2026 vs January 2027
          </h2>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-slate-600">
            The January 2027 step-down changes the factor from 6.8 to 5.7. The taper does not
            change: first 14 usable kWh × 1.0, 14–28 kWh × 0.6, 28–50 kWh × 0.15.
          </p>
          <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th scope="col" className="px-5 py-3 font-semibold">Usable capacity</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Dec 2026 (factor 6.8)</th>
                  <th scope="col" className="px-5 py-3 font-semibold">Jan 2027 (factor 5.7)</th>
                  <th scope="col" className="px-5 py-3 font-semibold">STCs at risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-600">
                {WORKED.map((w) => (
                  <tr key={w.kwh}>
                    <td className="px-5 py-3 font-mono tabular-nums">{w.kwh} kWh</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-900">{w.dec2026} STCs</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-900">{w.jan2027} STCs</td>
                    <td className="px-5 py-3 font-mono tabular-nums text-amber-800">{w.dec2026 - w.jan2027} STCs</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">
            Read the step-down guide:{' '}
            <Link to="/guides/jan-2027-battery-rebate-step-down" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
              January 2027 battery rebate step-down — what installers must tell customers before 31 December 2026
            </Link>
            . For the full step-by-step arithmetic, see the{' '}
            <Link to="/guides/stc-calculator-worked-examples" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
              STC calculator worked examples guide
            </Link>
            . See the full maths on the{' '}
            <Link to="/stc-trust" className="font-semibold text-[#0B1F3A] underline underline-offset-4">STC worked-examples page</Link>.
          </p>
        </section>

        <section aria-labelledby="faq" className="mt-14">
          <h2 id="faq" className="text-2xl font-bold tracking-tight text-[#0B1F3A]">Battery STC calculator — questions</h2>
          <div className="mt-6 space-y-6">
            {FAQS.map((f) => (
              <div key={f.q} className="rounded-xl border border-slate-200 p-5">
                <h3 className="font-bold text-[#0B1F3A]">{f.q}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.a}</p>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="limits" className="mt-14 rounded-xl bg-slate-50 p-6">
          <h2 id="limits" className="font-bold text-[#0B1F3A]">What this calculator does not do</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            It does not check eligibility, accreditation, DNSP approval, battery model listing
            or evidence — and it does not submit anything to the CER or REC Registry. Use the{' '}
            <Link to="/guides/stc-claim-pre-lodgement-checklist" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
              STC claim pre-lodgement checklist
            </Link>{' '}
            before lodging, and keep a human sign-off on every claim. SolarOps AU does not
            claim NETCC or Clean Energy Regulator approval.
          </p>
        </section>
      </main>

      <footer className="border-t border-slate-200 py-10">
        <div className="mx-auto flex max-w-[1024px] flex-col gap-4 px-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between lg:px-10">
          <p>SolarOps AU · Built and operated from India for Australian solar &amp; battery installers · Pricing in AUD · Support from India</p>
          <nav aria-label="Footer" className="flex flex-wrap gap-5 font-medium text-slate-600">
            <Link to="/" className="hover:text-[#0B1F3A]">Home</Link>
            <Link to="/guides" className="hover:text-[#0B1F3A]">Guides</Link>
            <Link to="/privacy" className="hover:text-[#0B1F3A]">Privacy</Link>
            <Link to="/terms" className="hover:text-[#0B1F3A]">Terms</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
};

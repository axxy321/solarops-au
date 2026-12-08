import React from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import { PRICING_FAQ_ANSWER, PRICING_FAQ_QUESTION, PRICING_PLANS, planSignupUrl } from '../shared/pricing.ts';

// Round 32 — dedicated /pricing page. Before this round the URL returned
// the branded 404: pricing existed only as a section of the long landing
// page and as JSON-LD offers, so there was no indexable, linkable pricing
// page for the highest-intent SaaS query. The plans render from the
// shared src/shared/pricing.ts module (same data as the landing page),
// so the two pages cannot drift apart. No new prices, no new claims:
// every figure and note below already appears on the landing page.
export const PricingPage: React.FC = () => (
  <div className="min-h-screen bg-white text-slate-900">
    <SkipLink />
    <header className="border-b border-slate-200">
      <div className="mx-auto flex h-16 max-w-[1024px] items-center justify-between gap-6 px-6 lg:px-10">
        <Link to="/" aria-label="SolarOps AU home">
          <Logo />
        </Link>
        <nav aria-label="Pricing page" className="flex items-center gap-6 text-sm font-medium text-slate-600">
          <Link to="/pricing" aria-current="page" className="hidden text-[#0B1F3A] hover:underline hover:underline-offset-4 sm:inline">
            Pricing
          </Link>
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
      <p className="text-xs font-semibold text-amber-700">Founding pilot pricing</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#0B1F3A] sm:text-4xl">Pricing</h1>
      <p className="mt-4 max-w-3xl text-base leading-relaxed text-slate-600">
        Start at $5 a job. Monthly plans when volume earns it. The founding pilot is pay-per-job:
        $5 AUD per active job, so a battery crew can prove the evidence pack on real jobs before
        committing to a subscription. Monthly plans are secondary, for when job volume makes them
        cheaper. All prices are in Australian dollars (AUD), with GST treatment shown at checkout.
        SolarOps AU is operated from India for Australian installation businesses. Subscription
        payments are processed by Paddle.
      </p>

      <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2">
        {PRICING_PLANS.map((plan) => (
          <section
            key={plan.id}
            aria-labelledby={`plan-${plan.id}`}
            className={`rounded-xl border p-6 flex flex-col justify-between bg-white ${
              plan.featured ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A]' : 'border-slate-200'
            }`}
          >
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <h2 id={`plan-${plan.id}`} className="text-base font-bold text-[#0B1F3A]">{plan.name}</h2>
                {plan.badge && (
                  <span className="text-xs font-semibold text-amber-700">{plan.badge}</span>
                )}
              </div>
              <p className="mt-1.5 text-xs text-slate-500">{plan.audience}</p>
              <div className="mt-5 pt-5 border-t border-slate-100">
                <span className="text-3xl font-bold font-mono tabular-nums text-[#0B1F3A]">{plan.price}</span>
                <span className="ml-1.5 text-xs text-slate-500">{plan.unit}</span>
              </div>
              <ul className="mt-5 space-y-2 text-xs text-slate-700">
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>{plan.seats}</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>{plan.jobs}</span>
                </li>
                <li className="flex items-center gap-2">
                  <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                  <span>PDF packs &amp; evidence workflow</span>
                </li>
              </ul>
            </div>
            <Link
              to={planSignupUrl(plan.id)}
              className={`mt-7 inline-flex items-center justify-center rounded-md px-4 py-2.5 text-xs font-semibold active:scale-[0.98] transition-all duration-150 whitespace-nowrap ${
                plan.featured
                  ? 'bg-[#0B1F3A] text-white hover:bg-[#132C4E]'
                  : 'border border-slate-300 bg-white text-[#0B1F3A] hover:bg-slate-50'
              }`}
            >
              Create Workspace
            </Link>
          </section>
        ))}
      </div>

      <section aria-labelledby="trial-and-billing" className="mt-14 rounded-xl bg-slate-50 p-6">
        <h2 id="trial-and-billing" className="font-bold text-[#0B1F3A]">Trial and billing</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">
          Eligible new workspaces get one 14-day free trial per ABN and owner account. Create your
          company workspace, add your team and equipment, and confirm billing activation during
          setup. SolarOps AU does not claim NETCC or Clean Energy Regulator approval; DNSP and STC
          submissions remain manual, and the installer or retailer remains responsible for
          eligibility, documents and deadlines.
        </p>
      </section>

      <section aria-labelledby="pricing-faq" className="mt-14">
        <h2 id="pricing-faq" className="font-bold text-[#0B1F3A]">Questions</h2>
        <h3 className="mt-4 text-sm font-semibold text-[#0B1F3A]">{PRICING_FAQ_QUESTION}</h3>
        <p className="mt-1 text-sm leading-relaxed text-slate-600">{PRICING_FAQ_ANSWER}</p>
      </section>

      <section aria-labelledby="pricing-related" className="mt-14 rounded-xl bg-slate-50 p-6">
        <h2 id="pricing-related" className="font-bold text-[#0B1F3A]">Related</h2>
        <div className="mt-5 flex flex-wrap gap-5 text-sm font-semibold">
          <Link to="/calculator" className="text-[#0B1F3A] underline underline-offset-4">
            Battery STC calculator
          </Link>
          <Link to="/manual" className="text-[#0B1F3A] underline underline-offset-4">
            How SolarOps AU works
          </Link>
          <Link to="/guides" className="text-[#0B1F3A] underline underline-offset-4">
            Installer guides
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
          <Link to="/pricing" className="hover:text-[#0B1F3A]">Pricing</Link>
          <Link to="/privacy" className="hover:text-[#0B1F3A]">Privacy</Link>
          <Link to="/terms" className="hover:text-[#0B1F3A]">Terms</Link>
        </nav>
      </div>
    </footer>
  </div>
);

import React from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import { MANUAL_SECTIONS } from '../shared/manualSections.ts';

// Re-exported so existing imports keep working.
export { MANUAL_SECTIONS } from '../shared/manualSections.ts';


export const ManualPage: React.FC = () => (
  <div className="min-h-screen bg-white text-slate-900">
    <SkipLink />
    <header className="border-b border-slate-200">
      <div className="mx-auto flex h-16 max-w-[1100px] items-center justify-between px-6">
        <Link to="/" aria-label="SolarOps AU home"><Logo /></Link>
        <nav className="flex gap-5 text-sm font-medium text-slate-600" aria-label="Manual navigation">
          <Link className="hover:text-[#0B1F3A]" to="/">Home</Link>
          <Link className="hover:text-[#0B1F3A]" to="/stc-trust">STC Maths</Link>
          <Link className="font-semibold text-[#0B1F3A]" to="/login">Sign In</Link>
        </nav>
      </div>
    </header>
    <main id="main-content" className="mx-auto max-w-[1100px] px-6 py-14">
      <p className="text-xs font-semibold text-amber-700">SolarOps AU manual</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#0B1F3A]">How to use SolarOps AU</h1>
      <p className="mt-4 max-w-3xl text-slate-600 leading-relaxed">SolarOps AU is built and operated from India for Australian solar and battery installers. It manages the job record and evidence from customer to handover. DNSP, STC and state-scheme submissions stay manual through your DNSP portal, STC agent, REC Registry or scheme administrator — SolarOps does not auto-submit to CER or a DNSP and cannot guarantee approval.</p>
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {MANUAL_SECTIONS.map((s) => <a key={s.id} href={`#${s.id}`} className="rounded-lg border border-slate-200 px-4 py-3 text-sm font-semibold text-[#0B1F3A] hover:bg-slate-50">{s.title}</a>)}
      </div>
      <div className="mt-12 space-y-10">
        {MANUAL_SECTIONS.map((section) => (
          <section key={section.id} id={section.id} className="scroll-mt-24 border-t border-slate-200 pt-8">
            <h2 className="text-xl font-bold text-[#0B1F3A]">{section.title}</h2>
            <ol className="mt-4 list-decimal space-y-3 pl-6 text-sm leading-relaxed text-slate-700">
              {section.steps.map((step) => <li key={step}>{step}</li>)}
            </ol>
          </section>
        ))}
      </div>
      <div className="mt-14 rounded-xl bg-slate-50 border border-slate-200 p-6">
        <h2 className="font-bold text-[#0B1F3A]">What SolarOps does not do</h2>
        <p className="mt-2 text-sm leading-relaxed text-slate-600">It does not replace your DNSP portal, STC agent or REC Registry account, state-scheme portals, accounting judgement or compliance checks. The installer or retailer remains responsible for eligibility, documents, deadlines and submissions.</p>
      </div>
    </main>
    <footer className="border-t border-slate-200 py-8">
      <div className="mx-auto flex max-w-[1100px] flex-wrap gap-6 px-6 text-xs font-medium text-slate-600">
        <Link to="/">Home</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><Link to="/stc-trust">STC Maths</Link>
        <span>SolarOps AU · Built and operated from India · Pricing in AUD</span>
      </div>
    </footer>
  </div>
);

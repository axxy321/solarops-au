import React from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

export const MANUAL_SECTIONS = [
  { id: 'signup', title: '1. Sign up, trial and ABN', steps: ['Create your account from Sign In → Create account, then confirm your email if asked.', 'Register your company with its real ABN. SolarOps checks ABN format/checksum and blocks duplicate ABNs; this is not an ABN Lookup registration check.', 'Eligible new workspaces get one 14-day trial per ABN and owner account/email. Deleting and recreating a workspace does not reset the trial.'] },
  { id: 'setup', title: '2. Company setup', steps: ['Open Settings and complete company profile, bank/payment details, STC trader price if you use one, and accreditations.', 'Add designer/installer SAA details and expiry dates so expired assignments can be flagged.', 'In Settings → Integrations, connect your own Xero organisation only when ready and enter your own sales and bank account codes.'] },
  { id: 'team', title: '3. Team and roles', steps: ['Invite team members from Settings and assign Owner, Admin, Sales, Finance or Installer roles.', 'Owners/admins manage the workspace; installers see assigned jobs and field evidence, not company-wide pricing.', 'Deactivate or remove access promptly when someone leaves.'] },
  { id: 'customer-job', title: '4. Customer, lead and job', steps: ['Add the customer, or import customers/jobs by CSV and review preview errors and duplicates before importing.', 'Create a job for the site address and track lead follow-ups, tasks and communications in Operations.', 'Use Dashboard, Jobs and Customers to manage pipeline, deadlines and overdue work.'] },
  { id: 'survey-quote', title: '5. Survey, design, quote and acceptance', steps: ['Complete the site survey including NMI and site details, then save the design: panels, inverter, battery and designer accreditation.', 'Check the solar/battery STC calculation and verify postcode-zone exceptions and current CER rules before relying on it.', 'Create a quote version, send/download the PDF, and use the customer acceptance link or record staff-recorded acceptance honestly.'] },
  { id: 'contract-dnsp', title: '6. Contract and DNSP tracking', steps: ['Record the contract snapshot and deposit paid or waived.', 'Open Contract & DNSP, confirm the suggested DNSP and export limit, then submit manually in the DNSP portal.', 'Record the portal reference, approved export and status. SolarOps tracks DNSP approval; it does not auto-submit to the DNSP.'] },
  { id: 'install', title: '7. Schedule, install, photos and serials', steps: ['Schedule the crew after required gates pass and check schedule conflicts.', 'Installers open assigned jobs, complete the checklist and upload required setup, mid-install, commissioning, completion, serial-label and battery-labelling photos.', 'Enter panel, inverter and battery serials, fix count/duplicate warnings, and complete installer sign-off. Keep original photos with timestamp/geolocation metadata.'] },
  { id: 'stc', title: '8. CER evidence, STC pack and claim tracking', steps: ['Open Install & STC Pack and fix every failed readiness check: photos, metadata, serials, documents and sign-off.', 'Download the STC Agent Pack ZIP or PDF and send it to your STC agent or submit manually in the REC Registry.', 'Record claim type, status, value and the real REC Registry reference, then update Approved or Failed/Audited. SolarOps does not auto-submit to CER and cannot guarantee acceptance.'] },
  { id: 'handover-money', title: '9. Handover, invoices, payments and Xero', steps: ['Complete the handover record and download the customer handover pack.', 'Create deposit, progress or final GST invoices from the accepted quote; record partial payments, balances, credits or refunds.', 'If Xero is connected with your account codes, sync the invoice and verify it in Xero. Record payments in SolarOps and sync/verify them against the Xero invoice.'] },
  { id: 'service', title: '10. Service, warranty and complaints', steps: ['Create service or warranty work from the job/customer record, assign an owner and record visits, costs and warranty reference.', 'Log complaints with response due dates and resolution notes so deadlines are visible.'] },
  { id: 'billing', title: '11. Billing and plans', steps: ['Choose Pay Per Job $5 AUD/job, Solo $99 AUD/month, Team $249 AUD/month or Business $499 AUD/month in Settings/billing.', 'If trial ends or no plan is active, a buy-plan popup appears and changes become read-only until billing is fixed; reading and export remain available.', 'SolarOps subscriptions are billed through Paddle. SolarOps does not take your customers’ card payments.'] },
  { id: 'ai', title: '12. AI assist', steps: ['In Install & STC Pack, run AI QC check on a photo for a pass/warn/fail assist on category, labelling and serial legibility. It is an assist only, not an STC/CER approval — a person must review the evidence and sign off.', 'Use AI Assist on the job page for a next-actions summary, and to generate quote, lead or payment follow-up drafts. Drafts are never auto-sent; review, edit and send them yourself.', 'If AI is not configured on the server, SolarOps says so plainly and every other feature keeps working.'] },
  { id: 'export', title: '13. Reports, import and export', steps: ['Use Dashboard/Operations reports for job status, deadlines, billing and service workload.', 'Import customers/jobs by CSV with preview; export workspace data as structured JSON from Settings → Security & Data.', 'Keep your own copies of PDFs, photos and documents you must retain for CER, tax or warranty obligations.'] },
  { id: 'alerts-followups-portal', title: '14. Rebate alerts, follow-up queue and customer status link', steps: ['Check rebate deadline and repricing alerts against the current scheme rules, eligibility and dates before acting. An alert is a prompt to review — SolarOps does not change quote prices, lodge applications or guarantee a rebate for you; reprice and submit manually where required.', 'Work the follow-up queue in order: Day 1, Day 3 and Day 7 drafts for quotes/leads. Review and edit each draft, then send it yourself from your own email or messaging — drafts are never auto-sent.', 'Only follow up people who have given consent to be contacted, include an opt-out where required, and stop contacting anyone who opts out or asks not to be contacted.', 'Share the customer status portal link yourself when you want the customer to view their job progress. Check the job record is up to date before sharing, as the customer sees the recorded status.'] },
  { id: 'reviews-retrofit', title: '15. Review, referral and battery retrofit drafts', steps: ['After handover, use the review and referral drafts as a starting point: review, edit and send them yourself — nothing is auto-sent. Only ask for genuine reviews from real customers.', 'Use the battery retrofit reactivation list to identify past solar customers who may suit a battery, then check suitability, consent and opt-out status before any outreach.', 'Review and send reactivation drafts manually, honour opt-outs, and record replies or opt-outs on the customer record so they are not contacted again.'] },
] as const;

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

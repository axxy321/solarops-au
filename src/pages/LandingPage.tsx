import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Check, Sun } from 'lucide-react';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import {
  INSTALLER_REFERRAL_HOW_IT_WORKS,
  INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE,
  INSTALLER_REFERRAL_REWARD_TEXT,
} from '../shared/installerReferral.ts';
import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';

const HERO_IMAGE = '/src/assets/images/hero_australian_solar_home_1796453033091.jpg';
const BATTERY_IMAGE = '/src/assets/images/field_battery_install_1796453034024.jpg';
const ROOF_IMAGE = '/src/assets/images/site_inspection_roof_1796453034636.jpg';

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

const WORKFLOW_CHAPTERS = [
  {
    id: 'survey',
    shortLabel: '01. Survey & Quote',
    index: '01.',
    title: 'Site Survey & CER Quoting',
    description:
      'Capture roof geometry, switchboard phase, NMI, and shading notes before generating versioned quotes with reference CER postcode zone ratings, deeming periods, and battery STC calculations. Reference values are a maintained snapshot, not a live CER feed — verify postcode zone exceptions and current rules before relying on a count.',
    image: ROOF_IMAGE,
    imageAlt: 'Flush-mounted solar array panels on an Australian standing-seam steel roof',
    details: [
      'Postcode-based CER zone and DNSP suggestion — installer verifies exceptions',
      'Solar and battery STC breakdown shown transparently on PDF quotes',
      'Generate quote PDFs and record customer acceptance',
    ],
  },
  {
    id: 'dnsp',
    shortLabel: '02. Contract & DNSP',
    index: '02.',
    title: 'Contract, Deposit & DNSP',
    description:
      'Record customer acceptance, deposit status, and DNSP approval details, with export-limit checks before a job can be scheduled. DNSP submission still happens in the network portal.',
    image: HERO_IMAGE,
    imageAlt: 'Contemporary Australian home with rooftop solar installation',
    details: [
      'Contract PDF plus logged deposit or waiver tracking',
      'Inverter export limit checked against network single and three-phase rules',
      'Flags missing DNSP approval and expired SAA accreditation before install',
    ],
  },
  {
    id: 'field',
    shortLabel: '03. Field Evidence',
    index: '03.',
    title: 'On-Site Field Evidence & Serials',
    description:
      'Installers capture CER installer/serial/labelling photo categories, enter panel, inverter, and battery serials, and complete commissioning sign-off from their phone.',
    image: BATTERY_IMAGE,
    imageAlt: 'Wall-mounted residential hybrid solar inverter and battery storage system in Australia',
    details: [
      'Works on site without mobile reception and syncs automatically when back online',
      'Checks serial counts and duplicates within the job',
      'Logs installer setup/mid/commissioning, completion, serial-label and battery labelling photos',
    ],
  },
  {
    id: 'stc',
    shortLabel: '04. STC & Invoice',
    index: '04.',
    title: 'STC Pack, Handover & Tax Invoicing',
    description:
      'Run the 8-point STC readiness check, export the STC evidence pack PDF, prepare the customer handover pack, and generate a 10% GST tax invoice. STC submission still happens with your trader or registry.',
    image: ROOF_IMAGE,
    imageAlt: 'Completed solar installation ready for compliance handover and invoicing',
    details: [
      'Track NSW PDRS, VIC Solar Homes, and other state-scheme records and references',
      'Customer handover PDF with warranty and monitoring platform details',
      '10% GST tax invoice generated from the accepted quote, with manual paid-status tracking',
    ],
  },
];

export const WHAT_WE_PROVIDE = [
  ['Management dashboard', 'Jobs, customers, deadlines, overdue work, invoices and operations in one view.'],
  ['Customers and leads', 'Customer records, lead follow-ups, tasks and communication log.'],
  ['Survey, design and STC calculation', 'Site survey, system design and transparent solar/battery STC maths.'],
  ['Quotes and acceptance', 'Versioned quotes, PDF and customer acceptance link.'],
  ['Contract and DNSP tracking', 'Contract snapshot, deposit tracking, DNSP status and export-limit checks.'],
  ['Scheduling and install evidence', 'Crew scheduling, assigned installer view, checklist, photos and serials.'],
  ['CER evidence and STC pack', 'Photo/labelling/document readiness checks, STC Agent Pack ZIP/PDF and claim tracking.'],
  ['Handover', 'Customer handover pack with warranty and monitoring details.'],
  ['Invoices, payments and Xero', 'Deposit/progress/final GST invoices, partial payments, balances and Xero sync.'],
  ['Service and warranty', 'Service jobs, warranty records, complaints and response deadlines.'],
  ['Team roles', 'Owner, Admin, Sales, Finance and Installer access; installers see assigned jobs.'],
  ['Import, export and reports', 'CSV import with preview, structured data export and operations reports.'],
  ['Rebate deadline and repricing alerts', 'Alerts flag recorded rebate/scheme deadlines and quotes that may need repricing review. Verify current rules and eligibility yourself — prices are never changed for you.'],
  ['Follow-up queue', 'Day 1, Day 3 and Day 7 quote/lead follow-up drafts in one queue. You review and send each draft yourself; only contact people with consent and honour opt-outs.'],
  ['Customer status portal link', 'Share a customer status link so the customer can view their job progress. You choose when to share it.'],
  ['Review and referral drafts', 'Post-handover review and referral request drafts for you to review and send manually — nothing is sent for you.'],
  ['Battery retrofit reactivation', 'A list of past solar customers who may suit a battery retrofit, with draft outreach you review and send yourself, subject to consent and opt-outs.'],
  ['AI assist', 'AI evidence-photo QC assist, follow-up drafts and job next-actions. AI never auto-approves STC claims or auto-sends messages — a person reviews and signs off.'],
] as const;

const COMPLIANCE_SPECS = [
  {
    area: 'CER STC Engine',
    scope: 'Reference postcode zone ratings, annual deeming periods (2026–2030), and battery usable capacity factors with effective dates.',
  },
  {
    area: 'Australian DNSP Rules',
    scope: 'Reference export limits and network rules across NSW, QLD, VIC, SA, WA, TAS, ACT, and NT distributors.',
  },
  {
    area: 'SAA Accreditation Guardrails',
    scope: 'Tracks installer and designer SAA numbers and expiry dates, warning 30 days ahead and blocking expired assignments.',
  },
  {
    area: 'STC 8-Point Readiness Check',
    scope: 'Verifies survey completion, DNSP approval, active installer accreditation, CER photo categories, and full serial counts.',
  },
  {
    area: 'NETCC Consumer Protection',
    scope: 'Logs customer complaints with response due dates, resolution records, and audit history. NETCC obligations remain with the retailer or Approved Seller; SolarOps AU is a record-keeping tool, not a NETCC approval.',
  },
  {
    area: 'Role-Based Access & Audit Trail',
    scope: 'Dedicated permissions for Owner, Admin, Sales, Installer, and Finance roles, with timestamped activity history for key job actions.',
  },
];

const PRICING_PLANS = [
  {
    id: 'PAY_PER_JOB',
    name: 'Pay Per Job',
    audience: 'Founding pilot — start with one battery job at a time',
    price: '$5',
    unit: 'AUD / job',
    seats: 'Unlimited seats',
    jobs: 'Billed per active job',
    featured: true,
    badge: 'Founding pilot — start here',
  },
  {
    id: 'SOLO',
    name: 'Solo',
    audience: 'For owner-operator accredited installers',
    price: '$99',
    unit: 'AUD / month',
    seats: 'Up to 2 seats',
    jobs: '25 jobs per month',
    featured: false,
    badge: '',
  },
  {
    id: 'TEAM',
    name: 'Team',
    audience: 'For growing 2–8 person solar crews',
    price: '$249',
    unit: 'AUD / month',
    seats: 'Up to 8 seats',
    jobs: '100 jobs per month',
    featured: false,
    badge: '',
  },
  {
    id: 'BUSINESS',
    name: 'Business',
    audience: 'For multi-crew residential & battery teams',
    price: '$499',
    unit: 'AUD / month',
    seats: 'Up to 20 seats',
    jobs: 'Unlimited jobs',
    featured: false,
    badge: '',
  },
];

const MediaFrame: React.FC<{
  src: string;
  alt: string;
  className?: string;
  aspectClass?: string;
  eager?: boolean;
}> = ({ src, alt, className = '', aspectClass = '', eager = false }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-[#0B1F3A] to-[#1E3F6B] text-white/80 p-8 ${aspectClass} ${className}`}
      >
        <Sun className="h-8 w-8 text-amber-400 mb-3" />
        <p className="text-sm font-medium text-center max-w-xs">{alt}</p>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      width={1376}
      height={768}
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : 'auto'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03] ${className}`}
    />
  );
};

export const LandingPage: React.FC = () => {
  const [activeStageIdx, setActiveStageIdx] = useState(0);
  const activeStage = WORKFLOW_CHAPTERS[activeStageIdx];

  return (
    <div className="min-h-screen bg-white text-slate-900">
      <SkipLink />
      {/* Top Bar — Strict 3-Zone Contract */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
        <div className="max-w-[1280px] mx-auto px-6 lg:px-10 h-16 flex items-center justify-between gap-8">
          <Link to="/" className="shrink-0" aria-label="SolarOps AU home">
            <Logo />
          </Link>

          <nav
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
            aria-label="Main navigation"
          >
            <a
              href="#workflow"
              className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Workflow
            </a>
            <a
              href="#compliance"
              className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Compliance
            </a>
            <a
              href="#field-app"
              className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Field App
            </a>
            <a
              href="#pricing"
              className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </a>
            <a href="#what-we-provide" className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">What we provide</a>
            <Link to="/manual" className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">Manual</Link>
            <Link to="/guides" className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0">Guides</Link>
            <Link
              to="/stc-trust"
              className="hover:text-[#0B1F3A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              STC Maths
            </Link>
          </nav>

          <div className="flex items-center shrink-0">
            <Link
              to="/login"
              className="inline-flex items-center justify-center rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0"
            >
              Sign In
            </Link>
          </div>
        </div>
      </header>

      <main id="main-content">
        {/* Hero Section — Balanced Asymmetric Split */}
        <section className="border-b border-slate-200 bg-slate-50/70">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10 py-14 lg:py-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.34, ease: EASE_OUT_EXPO }}
                className="lg:col-span-6 flex flex-col justify-center"
              >
                <p className="text-xs font-semibold text-slate-500">
                  SolarOps AU — built and operated from India for Australian solar &amp; battery installers
                  <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
                  NSW · QLD · VIC · SA · WA · TAS · ACT · NT
                </p>

                <h1
                  className="mt-4 font-bold tracking-tight text-[#0B1F3A] leading-[1.08]"
                  style={{ fontSize: 'clamp(2.35rem, 4.1vw, 3.75rem)' }}
                >
                  The battery-job compliance evidence pack, without chasing photos.
                </h1>

                <p className="mt-5 text-base lg:text-lg text-slate-600 leading-relaxed max-w-xl">
                  Start from the accepted quote. SolarOps AU turns it into an STC-agent-ready evidence pack and customer handover — required photos, serials and commissioning sign-off captured on site and checked before the job moves on, instead of chased afterwards. DNSP and STC submissions stay manual, and no software can guarantee CER acceptance — the installer or retailer remains responsible for them.
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-5">
                  <Link
                    to="/login?mode=signup"
                    className="group inline-flex items-center gap-2 rounded-md bg-amber-700 px-6 py-3 text-sm font-semibold text-white hover:bg-amber-800 active:scale-[0.98] transition-all duration-150 whitespace-nowrap shrink-0"
                  >
                    Start your 14-day free trial — $5/job
                    <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
                  </Link>
                  <Link
                    to="/stc-trust"
                    className="text-sm font-semibold text-[#0B1F3A] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
                  >
                    Check our STC maths
                  </Link>
                  <Link
                    to="/calculator"
                    className="text-sm font-semibold text-[#0B1F3A] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
                  >
                    Battery STC calculator
                  </Link>
                </div>
                <p className="mt-4 text-xs text-slate-500">
                  One 14-day free trial per ABN and owner account. After the trial, Pay Per Job
                  is $5 AUD per active job — no monthly subscription to start. Monthly plans are
                  there if volume later makes them cheaper.
                </p>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, scale: 0.985 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ duration: 0.4, delay: 0.06, ease: EASE_OUT_EXPO }}
                className="lg:col-span-6"
              >
                <div className="group h-full min-h-[300px] lg:min-h-[420px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
                  <MediaFrame
                    src={HERO_IMAGE}
                    eager
                    alt="Modern Australian residential home fitted with rooftop solar array on a Colorbond steel roof"
                  />
                </div>
              </motion.div>
            </div>

            {/* Full-Width Structural Scope Strip */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.34, delay: 0.14, ease: EASE_OUT_EXPO }}
              className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6"
            >
              <div>
                <p className="text-sm font-bold text-[#0B1F3A]">Evidence Pack From Accepted Quote</p>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Accepted quote to STC-agent-ready evidence and handover, with CER STCs
                  calculated from reference postcode zones and deeming years.
                </p>
              </div>
              <div>
                <p className="text-sm font-bold text-[#0B1F3A]">DNSP &amp; SAA Gatekeeping</p>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Checks recorded DNSP approval and active installer accreditation before scheduling.
                </p>
              </div>
              <div>
                <p className="text-sm font-bold text-[#0B1F3A]">Offline Field Capture</p>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Required CER photo categories and serial entry saved on site without reception.
                </p>
              </div>
              <div>
                <p className="text-sm font-bold text-[#0B1F3A]">Evidence PDF &amp; ZIP Packs</p>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  Generates Quote, Contract, STC Evidence, Handover, and 10% GST Invoice PDFs.
                </p>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Free calculator CTA — concrete worked example, no sign-up */}
        <section id="calculator-cta" className="py-14 bg-amber-50/60 border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold text-amber-700">Free battery STC calculator — no sign-up</p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
                Try the free battery STC calculator
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                A 13.5 kWh usable battery is 91 STCs in December 2026 and 76 STCs in January
                2027 — 15 STCs at risk once the CER factor steps down from 6.8 to 5.7. Run your
                own battery size and install date. Estimate only — verify the current CER factor,
                usable capacity and eligibility in the REC Registry before quoting.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <Link
                to="/calculator"
                className="group inline-flex items-center gap-2 rounded-md bg-[#0B1F3A] px-6 py-3 text-sm font-semibold text-white hover:bg-[#132C4E] active:scale-[0.98] transition-all duration-150 whitespace-nowrap"
              >
                Open the battery STC calculator
                <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </Link>
              <Link
                to="/stc-trust"
                className="text-sm font-semibold text-[#0B1F3A] hover:underline underline-offset-4 whitespace-nowrap shrink-0"
              >
                See the worked examples
              </Link>
            </div>
          </div>
        </section>

        {/* What you get in your first job — 5 steps, matching the manual */}
        <section id="first-job" className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">Your first job</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">What you get in your first job</h2>
            <p className="mt-3 max-w-3xl text-sm sm:text-base text-slate-600 leading-relaxed">
              One battery job, end to end, on the 14-day free trial — then $5 AUD per active job
              on Pay Per Job. Each step below is what the manual walks through; nothing here is
              done for you behind the scenes.
            </p>
            <ol className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
              {[
                ['1. Create your workspace', 'Register your company with its real ABN. Eligible new workspaces get one 14-day free trial per ABN and owner account.'],
                ['2. Add the job from the accepted quote', 'Customer, site, system design and a transparent solar/battery STC calculation — verify postcode-zone exceptions and current CER rules before relying on a count.'],
                ['3. Record contract, deposit and DNSP status', 'Contract snapshot, deposit tracking and export-limit check before scheduling. You submit in the DNSP portal yourself; SolarOps AU tracks the approval.'],
                ['4. Capture evidence on site', 'CER photo categories, panel, inverter and battery serials, and commissioning sign-off from a phone — offline where there is no reception. Missing timestamp or geolocation metadata blocks STC readiness.'],
                ['5. Download the STC pack and handover', 'Run the 8-point readiness check, export the STC Agent Pack and customer handover, and send the pack to your STC agent. You submit manually — a passed check is not a CER guarantee.'],
              ].map(([title, detail]) => (
                <li key={title} className="rounded-xl border border-slate-200 bg-slate-50/70 p-5">
                  <strong className="block text-sm text-[#0B1F3A]">{title}</strong>
                  <span className="mt-1.5 block text-sm leading-relaxed text-slate-600">{detail}</span>
                </li>
              ))}
            </ol>
            <Link
              to="/login?mode=signup"
              className="mt-7 inline-flex items-center gap-2 rounded-md bg-amber-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-800 transition-colors"
            >
              Start your first job — 14-day free trial
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>

        {/* Plain-English product summary */}
        <section className="py-16 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">What SolarOps AU does</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">Accepted quote in. Evidence pack and handover out.</h2>
            <p className="mt-3 max-w-3xl text-sm sm:text-base text-slate-600 leading-relaxed">The wedge is the battery job: once a quote is accepted, the job record drives what evidence is still missing — DNSP status, photos, serials, commissioning sign-off — so the STC evidence pack and customer handover are assembled as the work happens, not reconstructed from camera rolls afterwards. The wider record (customers, invoices, service, complaints) is there when you need it.</p>
            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-5">
              <div className="rounded-xl border border-slate-200 p-6"><h3 className="font-bold text-[#0B1F3A]">From the accepted quote</h3><p className="mt-2 text-sm text-slate-600 leading-relaxed">Site survey, design, versioned quote with customer acceptance link, STC calculation, contract snapshot, deposit/progress invoicing and DNSP tracking — the accepted quote sets what the evidence pack must prove.</p></div>
              <div className="rounded-xl border border-slate-200 p-6"><h3 className="font-bold text-[#0B1F3A]">On site</h3><p className="mt-2 text-sm text-slate-600 leading-relaxed">Assigned-job field view, CER installer/serial/labelling photo categories, equipment serials, commissioning checklist, installer sign-off and offline capture.</p></div>
              <div className="rounded-xl border border-slate-200 p-6"><h3 className="font-bold text-[#0B1F3A]">After install</h3><p className="mt-2 text-sm text-slate-600 leading-relaxed">STC evidence pack, state-scheme records, handover PDF, deposit/progress/final GST invoices with partial-payment tracking, service records and complaint deadlines.</p></div>
            </div>
            <div className="mt-5 rounded-xl bg-slate-50 border border-slate-200 p-6">
              <h3 className="font-bold text-[#0B1F3A]">What it does not replace yet</h3>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">SolarOps AU records and checks the job; DNSP, STC and state-scheme features are tracking and record tools only. It does not auto-submit applications for you and does not claim NETCC approval — DNSP and STC submissions are made manually by the installer or retailer with the relevant Australian DNSP, Clean Energy Regulator, scheme administrator or trader, and the installer or retailer remains responsible for their accuracy, eligibility and deadlines. It also does not take customer card payments. Basic stock reservations and crew scheduling are included. Customer email, Xero sync and card payments have setup limits explained below — external submissions still happen in your existing portals.</p>
            </div>
          </div>
        </section>

        <section id="what-we-provide" className="py-16 bg-slate-50/70 border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">What we provide</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">Everything for the job, in points.</h2>
            <p className="mt-3 max-w-3xl text-sm sm:text-base text-slate-600 leading-relaxed">SolarOps AU is built and operated from India for Australian installers. It manages records and evidence; DNSP and STC submissions stay manual — no auto-submit to CER or a DNSP.</p>
            <ul className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {WHAT_WE_PROVIDE.map(([title, detail]) => (
                <li key={title} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-5">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span><strong className="block text-sm text-[#0B1F3A]">{title}</strong><span className="mt-1 block text-sm leading-relaxed text-slate-600">{detail}</span></span>
                </li>
              ))}
            </ul>
            <Link to="/manual" className="mt-7 inline-flex items-center gap-2 text-sm font-semibold text-[#0B1F3A] underline underline-offset-4">Read the step-by-step manual <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </section>

        {/* Interactive Workflow Section */}
        <section id="workflow" className="py-20 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
              className="max-w-2xl"
            >
              <p className="text-xs font-semibold text-amber-700">End-to-End Job Lifecycle</p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
                Each stage shows what is still missing.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                Installers lose margin when DNSP approvals, site photos, serial numbers, or handover
                documents slip between spreadsheets. Explore each stage of the job record below.
              </p>
            </motion.div>

            {/* Interactive Segmented Stage Selector — arrow keys move
                focus and activate (round 26, shared handleTabListKeyDown);
                roving tabindex keeps Tab entering the tablist once. */}
            <div
              role="tablist"
              aria-label="Job lifecycle stages"
              onKeyDown={(e) => handleTabListKeyDown(e, setActiveStageIdx)}
              className="mt-9 inline-flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1 border border-slate-200"
            >
              {WORKFLOW_CHAPTERS.map((stage, idx) => {
                const isActive = idx === activeStageIdx;
                return (
                  <button
                    key={stage.id}
                    type="button"
                    role="tab"
                    id={`workflow-tab-${stage.id}`}
                    aria-controls={`workflow-panel-${stage.id}`}
                    aria-selected={isActive}
                    tabIndex={isActive ? 0 : -1}
                    onClick={() => setActiveStageIdx(idx)}
                    className={`relative rounded-md px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isActive ? 'text-[#0B1F3A]' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="landing-workflow-tab"
                        transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                        className="absolute inset-0 rounded-md bg-white shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{stage.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Stage Interactive Showcase */}
            <div className="mt-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeStage.id}
                  role="tabpanel"
                  id={`workflow-panel-${activeStage.id}`}
                  aria-labelledby={`workflow-tab-${activeStage.id}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.2, ease: EASE_OUT_EXPO }}
                  className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"
                >
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-7 sm:p-9 flex flex-col justify-between">
                    <div>
                      <p className="font-mono text-xs font-semibold text-amber-700">
                        {activeStage.index}
                      </p>
                      <h3 className="mt-2 text-xl sm:text-2xl font-bold text-[#0B1F3A]">
                        {activeStage.title}
                      </h3>
                      <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                        {activeStage.description}
                      </p>
                      <ul className="mt-6 space-y-3 text-sm text-slate-700">
                        {activeStage.details.map((item) => (
                          <li key={item} className="flex items-start gap-2.5">
                            <Check className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-8 pt-5 border-t border-slate-100 flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-500 tabular-nums">
                        Stage {activeStageIdx + 1} of {WORKFLOW_CHAPTERS.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveStageIdx((prev) => (prev + 1) % WORKFLOW_CHAPTERS.length)
                        }
                        className="inline-flex items-center gap-1.5 font-semibold text-[#0B1F3A] hover:text-amber-700 transition-colors"
                      >
                        Next stage
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="group lg:col-span-5 rounded-xl overflow-hidden border border-slate-200 bg-slate-900 min-h-[280px]">
                    <MediaFrame src={activeStage.image} alt={activeStage.imageAlt} />
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>
        </section>

        {/* Field App Spotlight */}
        <section id="field-app" className="py-20 lg:py-24 bg-slate-50/70 border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <motion.div
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.18 }}
              transition={{ duration: 0.34, ease: EASE_OUT_EXPO }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch"
            >
              <div className="lg:col-span-5">
                <div className="group h-full min-h-[280px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
                  <MediaFrame
                    src={BATTERY_IMAGE}
                    alt="Wall-mounted residential hybrid solar inverter and battery storage installation in Australia"
                  />
                </div>
              </div>

              <div className="lg:col-span-7 flex flex-col justify-center">
                <p className="text-xs font-semibold text-amber-700">Installer Field App</p>
                <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
                  Designed for crews on the roof and at the switchboard.
                </h2>
                <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
                  Installers see only the jobs assigned to them with large touch targets for
                  checklist sign-off, required site photos, and equipment serials. When mobile
                  reception drops out, captures save safely on the device and sync when connectivity
                  returns.
                </p>

                <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5 border-t border-slate-200 pt-7">
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A]">Required CER Photo Categories</h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Installer setup, mid-install and commissioning photos, completion and
                      serial-label photos, plus battery labelling at the meter box, switchboard
                      and battery. Missing timestamp or geolocation metadata blocks STC readiness.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A]">Serial Count Checks</h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Type or paste panel, inverter, and battery serials, with duplicate and
                      count checks against the approved design.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A]">Commissioning Checklist</h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Record isolation tests, polarity verification, export limit settings,
                      installer legal sign-off, and customer handover walkthrough.
                    </p>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-[#0B1F3A]">Installable Mobile Web App</h3>
                    <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                      Add directly to iPhone or Android home screens with no app store delays or
                      separate login required.
                    </p>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </section>

        {/* Compliance Reference Specification */}
        <section id="compliance" className="py-20 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
              className="max-w-2xl"
            >
              <p className="text-xs font-semibold text-amber-700">Australian Regulatory Coverage</p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
                Compliance reference values in one place — verify them against current rules.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
                Don&rsquo;t take the STC count on faith:{' '}
                <Link to="/stc-trust" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
                  see the worked examples
                </Link>{' '}
                — 6.6 kW in 2026 is 45 STCs in Zone 3 and 39 in Zone 4, with the formula,
                zone ratings, deeming years and battery factor shown. For batteries,{' '}
                <Link to="/calculator" className="font-semibold text-[#0B1F3A] underline underline-offset-4">
                  run the battery STC calculator
                </Link>{' '}
                to see STCs now vs after the next step-down.
              </p>
            </motion.div>

            <div className="mt-10 border-t border-slate-200 divide-y divide-slate-200">
              {COMPLIANCE_SPECS.map((spec, idx) => (
                <motion.div
                  key={spec.area}
                  initial={{ opacity: 0, y: 8 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.2 }}
                  transition={{ duration: 0.24, delay: idx * 0.03, ease: EASE_OUT_EXPO }}
                  className="py-5 grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-8 items-baseline hover:bg-slate-50/70 transition-colors px-2 -mx-2 rounded-md"
                >
                  <div className="md:col-span-4 text-sm font-bold text-[#0B1F3A]">{spec.area}</div>
                  <div className="md:col-span-8 text-sm text-slate-600 leading-relaxed">
                    {spec.scope}
                  </div>
                </motion.div>
              ))}
            </div>
          </div>
        </section>


        {/* Transparency — straight answers before signup */}
        <section id="transparency" className="py-20 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">Transparency</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
              Straight answers before you start.
            </h2>
            <p className="mt-3 max-w-3xl text-sm sm:text-base text-slate-600 leading-relaxed">
              SolarOps AU is built and operated from India for Australian solar and battery installers. It is a job-record and
              evidence tool — not an Australian retailer, and it does not claim NETCC or Clean
              Energy Regulator approval. Pricing is in AUD, starting with the $5/job founding pilot.
            </p>
            <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Submissions stay manual</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  DNSP, STC and state-scheme features track status and assemble evidence. SolarOps
                  AU does not auto-submit anything — you or your agent submit manually to the DNSP,
                  Clean Energy Regulator / REC Registry, scheme administrator or trader.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">No 100% compliance guarantee</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Checks flag missing photos, serials, documents and metadata, but no software can
                  guarantee CER acceptance. The installer or retailer remains responsible for
                  verifying zone, eligibility, approved products, documents and deadlines.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Customer email needs setup</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Quotes, invoices, reminders and sign-in codes are sent by SMTP from the SolarOps AU domain email once configured. If email delivery is not configured, download PDFs and send them from your own email.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Xero needs your connection</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Xero sync requires each company to connect its own Xero organisation and enter
                  its own sales and bank account codes. Verify your first invoice and payment sync
                  in Xero before relying on it.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Payments via Paddle</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  SolarOps AU subscriptions are billed in AUD through Paddle. SolarOps AU does not
                  take your customers&rsquo; card payments — customer payments are recorded in the
                  job record and collected through your existing methods.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Your data, exportable</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  The company owner can export workspace data as structured JSON from Settings and
                  request deletion. Keep your own copies of job PDFs and photos you must retain.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">Support from India</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  Support is provided from India. The target is a first response by the end of the
                  next Australian business day — a target only, not a guarantee or SLA. Do not
                  rely on it for regulatory deadlines.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 p-6">
                <h3 className="font-bold text-[#0B1F3A]">What it does not replace</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  It does not replace your DNSP portal, STC agent or REC Registry account, state
                  scheme portals, accounting judgement, or your own compliance checks. It keeps the
                  evidence for those steps in one job record.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing Section — Real Plans */}
        <section id="pricing" className="py-20 lg:py-24 bg-slate-50/70 border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
              className="max-w-2xl"
            >
              <p className="text-xs font-semibold text-amber-700">Founding pilot pricing</p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
                Start at $5 a job. Monthly plans when volume earns it.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-slate-600">
                The founding pilot is pay-per-job: $5 AUD per active job, so a battery crew can prove the evidence pack on real jobs before committing to a subscription. Monthly plans are secondary, for when job volume makes them cheaper. All prices are in Australian dollars (AUD), with GST treatment shown at checkout. SolarOps AU is operated from India for Australian installation businesses. Subscription payments are processed by Paddle; create your company workspace, add your team and equipment, and confirm billing activation during setup.
              </p>
            </motion.div>

            <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {PRICING_PLANS.map((plan, idx) => (
                <motion.div
                  key={plan.name}
                  initial={{ opacity: 0, y: 12 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.15 }}
                  transition={{ duration: 0.28, delay: idx * 0.04, ease: EASE_OUT_EXPO }}
                  className={`rounded-xl border p-6 flex flex-col justify-between bg-white hover:-translate-y-1 transition-transform duration-200 ${
                    plan.featured ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A]' : 'border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="text-base font-bold text-[#0B1F3A]">{plan.name}</h3>
                      {plan.badge && (
                        <span className="text-xs font-semibold text-amber-700">{plan.badge}</span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs text-slate-500 min-h-[2rem]">{plan.audience}</p>

                    <div className="mt-5 pt-5 border-t border-slate-100">
                      <span className="text-3xl font-bold font-mono tabular-nums text-[#0B1F3A]">
                        {plan.price}
                      </span>
                      <span className="ml-1.5 text-xs text-slate-500">{plan.unit}</span>
                    </div>

                    <div className="mt-5 space-y-2 text-xs text-slate-700">
                      <div className="flex items-center gap-2">
                        <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>{plan.seats}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>{plan.jobs}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Check className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                        <span>PDF packs &amp; evidence workflow</span>
                      </div>
                    </div>
                  </div>

                  {/* Round 16: the pricing card carries the plan through
                      signup (?plan=) so the choice survives to Billing.
                      Generic CTAs elsewhere stay plain /login?mode=signup —
                      no plan was chosen there. */}
                  <Link
                    to={`/login?mode=signup&plan=${plan.id}`}
                    className={`mt-7 inline-flex items-center justify-center rounded-md px-4 py-2.5 text-xs font-semibold active:scale-[0.98] transition-all duration-150 whitespace-nowrap ${
                      plan.featured
                        ? 'bg-[#0B1F3A] text-white hover:bg-[#132C4E]'
                        : 'border border-slate-300 bg-white text-[#0B1F3A] hover:bg-slate-50'
                    }`}
                  >
                    Create Workspace
                  </Link>
                </motion.div>
              ))}
            </div>
          </div>
        </section>

        {/* Refer an installer — referrer-only reward, honoured manually.
            Deliberately NOT a both-sides free-job promise: the
            referred workspace gets no free job from this program. */}
        <section id="refer-an-installer" className="py-20 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">Refer an installer</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">
              Know another installer who chases battery photos?
            </h2>
            <p className="mt-3 max-w-3xl text-sm sm:text-base text-slate-600 leading-relaxed">
              {INSTALLER_REFERRAL_REWARD_TEXT} Your referral link is on the Growth page once you
              are signed in — share it with another Australian solar or battery installer.
            </p>
            <ol className="mt-6 max-w-3xl list-decimal space-y-2 pl-5 text-sm text-slate-700">
              {INSTALLER_REFERRAL_HOW_IT_WORKS.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="mt-4 max-w-3xl text-xs leading-relaxed text-slate-500">
              {INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE} The referred workspace does not get a free
              job from this program.
            </p>
            <Link
              to="/login?mode=signup"
              className="mt-6 inline-flex items-center gap-2 rounded-md bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] transition-colors"
            >
              Start your workspace — $5/job
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </section>

        {/* FAQ — matches FAQPage structured data in index.html */}
        <section id="faq" className="py-20 lg:py-24 bg-white border-b border-slate-200">
          <div className="max-w-[1280px] mx-auto px-6 lg:px-10">
            <p className="text-xs font-semibold text-amber-700">Frequently asked questions</p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A]">Questions Australian installers ask first.</h2>
            <div className="mt-8 max-w-3xl divide-y divide-slate-200 border-y border-slate-200">
              {[
                ['What does SolarOps AU do?', 'SolarOps AU turns an accepted solar or battery quote into an STC-agent-ready evidence pack and customer handover, with required photos, serials and commissioning sign-off captured on site and checked in one job record.'],
                ['Does SolarOps AU submit DNSP or STC applications for me?', 'No. DNSP, STC and state-scheme features track status and assemble evidence. You or your agent submit manually to the DNSP, Clean Energy Regulator / REC Registry, scheme administrator or trader.'],
                ['Who operates SolarOps AU and where is support based?', 'SolarOps AU is built and operated from India for Australian solar and battery installers. Support is provided from India and pricing is in AUD.'],
                ['Does SolarOps AU guarantee CER acceptance or claim NETCC approval?', 'No. Checks flag missing photos, serials, documents and metadata, but no software can guarantee CER acceptance. SolarOps AU does not claim NETCC or Clean Energy Regulator approval; the installer or retailer remains responsible for verifying zone, eligibility, approved products, documents and deadlines.'],
                ['How much does SolarOps AU cost?', 'Eligible new workspaces get one 14-day free trial per ABN and owner account. After the trial, the founding pilot is $5 AUD per active job. Monthly plans are Solo $99 AUD, Team $249 AUD and Business $499 AUD, with GST treatment shown at checkout.'],
              ].map(([q, a]) => (
                <details key={q} className="py-4">
                  <summary className="cursor-pointer text-sm font-bold text-[#0B1F3A]">{q}</summary>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Conversion Band */}
        <section className="bg-[#0B1F3A] text-white py-16 lg:py-20">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
            className="max-w-[1280px] mx-auto px-6 lg:px-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-8"
          >
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                Prove it on your next battery job — $5, not a subscription.
              </h2>
              <p className="mt-2.5 text-sm sm:text-base text-slate-300">
                Set up your Australian company profile with ABN, SAA accreditations, and STC pricing,
                then run one job from accepted quote to evidence pack and handover.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <Link
                to="/login?mode=signup"
                className="group inline-flex items-center gap-2 rounded-md bg-amber-500 px-6 py-3 text-sm font-semibold text-[#0B1F3A] hover:bg-amber-400 active:scale-[0.98] transition-all duration-150 whitespace-nowrap"
              >
                Start the founding pilot — $5/job
                <ArrowRight className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5" />
              </Link>
            </div>
          </motion.div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="bg-white border-t border-slate-200 py-10">
        <div className="max-w-[1280px] mx-auto px-6 lg:px-10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-6">
          <div>
            <Logo markClassName="h-8 w-8" textClassName="text-sm" />
            <p className="mt-1 text-xs text-slate-500">
              SolarOps AU · Built and operated from India for Australian solar &amp; battery installers · Pricing in AUD · Support from India
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
            <a href="#workflow" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Workflow
            </a>
            <a href="#compliance" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Compliance
            </a>
            <a href="#field-app" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Field App
            </a>
            <a href="#pricing" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Pricing
            </a>
            <a href="#what-we-provide" className="hover:text-[#0B1F3A] whitespace-nowrap">What we provide</a>
            <Link to="/manual" className="hover:text-[#0B1F3A] whitespace-nowrap">Manual</Link>
            <Link to="/guides" className="hover:text-[#0B1F3A] whitespace-nowrap">Guides</Link>
            <Link to="/stc-trust" className="hover:text-[#0B1F3A] whitespace-nowrap">
              STC Maths
            </Link>
            <Link to="/privacy" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-[#0B1F3A] whitespace-nowrap">
              Terms
            </Link>
            <Link to="/login" className="hover:text-[#0B1F3A] font-semibold whitespace-nowrap">
              Sign In
            </Link>
            <Link to="/admin/login" className="text-slate-600 hover:text-[#0B1F3A] whitespace-nowrap">
              Admin
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};

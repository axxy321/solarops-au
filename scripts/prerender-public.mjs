// Build-time prerender for public pages: injects real static HTML content
// (heading, copy, links) into the SPA shell per route so crawlers and
// first paint get content without executing JS. React createRoot replaces
// #root on load, so SPA/auth behaviour is unchanged. No fake claims:
// copy mirrors the live pages' honest positioning.
import fs from 'node:fs';
import path from 'node:path';

const dist = path.resolve(process.cwd(), 'dist');
const shellPath = path.join(dist, 'index.html');
if (!fs.existsSync(shellPath)) { console.error('prerender: dist/index.html missing — run vite build first'); process.exit(1); }
const shell = fs.readFileSync(shellPath, 'utf8');
const SITE = 'https://www.ausolarops.website';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NAV = `<nav aria-label="SolarOps AU"><a href="/">Home</a> · <a href="/calculator">Battery STC calculator</a> · <a href="/guides">Installer guides</a> · <a href="/manual">Manual</a> · <a href="/stc-trust">STC Maths</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/login">Sign in</a></nav>`;
const FOOT = `<footer><p>SolarOps AU · Built and operated from India for Australian solar and battery installers · Pricing in AUD · Support from India · DNSP and STC submissions remain manual.</p></footer>`;
const SKIP_LINK = `<a href="#main-content" class="skip-link">Skip to main content</a>`;
const page = (h1, intro, sections, dateline) =>
  `${SKIP_LINK}${NAV}<main id="main-content"><h1>${esc(h1)}</h1><p>${esc(intro)}</p>${dateline ? `<p>Last updated ${esc(dateline)}.</p>` : ''}` +
  sections.map(([h, pts]) => `<section><h2>${esc(h)}</h2><ul>${pts.map((p) => Array.isArray(p) ? `<li><a href="${esc(p[1])}">${esc(p[0])}</a></li>` : `<li>${esc(p)}</li>`).join('')}</ul></section>`).join('') +
  `</main>${FOOT}`;

export const PRERENDER_PAGES = [
  { route: '/', title: 'SolarOps AU — Battery-Job Evidence Packs for Installers',
    description: 'Battery-job compliance evidence pack for Australian solar and battery installers, built and operated from India. DNSP and STC submission remain manual.',
    body: page('The battery-job compliance evidence pack, without chasing photos',
      'SolarOps AU turns an accepted solar or battery quote into an STC-agent-ready evidence pack and customer handover. Start with a 14-day free trial, then $5 AUD per active job. Built and operated from India for Australian installers, pricing in AUD. DNSP and STC submissions remain manual; SolarOps AU does not claim NETCC or Clean Energy Regulator approval.',
      [['What we provide', ['Customers, leads, survey, design and transparent STC calculation', 'Versioned quotes with customer acceptance link', 'Contract and DNSP status tracking', 'Install photos, serials, labelling and commissioning sign-off', 'CER evidence readiness checks and STC Agent Pack ZIP/PDF', 'Handover, GST invoices, payment tracking and Xero sync when connected']],
       ['Try the free battery STC calculator', [['13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027 — 15 STCs at risk after the CER factor steps down from 6.8 to 5.7', '/calculator'], 'Estimate only — verify the current CER factor, usable capacity and eligibility in the REC Registry before quoting']],
       ['What you get in your first job', ['Create your workspace with its real ABN — one 14-day free trial per ABN and owner account', 'Add the job from the accepted quote, with transparent STC calculation', 'Record contract, deposit and DNSP status — submission stays in the DNSP portal', 'Capture CER photos, serials and commissioning sign-off on site, offline if needed', 'Download the STC evidence pack and handover — you submit manually; a passed readiness check is not a CER guarantee']],
       ['Pricing', [['Pay Per Job founding pilot $5 AUD per active job — start here', '/login?mode=signup&plan=PAY_PER_JOB'], ['Solo $99 AUD/month', '/login?mode=signup&plan=SOLO'], ['Team $249 AUD/month', '/login?mode=signup&plan=TEAM'], ['Business $499 AUD/month', '/login?mode=signup&plan=BUSINESS']]],
       ['Installer guides', [['Battery STC evidence checklist', '/guides/battery-stc-evidence-checklist'], ['CER photo and labelling guide', '/guides/cer-photo-labelling-guide'], ['DNSP tracking guide', '/guides/dnsp-tracking-guide'], ['January 2027 battery rebate step-down', '/guides/jan-2027-battery-rebate-step-down'], ['NSW CER (Consumer Energy Resources): CSIP-AUS', '/guides/nsw-cer-installer-portal-csip-aus'], ['STC claim pre-lodgement checklist: 26 checks', '/guides/stc-claim-pre-lodgement-checklist'], ['STC calculator worked examples: solar and battery, step by step', '/guides/stc-calculator-worked-examples'], ['STC agent handoff deep-dive: from evidence pack to REC Registry claim', '/guides/stc-agent-handoff-deep-dive'], ['Victoria solar and battery rebate stacking', '/guides/victoria-solar-battery-rebate-stacking']]],
       ['Battery STC calculator', [['Estimate battery STCs by usable kWh and install date, and see how many are at risk after the next step-down', '/calculator']]]]) },
  { route: '/manual', title: 'How SolarOps AU Works — Step-by-Step Manual',
    description: 'Step-by-step manual for SolarOps AU: customers, survey, quotes, DNSP tracking, install evidence, STC pack, handover and invoices for Australian installers.',
    body: page('How to use SolarOps AU',
      'SolarOps AU manages the job record and evidence from customer to handover. DNSP, STC and state-scheme submissions stay manual through your DNSP portal, STC agent, REC Registry or scheme administrator.',
      [['Workflow', ['Sign up, register your company with its real ABN, one 14-day trial per ABN and owner', 'Add customers or import by CSV with preview', 'Survey, design, quote and customer acceptance', 'Contract, deposit and DNSP tracking', 'Schedule, install photos, serials and sign-off', 'STC pack download, manual submission, claim tracking', 'Handover, invoices, payments and Xero sync when connected']]]) },
  { route: '/stc-trust', title: 'STC Maths, Worked Examples — SolarOps AU',
    description: 'Transparent solar and battery STC worked examples with CER zone ratings, deeming years and battery factors. Verify current rules before relying on a count.',
    body: page('STC maths, shown transparently',
      'Solar STCs use floor(kW × zone rating × deeming years). Zone ratings: 1.622, 1.536, 1.382 and 1.185. A 6.6 kW system in Zone 3 in 2026 is 45 STCs; in Zone 4 it is 39 STCs. Verify postcode-zone exceptions and current CER rules before relying on a count — no software can guarantee CER acceptance.',
      [['Battery STCs', ['Battery factors step down over time with capacity tapers; check the factor for the installation date', 'Run any capacity and date in the battery STC calculator — 13.5 kWh is 91 STCs in December 2026 vs 76 in January 2027', 'Evidence photos, serials, labelling and documents must be complete before creating STCs']]]) },
  { route: '/calculator', title: 'Battery STC Calculator — SolarOps AU',
    description: 'Estimate battery STCs by usable kWh and install date, and see how many are at risk after the next CER factor step-down. Estimate only — verify CER rules.',
    body: page('How many battery STCs — and how many are at risk after the next step-down?',
      'Enter the battery usable capacity and the install date (the date the battery is certified for compliance). The calculator uses the CER battery factor schedule in our reference data: 6.8 STCs per usable kWh from May to December 2026, 5.7 from January to June 2027, 5.2 from July to December 2027 — tiered 14 kWh at 100%, 14–28 kWh at 60%, 28–50 kWh at 15%, first 50 usable kWh only. Estimate only — verify the current CER factor, usable capacity and eligibility in the REC Registry before quoting or submitting.',
      [['Worked examples — December 2026 vs January 2027', ['13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027 — 15 STCs at risk', '20 kWh usable battery: 119 STCs in December 2026, 100 STCs in January 2027 — 19 STCs at risk', 'The taper does not change in January 2027; only the factor changes from 6.8 to 5.7']],
       ['Questions', ['What sets the battery STC factor — the quote date or the install date? The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule, not the date the quote was written.', 'Is the dollar figure what the customer will be paid? No. The dollar figure is the STC count multiplied by the $40 clearing-house cap (excluding GST) — the maximum the CER clearing house pays, not a market price and not a guarantee.']],
       ['Related', [['January 2027 battery rebate step-down guide', '/guides/jan-2027-battery-rebate-step-down'], ['STC claim pre-lodgement checklist: 26 checks', '/guides/stc-claim-pre-lodgement-checklist'], ['STC Maths, worked examples', '/stc-trust']]]]) },
  { route: '/privacy', title: 'Privacy Policy — SolarOps AU',
    description: 'How SolarOps AU, built and operated from India for Australian solar and battery installers, collects, uses, stores and exports workspace and job data.',
    body: page('Privacy Policy',
      'SolarOps AU is built and operated from India for Australian solar and battery installers. Workspace data is used to run your job records, evidence packs, invoices and support. You can export your workspace data from Settings. Contact sales@ausolarops.website for privacy questions.',
      [['Your data', ['Job, customer, photo and document records belong to your workspace', 'Support access from India is disclosed; service providers process data to run the product', 'Export and account-closure requests are handled through Settings and support']]]) },
  { route: '/terms', title: 'Terms of Service — SolarOps AU',
    description: 'Terms for SolarOps AU, operated from India for Australian installers. Pricing in AUD; DNSP and STC submissions remain manual.',
    body: page('Terms of Service',
      'SolarOps AU is operated from India for Australian solar and battery installers, with pricing in AUD. DNSP, STC and state-scheme submissions remain manual and the installer or retailer remains responsible for eligibility, documents and deadlines. SolarOps AU does not claim NETCC or Clean Energy Regulator approval.',
      [['Plans', ['Pay Per Job $5 AUD per active job', 'Solo $99, Team $249 and Business $499 AUD per month', 'Subscriptions are billed through Paddle']]]) },
  { route: '/guides', title: 'Solar and Battery Installer Guides — SolarOps AU',
    description: 'Practical checklists for Australian solar and battery installers: STC evidence, photo labelling, DNSP and Victoria rebate stacking. Submissions stay manual.',
    body: page('Solar and battery installer guides',
      'Practical checklists for Australian solar and battery installers. DNSP and STC submissions stay manual and no guide guarantees CER or DNSP approval.',
      [['Guides', [['Battery STC Evidence Checklist', '/guides/battery-stc-evidence-checklist'], ['CER Photo and Labelling Guide', '/guides/cer-photo-labelling-guide'], ['DNSP Tracking Guide', '/guides/dnsp-tracking-guide'], ['January 2027 Battery Rebate Step-Down', '/guides/jan-2027-battery-rebate-step-down'], ['NSW CER (Consumer Energy Resources): CSIP-AUS', '/guides/nsw-cer-installer-portal-csip-aus'], ['STC Claim Pre-Lodgement Checklist: 26 Checks', '/guides/stc-claim-pre-lodgement-checklist'], ['STC Calculator Worked Examples', '/guides/stc-calculator-worked-examples'], ['STC Agent Handoff Deep-Dive', '/guides/stc-agent-handoff-deep-dive'], ['Victoria Solar and Battery Rebate Stacking', '/guides/victoria-solar-battery-rebate-stacking']]]]) },
  { route: '/guides/battery-stc-evidence-checklist', title: 'Battery STC Evidence Checklist — SolarOps AU', dateModified: '2026-12-08',
    description: 'A practical checklist for assembling battery STC evidence: photos, serials, documents and sign-off, with manual submission notes.',
    body: page('Battery STC Evidence Checklist',
      'Use this checklist before you hand a battery job to your STC agent or submit in the REC Registry. SolarOps AU does not auto-submit to CER and cannot guarantee acceptance.',
      [['On site', ['Installer setup, mid-install and commissioning photos with original timestamp and geolocation metadata', 'Completion, serial-label and battery labelling photos', 'Panel, inverter and battery serials entered exactly as labelled']],
       ['Worked STC counts — December 2026, factor 6.8, tiered', ['13.5 kWh usable: 91 STCs; 20 kWh: 119 STCs; 40 kWh: 164 STCs; 50 kWh and larger: 174 STCs — only the first 50 usable kWh count', 'January 2027 factor 5.7: the same batteries are 76, 100, 137 and 146 STCs', 'The factor is set by the installation date (the date the battery is certified for compliance), not the quote date — verify the current schedule in the REC Registry']],
       ['What SolarOps AU checks — and what only CER decides', ['SolarOps AU checks the job record: design, accreditation, DNSP status, photos, serials, commissioning, documents and sign-off', 'A passed readiness check is not a CER guarantee — a named person must review the pack and sign off']],
       ['Documents and sign-off', ['Designer/installer and retailer statements, electrical safety certificate, assignment form or owner rights', 'Commissioning and installer sign-off', 'Download the STC Agent Pack, submit manually, record the real REC Registry reference, keep documents 5 years']]], '8 December 2026') },
  { route: '/guides/cer-photo-labelling-guide', title: 'CER Photo and Labelling Guide — SolarOps AU', dateModified: '2026-12-08',
    description: 'Which install photos to capture for solar and battery evidence packs, and how to avoid unreadable labels and missing metadata.',
    body: page('CER Photo and Labelling Guide: What to Capture On Site',
      'Photo evidence fails jobs when categories are missing, labels are unreadable, or original metadata is stripped. Verify current CER photo requirements before relying on this guide.',
      [['The exact categories SolarOps AU requires', ['Every job: installer setup, installer mid-install, installer commissioning, completion, serial label — 5 forced categories', 'Battery jobs add 3 labelling categories, 8 in total: meter box, switchboard cover, battery itself', 'Every required photo must carry geolocation and time/date metadata']],
       ['Capture the full set', ['Installer setup, mid-install and commissioning photos', 'Completion photo and serial-label photos matching entered serials', 'Battery labelling at meter box, switchboard cover and battery front and sides where required']],
       ['Keep photos usable', ['Upload original files, not screenshots that strip metadata', 'Retake any photo where serials or label text cannot be read', 'Retake before leaving site — a complete, readable set on install day still does not guarantee CER acceptance']],
       ['Check the set on the job record before sign-off', ['Check every required category shows a photo on the job — a category filled on the camera roll but empty on the job still blocks Evidence Review', 'Compare each serial-label photo against the serials entered on the job before you leave; fix a duplicate serial on site, not at lodgement', 'Confirm the original file is on the job with timestamp and geolocation present — a screenshot or messaging-app copy carries no metadata', 'Move a photo filed in the wrong category before sign-off; it reads as a missing category to the readiness check', 'Only sign off once the checklist is green and a named person has reviewed the set — AI QC flags problems, it does not replace human review']]], '8 December 2026') },
  { route: '/guides/dnsp-tracking-guide', title: 'DNSP Tracking Guide — SolarOps AU', dateModified: '2026-12-08',
    description: 'How to track DNSP applications, export limits, portal references and approval status for Australian solar and battery jobs.',
    body: page('DNSP Tracking Guide: From Accepted Quote to Approval',
      'DNSP submission happens in the network portal. SolarOps AU tracks status, export limit and reference on the job.',
      [['Before you apply', ['Accepted quote, contract snapshot and deposit paid or waived recorded', 'Confirm the DNSP for the site and verify exceptions', 'Check requested export against the network standard limit']],
       ['Standard export limits and reference timeframes', ['Ausgrid: 10 kW single phase, 30 kW three phase; other networks in the reference seed list 5 kW single phase, 15 kW three phase — check the network portal', 'NSW: Ausgrid 10–20 days, Endeavour Energy 10–20 days, Essential Energy 10–25 days; Queensland: Energex 10–20 days, Ergon 10–25 days; SA Power Networks 5–15 days; Western Power 10–30 days; all other networks in the seed 10–20 days', 'Timeframes and limits come from the SolarOps AU DNSP reference seed, not a live DNSP feed — check the network portal before promising a date']],
       ['Apply and track', ['Submit manually in the DNSP portal and record the reference', 'Track Submitted, Waiting Info, Approved or Rejected', 'Do not schedule until Approved or recorded Not Required with a reason']],
       ['When the DNSP asks for more information', ['Move the job to Waiting Info and record exactly what the network asked for, who asked, and the date', 'Send only what was asked for through the network portal and record the date you sent it', 'If the request changes the design, record the change and re-check the quote, STC count and approval conditions before rescheduling', 'Do not promise a new date until the network gives one — reference timeframes are seed data, not a live feed', 'Move the status to Approved or Rejected the same day the network replies, and record the approved export limit and portal reference']],
       ['What tracking does not do', ['SolarOps AU tracks DNSP status; it does not submit to any DNSP and cannot guarantee approval or a timeframe — the network decides']]], '8 December 2026') },
  { route: '/guides/jan-2027-battery-rebate-step-down', title: 'January 2027 Battery Rebate Step-Down — SolarOps AU', dateModified: '2026-12-08',
    description: 'Battery STC factor steps down 6.8 to 5.7 on 1 January 2027: worked examples, certification-date rule, quote wording and what to do before 31 December 2026.',
    body: page('January 2027 Battery Rebate Step-Down',
      'On 1 January 2027 the CER battery STC factor steps down from 6.8 to 5.7 STCs per usable kWh. The taper does not change. Figures come from the CER factor schedule already in SolarOps AU reference data — verify the current schedule in the REC Registry before quoting.',
      [['What steps down on 1 January 2027', ['The battery STC factor falls from 6.8 (May–Dec 2026) to 5.7 (Jan–Jun 2027), then to 5.2 on 1 July 2027', '13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027 — 15 STCs at risk', '20 kWh usable battery: 119 STCs in December 2026, 100 STCs in January 2027 — 19 STCs at risk']],
       ['The certification-date rule', ['The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule, not the date the quote was written', 'A job quoted in December 2026 but installed and certified in January 2027 uses the January 2027 factor of 5.7', 'Verify the exact date rule in the REC Registry before relying on it']],
       ['Quote wording', ['State the STC count as an estimate at the factor in force on the installation date (the date the battery is certified for compliance)', 'The $40 clearing-house cap (excluding GST) is a cap, not a guaranteed price — never present a dollar figure as certain']],
       ['What to do before 31 December 2026', ['Tell customers with December quotes the factor changes on 1 January 2027 and show the STCs at risk for their battery size', 'Schedule only installs you can complete and certify before the cut-off', 'Complete the evidence pack on install day so certification is not held up by missing evidence']],
       ['After 1 January 2027', ['Re-quote at the 5.7 factor and update templates that still show 6.8', 'The next step-down is 5.2 on 1 July 2027']]], '8 December 2026') },
  { route: '/guides/nsw-cer-installer-portal-csip-aus', title: 'NSW CER (Consumer Energy Resources): CSIP-AUS — SolarOps AU', dateModified: '2026-12-08',
    description: 'NSW DNSP connection steps per network and the verified CSIP-AUS backstop. CER = NSW Government Consumer Energy Resources, not the Clean Energy Regulator.',
    body: page('NSW CER (Consumer Energy Resources): CSIP-AUS',
      'Working aid for NSW solar and battery installs. CER here means the NSW Government’s Consumer Energy Resources program — not the Clean Energy Regulator, which runs the federal STC scheme. Per-network portal links, standard export limits, required documents and typical timeframes come from the SolarOps AU DNSP reference seed. CSIP-AUS backstop settings and the CER Installer Portal process below are verified against current NSW Government and DNSP publications — confirm them with the relevant DNSP before relying on this guide.',
      [['Ausgrid — Sydney metro, Central Coast, Hunter', ['Portal: Ausgrid Connect (ausgrid.com.au/Connections) — embedded-generation applications via Ausgrid Connect since 23 November 2026', 'Standard export limit: 10 kW single phase, 30 kW three phase', 'Timeframes: auto-approved within 15 minutes; multi-NMI, embedded-network or no-internet applications 5 business days; site export above 30 kW 10 business days', 'Documents: Single Line Diagram, inverter AS/NZS 4777.2 compliance certificate, customer authority form, site switchboard photo']],
       ['Endeavour Energy — Greater Western Sydney, Illawarra, South Coast, Blue Mountains', ['Portal: endeavourenergy.com.au/connections', 'Standard export limit: not stated here — confirm the current limit with Endeavour Energy before quoting a limit', 'Typical timeframe in the reference data: 10–20 days', 'Documents: Single Line Diagram, inverter datasheet and compliance, customer authorisation, NMI verification']],
       ['Essential Energy — regional NSW', ['Portal: essentialenergy.com.au/our-network/connecting-to-the-network', 'Standard export limit: 5 kW single phase, 15 kW three phase', 'Typical timeframe in the reference data: 10–25 days', 'Documents: Single Line Diagram, Essential Connections application, inverter settings confirmation, NMI details']],
       ['CSIP-AUS backstop — verified requirements', ['CSIP-AUS is the Common Smart Inverter Profile–Australia (IEEE 2030.5): the DNSP can dynamically adjust export in response to network conditions', 'The emergency backstop is a last-resort remote curtailment on AEMO direction only; in NSW it applies to new and upgraded systems up to 200 kW — inverter on the CEC Approved Inverters list with an approved Software Communication Client, capability tested via the CER Installer Portal', 'Dates: Endeavour Energy from 2 November 2026; Ausgrid and Essential Energy from 23 November 2026; all new and upgraded systems registered and backstop-enabled from 22 February 2027', 'Systems approved before 23 November 2026 but not commissioned by 22 May 2027 must reapply; free NSW training is available (20 CPD points)', 'Record the inverter model, its manufacturer-stated CSIP-AUS capability, and the settings applied at commissioning on the job']],
       ['Manual steps SolarOps AU tracks', ['Submit in the DNSP portal and record the portal reference, requested and approved export', 'Do not schedule until DNSP is Approved or recorded Not Required with a reason']]], '8 December 2026') },
  { route: '/guides/stc-claim-pre-lodgement-checklist', title: 'STC Claim Pre-Lodgement Checklist: 26 Checks — SolarOps AU', dateModified: '2026-12-08',
    description: '26 checks SolarOps AU runs before an STC claim is lodged: design, accreditation, NMI, DNSP, photos, serials, documents and human sign-off. No CER guarantee.',
    body: page('STC Claim Pre-Lodgement Checklist: 26 Checks',
      'Run all 26 checks before you hand a claim to your STC agent or submit in the REC Registry. These are the checks SolarOps AU runs on the job record — a failed check blocks the job moving to STC-ready. A passed checklist is not a CER guarantee: a named person must review the pack and sign off.',
      [['Design, accreditation and the job record', ['System design recorded and matching the quote and what was installed', 'Designer SAA accreditation number recorded and current', 'Installer SAA accreditation number recorded and not expired on the install date', 'Battery model and usable capacity checked against the datasheet', 'Accepted quote version and signed contract on the job']],
       ['Customer, site and NMI', ['Customer name, site address and NMI recorded and matching the DNSP / retailer record', 'Install date recorded and not in the future', 'Claim within the 12-month window from the installation date — verify the current CER deadline before lodging', 'Owner rights / STC assignment form signed by the system owner']],
       ['DNSP and commissioning', ['DNSP approval recorded with portal reference', 'Approved export limit recorded and matching the inverter setting', 'Commissioning checklist complete: isolators, labels, earthing, testing, monitoring', 'Installer on-site sign-off recorded with name and timestamp']],
       ['Photos, labelling and metadata', ['Installer setup, mid-install and commissioning photos present', 'Completion and serial-label photos present and readable', 'Battery labelling photos at meter box, switchboard cover, battery front and sides where required', 'Every required photo is the original file with timestamp and geolocation metadata', 'Each photo filed in the correct category and matching the job, site and date']],
       ['Serials and equipment', ['Panel serials recorded, unique, count matches design quantity', 'Inverter serials recorded, unique, count matches design quantity', 'Battery serials recorded, unique, count matches design quantity', 'No serial appears on two jobs or twice on the same job']],
       ['Documents, sign-off and lodgement', ['Designer / installer statement and retailer statement signed and on file', 'Certificate of electrical safety on file; WA Notice of Completion where the site is in WA', 'A named person has reviewed the whole pack and signed off — AI QC is an assist only', 'REC Registry reference recorded after manual lodgement; documents kept available for CER request for 5 years']]], '8 December 2026') },
  { route: '/guides/stc-calculator-worked-examples', title: 'STC Calculator Worked Examples — SolarOps AU', dateModified: '2026-12-08',
    description: 'Worked solar and battery STC examples: zone ratings, deeming years, battery factors and tapers, rounded down. Estimate only — verify in the REC Registry.',
    body: page('STC Calculator Worked Examples',
      'Every figure below is arithmetic on the seeded CER reference data in SolarOps AU. Solar STCs are floor(system kW × zone rating × deeming years); battery STCs use the factor for the install date (the date the battery is certified for compliance), tiered on usable capacity, rounded down. Estimates only — verify the current CER rules in the REC Registry before quoting or submitting. No CER guarantee.',
      [['Solar worked examples — 6.6 kW installed in 2026 (5 deeming years)', ['Zone ratings, effective 2020-01-01 (unchanged since): Zone 1 = 1.622, Zone 2 = 1.536, Zone 3 = 1.382, Zone 4 = 1.185', 'Zone 1: floor(6.6 × 1.622 × 5) = 53 STCs; Zone 2: 50 STCs; Zone 3: 45 STCs; Zone 4: 39 STCs', 'Rounding is always down, never to nearest; check postcode-zone exceptions']],
       ['Solar — what changes in 2027', ['Deeming: 2026 installs 5 years, 2027 installs 4 years, 2028 3 years, 2029 2 years, 2030 1 year', '6.6 kW Zone 3 in 2027: floor(6.6 × 1.382 × 4) = 36 STCs, down from 45 in 2026; Zone 4 in 2027: 31 STCs, down from 39']],
       ['Battery worked examples — December 2026, factor 6.8, tiered', ['Taper: first 14 usable kWh × 1.0, 14–28 kWh × 0.6, 28–50 kWh × 0.15; only the first 50 usable kWh count', '10 kWh: 68 STCs; 13.5 kWh: 91 STCs; 20 kWh: 119 STCs; 28 kWh: 152 STCs; 40 kWh: 164 STCs; 50 kWh and larger: 174 STCs']],
       ['Battery factor schedule — set by the install date (the date the battery is certified for compliance)', ['9.3 Jul–Dec 2025 no taper; 8.4 Jan–Apr 2026 no taper; 6.8 May–Dec 2026 tiered; 5.7 Jan–Jun 2027; 5.2 Jul–Dec 2027; then 4.6, 4.1, 3.6, 3.1, 2.6, 2.1 across 2028–2030', 'January 2027: 13.5 kWh falls from 91 to 76 STCs (15 at risk), 20 kWh from 119 to 100 (19 at risk); July 2027 factor 5.2: 13.5 kWh is 70 STCs']],
       ['Reading a dollar figure — cap only, never a guaranteed price', ['At the $40 clearing-house cap (excluding GST) only: 91 STCs is $3,640 of cap value, 76 STCs is $3,040, 15 STCs at risk is $600 of cap value', 'STCs trade at the market price on the day, which can be lower — quote STC counts, not guaranteed dollars']],
       ['What these examples do not prove', ['They do not check eligibility, accreditation, battery listing, DNSP approval or evidence', 'SolarOps AU prepares the evidence pack; submission is manual through an STC agent or the REC Registry', 'A correct worked example is not a CER guarantee — a named person must review the pack and sign off']]], '8 December 2026') },
  { route: '/guides/stc-agent-handoff-deep-dive', title: 'STC Agent Handoff Deep-Dive — SolarOps AU', dateModified: '2026-12-08',
    description: 'How an STC agent handoff works: the assignment form, the 12-month REC Registry deadline, what goes in the pack, and what SolarOps AU does not do.',
    body: page('STC Agent Handoff Deep-Dive',
      'Most system owners assign the right to create STCs to a registered agent in exchange for an upfront discount, and the agent creates the certificates in the REC Registry. SolarOps AU assembles the pack and drafts the handoff email; it does not send the pack or submit to the REC Registry. Verify current CER rules in the REC Registry before relying on any step here.',
      [['What the handoff is — and who does what', ['The agent must hold a registered agent account, and the STCs must be assigned to the agent before the agent creates them', 'The owner can instead create STCs themselves through the REC Registry, but that needs a registered person account', 'SolarOps AU Pay Per Job is $5 AUD per active job — the price covers the software record, not the STCs and not the agent', 'A passed readiness check is not a CER guarantee — a named person must review the pack and sign off']],
       ['What goes in the pack', ['STC Agent Pack ZIP or PDF: design, accreditation, DNSP approval and portal reference, commissioning and installer sign-off', 'Photos with original timestamp and geolocation metadata — the CER requires time and date metadata and geolocation at the installation site', 'Panel, inverter and battery serials exactly as labelled, unique, counts matching the design quantity', 'Documents signed before the certificates are created: designer/installer and retailer statements, electrical safety certificate, WA Notice of Completion where it applies, and the STC assignment form', '13.5 kWh usable battery: 91 STCs at the December 2026 factor of 6.8, 76 STCs at the January 2027 factor of 5.7']],
       ['The assignment form — the document that lets the agent act', ['The assignment form declares that the system owner assigned the right to create STCs to the agent — without it, the agent cannot create the certificates', 'The CER publishes example forms for solar PV and for solar batteries; the CER permits a combined form if it explicitly sets out that the assignment covers both — ask your agent whether they accept a combined form', 'The legal entity name on the form must match the agent REC Registry account name', 'The form must be completed and signed before the certificates are created, by the system owner', 'The CER can request documents for up to 5 years from the date of creation']],
       ['The 12-month clock — and the 8-week warning', ['Certificates must be created in the REC Registry within 12 months of the installation date', 'If the system is within 8 weeks of the 12-month deadline, the CER recommends contacting a registered agent to register and claim the STCs, to avoid missing out', 'Record the install date, the date the pack was sent, and the real REC Registry reference; update the claim status to Submitted, then Approved or Failed/Audited']],
       ['Money: discount, cap, and what is not promised', ['Most owners take the STC value as an upfront discount on the system price; the agent then creates the certificates and sells them', 'The $40 clearing-house figure (excluding GST) is a cap only — the maximum the CER clearing house pays, not a market price and not a guarantee', 'Cap-only values: 91 STCs is $3,640 of cap value, 76 STCs is $3,040 — quote STC counts, not guaranteed dollars', 'NOT VERIFIED — ask your agent: the per-STC price your agent or trader will actually pay, when they pay it, and any fees they deduct']],
       ['When the agent comes back with questions — and processing times', ['Fix a missing or unreadable item from the job record and re-send the pack — do not send a loose photo by message, where metadata is stripped', 'Re-run a queried STC count from the install date (the date the battery is certified for compliance) and the usable capacity on the datasheet; only the first 50 usable kWh count for a battery', 'CER validation of a lodged claim usually takes 4–6 weeks; a registered-person account verification can take 6 weeks or longer']]], '8 December 2026') },
  { route: '/guides/victoria-solar-battery-rebate-stacking', title: 'Victoria Solar and Battery Rebate Stacking — SolarOps AU', dateModified: '2026-12-08',
    description: 'Victoria solar and battery incentives in 2026: Solar Homes $1,400 panel rebate and loan, federal solar STCs and battery STCs — and what does not stack.',
    body: page('Victoria Solar and Battery Rebate Stacking',
      'Victorian households can combine state and federal incentives on one solar-plus-battery install — but the battery discount is federal only, and the state panel rebate must be approved before installation. SolarOps AU does not apply for rebates, claim STCs, or submit to Solar Victoria or the CER. Verify every figure on Solar Victoria and in the REC Registry before quoting.',
      [['What stacks — and what does not', ['Solar panels stack three ways: federal solar STCs, the Solar Homes panel rebate of up to $1,400, and the optional Solar Homes interest-free loan of up to $1,400', 'Batteries stack only one way: the federal Cheaper Home Batteries STCs — there is no Victorian state battery rebate in 2026', 'Solar Victoria’s earlier battery loan closed to new applications in May 2025 — no state battery incentive exists', 'The Solar Homes rebate is up to 50% of the panel system cost after other discounts such as STCs, capped at $1,400', 'The interest-free loan is finance, not a saving: it is repaid over four years and lowers the upfront cost, not the total cost']],
       ['Solar Homes panel rebate — who qualifies', ['Owner-occupier of an existing home, or owner of a home under construction', 'Combined household taxable income of all owners under $150,000 a year — the cap from 1 July 2026; it was $210,000 before that', 'Property valued under $3 million', 'No solar panel system installed at the address in the last 10 years, and no previous Solar Homes panel or battery rebate at the address', 'Use a Solar Victoria authorised retailer, and get eligibility approved BEFORE installation — a system installed first gets no rebate', 'Rebates are released each month — apply early; from 1 May 2026, if you opt in for the loan, you must select it when you apply', 'Rental properties have a separate landlord pathway: up to $1,400 for up to two rental properties per financial year, based on the renters’ combined household taxable income under $150,000 a year']],
       ['The federal battery discount — Cheaper Home Batteries', ['Batteries earn STCs under the federal SRES, using the CER factor for the installation date (the date the battery is certified for compliance): 6.8 per usable kWh to 31 December 2026, 5.7 from 1 January 2027, 5.2 from 1 July 2027', 'Taper: first 14 usable kWh at 100%, 14–28 kWh at 60%, 28–50 kWh at 15%; only the first 50 usable kWh count', 'The battery must be on the Clean Energy Council approved battery list and between 5 and 100 kWh nominal capacity (CER); the CER eligibility list states no income criterion', 'A correct battery STC count does not prove eligibility: accreditation, battery listing, DNSP approval and evidence still decide whether the claim succeeds']],
       ['Worked stacking example — 6.6 kW + 13.5 kWh battery, December 2026', ['Solar: 6.6 kW in Zone 4 — Melbourne, Geelong and Gippsland are Zone 4; Ballarat, Bendigo and Mildura are Zone 3 — in 2026 is floor(6.6 × 1.185 × 5) = 39 STCs. Verify the postcode zone in the REC Registry before quoting.', 'Battery: 13.5 kWh usable at the December 2026 factor of 6.8 is 91 STCs; certified in January 2027 it is 76 STCs — 15 STCs at risk', 'Combined: 39 + 91 = 130 STCs; at the $40 clearing-house cap (excluding GST) only, $5,200 of cap value — the cap is a maximum, not a market price and not a guarantee', 'Plus the Solar Homes panel rebate: up to $1,400, being up to 50% of the panel cost after the STC discount', 'Plus the optional interest-free loan of up to $1,400 — finance to be repaid over four years, not a saving', 'Do not add these into one "you save $X" figure on a quote: the STC dollars are cap-only estimates, the rebate is capped at 50% of the post-STC panel cost, and the loan must be repaid']],
       ['What to do — and what to check first', ['Check Solar Victoria eligibility and get approval before installation; do not install first and apply later', 'Confirm the battery model is on the approved list and record the usable capacity from the datasheet — a battery sold as 15 kWh may have only 13.5 kWh usable', 'If the install may slip past 31 December 2026, show both the December and January STC counts (91 and 76 on a 13.5 kWh battery)', 'Solar Homes current arrangements remain in place until 30 June 2027, with household solar PV support transitioning into the Victorian Energy Upgrades program from 1 July 2027 (Solar Victoria)', 'Verify every figure in this guide on Solar Victoria and in the REC Registry before quoting — this guide is not a Solar Victoria or CER publication']]], '8 December 2026') },
];

function render(p) {
  const canonical = `${SITE}${p.route === '/' ? '/' : p.route}`;
  const isGuide = p.route.startsWith('/guides/');
  // Every guide now carries an explicit dateModified (2026-12-08, matching
  // the sitemap lastmod); the fallback only guards a future guide entry
  // added without one.
  const modified = p.dateModified ?? '2026-12-06';
  // Structured data must match the page it ships on: the FAQ is only visible
  // on the home page, and WebPage must name this route, not the home page.
  const ldShell = shell.replace(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/, (m, json) => {
    try {
      const ld = JSON.parse(json);
      ld['@graph'] = ld['@graph'].filter((n) => p.route === '/' || n['@type'] !== 'FAQPage');
      const wp = ld['@graph'].find((n) => n['@type'] === 'WebPage');
      if (wp) { wp['@id'] = `${canonical}#webpage`; wp.url = canonical; wp.name = p.title; wp.description = p.description; }
      if (p.route !== '/') {
        const crumbs = [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` }];
        if (p.route.startsWith('/guides/')) crumbs.push({ '@type': 'ListItem', position: 2, name: 'Installer guides', item: `${SITE}/guides` });
        crumbs.push({ '@type': 'ListItem', position: crumbs.length + 1, name: p.title.split(' — ')[0], item: canonical });
        ld['@graph'].push({ '@type': 'BreadcrumbList', '@id': `${canonical}#breadcrumb`, itemListElement: crumbs });
      }
      if (p.route.startsWith('/guides/')) {
        ld['@graph'].push({ '@type': 'Article', '@id': `${canonical}#article`, headline: p.title.split(' — ')[0],
          description: p.description, inLanguage: 'en-AU', dateModified: modified,
          author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` },
          mainEntityOfPage: { '@id': `${canonical}#webpage` } });
      }
      if (p.route === '/calculator') {
        // FAQPage must match the visible FAQ on the calculator page.
        ld['@graph'].push({ '@type': 'FAQPage', '@id': `${canonical}#faq`, mainEntity: [
          { '@type': 'Question', name: 'What sets the battery STC factor — the quote date or the install date?',
            acceptedAnswer: { '@type': 'Answer', text: 'The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule, not the date the quote was written. A job quoted in December 2026 but installed and certified in January 2027 uses the January 2027 factor of 5.7, not 6.8. Verify the exact date rule in the REC Registry before relying on it.' } },
          { '@type': 'Question', name: 'How many STCs does a 13.5 kWh battery get in December 2026 vs January 2027?',
            acceptedAnswer: { '@type': 'Answer', text: '13.5 kWh usable: 91 STCs at the December 2026 factor of 6.8, and 76 STCs at the January 2027 factor of 5.7 — 15 STCs at risk if certification slips past 31 December 2026. A 20 kWh battery is 119 STCs in December 2026 vs 100 in January 2027, 19 at risk.' } },
          { '@type': 'Question', name: 'Does the taper change in January 2027?',
            acceptedAnswer: { '@type': 'Answer', text: 'No. Only the factor changes (6.8 to 5.7). The taper stays the same: first 14 usable kWh at 100%, 14–28 kWh at 60%, 28–50 kWh at 15%, and only the first 50 usable kWh count.' } },
          { '@type': 'Question', name: 'Is the dollar figure on this page what the customer will be paid?',
            acceptedAnswer: { '@type': 'Answer', text: 'No. The dollar figure is the STC count multiplied by the $40 clearing-house cap (excluding GST) — the maximum the CER clearing house pays, not a market price and not a guarantee. STCs trade at the market price on the day, which can be lower. Quote STC counts, not guaranteed dollars.' } },
        ] });
        ld['@graph'].push({ '@type': 'WebApplication', '@id': `${canonical}#calculator`, name: 'Battery STC Calculator',
          applicationCategory: 'BusinessApplication', operatingSystem: 'Web browser', inLanguage: 'en-AU',
          description: p.description, url: canonical });
      }
      return `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
    } catch { return m; }
  });
  let html = ldShell
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(p.title)}</title>`)
    .replace(/<meta name="description" content="[^"]*" \/>/, `<meta name="description" content="${esc(p.description)}" />`)
    .replace(/<link rel="canonical" href="[^"]*" \/>/, `<link rel="canonical" href="${canonical}" />`)
    .replace(/<link rel="alternate" hreflang="en-AU" href="[^"]*" \/>/, `<link rel="alternate" hreflang="en-AU" href="${canonical}" />`)
    .replace(/<link rel="alternate" hreflang="x-default" href="[^"]*" \/>/, `<link rel="alternate" hreflang="x-default" href="${canonical}" />`)
    .replace(/<meta property="og:title" content="[^"]*" \/>/, `<meta property="og:title" content="${esc(p.title)}" />`)
    .replace(/<meta property="og:description" content="[^"]*" \/>/, `<meta property="og:description" content="${esc(p.description)}" />`)
    .replace(/<meta property="og:url" content="[^"]*" \/>/, `<meta property="og:url" content="${canonical}" />`)
    // Guides are articles, not the site front page: og:type=article plus
    // article:modified_time so crawlers see the same date as the sitemap
    // lastmod and the Article JSON-LD dateModified. Other public pages
    // keep og:type=website from the shell.
    .replace(/<meta property="og:type" content="[^"]*" \/>/, isGuide
      ? `<meta property="og:type" content="article" />\n    <meta property="article:modified_time" content="${modified}" />`
      : `<meta property="og:type" content="website" />`)
    .replace(/<meta name="twitter:title" content="[^"]*" \/>/, `<meta name="twitter:title" content="${esc(p.title)}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*" \/>/, `<meta name="twitter:description" content="${esc(p.description)}" />`)
    // Regex (not exact string) so re-running prerender on an already
    // prerendered shell replaces the old body instead of keeping the home
    // body on every route. Prerendered bodies contain no <div>.
    .replace(/<div id="root"[^>]*>[\s\S]*?<\/div>/, `<div id="root" data-prerendered="${esc(p.route)}">${p.body}</div>`);
  return html;
}

for (const p of PRERENDER_PAGES) {
  const out = p.route === '/' ? shellPath : path.join(dist, p.route.slice(1), 'index.html');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, render(p));
  console.log(`prerendered ${p.route} -> ${path.relative(dist, out)}`);
}

// Build-time prerender for public pages: injects real static HTML content
// (heading, copy, links) into the SPA shell per route so crawlers and
// first paint get content without executing JS. React createRoot replaces
// #root on load, so SPA/auth behaviour is unchanged. No fake claims:
// copy mirrors the live pages' honest positioning.
import fs from 'node:fs';
import path from 'node:path';
// Round 27: guide, manual and STC Trust prerender bodies are GENERATED from
// the same data the React pages render (guides.ts, manualSections.ts,
// stcTrustReference.ts) instead of hand-maintained abridged copies —
// crawlers previously saw roughly half the words and were missing whole
// sections (e.g. the DNSP export-limits section, the manual's 15 sections,
// the STC Trust zone/deeming tables). Titles/descriptions/dates come from
// seo.ts so meta and body cannot drift apart either. Plain node can import
// these .ts files (erasable syntax only, Node >= 22.18 type stripping).
import { GUIDES, GUIDE_DATE_MODIFIED, guideBySlug } from '../src/shared/guides.ts';
import { MANUAL_SECTIONS } from '../src/shared/manualSections.ts';
import { STC_RULE_CHANGE_LOG, STC_TRUST_REFERENCE } from '../src/shared/stcTrustReference.ts';
import { PRICING_FAQ_ANSWER, PRICING_FAQ_QUESTION, PRICING_PLANS, planSignupUrl } from '../src/shared/pricing.ts';
import { seoForPath, SITEMAP_META } from '../src/lib/seo.ts';

const dist = path.resolve(process.cwd(), 'dist');
const shellPath = path.join(dist, 'index.html');
if (!fs.existsSync(shellPath)) { console.error('prerender: dist/index.html missing — run vite build first'); process.exit(1); }
const shell = fs.readFileSync(shellPath, 'utf8');
const SITE = 'https://www.ausolarops.website';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NAV = `<nav aria-label="SolarOps AU"><a href="/">Home</a> · <a href="/pricing">Pricing</a> · <a href="/calculator">Battery STC calculator</a> · <a href="/guides">Installer guides</a> · <a href="/manual">Manual</a> · <a href="/stc-trust">STC Maths</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/login">Sign in</a></nav>`;
const FOOT = `<footer><p>SolarOps AU · Built and operated from India for Australian solar and battery installers · Pricing in AUD · Support from India · DNSP and STC submissions remain manual.</p></footer>`;
const SKIP_LINK = `<a href="#main-content" class="skip-link">Skip to main content</a>`;
// Sections are [heading, points] or [heading, points, id]; the id (manual
// sections) lets the prerendered table of contents link to each section.
const page = (h1, intro, sections, dateline) =>
  `${SKIP_LINK}${NAV}<main id="main-content"><h1>${esc(h1)}</h1><p>${esc(intro)}</p>${dateline ? `<p>Last updated ${esc(dateline)}.</p>` : ''}` +
  sections.map(([h, pts, id]) => `<section${id ? ` id="${esc(id)}"` : ''}><h2>${esc(h)}</h2><ul>${pts.map((p) => Array.isArray(p) ? `<li><a href="${esc(p[1])}"${p[1].startsWith('http') ? ' target="_blank" rel="noreferrer"' : ''}>${esc(p[0])}</a></li>` : `<li>${esc(p)}</li>`).join('')}</ul></section>`).join('') +
  `</main>${FOOT}`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const formatDateLong = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** Tiered battery STCs on the seeded factor (CER formula in guides.ts:
 *  first 14 usable kWh x 1.0, 14-28 x 0.6, 28-50 x 0.15, first 50 usable
 *  kWh only, rounded down). Only for the two worked examples on
 *  /stc-trust; the calculator is the authority. */
function tieredBatteryStcs(usableKwh, factor) {
  let prev = 0;
  let total = 0;
  for (const t of STC_TRUST_REFERENCE.battery.tiers) {
    const kwh = Math.min(usableKwh, t.upToKwh) - prev;
    if (kwh > 0) total += kwh * factor * t.multiplier;
    prev = t.upToKwh;
  }
  return Math.floor(total);
}

/** One guide prerender entry, generated from guides.ts + seo.ts: full
 *  intro, every section, and the Related guides links. */
function guideEntry(g) {
  const meta = seoForPath(`/guides/${g.slug}`);
  const sections = g.sections.map((s) => [s.heading, s.points]);
  // Official sources (Round 28) sit between the last content section
  // and Related guides, so Related stays the final section (Round 24
  // structural guard) and the prerender matches the React page order.
  sections.push(['Official sources', g.sources.map((s) => [s.label, s.url])]);
  sections.push(['Related guides', g.related.map((slug) => {
    const rel = guideBySlug(slug);
    return [rel.title, `/guides/${rel.slug}`];
  })]);
  return {
    route: `/guides/${g.slug}`,
    title: meta.title,
    description: meta.description,
    dateModified: GUIDE_DATE_MODIFIED,
    body: page(g.title, g.intro, sections, formatDateLong(GUIDE_DATE_MODIFIED)),
  };
}

/** /manual, generated from MANUAL_SECTIONS: contents links plus all 15
 *  sections with the same ids the React page uses for its TOC anchors. */
function manualEntry() {
  const meta = seoForPath('/manual');
  const sections = [
    ['Contents', MANUAL_SECTIONS.map((s) => [s.title, `#${s.id}`])],
    ...MANUAL_SECTIONS.map((s) => [s.title, s.steps, s.id]),
    ['What SolarOps does not do', ['It does not replace your DNSP portal, STC agent or REC Registry account, state-scheme portals, accounting judgement or compliance checks. The installer or retailer remains responsible for eligibility, documents, deadlines and submissions.']],
  ];
  return {
    route: '/manual',
    title: meta.title,
    description: meta.description,
    body: page('How to use SolarOps AU',
      'SolarOps AU manages the job record and evidence from customer to handover. DNSP, STC and state-scheme submissions stay manual through your DNSP portal, STC agent, REC Registry or scheme administrator.',
      sections),
  };
}

/** /stc-trust, generated from STC_TRUST_REFERENCE + STC_RULE_CHANGE_LOG:
 *  zone ratings, deeming schedule, battery factor/tiers and the rule log
 *  — the tables the React page shows and the old 3-bullet prerender hid. */
function stcTrustEntry() {
  const meta = seoForPath('/stc-trust');
  const ref = STC_TRUST_REFERENCE;
  const deeming2026 = ref.deeming[0];
  const solarLines = ref.zoneRatings.map((z) =>
    `Zone ${z.zone}: floor(6.6 × ${z.rating} × ${deeming2026.deemingYears}) = ${Math.floor(6.6 * z.rating * deeming2026.deemingYears)} STCs`);
  const zoneLines = ref.zoneRatings.map((z) =>
    `Zone ${z.zone} rating ${z.rating}, effective ${z.effectiveFrom}${z.effectiveTo ? ` to ${z.effectiveTo}` : ' (unchanged since, no end date seeded)'}`);
  const deemingLines = ref.deeming.map((d) =>
    `${d.installYear} installs: ${d.deemingYears} deeming year${d.deemingYears === 1 ? '' : 's'}, effective ${d.effectiveFrom} to ${d.effectiveTo}`);
  const b = ref.battery;
  const batteryLines = [
    `Seeded battery factor: ${b.stcPerKwh} STCs per usable kWh, effective ${b.effectiveFrom} to ${b.effectiveTo}, tiered first 14 usable kWh × 1.0, 14–28 kWh × 0.6, 28–50 kWh × 0.15, first 50 usable kWh only.`,
    `13.5 kWh usable battery: ${tieredBatteryStcs(13.5, b.stcPerKwh)} STCs; 40 kWh usable battery: ${tieredBatteryStcs(40, b.stcPerKwh)} STCs, rounded down.`,
    b.seedNote,
  ];
  const logLines = STC_RULE_CHANGE_LOG.map((e) => `${e.effectiveFrom} — ${e.item}: ${e.detail}`);
  return {
    route: '/stc-trust',
    title: meta.title,
    description: meta.description,
    body: page('STC maths, shown transparently',
      'Solar STCs use floor(kW x zone rating x deeming years). Zone ratings: 1.622, 1.536, 1.382 and 1.185. A 6.6 kW system in Zone 3 in 2026 is 45 STCs; in Zone 4 it is 39 STCs. Verify postcode-zone exceptions and current CER rules before relying on a count - no software can guarantee CER acceptance.',
      [
        ['Solar worked examples — 6.6 kW installed in 2026 (5 deeming years)', [...solarLines, 'Rounding is always down (floor), never to nearest: 45.606 becomes 45, not 46.', ['Run any capacity and date in the battery STC calculator', '/calculator']]],
        ['Seeded CER zone ratings and deeming schedule', [...zoneLines, ...deemingLines]],
        ['Battery factor in the reference data', batteryLines],
        ['Reference-data log', logLines],
        ['What SolarOps AU does not do', ['SolarOps AU prepares the evidence pack and records the job; it does not auto-submit DNSP, STC or state-scheme applications. Submissions are made manually by the installer or retailer. SolarOps AU does not claim NETCC approval; NETCC obligations remain with the relevant retailer or Approved Seller.', ['Start the founding pilot — $5/job', '/login?mode=signup'], ['Back to SolarOps AU', '/']]],
      ]),
  };
}

/** /pricing (Round 32): generated from the shared pricing module, so
 *  the prerendered copy, the landing page and the React pricing page
 *  all render the same four plans — previously /pricing 404'd and
 *  pricing lived only as a landing-page section plus JSON-LD offers. */
function pricingEntry() {
  const meta = seoForPath('/pricing');
  return {
    route: '/pricing',
    title: meta.title,
    description: meta.description,
    body: page('Pricing',
      'Start at $5 a job. Monthly plans when volume earns it. The founding pilot is pay-per-job: $5 AUD per active job, so a battery crew can prove the evidence pack on real jobs before committing to a subscription. All prices are in Australian dollars (AUD), with GST treatment shown at checkout. Subscription payments are processed by Paddle.',
      [['Plans', PRICING_PLANS.map((p) => [`${p.name}: ${p.price} ${p.unit} — ${p.seats}, ${p.jobs}`, planSignupUrl(p.id)])],
       ['Trial and billing', ['Eligible new workspaces get one 14-day free trial per ABN and owner account.', 'Create your company workspace, add your team and equipment, and confirm billing activation during setup.', 'SolarOps AU does not claim NETCC or Clean Energy Regulator approval; DNSP and STC submissions remain manual.']],
       ['Questions', [`${PRICING_FAQ_QUESTION} ${PRICING_FAQ_ANSWER}`]],
       ['Related', [['Battery STC calculator', '/calculator'], ['How SolarOps AU works', '/manual'], ['Installer guides', '/guides'], ['Back to SolarOps AU', '/']]]]),
  };
}

export const PRERENDER_PAGES = [
  { route: '/', title: 'SolarOps AU — Battery-Job Evidence Packs for Installers',
    description: 'Battery-job compliance evidence pack for Australian solar and battery installers, built and operated from India. DNSP and STC submission remain manual.',
    body: page('The battery-job compliance evidence pack, without chasing photos',
      'SolarOps AU turns an accepted solar or battery quote into an STC-agent-ready evidence pack and customer handover. Start with a 14-day free trial, then $5 AUD per active job. Built and operated from India for Australian installers, pricing in AUD. DNSP and STC submissions remain manual; SolarOps AU does not claim NETCC or Clean Energy Regulator approval.',
      [['What we provide', ['Customers, leads, survey, design and transparent STC calculation', 'Versioned quotes with customer acceptance link', 'Contract and DNSP status tracking', 'Install photos, serials, labelling and commissioning sign-off', 'CER evidence readiness checks and STC Agent Pack ZIP/PDF', 'Handover, GST invoices, payment tracking and Xero sync when connected']],
       ['Try the free battery STC calculator', [['13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027 — 15 STCs at risk after the CER factor steps down from 6.8 to 5.7', '/calculator'], 'Estimate only — verify the current CER factor, usable capacity and eligibility in the REC Registry before quoting']],
       ['What you get in your first job', ['Create your workspace with its real ABN — one 14-day free trial per ABN and owner account', 'Add the job from the accepted quote, with transparent STC calculation', 'Record contract, deposit and DNSP status — submission stays in the DNSP portal', 'Capture CER photos, serials and commissioning sign-off on site, offline if needed', 'Download the STC evidence pack and handover — you submit manually; a passed readiness check is not a CER guarantee']],
       ['Pricing', [['Pay Per Job founding pilot $5 AUD per active job — start here', '/login?mode=signup&plan=PAY_PER_JOB'], ['Solo $99 AUD/month', '/login?mode=signup&plan=SOLO'], ['Team $249 AUD/month', '/login?mode=signup&plan=TEAM'], ['Business $499 AUD/month', '/login?mode=signup&plan=BUSINESS'], ['See full pricing details', '/pricing']]],
       ['Installer guides', [['Battery STC evidence checklist', '/guides/battery-stc-evidence-checklist'], ['CER photo and labelling guide', '/guides/cer-photo-labelling-guide'], ['DNSP tracking guide', '/guides/dnsp-tracking-guide'], ['January 2027 battery rebate step-down', '/guides/jan-2027-battery-rebate-step-down'], ['NSW CER (Consumer Energy Resources): CSIP-AUS', '/guides/nsw-cer-installer-portal-csip-aus'], ['STC claim pre-lodgement checklist: 26 checks', '/guides/stc-claim-pre-lodgement-checklist'], ['STC calculator worked examples: solar and battery, step by step', '/guides/stc-calculator-worked-examples'], ['STC agent handoff deep-dive: from evidence pack to REC Registry claim', '/guides/stc-agent-handoff-deep-dive'], ['Victoria solar and battery rebate stacking', '/guides/victoria-solar-battery-rebate-stacking']]],
       ['Battery STC calculator', [['Estimate battery STCs by usable kWh and install date, and see how many are at risk after the next step-down', '/calculator']]]]) },
  manualEntry(),
  stcTrustEntry(),
  { route: '/calculator', title: 'Battery STC Calculator — SolarOps AU',
    description: 'Estimate battery STCs by usable kWh and install date, and see how many are at risk after the next CER factor step-down. Estimate only — verify CER rules.',
    body: page('How many battery STCs — and how many are at risk after the next step-down?',
      'Enter the battery usable capacity and the install date (the date the battery is certified for compliance). The calculator uses the CER battery factor schedule in our reference data: 6.8 STCs per usable kWh from May to December 2026, 5.7 from January to June 2027, 5.2 from July to December 2027 — tiered 14 kWh at 100%, 14–28 kWh at 60%, 28–50 kWh at 15%, first 50 usable kWh only. Estimate only — verify the current CER factor, usable capacity and eligibility in the REC Registry before quoting or submitting.',
      [['Worked examples — December 2026 vs January 2027', ['13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027 — 15 STCs at risk', '20 kWh usable battery: 119 STCs in December 2026, 100 STCs in January 2027 — 19 STCs at risk', '40 kWh usable battery: 164 STCs in December 2026, 137 STCs in January 2027 — 27 STCs at risk', '50 kWh usable battery: 174 STCs in December 2026, 146 STCs in January 2027 — 28 STCs at risk. Larger batteries lose more STCs in absolute terms when the factor steps down, because the same 1.1 factor drop applies to every usable kWh', 'The taper does not change in January 2027; only the factor changes from 6.8 to 5.7']],
       ['Questions', ['What sets the battery STC factor — the quote date or the install date? The factor is set by the installation date (the date the battery is certified for compliance) under the CER schedule, not the date the quote was written.', 'Is the dollar figure what the customer will be paid? No. The dollar figure is the STC count multiplied by the $40 clearing-house cap (excluding GST) — the maximum the CER clearing house pays, not a market price and not a guarantee.']],
       ['Related', [['January 2027 battery rebate step-down guide', '/guides/jan-2027-battery-rebate-step-down'], ['STC claim pre-lodgement checklist: 26 checks', '/guides/stc-claim-pre-lodgement-checklist'], ['STC Maths, worked examples', '/stc-trust']]]]) },
  pricingEntry(),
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
  ...GUIDES.map((g) => guideEntry(g)),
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
      if (p.route === '/pricing') {
        // FAQPage must match the visible FAQ on the pricing page (same
        // shared answer string as the landing FAQ and PricingPage).
        ld['@graph'].push({ '@type': 'FAQPage', '@id': `${canonical}#faq`, mainEntity: [
          { '@type': 'Question', name: PRICING_FAQ_QUESTION,
            acceptedAnswer: { '@type': 'Answer', text: PRICING_FAQ_ANSWER } },
        ] });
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

// Branded 404 (Round 29): Vercel serves a root 404.html with a 404 status
// for unmatched paths, no configuration needed — previously visitors
// following a broken link (including any unknown /guides/:slug) saw
// Vercel's bare plain-text "The page could not be found" page with no
// branding and no way home, even though the status was already a real
// 404. The Express server (server.ts) serves this same file for unknown
// paths. It is deliberately NOT a prerender route and NOT in the sitemap:
// a 404 page must not be indexed and must not canonicalize to home, so
// it carries no canonical link, no hreflang alternates and no og:url,
// robots noindex,nofollow, and JSON-LD keeps only the site-wide
// Organization + WebSite nodes (the home page's WebPage /
// SoftwareApplication / FAQPage would misdescribe a missing page).
export const NOT_FOUND = {
  title: 'Page not found — SolarOps AU',
  description:
    'The page you are looking for does not exist or may have moved. SolarOps AU builds battery-job compliance evidence packs for Australian installers.',
  body: page(
    'Page not found',
    'The page you are looking for does not exist or may have moved. Check the link, or try one of these pages instead.',
    [
      [
        'Popular pages',
        [
          ['Home', '/'],
          ['Battery STC calculator', '/calculator'],
          ['Installer guides', '/guides'],
          ['How SolarOps AU works', '/manual'],
          ['STC maths, worked examples', '/stc-trust'],
          ['Sign in', '/login'],
        ],
      ],
    ],
  ),
};

/** Pure render of the 404 page from a shell HTML string (exported for tests). */
export function renderNotFound(shellHtml) {
  const ld404 = shellHtml.replace(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/,
    (m, json) => {
      try {
        const ld = JSON.parse(json);
        ld['@graph'] = ld['@graph'].filter(
          (n) => n['@type'] === 'Organization' || n['@type'] === 'WebSite',
        );
        return `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
      } catch {
        return m;
      }
    },
  );
  return ld404
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(NOT_FOUND.title)}</title>`)
    .replace(
      /<meta name="description" content="[^"]*" \/>/,
      `<meta name="description" content="${esc(NOT_FOUND.description)}" />`,
    )
    .replace(/<meta name="robots" content="[^"]*" \/>/, '<meta name="robots" content="noindex, nofollow" />')
    .replace(/<link rel="canonical" href="[^"]*" \/>\n?/, '')
    .replace(/<link rel="alternate" hreflang="en-AU" href="[^"]*" \/>\n?/, '')
    .replace(/<link rel="alternate" hreflang="x-default" href="[^"]*" \/>\n?/, '')
    .replace(
      /<meta property="og:title" content="[^"]*" \/>/,
      `<meta property="og:title" content="${esc(NOT_FOUND.title)}" />`,
    )
    .replace(
      /<meta property="og:description" content="[^"]*" \/>/,
      `<meta property="og:description" content="${esc(NOT_FOUND.description)}" />`,
    )
    .replace(/<meta property="og:url" content="[^"]*" \/>\n?/, '')
    .replace(
      /<meta name="twitter:title" content="[^"]*" \/>/,
      `<meta name="twitter:title" content="${esc(NOT_FOUND.title)}" />`,
    )
    .replace(
      /<meta name="twitter:description" content="[^"]*" \/>/,
      `<meta name="twitter:description" content="${esc(NOT_FOUND.description)}" />`,
    )
    .replace(
      /<div id="root"[^>]*>[\s\S]*?<\/div>/,
      `<div id="root" data-prerendered="/404">${NOT_FOUND.body}</div>`,
    );
}

fs.writeFileSync(path.join(dist, '404.html'), renderNotFound(shell));
console.log('prerendered /404 -> 404.html');

// Sitemap (Round 31): generated from the same PRERENDER_PAGES list the
// HTML comes from, so a public page can no longer exist without a
// sitemap entry (or vice versa). lastmod/changefreq/priority come from
// SITEMAP_META in seo.ts for non-guide pages and from
// GUIDE_DATE_MODIFIED (monthly, 0.7) for guides — the same single
// constants the JSON-LD and article meta already use. Vite copies the
// committed public/sitemap.xml into dist first; this overwrites it with
// the generated one, so the served file is always the generated one.
// The committed public/sitemap.xml is the repo copy of this output
// (copy dist/sitemap.xml over it when a lastmod changes); a test pins
// the two byte-identical so a forgotten copy fails the suite.
export function buildSitemapXml() {
  const urls = PRERENDER_PAGES.map((p) => {
    const isGuide = p.route.startsWith('/guides/');
    const meta = isGuide
      ? { lastmod: GUIDE_DATE_MODIFIED, changefreq: 'monthly', priority: '0.7' }
      : SITEMAP_META[p.route];
    if (!meta) throw new Error(`prerender: no SITEMAP_META for public route ${p.route}`);
    const loc = `${SITE}${p.route}`;
    return [
      '  <url>',
      `    <loc>${loc}</loc>`,
      `    <xhtml:link rel="alternate" hreflang="en-AU" href="${loc}"/>`,
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${loc}"/>`,
      `    <lastmod>${meta.lastmod}</lastmod>`,
      `    <changefreq>${meta.changefreq}</changefreq>`,
      `    <priority>${meta.priority}</priority>`,
      '  </url>',
    ].join('\n');
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls.join('\n')}\n</urlset>\n`;
}

fs.writeFileSync(path.join(dist, 'sitemap.xml'), buildSitemapXml());
console.log('prerendered sitemap -> sitemap.xml');

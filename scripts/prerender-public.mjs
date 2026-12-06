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

const NAV = `<nav aria-label="SolarOps AU"><a href="/">Home</a> · <a href="/guides">Installer guides</a> · <a href="/manual">Manual</a> · <a href="/stc-trust">STC Maths</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/login">Sign in</a></nav>`;
const FOOT = `<footer><p>SolarOps AU · Built and operated from India for Australian solar and battery installers · Pricing in AUD · Support from India · DNSP and STC submissions remain manual.</p></footer>`;
const page = (h1, intro, sections) =>
  `<main>${NAV}<h1>${esc(h1)}</h1><p>${esc(intro)}</p>` +
  sections.map(([h, pts]) => `<section><h2>${esc(h)}</h2><ul>${pts.map((p) => Array.isArray(p) ? `<li><a href="${esc(p[1])}">${esc(p[0])}</a></li>` : `<li>${esc(p)}</li>`).join('')}</ul></section>`).join('') +
  `${FOOT}</main>`;

export const PRERENDER_PAGES = [
  { route: '/', title: 'SolarOps AU — Battery-Job Compliance Evidence Packs for Australian Installers',
    description: 'Battery-job compliance evidence pack for Australian solar and battery installers, built and operated from India. DNSP and STC submission remain manual.',
    body: page('The battery-job compliance evidence pack, without chasing photos',
      'SolarOps AU turns an accepted solar or battery quote into an STC-agent-ready evidence pack and customer handover. Built and operated from India for Australian installers, pricing in AUD. DNSP and STC submissions remain manual; SolarOps AU does not claim NETCC or Clean Energy Regulator approval.',
      [['What we provide', ['Customers, leads, survey, design and transparent STC calculation', 'Versioned quotes with customer acceptance link', 'Contract and DNSP status tracking', 'Install photos, serials, labelling and commissioning sign-off', 'CER evidence readiness checks and STC Agent Pack ZIP/PDF', 'Handover, GST invoices, payment tracking and Xero sync when connected']],
       ['Pricing', ['Pay Per Job founding pilot $19 AUD per active job', 'Solo $129 AUD/month', 'Team $299 AUD/month', 'Business $599 AUD/month']],
       ['Installer guides', [['Battery STC evidence checklist', '/guides/battery-stc-evidence-checklist'], ['CER photo and labelling guide', '/guides/cer-photo-labelling-guide'], ['DNSP tracking guide', '/guides/dnsp-tracking-guide']]]]) },
  { route: '/manual', title: 'How SolarOps AU Works — Step-by-Step Manual',
    description: 'Step-by-step manual for SolarOps AU: customers, survey, quotes, DNSP tracking, install evidence, STC pack, handover and invoices for Australian installers.',
    body: page('How to use SolarOps AU',
      'SolarOps AU manages the job record and evidence from customer to handover. DNSP, STC and state-scheme submissions stay manual through your DNSP portal, STC agent, REC Registry or scheme administrator.',
      [['Workflow', ['Sign up, register your company with its real ABN, one 14-day trial per ABN and owner', 'Add customers or import by CSV with preview', 'Survey, design, quote and customer acceptance', 'Contract, deposit and DNSP tracking', 'Schedule, install photos, serials and sign-off', 'STC pack download, manual submission, claim tracking', 'Handover, invoices, payments and Xero sync when connected']]]) },
  { route: '/stc-trust', title: 'STC Maths, Worked Examples — SolarOps AU',
    description: 'Transparent solar and battery STC worked examples with CER zone ratings, deeming years and battery factors. Verify current rules before relying on a count.',
    body: page('STC maths, shown transparently',
      'Solar STCs use floor(kW × zone rating × deeming years). Zone ratings: 1.622, 1.536, 1.382 and 1.185. A 6.6 kW system in Zone 3 in 2026 is 45 STCs; in Zone 4 it is 39 STCs. Verify postcode-zone exceptions and current CER rules before relying on a count — no software can guarantee CER acceptance.',
      [['Battery STCs', ['Battery factors step down over time with capacity tapers; check the factor for the installation date', 'Evidence photos, serials, labelling and documents must be complete before creating STCs']]]) },
  { route: '/privacy', title: 'Privacy Policy — SolarOps AU',
    description: 'How SolarOps AU, built and operated from India for Australian solar and battery installers, collects, uses, stores and exports workspace and job data.',
    body: page('Privacy Policy',
      'SolarOps AU is built and operated from India for Australian solar and battery installers. Workspace data is used to run your job records, evidence packs, invoices and support. You can export your workspace data from Settings. Contact sales@ausolarops.website for privacy questions.',
      [['Your data', ['Job, customer, photo and document records belong to your workspace', 'Support access from India is disclosed; service providers process data to run the product', 'Export and account-closure requests are handled through Settings and support']]]) },
  { route: '/terms', title: 'Terms of Service — SolarOps AU',
    description: 'Terms for SolarOps AU, operated from India for Australian installers. Pricing in AUD; DNSP and STC submissions remain manual.',
    body: page('Terms of Service',
      'SolarOps AU is operated from India for Australian solar and battery installers, with pricing in AUD. DNSP, STC and state-scheme submissions remain manual and the installer or retailer remains responsible for eligibility, documents and deadlines. SolarOps AU does not claim NETCC or Clean Energy Regulator approval.',
      [['Plans', ['Pay Per Job $19 AUD per active job', 'Solo $129, Team $299 and Business $599 AUD per month', 'Subscriptions are billed through Paddle']]]) },
  { route: '/guides', title: 'Solar and Battery Installer Guides — SolarOps AU',
    description: 'Practical checklists for Australian solar and battery installers: battery STC evidence, CER photo labelling and DNSP tracking. Submissions stay manual.',
    body: page('Solar and battery installer guides',
      'Practical checklists for Australian solar and battery installers. DNSP and STC submissions stay manual and no guide guarantees CER or DNSP approval.',
      [['Guides', [['Battery STC Evidence Checklist for Australian Installers', '/guides/battery-stc-evidence-checklist'], ['CER Photo and Labelling Guide', '/guides/cer-photo-labelling-guide'], ['DNSP Tracking Guide', '/guides/dnsp-tracking-guide']]]]) },
  { route: '/guides/battery-stc-evidence-checklist', title: 'Battery STC Evidence Checklist for Australian Installers — SolarOps AU',
    description: 'A practical checklist for assembling battery STC evidence: photos, serials, documents and sign-off, with manual submission notes.',
    body: page('Battery STC Evidence Checklist for Australian Installers',
      'Use this checklist before you hand a battery job to your STC agent or submit in the REC Registry. SolarOps AU does not auto-submit to CER and cannot guarantee acceptance.',
      [['On site', ['Installer setup, mid-install and commissioning photos with original timestamp and geolocation metadata', 'Completion, serial-label and battery labelling photos', 'Panel, inverter and battery serials entered exactly as labelled']],
       ['Documents and sign-off', ['Designer/installer and retailer statements, electrical safety certificate, assignment form or owner rights', 'Commissioning and installer sign-off', 'Download the STC Agent Pack, submit manually, record the real REC Registry reference, keep documents 5 years']]]) },
  { route: '/guides/cer-photo-labelling-guide', title: 'CER Photo and Labelling Guide — SolarOps AU',
    description: 'Which install photos to capture for solar and battery evidence packs, and how to avoid unreadable labels and missing metadata.',
    body: page('CER Photo and Labelling Guide: What to Capture On Site',
      'Photo evidence fails jobs when categories are missing, labels are unreadable, or original metadata is stripped. Verify current CER photo requirements before relying on this guide.',
      [['Capture the full set', ['Installer setup, mid-install and commissioning photos', 'Completion photo and serial-label photos matching entered serials', 'Battery labelling at meter box, switchboard cover and battery front and sides where required']],
       ['Keep photos usable', ['Upload original files, not screenshots that strip metadata', 'Retake any photo where serials or label text cannot be read']]]) },
  { route: '/guides/dnsp-tracking-guide', title: 'DNSP Tracking Guide — SolarOps AU',
    description: 'How to track DNSP applications, export limits, portal references and approval status for Australian solar and battery jobs.',
    body: page('DNSP Tracking Guide: From Accepted Quote to Approval',
      'DNSP submission happens in the network portal. SolarOps AU tracks status, export limit and reference on the job.',
      [['Before you apply', ['Accepted quote, contract snapshot and deposit paid or waived recorded', 'Confirm the DNSP for the site and verify exceptions', 'Check requested export against the network standard limit']],
       ['Apply and track', ['Submit manually in the DNSP portal and record the reference', 'Track Submitted, Waiting Info, Approved or Rejected', 'Do not schedule until Approved or recorded Not Required with a reason']]]) },
];

function render(p) {
  const canonical = `${SITE}${p.route === '/' ? '/' : p.route}`;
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
          description: p.description, inLanguage: 'en-AU', dateModified: '2026-12-06',
          author: { '@id': `${SITE}/#organization` }, publisher: { '@id': `${SITE}/#organization` },
          mainEntityOfPage: { '@id': `${canonical}#webpage` } });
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

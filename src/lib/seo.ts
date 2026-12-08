import { GUIDE_DATE_MODIFIED } from '../shared/guides.ts';

export const SITE_URL = 'https://www.ausolarops.website';

/**
 * Sitemap lastmod/changefreq/priority for the non-guide public pages
 * (Round 31). Guides use GUIDE_DATE_MODIFIED / monthly / 0.7 instead.
 * This is the single place a page's sitemap lastmod is written: the
 * prerender script generates sitemap.xml from this record, and a test
 * pins the committed public/sitemap.xml to the generated output, so a
 * hand-edited sitemap can no longer drift silently — which is how
 * /manual kept a 2026-12-06 lastmod after Round 27 rewrote the manual
 * (manualSections.ts + ManualPage.tsx) on 2026-12-08. lastmod tracks
 * content changes, not chrome: /privacy and /terms stay 2026-12-06
 * because Round 18 only added a skip link to LegalPage, no legal text
 * changed. Bump the date here in the same round that changes the page.
 */
export const SITEMAP_META: Record<string, { lastmod: string; changefreq: string; priority: string }> = {
  '/': { lastmod: '2026-12-08', changefreq: 'weekly', priority: '1.0' },
  '/manual': { lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.8' },
  '/calculator': { lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.9' },
  // Round 32: dedicated /pricing page (new 2026-12-08); same monthly
  // cadence and priority as the other secondary public pages.
  '/pricing': { lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.8' },
  '/stc-trust': { lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.8' },
  '/privacy': { lastmod: '2026-12-06', changefreq: 'yearly', priority: '0.3' },
  '/terms': { lastmod: '2026-12-06', changefreq: 'yearly', priority: '0.3' },
  '/guides': { lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.8' },
};

export interface SeoMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  /** Guides are articles; every other public page is the website front page. */
  ogType: 'website' | 'article';
  /** Article modified date (YYYY-MM-DD), guides only — matches the sitemap lastmod. */
  dateModified?: string;
}

const PUBLIC_PAGES: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'SolarOps AU — Battery-Job Evidence Packs for Installers',
    description:
      'Battery-job compliance evidence pack for Australian solar and battery installers, built and operated from India. DNSP and STC submission remain manual.',
  },
  '/manual': {
    title: 'How SolarOps AU Works — Step-by-Step Manual',
    description:
      'Step-by-step manual for SolarOps AU: customers, survey, quotes, DNSP tracking, install evidence, STC pack, handover and invoices for Australian installers.',
  },
  '/stc-trust': {
    title: 'STC Maths, Worked Examples — SolarOps AU',
    description:
      'Transparent solar and battery STC worked examples with CER zone ratings, deeming years and battery factors. Verify current rules before relying on a count.',
  },
  '/calculator': {
    title: 'Battery STC Calculator — SolarOps AU',
    description:
      'Estimate battery STCs by usable kWh and install date, and see how many are at risk after the next CER factor step-down. Estimate only — verify CER rules.',
  },
  // Round 32: dedicated pricing page — previously /pricing 404'd and
  // pricing lived only as a landing-page section plus JSON-LD offers.
  '/pricing': {
    title: 'Pricing — SolarOps AU',
    description:
      'SolarOps AU pricing in AUD: Pay Per Job $5 per active job, or Solo $99, Team $249 and Business $499 per month. One 14-day free trial per ABN.',
  },
  '/guides': {
    title: 'Solar and Battery Installer Guides — SolarOps AU',
    description: 'Practical checklists for Australian solar and battery installers: STC evidence, photo labelling, DNSP and Victoria rebate stacking. Submissions stay manual.',
  },
  '/guides/battery-stc-evidence-checklist': {
    title: 'Battery STC Evidence Checklist — SolarOps AU',
    description: 'A practical checklist for assembling battery STC evidence: photos, serials, documents and sign-off, with manual submission notes.',
  },
  '/guides/cer-photo-labelling-guide': {
    title: 'CER Photo and Labelling Guide — SolarOps AU',
    description: 'Which install photos to capture for solar and battery evidence packs, and how to avoid unreadable labels and missing metadata.',
  },
  '/guides/dnsp-tracking-guide': {
    title: 'DNSP Tracking Guide — SolarOps AU',
    description: 'How to track DNSP applications, export limits, portal references and approval status for Australian solar and battery jobs.',
  },
  '/guides/jan-2027-battery-rebate-step-down': {
    title: 'January 2027 Battery Rebate Step-Down — SolarOps AU',
    description:
      'Battery STC factor steps down 6.8 to 5.7 on 1 January 2027: worked examples, certification-date rule, quote wording and what to do before 31 December 2026.',
  },
  '/guides/nsw-cer-installer-portal-csip-aus': {
    title: 'NSW CER (Consumer Energy Resources): CSIP-AUS — SolarOps AU',
    description:
      'NSW DNSP connection steps per network and the verified CSIP-AUS backstop. CER = NSW Government Consumer Energy Resources, not the Clean Energy Regulator.',
  },
  '/guides/stc-claim-pre-lodgement-checklist': {
    title: 'STC Claim Pre-Lodgement Checklist: 26 Checks — SolarOps AU',
    description:
      '26 checks SolarOps AU runs before an STC claim is lodged: design, accreditation, NMI, DNSP, photos, serials, documents and human sign-off. No CER guarantee.',
  },
  '/guides/stc-calculator-worked-examples': {
    title: 'STC Calculator Worked Examples — SolarOps AU',
    description:
      'Worked solar and battery STC examples: zone ratings, deeming years, battery factors and tapers, rounded down. Estimate only — verify in the REC Registry.',
  },
  '/guides/stc-agent-handoff-deep-dive': {
    title: 'STC Agent Handoff Deep-Dive — SolarOps AU',
    description:
      'How an STC agent handoff works: the assignment form, the 12-month REC Registry deadline, what goes in the pack, and what SolarOps AU does not do.',
  },
  '/guides/victoria-solar-battery-rebate-stacking': {
    title: 'Victoria Solar and Battery Rebate Stacking — SolarOps AU',
    description:
      'Victoria solar and battery incentives in 2026: Solar Homes $1,400 panel rebate and loan, federal solar STCs and battery STCs — and what does not stack.',
  },
  '/privacy': {
    title: 'Privacy Policy — SolarOps AU',
    description:
      'How SolarOps AU, built and operated from India for Australian solar and battery installers, collects, uses, stores and exports workspace and job data.',
  },
  '/terms': {
    title: 'Terms of Service — SolarOps AU',
    description:
      'Terms for SolarOps AU, operated from India for Australian installers. Pricing in AUD; DNSP and STC submissions remain manual.',
  },
};

export function seoForPath(pathname: string): SeoMeta {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const page = PUBLIC_PAGES[path];
  if (page) {
    // Guide dates come from the single GUIDE_DATE_MODIFIED constant in
    // guides.ts (Round 27) — the same date the prerender script and the
    // sitemap lastmod use, so the three cannot drift apart.
    const isGuide = path.startsWith('/guides/');
    return {
      ...page,
      canonical: `${SITE_URL}${path === '/' ? '/' : path}`,
      robots: 'index, follow, max-image-preview:large, max-snippet:-1',
      ogType: isGuide ? 'article' : 'website',
      ...(isGuide ? { dateModified: GUIDE_DATE_MODIFIED } : {}),
    };
  }
  // Login, admin, workspace, acceptance and customer-portal routes are private.
  return {
    title: 'SolarOps AU — Solar & Battery Operations',
    description: PUBLIC_PAGES['/'].description,
    canonical: `${SITE_URL}/`,
    robots: 'noindex, nofollow',
    ogType: 'website',
  };
}

/**
 * Pure helper: adjust the shell's JSON-LD for the current route so a
 * client-side navigation does not leave the home page's FAQPage (or its
 * WebPage URL) on a sub-route. Only '/' keeps the home FAQ; every other
 * route drops FAQPage at runtime (the prerendered static HTML remains the
 * crawler source of truth for the calculator's own FAQ). Returns the JSON
 * string, or the input unchanged when it is not parseable.
 */
export function adjustLdJsonForPath(rawJson: string, pathname: string, meta: SeoMeta): string {
  let ld: any;
  try {
    ld = JSON.parse(rawJson);
  } catch {
    return rawJson;
  }
  if (!ld || !Array.isArray(ld['@graph'])) return rawJson;
  if (pathname !== '/') {
    ld['@graph'] = ld['@graph'].filter((n: any) => n['@type'] !== 'FAQPage');
  }
  const wp = ld['@graph'].find((n: any) => n['@type'] === 'WebPage');
  if (wp) {
    wp['@id'] = `${meta.canonical}#webpage`;
    wp.url = meta.canonical;
    wp.name = meta.title;
    wp.description = meta.description;
  }
  return JSON.stringify(ld);
}

function setMeta(selector: string, attr: string, value: string): void {  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    const [, key, name] = selector.match(/\[(\w+)="([^"]+)"\]/) ?? [];
    if (key && name) el.setAttribute(key, name);
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

export function applySeo(pathname: string): void {
  const meta = seoForPath(pathname);
  document.title = meta.title;
  setMeta('meta[name="description"]', 'content', meta.description);
  setMeta('meta[name="robots"]', 'content', meta.robots);
  setMeta('meta[property="og:type"]', 'content', meta.ogType);
  setMeta('meta[property="og:title"]', 'content', meta.title);
  setMeta('meta[property="og:description"]', 'content', meta.description);
  setMeta('meta[property="og:url"]', 'content', meta.canonical);
  // article:modified_time only exists on guide routes; remove any stale
  // copy left by a client-side navigation away from a guide.
  const articleMeta = document.head.querySelector<HTMLMetaElement>('meta[property="article:modified_time"]');
  if (meta.dateModified) {
    setMeta('meta[property="article:modified_time"]', 'content', meta.dateModified);
  } else if (articleMeta) {
    articleMeta.remove();
  }
  setMeta('meta[name="twitter:title"]', 'content', meta.title);
  setMeta('meta[name="twitter:description"]', 'content', meta.description);
  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = meta.canonical;
  document.head.querySelectorAll<HTMLLinkElement>('link[rel="alternate"][hreflang]').forEach((el) => {
    el.href = meta.canonical;
  });
  // Keep structured data honest on client-side navigation: the shell ships
  // the home page's FAQPage/WebPage, which must not linger on sub-routes.
  const ldScript = document.head.querySelector<HTMLScriptElement>('script[type="application/ld+json"]');
  if (ldScript) {
    ldScript.textContent = adjustLdJsonForPath(ldScript.textContent ?? '', pathname, meta);
  }
}

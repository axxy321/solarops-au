export const SITE_URL = 'https://www.ausolarops.website';

export interface SeoMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
}

const PUBLIC_PAGES: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'SolarOps AU — Battery-Job Compliance Evidence Packs for Australian Installers',
    description:
      'Battery-job compliance evidence pack for Australian solar and battery installers, built and operated from India. Track quoting, DNSP status, install evidence, STC readiness, handovers and invoicing in one job record. DNSP and STC submission remain manual.',
  },
  '/manual': {
    title: 'How SolarOps AU Works — Step-by-Step Manual',
    description:
      'Step-by-step manual for SolarOps AU: customers, survey, design, quotes, contract and DNSP tracking, install evidence, STC pack, handover, invoices and service for Australian solar and battery installers.',
  },
  '/stc-trust': {
    title: 'STC Maths, Worked Examples — SolarOps AU',
    description:
      'Transparent solar and battery STC worked examples: CER zone ratings, deeming years and battery factors shown with the formula. Verify postcode zone exceptions and current rules before relying on a count.',
  },
  '/guides': {
    title: 'Solar and Battery Installer Guides — SolarOps AU',
    description: 'Practical checklists for Australian solar and battery installers: battery STC evidence, CER photo labelling and DNSP tracking. Submissions stay manual.',
  },
  '/guides/battery-stc-evidence-checklist': {
    title: 'Battery STC Evidence Checklist for Australian Installers — SolarOps AU',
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
  '/privacy': {
    title: 'Privacy Policy — SolarOps AU',
    description:
      'How SolarOps AU, built and operated from India for Australian solar and battery installers, collects, uses, stores and exports workspace and job data.',
  },
  '/terms': {
    title: 'Terms of Service — SolarOps AU',
    description:
      'Terms for SolarOps AU, operated from India for Australian solar and battery installers. Pricing in AUD; DNSP and STC submissions remain manual and the installer or retailer remains responsible.',
  },
};

export function seoForPath(pathname: string): SeoMeta {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const page = PUBLIC_PAGES[path];
  if (page) {
    return {
      ...page,
      canonical: `${SITE_URL}${path === '/' ? '/' : path}`,
      robots: 'index, follow, max-image-preview:large, max-snippet:-1',
    };
  }
  // Login, admin, workspace, acceptance and customer-portal routes are private.
  return {
    title: 'SolarOps AU — Solar & Battery Operations',
    description: PUBLIC_PAGES['/'].description,
    canonical: `${SITE_URL}/`,
    robots: 'noindex, nofollow',
  };
}

function setMeta(selector: string, attr: string, value: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(selector);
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
  setMeta('meta[property="og:title"]', 'content', meta.title);
  setMeta('meta[property="og:description"]', 'content', meta.description);
  setMeta('meta[property="og:url"]', 'content', meta.canonical);
  setMeta('meta[name="twitter:title"]', 'content', meta.title);
  setMeta('meta[name="twitter:description"]', 'content', meta.description);
  let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = meta.canonical;
}

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { PRICING_FAQ_ANSWER, PRICING_FAQ_QUESTION, PRICING_PLANS, planSignupUrl } from '../src/shared/pricing.ts';
import { SITEMAP_META, seoForPath } from '../src/lib/seo.ts';
import { isKnownSpaRoute } from '../src/shared/spaRoutes.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const SITE = 'https://www.ausolarops.website';
const STALE_PRICES = ['$19', '$129', '$299', '$599'];

// Round 32 — product/SEO: dedicated /pricing page. Before this round
// /pricing returned the branded 404: pricing existed only as a section
// of the long landing page plus JSON-LD offers, so there was no
// indexable, linkable pricing page for the highest-intent SaaS query.
// The fix adds PricingPage (rendered from the new shared pricing
// module, which LandingPage now imports too), the route in all three
// App trees, the seo.ts + sitemap + prerender + llms.txt wiring, and
// the Vercel rewrite. No price change: the four plans are the live
// $5/job + $99/$249/$499 AUD. This test deliberately does NOT import
// scripts/prerender-public.mjs (Round 30: importing it in parallel
// with ~20 other importers can poison dist/); the prerendered output
// is checked in dist/ (build first, same as the Round 29 dist tests).
describe('Round 32 — shared pricing module is the single public source', () => {
  it('carries exactly the four live plans, unchanged', () => {
    expect(PRICING_PLANS.map((p) => [p.id, p.price, p.unit, p.seats, p.jobs])).toEqual([
      ['PAY_PER_JOB', '$5', 'AUD / job', 'Unlimited seats', 'Billed per active job'],
      ['SOLO', '$99', 'AUD / month', 'Up to 2 seats', '25 jobs per month'],
      ['TEAM', '$249', 'AUD / month', 'Up to 8 seats', '100 jobs per month'],
      ['BUSINESS', '$499', 'AUD / month', 'Up to 20 seats', 'Unlimited jobs'],
    ]);
    expect(PRICING_PLANS.filter((p) => p.featured)).toHaveLength(1);
    expect(PRICING_PLANS.find((p) => p.featured)?.id).toBe('PAY_PER_JOB');
    expect(planSignupUrl('SOLO')).toBe('/login?mode=signup&plan=SOLO');
    expect(planSignupUrl('PAY_PER_JOB')).toBe('/login?mode=signup&plan=PAY_PER_JOB');
  });

  it('has no stale prices and no personal name', () => {
    for (const f of ['src/shared/pricing.ts', 'src/pages/PricingPage.tsx']) {
      const src = read(f);
      for (const stale of STALE_PRICES) expect(src, `${f} ${stale}`).not.toContain(stale);
      expect(src, f).not.toContain('Ankur');
    }
    expect(PRICING_FAQ_ANSWER).toContain('$5 AUD per active job');
    expect(PRICING_FAQ_ANSWER).toContain('Solo $99 AUD');
    expect(PRICING_FAQ_ANSWER).toContain('Team $249 AUD');
    expect(PRICING_FAQ_ANSWER).toContain('Business $499 AUD');
  });

  it('LandingPage renders from the shared module and links to /pricing', () => {
    const landing = read('src/pages/LandingPage.tsx');
    expect(landing).toContain("import { PRICING_PLANS } from '../shared/pricing.ts';");
    expect(landing).not.toContain('const PRICING_PLANS = [');
    // The home nav keeps its same-page #pricing anchor; the section now
    // also links out to the full pricing page.
    expect(landing).toContain('href="#pricing"');
    expect(landing).toContain('to="/pricing"');
    expect(landing).toContain('See full pricing details');
  });

  it('shell JSON-LD offers match the shared plans (no second price copy)', () => {
    const html = read('index.html');
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(m, 'no JSON-LD in index.html').toBeTruthy();
    const ld = JSON.parse(m![1]);
    const app = ld['@graph'].find((n: any) => n['@type'] === 'SoftwareApplication');
    expect(app, 'no SoftwareApplication in JSON-LD').toBeDefined();
    expect(app.offers).toHaveLength(PRICING_PLANS.length);
    PRICING_PLANS.forEach((plan, i) => {
      expect(app.offers[i].price).toBe(plan.price.replace('$', ''));
      expect(app.offers[i].priceCurrency).toBe('AUD');
    });
  });
});

describe('Round 32 — /pricing is a real public route everywhere', () => {
  it('is a known SPA route', () => {
    expect(isKnownSpaRoute('/pricing')).toBe(true);
    expect(isKnownSpaRoute('/pricing/')).toBe(true);
  });

  it('has a Route in all three App trees (signed-out, onboarding, signed-in)', () => {
    const app = read('src/App.tsx');
    expect(app).toContain("lazyPage(() => import('./pages/PricingPage.tsx'), 'PricingPage')");
    const routes = app.match(/<Route path="\/pricing" element={<PricingPage \/>} \/>/g) ?? [];
    expect(routes.length).toBe(3);
  });

  it('has a Vercel rewrite to the prerendered file', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const rw = vercel.rewrites.find((r: any) => r.source === '/pricing');
    expect(rw).toBeDefined();
    expect(rw.destination).toBe('/pricing/index.html');
  });

  it('has a dedicated seo.ts entry, sitemap meta and llms.txt link', () => {
    const meta = seoForPath('/pricing');
    expect(meta.title).toBe('Pricing — SolarOps AU');
    expect(meta.title).not.toBe('SolarOps AU — Solar & Battery Operations');
    expect(meta.canonical).toBe(`${SITE}/pricing`);
    expect(meta.robots).toContain('index');
    expect(meta.description.length).toBeGreaterThan(0);
    expect(meta.description.length).toBeLessThanOrEqual(160);
    expect(meta.description).toContain('$5');
    expect(SITEMAP_META['/pricing']).toEqual({ lastmod: '2026-12-08', changefreq: 'monthly', priority: '0.8' });

    const sitemap = read('public/sitemap.xml');
    expect(sitemap).toContain(`<loc>${SITE}/pricing</loc>`);
    const lastmod = sitemap.match(
      new RegExp(`<loc>${SITE.replace(/\./g, '\\.')}/pricing</loc>[\\s\\S]*?<lastmod>([^<]+)</lastmod>`),
    )?.[1];
    expect(lastmod).toBe('2026-12-08');
    expect(sitemap).toContain(`<xhtml:link rel="alternate" hreflang="en-AU" href="${SITE}/pricing"/>`);
    expect(sitemap).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${SITE}/pricing"/>`);

    expect(read('public/llms.txt')).toContain(`[Pricing](${SITE}/pricing)`);
  });

  it('the prerender script builds it from the shared module', () => {
    const script = read('scripts/prerender-public.mjs');
    expect(script).toContain("from '../src/shared/pricing.ts'");
    expect(script).toContain('function pricingEntry()');
    expect(script).toContain('pricingEntry(),');
    expect(script).toContain("if (p.route === '/pricing')");
    expect(script).toContain('PRICING_FAQ_QUESTION');
    expect(script).toContain('PRICING_FAQ_ANSWER');
  });

  it('other public pages link Pricing to /pricing, not the home anchor', () => {
    const trust = read('src/pages/StcTrustPage.tsx');
    expect(trust).toContain('to="/pricing"');
    expect(trust).not.toContain('/#pricing');
  });
});

describe('Round 32 — PricingPage renders the shared plans', () => {
  it('imports the shared plans, has skip link + main landmark, FAQ and related links', () => {
    const page = read('src/pages/PricingPage.tsx');
    expect(page).toContain("from '../shared/pricing.ts'");
    expect(page).toContain('PRICING_PLANS.map');
    expect(page).toContain('planSignupUrl(plan.id)');
    expect(page).toContain('<SkipLink />');
    expect(page).toContain('id="main-content"');
    expect(page).toContain('PRICING_FAQ_QUESTION');
    expect(page).toContain('PRICING_FAQ_ANSWER');
    for (const href of ['"/calculator"', '"/manual"', '"/guides"', '"/"']) {
      expect(page, href).toContain(`to=${href}`);
    }
  });

  it('prerendered dist/pricing/index.html carries the plans, trial, FAQ and FAQ JSON-LD', () => {
    const html = read('dist/pricing/index.html');
    expect(html).toContain('<title>Pricing — SolarOps AU</title>');
    expect(html).toContain(`<link rel="canonical" href="${SITE}/pricing" />`);
    expect(html).toContain('<h1>Pricing</h1>');
    for (const price of ['$5', '$99', '$249', '$499']) expect(html, price).toContain(price);
    for (const stale of STALE_PRICES) expect(html, stale).not.toContain(stale);
    expect(html).toContain('14-day free trial');
    expect(html).toContain(PRICING_FAQ_QUESTION);
    expect(html).toContain(PRICING_FAQ_ANSWER);
    for (const plan of ['PAY_PER_JOB', 'SOLO', 'TEAM', 'BUSINESS']) {
      expect(html, plan).toContain(`/login?mode=signup&amp;plan=${plan}`);
    }
    expect(html).toContain('Skip to main content');
    expect(html).toContain('id="main-content"');
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(m, 'no JSON-LD in prerendered pricing page').toBeTruthy();
    const ld = JSON.parse(m![1]);
    const types = ld['@graph'].map((n: any) => n['@type']);
    expect(types).toContain('BreadcrumbList');
    expect(types).toContain('FAQPage');
    const faq = ld['@graph'].find((n: any) => n['@type'] === 'FAQPage');
    expect(faq.mainEntity[0].name).toBe(PRICING_FAQ_QUESTION);
    expect(faq.mainEntity[0].acceptedAnswer.text).toBe(PRICING_FAQ_ANSWER);
    const wp = ld['@graph'].find((n: any) => n['@type'] === 'WebPage');
    expect(wp.url).toBe(`${SITE}/pricing`);
    expect(wp.name).toBe('Pricing — SolarOps AU');
  });
});

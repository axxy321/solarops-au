import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { seoForPath } from '../src/lib/seo.ts';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';
import { calculateSolarStcs } from '../src/shared/compliance.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const VIC_SLUG = 'victoria-solar-battery-rebate-stacking';
const VIC_ROUTE = `/guides/${VIC_SLUG}`;

// Round 20 — 9th guide: Victoria solar + battery rebate stacking.
// Facts checked 2026-12-08 against Solar Victoria (solar.vic.gov.au):
// Solar Homes PV rebate up to $1,400, income cap $150,000 from 1 July 2026
// (was $210,000), equivalent interest-free loan. Battery STC figures are
// arithmetic on the repo's seeded CER schedule. Round 21 verified the 5
// claims Round 20 had labelled NOT VERIFIED against Solar Victoria / CER
// primary sources (see solarops-vic-guide-verification-2026-12-08.md):
// battery loan closed May 2025 (not 2026), monthly release + loan-at-
// application from 1 May 2026, rental pathway, CEC list / 5–100 kWh,
// Solar Homes until 30 June 2027 then VEU from 1 July 2027.

describe('Round 20 — Victoria stacking guide exists and is fully wired', () => {
  it('guides.ts has 9 guides including the Victoria stacking guide', () => {
    expect(GUIDES.length).toBe(9);
    const g = guideBySlug(VIC_SLUG);
    expect(g).toBeDefined();
    expect(g!.title).toBe('Victoria Solar and Battery Rebate Stacking');
    expect(g!.sections.length).toBe(5);
  });

  it('the new guide title, description and seo meta fit the snippet limits', () => {
    const g = guideBySlug(VIC_SLUG)!;
    expect(g.title.length).toBeLessThanOrEqual(60);
    expect(g.description.length).toBeLessThanOrEqual(160);
    const meta = seoForPath(VIC_ROUTE);
    expect(meta.title).toBe('Victoria Solar and Battery Rebate Stacking — SolarOps AU');
    expect(meta.title.length).toBeLessThanOrEqual(60);
    expect(meta.description).toBe(g.description);
    expect(meta.description.length).toBeLessThanOrEqual(160);
    expect(meta.ogType).toBe('article');
    expect(meta.dateModified).toBe('2026-12-08');
    expect(meta.canonical).toBe(`https://www.ausolarops.website${VIC_ROUTE}`);
  });

  it('prerender carries the new guide with matching title/description/date', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; title: string; description: string; dateModified?: string; body: string }>;
    // Round 32: the dedicated /pricing page makes 17 prerendered routes.
    expect(pages.length).toBe(17);
    const p = pages.find((x) => x.route === VIC_ROUTE);
    expect(p).toBeDefined();
    expect(p!.title).toBe(seoForPath(VIC_ROUTE).title);
    expect(p!.description).toBe(seoForPath(VIC_ROUTE).description);
    expect(p!.dateModified).toBe('2026-12-08');
    expect(p!.body).toContain('<h1>Victoria Solar and Battery Rebate Stacking</h1>');
    expect(p!.body).toContain('Last updated 8 December 2026.');
    // Linked from the home page and the guides hub prerender bodies.
    expect(pages.find((x) => x.route === '/')!.body).toContain(VIC_ROUTE);
    expect(pages.find((x) => x.route === '/guides')!.body).toContain(VIC_ROUTE);
  });

  it('sitemap lists the new guide with the 2026-12-08 lastmod', () => {
    const sitemap = read('public/sitemap.xml');
    expect(sitemap).toContain(`<loc>https://www.ausolarops.website${VIC_ROUTE}</loc>`);
    const block = sitemap.split(`<loc>https://www.ausolarops.website${VIC_ROUTE}</loc>`)[1].split('</url>')[0];
    expect(block).toContain('<lastmod>2026-12-08</lastmod>');
    expect(block).toContain('<priority>0.7</priority>');
  });
});

describe('Round 20 — Victoria guide facts', () => {
  const copy = () => {
    const g = guideBySlug(VIC_SLUG)!;
    return [g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
  };

  it('states the Solar Homes panel rebate, income cap and approve-before-install rule', () => {
    const text = copy();
    expect(text).toContain('up to $1,400');
    expect(text).toContain('$150,000');
    expect(text).toContain('$210,000');
    expect(text).toContain('under $3 million');
    expect(text).toContain('approved BEFORE installation');
    expect(text).toContain('authorised retailer');
    expect(text).toContain('up to 50% of the panel system cost after other discounts');
  });

  it('states plainly that there is no Victorian state battery rebate', () => {
    const text = copy();
    expect(text).toContain('There is no Victorian state battery rebate in 2026');
    expect(text).toContain('federal Cheaper Home Batteries STCs');
  });

  it('states the 5 Round 21-verified claims with primary-source wording', () => {
    const text = copy();
    // Round 21: all 5 claims verified against Solar Victoria / CER primary
    // sources — none of them may carry a NOT VERIFIED label any more.
    expect(text).not.toContain('NOT VERIFIED');
    // 1. Battery loan closed May 2025 (Round 20 wrongly said "earlier in 2026").
    expect(text).toContain('closed to new applications in May 2025');
    expect(text).not.toContain('earlier in 2026');
    // 2. Monthly release + loan chosen at application from 1 May 2026.
    expect(text).toContain('Rebates are released each month');
    expect(text).toContain('From 1 May 2026, if you opt in for the loan, you must select it when you apply');
    // 3. Rental/landlord pathway on renters' income.
    expect(text).toContain('separate landlord pathway');
    expect(text).toContain('up to two rental properties per financial year');
    expect(text).toContain('renters’ combined household taxable income');
    // 4. CEC list + 5–100 kWh nominal (CER); no income criterion stated.
    expect(text).toContain('Clean Energy Council approved battery list');
    expect(text).toContain('between 5 and 100 kWh nominal capacity');
    expect(text).toContain('states no income criterion');
    // 5. Solar Homes until 30 June 2027, then VEU from 1 July 2027.
    expect(text).toContain('30 June 2027');
    expect(text).toContain('Victorian Energy Upgrades');
    expect(text).toContain('from 1 July 2027');
  });

  it('the worked stacking example matches the repo STC functions', () => {
    // Solar: 6.6 kW Zone 4, 2026 (5 deeming years) = 39 STCs.
    expect(calculateSolarStcs(6.6, 1.185, 5).stcCount).toBe(39);
    // Battery: 13.5 kWh usable, Dec 2026 (6.8) = 91; Jan 2027 (5.7) = 76.
    expect(calculatePublicBatteryStcs(13.5, '2026-12-15')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(13.5, '2027-01-15')?.stcCount).toBe(76);
    const text = copy();
    expect(text).toContain('floor(6.6 × 1.185 × 5) = 39 STCs');
    expect(text).toContain('39 + 91 = 130 STCs');
    expect(text).toContain('$5,200 of cap value');
    expect(text).toContain('cap is the maximum the CER clearing house pays');
    expect(text).toContain('Do not add these into one "you save $X" figure');
  });

  it('never reintroduces stale pricing and never promises a CER guarantee', () => {
    const text = copy();
    for (const stale of ['$19', '$129', '$299', '$599']) expect(text).not.toContain(stale);
    expect(text).not.toMatch(/guaranteed \$|rebate locked in/i);
    expect(text).toContain('not a CER guarantee');
    expect(text).toContain('not a Solar Victoria or CER publication');
  });
});

describe('Round 20 — guide display titles (H1) fit the 60-char title convention', () => {
  it('every guide title in guides.ts is 60 chars or fewer', () => {
    for (const g of GUIDES) {
      expect(g.title.length, `${g.slug} title (${g.title.length})`).toBeLessThanOrEqual(60);
    }
    // The three that were over-long before this round.
    expect(guideBySlug('jan-2027-battery-rebate-step-down')!.title).toBe('January 2027 Battery Rebate Step-Down');
    expect(guideBySlug('nsw-cer-installer-portal-csip-aus')!.title).toBe('NSW CER (Consumer Energy Resources): CSIP-AUS');
    expect(guideBySlug('stc-claim-pre-lodgement-checklist')!.title).toBe('STC Claim Pre-Lodgement Checklist: 26 Checks');
  });

  it('prerendered guide H1s match the trimmed guides.ts titles', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    for (const g of GUIDES) {
      const p = pages.find((x) => x.route === `/guides/${g.slug}`);
      expect(p, g.slug).toBeDefined();
      expect(p!.body, g.slug).toContain(`<h1>${g.title}</h1>`);
    }
  });
});

describe('Round 20 — visible "Last updated" dateline on guide pages', () => {
  it('GuidePage renders the dateline from seoForPath dateModified', () => {
    const src = read('src/pages/GuidesPage.tsx');
    expect(src).toContain('Last updated');
    expect(src).toContain('formatModified(meta.dateModified)');
    expect(src).toContain("seoForPath(`/guides/${slug}`)");
    expect(src).toContain('verify current CER and Solar Victoria rules');
    // The formatter turns the shared ISO date into a plain reader date.
    expect(src).toContain("'January', 'February'");
    expect(src).toContain('return `${d} ${MONTHS[m - 1]} ${y}`');
  });

  it('every prerendered guide body carries the 8 December 2026 dateline', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const guides = pages.filter((p) => p.route.startsWith('/guides/'));
    expect(guides.length).toBe(9);
    for (const p of guides) {
      expect(p.body, p.route).toContain('<p>Last updated 8 December 2026.</p>');
    }
    // Non-guide pages do not get a guide dateline.
    for (const p of pages.filter((x) => !x.route.startsWith('/guides/'))) {
      expect(p.body, p.route).not.toContain('Last updated');
    }
  });
});

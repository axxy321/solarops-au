import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  CER_BATTERY_SCHEDULE,
  STC_CLEARING_HOUSE_CAP_AUD,
  batteryFactorForDate,
  calculatePublicBatteryStcs,
  compareBatteryStepDown,
  nextBatteryStepDown,
  valueAtClearingHouseCap,
} from '../src/shared/batteryStc.ts';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';
import { seoForPath } from '../src/lib/seo.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

describe('battery STC calculator math', () => {
  it('schedule matches the CER seed data in the repo', () => {
    const seed = read('supabase/seed_reference_data.sql');
    const mig = read('supabase/migrations/004_stc_accuracy.sql');
    for (const s of [seed, mig]) {
      expect(s).toContain("'2026-05-01','2026-12-31',6.8");
      expect(s).toContain("'2027-01-01','2027-06-30',5.7");
      expect(s).toContain("'2027-07-01','2027-12-31',5.2");
    }
    expect(CER_BATTERY_SCHEDULE).toHaveLength(11);
    expect(CER_BATTERY_SCHEDULE.map((r) => r.stc_per_kwh)).toEqual(
      [9.3, 8.4, 6.8, 5.7, 5.2, 4.6, 4.1, 3.6, 3.1, 2.6, 2.1],
    );
  });

  it('factor lookup follows the installation date (the date the battery is certified for compliance)', () => {
    expect(batteryFactorForDate('2026-04-30')?.stc_per_kwh).toBe(8.4);
    expect(batteryFactorForDate('2026-05-01')?.stc_per_kwh).toBe(6.8);
    expect(batteryFactorForDate('2026-12-31')?.stc_per_kwh).toBe(6.8);
    expect(batteryFactorForDate('2027-01-01')?.stc_per_kwh).toBe(5.7);
    expect(batteryFactorForDate('2027-06-30')?.stc_per_kwh).toBe(5.7);
    expect(batteryFactorForDate('2027-07-01')?.stc_per_kwh).toBe(5.2);
    expect(batteryFactorForDate('2025-06-30')).toBeNull();
    expect(batteryFactorForDate('2031-01-01')).toBeNull();
  });

  it('worked examples: 13.5 kWh and 20 kWh, Dec 2026 vs Jan 2027', () => {
    expect(calculatePublicBatteryStcs(13.5, '2026-12-08')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(13.5, '2027-01-01')?.stcCount).toBe(76);
    expect(calculatePublicBatteryStcs(20, '2026-12-08')?.stcCount).toBe(119);
    expect(calculatePublicBatteryStcs(20, '2027-01-01')?.stcCount).toBe(100);
    expect(calculatePublicBatteryStcs(13.5, '2026-12-08')?.formula).toContain('91 Battery STCs');
  });

  it('taper caps at the first 50 usable kWh', () => {
    expect(calculatePublicBatteryStcs(50, '2026-12-08')?.stcCount).toBe(174);
    expect(calculatePublicBatteryStcs(80, '2026-12-08')?.stcCount).toBe(174);
    expect(calculatePublicBatteryStcs(40, '2027-01-01')?.stcCount).toBe(137);
  });

  it('step-down comparison reports STCs at risk', () => {
    const c135 = compareBatteryStepDown(13.5, '2026-12-08');
    expect(c135?.now.stcCount).toBe(91);
    expect(c135?.afterNext.stcCount).toBe(76);
    expect(c135?.stcsAtRisk).toBe(15);
    expect(c135?.nextStepDown).toEqual({ effectiveFrom: '2027-01-01', factor: 5.7 });
    const c20 = compareBatteryStepDown(20, '2026-12-08');
    expect(c20?.stcsAtRisk).toBe(19);
    const cJul = compareBatteryStepDown(13.5, '2027-01-15');
    expect(cJul?.nextStepDown).toEqual({ effectiveFrom: '2027-07-01', factor: 5.2 });
    expect(cJul?.stcsAtRisk).toBe(76 - 70);
    expect(compareBatteryStepDown(13.5, '2030-12-31')).toBeNull();
    expect(nextBatteryStepDown('2026-12-08')?.effective_from).toBe('2027-01-01');
    expect(nextBatteryStepDown('2030-12-31')).toBeNull();
  });

  it('dollar figures use the $40 clearing-house cap only, never a guaranteed price', () => {
    expect(STC_CLEARING_HOUSE_CAP_AUD).toBe(40);
    expect(valueAtClearingHouseCap(15)).toBe(600);
    const calc = read('src/pages/CalculatorPage.tsx');
    expect(calc).toContain('clearing-house cap');
    expect(calc).toContain('not a guaranteed price');
    expect(calc).not.toMatch(/guaranteed \$\d|guaranteed rebate|guaranteed payment/i);
    expect(calc).toContain('Quote STC counts, not guaranteed dollars');
  });
});

describe('new guides', () => {
  const slugs = [
    'jan-2027-battery-rebate-step-down',
    'nsw-cer-installer-portal-csip-aus',
    'stc-claim-pre-lodgement-checklist',
  ];
  it('all three guides exist with 4+ sections each', () => {
    for (const slug of slugs) {
      const g = guideBySlug(slug);
      expect(g).toBeDefined();
      expect(g!.sections.length).toBeGreaterThanOrEqual(4);
      expect(g!.title.length).toBeGreaterThan(10);
      expect(g!.description.length).toBeGreaterThan(10);
    }
    expect(GUIDES).toHaveLength(9);
  });

  it('step-down guide carries the brief figures and the certification-date rule', () => {
    const g = guideBySlug('jan-2027-battery-rebate-step-down')!;
    const text = g.sections.flatMap((s) => s.points).join('\n');
    expect(text).toContain('91 STCs in December 2026, 76 STCs in January 2027');
    expect(text).toContain('119 STCs in December 2026, 100 STCs in January 2027');
    expect(text).toContain('installation date (the date the battery is certified for compliance)');
    expect(text).toContain('5.2 on 1 July 2027');
    expect(text).toContain('Guaranteed $X rebate');
  });

  it('NSW guide covers all three networks with verified CSIP-AUS', () => {
    const g = guideBySlug('nsw-cer-installer-portal-csip-aus')!;
    const text = g.sections.flatMap((s) => s.points).join('\n');
    for (const net of ['Ausgrid', 'Endeavour Energy', 'Essential Energy']) {
      expect(text).toContain(net);
    }
    expect(text).toContain('ausgrid.com.au/Connections');
    expect(text).toContain('endeavourenergy.com.au/connections');
    expect(text).toContain('essentialenergy.com.au/our-network/connecting-to-the-network');
    expect(text).toContain('10 kW single phase, 30 kW three phase');
    expect(text).toContain('Standard export limit: not stated here — confirm the current limit with Endeavour Energy');
    expect(g.intro).toContain('Consumer Energy Resources');
    expect(g.intro).toContain('not the Clean Energy Regulator');
    expect(text).not.toContain('NOT VERIFIED');
  });

  it('pre-lodgement checklist has exactly 26 checks', () => {
    const g = guideBySlug('stc-claim-pre-lodgement-checklist')!;
    const points = g.sections.flatMap((s) => s.points);
    expect(points).toHaveLength(26);
    const text = points.join('\n');
    for (const item of ['geolocation metadata', 'unique', 'NMI', '12-month window', 'not in the future', 'human review', '5 years']) {
      expect(text).toContain(item);
    }
    expect(g.intro).toContain('not a CER guarantee');
  });
});

describe('calculator + new guides SEO and sitemap', () => {
  it('calculator and new guides are indexable with their own canonicals', () => {
    expect(seoForPath('/calculator').robots).toContain('index, follow');
    expect(seoForPath('/calculator').canonical).toBe('https://www.ausolarops.website/calculator');
    expect(seoForPath('/calculator').title).toContain('Calculator');
    for (const g of GUIDES) {
      const meta = seoForPath(`/guides/${g.slug}`);
      expect(meta.robots).toContain('index, follow');
      expect(meta.canonical).toBe(`https://www.ausolarops.website/guides/${g.slug}`);
    }
  });

  it('sitemap lists the calculator and new guides with lastmod 2026-12-08', () => {
    const sitemap = read('public/sitemap.xml');
    for (const u of ['/calculator', '/guides/jan-2027-battery-rebate-step-down', '/guides/nsw-cer-installer-portal-csip-aus', '/guides/stc-claim-pre-lodgement-checklist', '/guides/stc-agent-handoff-deep-dive']) {
      expect(sitemap).toContain(`<loc>https://www.ausolarops.website${u}</loc>`);
    }
    const blocks = sitemap.split('<url>').slice(1);
    const lastmodFor = (loc: string) => {
      const b = blocks.find((x) => x.includes(`<loc>https://www.ausolarops.website${loc}</loc>`));
      return b?.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
    };
    expect(lastmodFor('/calculator')).toBe('2026-12-08');
    expect(lastmodFor('/guides/jan-2027-battery-rebate-step-down')).toBe('2026-12-08');
    expect(lastmodFor('/guides/nsw-cer-installer-portal-csip-aus')).toBe('2026-12-08');
    expect(lastmodFor('/guides/stc-claim-pre-lodgement-checklist')).toBe('2026-12-08');
    expect(lastmodFor('/guides/stc-agent-handoff-deep-dive')).toBe('2026-12-08');
    expect(lastmodFor('/')).toBe('2026-12-08');
    expect(lastmodFor('/guides')).toBe('2026-12-08');
  });

  it('prerender covers the calculator and new guides, with FAQ JSON-LD for the calculator', async () => {
    // Round 27: guide entries are generated from GUIDES, so route coverage
    // is asserted on the generated pages; the render() mechanics are still
    // asserted on the script source.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const routes = (PRERENDER_PAGES as Array<{ route: string }>).map((p) => p.route);
    for (const r of ['/calculator', '/guides/jan-2027-battery-rebate-step-down', '/guides/nsw-cer-installer-portal-csip-aus', '/guides/stc-claim-pre-lodgement-checklist', '/guides/stc-agent-handoff-deep-dive']) {
      expect(routes).toContain(r);
    }
    const script = read('scripts/prerender-public.mjs');
    expect(script).toContain("route: '/calculator'");
    expect(script).toContain("p.route === '/calculator'");
    expect(script).toContain("'@type': 'FAQPage'");
    expect(script).toContain('91 STCs in December 2026, 76 STCs in January 2027');
    // Round 18: the Article dateModified is the shared `modified` variable
    // (per-guide date, falling back to 2026-12-06 only for a future guide
    // added without one); all 8 current guides carry 2026-12-08 explicitly.
    expect(script).toContain("const modified = p.dateModified ?? '2026-12-06'");
    expect(script).toContain('dateModified: modified,');
  });

  it('landing, STC-trust and guides hub link to the calculator and new guides', () => {
    const landing = read('src/pages/LandingPage.tsx');
    expect(landing).toContain('to="/calculator"');
    expect(landing).toContain('Battery STC calculator');
    const trust = read('src/pages/StcTrustPage.tsx');
    expect(trust).toContain('to="/calculator"');
    const guides = read('src/pages/GuidesPage.tsx');
    expect(guides).toContain('GUIDES.map');
    expect(read('src/App.tsx')).toContain('path="/calculator"');
  });

  it('no fabricated ratings or reviews anywhere in the new content', () => {
    for (const f of ['src/pages/CalculatorPage.tsx', 'src/shared/guides.ts', 'scripts/prerender-public.mjs', 'public/sitemap.xml']) {
      const text = read(f);
      expect(text).not.toContain('aggregateRating');
      expect(text).not.toContain('5-star');
    }
  });
});

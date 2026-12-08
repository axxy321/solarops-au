import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';
import { calculateBatteryStcs, calculateSolarStcs } from '../src/shared/compliance.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';
import { seoForPath } from '../src/lib/seo.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const guideText = (slug: string) => {
  const g = guideBySlug(slug)!;
  return [g.title, g.description, g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
};

describe('STC calculator worked-examples guide', () => {
  it('exists with 6 sections and honest framing', () => {
    expect(GUIDES).toHaveLength(9);
    const g = guideBySlug('stc-calculator-worked-examples');
    expect(g).toBeDefined();
    expect(g!.sections).toHaveLength(6);
    expect(g!.intro).toContain('not a CER guarantee');
    expect(g!.intro).toContain('REC Registry');
  });

  it('solar worked examples match calculateSolarStcs exactly', () => {
    // 6.6 kW, 2026 (5 deeming years), all four zones.
    expect(calculateSolarStcs(6.6, 1.622, 5).stcCount).toBe(53);
    expect(calculateSolarStcs(6.6, 1.536, 5).stcCount).toBe(50);
    expect(calculateSolarStcs(6.6, 1.382, 5).stcCount).toBe(45);
    expect(calculateSolarStcs(6.6, 1.185, 5).stcCount).toBe(39);
    // 2027 (4 deeming years) and the extra sizes quoted in the guide.
    expect(calculateSolarStcs(6.6, 1.382, 4).stcCount).toBe(36);
    expect(calculateSolarStcs(6.6, 1.185, 4).stcCount).toBe(31);
    expect(calculateSolarStcs(10, 1.382, 5).stcCount).toBe(69);
    expect(calculateSolarStcs(5, 1.185, 5).stcCount).toBe(29);
    const text = guideText('stc-calculator-worked-examples');
    for (const line of [
      'floor(6.6 × 1.622 × 5) = floor(53.526) = 53 STCs',
      'floor(6.6 × 1.536 × 5) = floor(50.688) = 50 STCs',
      'floor(6.6 × 1.382 × 5) = floor(45.606) = 45 STCs',
      'floor(6.6 × 1.185 × 5) = floor(39.105) = 39 STCs',
      'floor(6.6 × 1.382 × 4) = floor(36.48) = 36 STCs',
      'floor(6.6 × 1.185 × 4) = floor(31.284) = 31 STCs',
      'floor(10 × 1.382 × 5) = floor(69.1) = 69 STCs',
      'floor(5 × 1.185 × 5) = floor(29.625) = 29 STCs',
    ]) expect(text).toContain(line);
  });

  it('battery worked examples match calculatePublicBatteryStcs exactly', () => {
    const dec = (kwh: number) => calculatePublicBatteryStcs(kwh, '2026-12-08')?.stcCount;
    const jan = (kwh: number) => calculatePublicBatteryStcs(kwh, '2027-01-01')?.stcCount;
    const jul = (kwh: number) => calculatePublicBatteryStcs(kwh, '2027-07-01')?.stcCount;
    expect([10, 13.5, 20, 28, 40, 50, 80].map(dec)).toEqual([68, 91, 119, 152, 164, 174, 174]);
    expect([13.5, 20, 40, 50].map(jan)).toEqual([76, 100, 137, 146]);
    expect([13.5, 20, 40].map(jul)).toEqual([70, 91, 125]);
    expect(calculatePublicBatteryStcs(20, '2026-04-30')?.stcCount).toBe(168);
    const text = guideText('stc-calculator-worked-examples');
    for (const line of [
      '13.5 × 6.8 = 91.8, rounded down to 91 STCs',
      '119.68, rounded down to 119 STCs',
      '152.32, rounded down to 152 STCs',
      '164.56, rounded down to 164 STCs',
      '174.76, rounded down to 174 STCs',
      '91 to 76 STCs (15 at risk)',
      '119 to 100 (19 at risk)',
      '76 to 70 STCs, 20 kWh from 100 to 91, 40 kWh from 137 to 125',
      '168 STCs (20 × 8.4)',
    ]) expect(text).toContain(line);
    // Cap-only dollars: 91 × $40 = $3,640; 76 × $40 = $3,040; 15 × $40 = $600.
    expect(text).toContain('$3,640');
    expect(text).toContain('$3,040');
    expect(text).toContain('$600 of cap value');
    expect(text).toContain('not a market price and not a guarantee');
  });

  it('is indexed: SEO, sitemap and prerender', async () => {
    const meta = seoForPath('/guides/stc-calculator-worked-examples');
    expect(meta.robots).toContain('index, follow');
    expect(meta.canonical).toBe('https://www.ausolarops.website/guides/stc-calculator-worked-examples');
    const sitemap = read('public/sitemap.xml');
    expect(sitemap).toContain('<loc>https://www.ausolarops.website/guides/stc-calculator-worked-examples</loc>');
    const blocks = sitemap.split('<url>').slice(1);
    const block = blocks.find((x) => x.includes('/guides/stc-calculator-worked-examples</loc>'));
    expect(block?.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]).toBe('2026-12-08');
    // Round 27: guide bodies are generated from guides.ts, so assert on the
    // generated page (guides.ts wording), not the script source.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const body = pages.find((x) => x.route === '/guides/stc-calculator-worked-examples')!.body;
    expect(body).toContain('Zone 1: floor(6.6 × 1.622 × 5) = floor(53.526) = 53 STCs');
    expect(body).toContain('Zone 3: floor(6.6 × 1.382 × 5) = floor(45.606) = 45 STCs');
    // Nav: guides hub renders from GUIDES, calculator + STC-trust link to it.
    expect(read('src/pages/CalculatorPage.tsx')).toContain('to="/guides/stc-calculator-worked-examples"');
    expect(read('src/pages/StcTrustPage.tsx')).toContain('to="/guides/stc-calculator-worked-examples"');
    expect(read('src/pages/LandingPage.tsx')).toContain('to="/guides"');
  });
});

describe('improved guides carry verified facts only', () => {
  it('battery evidence checklist: worked counts + what only CER decides', () => {
    const text = guideText('battery-stc-evidence-checklist');
    for (const line of [
      '13.5 kWh usable is 91 STCs (13.5 × 6.8 = 91.8, rounded down)',
      '20 kWh is 119 STCs',
      '40 kWh is 164 STCs',
      '50 kWh — and any larger battery — is 174 STCs',
      '76, 100, 137 and 146 STCs',
      'loses 15 STCs on a 13.5 kWh battery and 19 on a 20 kWh battery',
      'A passed readiness check is not a CER guarantee',
    ]) expect(text).toContain(line);
    // Recompute the quoted counts from the repo calculator.
    expect(calculatePublicBatteryStcs(13.5, '2026-12-08')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(20, '2026-12-08')?.stcCount).toBe(119);
    expect(calculatePublicBatteryStcs(40, '2026-12-08')?.stcCount).toBe(164);
    expect(calculatePublicBatteryStcs(50, '2026-12-08')?.stcCount).toBe(174);
    expect(calculatePublicBatteryStcs(80, '2026-12-08')?.stcCount).toBe(174);
  });

  it('photo/labelling guide: exact categories and metadata rule', () => {
    const text = guideText('cer-photo-labelling-guide');
    for (const line of [
      '5 forced categories: installer setup, installer mid-install, installer commissioning, completion, and serial label',
      'Battery jobs add 3 labelling categories, for 8 in total',
      'labelling at the meter box, labelling inside the switchboard cover, and labelling on the battery itself',
      'must carry geolocation and time/date metadata',
      'does not guarantee CER acceptance',
    ]) expect(text).toContain(line);
  });

  it('DNSP guide: all 13 seeded networks, standard limits, seed-sourced timeframes', () => {
    const text = guideText('dnsp-tracking-guide');
    const seed = read('supabase/seed_reference_data.sql');
    for (const net of [
      'Ausgrid', 'Endeavour Energy', 'Essential Energy', 'Energex', 'Ergon Energy',
      'SA Power Networks', 'CitiPower', 'Powercor', 'United Energy', 'AusNet Services',
      'Evoenergy', 'TasNetworks', 'Western Power',
    ]) {
      expect(text).toContain(net);
      expect(seed).toContain(`('${net}'`);
    }
    expect(text).toContain('Ausgrid (NSW) is 10 kW single phase, 30 kW three phase');
    expect(text).toContain('Standard export limits differ by network');
    expect(text).not.toContain('Every network in the SolarOps AU DNSP reference seed lists the same standard export limit');
    for (const line of [
      'Ausgrid (Sydney metro, Central Coast, Hunter): typical 10–20 days',
      'Essential Energy (regional NSW): 10–25 days',
      'Ergon Energy (rest of Queensland): 10–25 days',
      'SA Power Networks: 5–15 days',
      'Western Power: 10–30 days',
      'cannot guarantee DNSP approval',
    ]) expect(text).toContain(line);
    // Sitemap lastmod updated for the three improved guides.
    const sitemap = read('public/sitemap.xml');
    const blocks = sitemap.split('<url>').slice(1);
    for (const slug of ['battery-stc-evidence-checklist', 'cer-photo-labelling-guide', 'dnsp-tracking-guide']) {
      const b = blocks.find((x) => x.includes(`/guides/${slug}</loc>`));
      expect(b?.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]).toBe('2026-12-08');
    }
  });

  it('no guarantee / fabricated-rating language in any guide', () => {
    for (const g of GUIDES) {
      const text = [g.title, g.description, g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
      expect(text).not.toMatch(/guaranteed \$\d|guaranteed rebate|guaranteed payment|will be accepted by (the )?CER|CER approval/i);
      expect(text).not.toContain('aggregateRating');
      expect(text).not.toContain('5-star');
    }
    for (const f of ['src/shared/guides.ts', 'scripts/prerender-public.mjs', 'public/sitemap.xml']) {
      expect(read(f)).not.toContain('aggregateRating');
    }
  });
});

describe('STC agent handoff deep-dive guide', () => {
  it('exists with 6 sections, verified CER facts and labelled unknowns', () => {
    const g = guideBySlug('stc-agent-handoff-deep-dive');
    expect(g).toBeDefined();
    expect(g!.sections).toHaveLength(6);
    expect(g!.intro).toContain('NOT VERIFIED');
    expect(g!.intro).toContain('REC Registry');
    const text = guideText('stc-agent-handoff-deep-dive');
    for (const line of [
      'within 12 months of the installation date',
      'within 8 weeks of the 12-month deadline',
      'registered agent account',
      'legal entity name on the assignment form must match the agent REC Registry account name',
      'it explicitly sets out that the assignment covers both solar PV and solar batteries',
      'time and date metadata and geolocation at the installation site',
      'up to 5 years from the date of creation',
      'Pay Per Job is $5 AUD per active job',
      'does not send the pack, does not submit to the REC Registry',
      'NOT VERIFIED — ask your agent',
      'CER validation of a lodged claim usually takes 4–6 weeks',
      'registered-person account verification can take 6 weeks or longer',
    ]) expect(text).toContain(line);
    // Worked counts quoted in the guide recompute from the repo calculator.
    expect(calculatePublicBatteryStcs(13.5, '2026-12-08')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(13.5, '2027-01-01')?.stcCount).toBe(76);
    expect(text).toContain('$3,640 of cap value');
    expect(text).toContain('$3,040');
    expect(text).toContain('not a market price and not a guarantee');
  });

  it('is indexed: SEO, sitemap and prerender', async () => {
    const meta = seoForPath('/guides/stc-agent-handoff-deep-dive');
    expect(meta.robots).toContain('index, follow');
    expect(meta.canonical).toBe('https://www.ausolarops.website/guides/stc-agent-handoff-deep-dive');
    const sitemap = read('public/sitemap.xml');
    expect(sitemap).toContain('<loc>https://www.ausolarops.website/guides/stc-agent-handoff-deep-dive</loc>');
    const blocks = sitemap.split('<url>').slice(1);
    const block = blocks.find((x) => x.includes('/guides/stc-agent-handoff-deep-dive</loc>'));
    expect(block?.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]).toBe('2026-12-08');
    // Round 27: guide bodies are generated from guides.ts, so assert on the
    // generated page (guides.ts wording), not the script source.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const body = pages.find((x) => x.route === '/guides/stc-agent-handoff-deep-dive')!.body;
    expect(body).toContain('within 12 months of the installation date');
    expect(body).toContain('STC Agent Handoff Deep-Dive');
  });
});

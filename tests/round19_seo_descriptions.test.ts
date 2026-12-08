import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { seoForPath } from '../src/lib/seo.ts';
import { GUIDES } from '../src/shared/guides.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';
import { calculateSolarStcs } from '../src/shared/compliance.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

/** Every public route: the 7 standalone pages + /guides + one per guide. */
// Round 32: /pricing added — the dedicated pricing page (was a 404).
const PUBLIC_ROUTES = [
  '/',
 '/manual', '/stc-trust', '/calculator', '/pricing', '/privacy', '/terms', '/guides',
  ...GUIDES.map((g) => `/guides/${g.slug}`),
];

describe('Round 19 — SEO: meta descriptions fit the search snippet (<=160 chars)', () => {
  it('every public page description is 160 chars or fewer in seo.ts', () => {
    for (const route of PUBLIC_ROUTES) {
      const desc = seoForPath(route).description;
      expect(desc.length, `${route} seo.ts description (${desc.length})`).toBeLessThanOrEqual(160);
    }
  });

  it('every prerendered page description is 160 chars or fewer', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    for (const p of PRERENDER_PAGES as Array<{ route: string; description: string }>) {
      expect(p.description.length, `${p.route} prerender description (${p.description.length})`).toBeLessThanOrEqual(160);
    }
  });

  it('every guide card description in guides.ts is 160 chars or fewer', () => {
    for (const g of GUIDES) {
      expect(g.description.length, `${g.slug} guides.ts description (${g.description.length})`).toBeLessThanOrEqual(160);
    }
  });

  it('the three descriptions that exceeded 160 chars are trimmed, not deleted', () => {
    // Calculator was 161, jan-2027 guide 168, worked-examples guide 179.
    expect(seoForPath('/calculator').description).toContain('next CER factor step-down');
    expect(seoForPath('/guides/jan-2027-battery-rebate-step-down').description).toContain('6.8 to 5.7');
    expect(seoForPath('/guides/jan-2027-battery-rebate-step-down').description).toContain('31 December 2026');
    expect(seoForPath('/guides/stc-calculator-worked-examples').description).toContain('zone ratings');
    expect(seoForPath('/guides/stc-calculator-worked-examples').description).toContain('REC Registry');
  });
});

describe('Round 19 — SEO: sitemap, prerender, seo.ts and guides.ts agree on the public route set', () => {
  it('sitemap URLs are exactly the public routes (no more, no fewer)', () => {
    const sitemap = read('public/sitemap.xml');
    const locs = [...sitemap.matchAll(/<loc>https:\/\/www\.ausolarops\.website([^<]*)<\/loc>/g)].map((m) => m[1]);
    expect([...locs].sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('prerender routes are exactly the public routes', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const routes = (PRERENDER_PAGES as Array<{ route: string }>).map((p) => p.route);
    expect([...routes].sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('prerender titles/descriptions match seo.ts, and guide descriptions match guides.ts', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    for (const p of PRERENDER_PAGES as Array<{ route: string; title: string; description: string }>) {
      const meta = seoForPath(p.route);
      expect(p.title, `${p.route} prerender title`).toBe(meta.title);
      expect(p.description, `${p.route} prerender description`).toBe(meta.description);
    }
    for (const g of GUIDES) {
      expect(seoForPath(`/guides/${g.slug}`).description, `${g.slug} seo vs guides`).toBe(g.description);
    }
  });

  it('every guide slug has a sitemap lastmod matching its prerender dateModified', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const sitemap = read('public/sitemap.xml');
    for (const g of GUIDES) {
      const p = (PRERENDER_PAGES as Array<{ route: string; dateModified?: string }>).find(
        (x) => x.route === `/guides/${g.slug}`,
      );
      expect(p?.dateModified, `${g.slug} prerender dateModified`).toBe('2026-12-08');
      expect(sitemap).toContain(`<loc>https://www.ausolarops.website/guides/${g.slug}</loc>`);
      const block = sitemap.split(`<loc>https://www.ausolarops.website/guides/${g.slug}</loc>`)[1].split('</url>')[0];
      expect(block).toContain('<lastmod>2026-12-08</lastmod>');
    }
  });
});

describe('Round 19 — SEO: prerendered STC figures match the repo STC functions', () => {
  it('battery worked examples in the prerender copy equal calculatePublicBatteryStcs', async () => {
    // 13.5 kWh Dec 2026 (factor 6.8) = 91, Jan 2027 (5.7) = 76; 20 kWh 119/100;
    // 28 kWh 152, 40 kWh 164, 50 kWh 174 at Dec 2026; 13.5 kWh Jul 2027 (5.2) = 70.
    expect(calculatePublicBatteryStcs(13.5, '2026-12-15')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(13.5, '2027-01-15')?.stcCount).toBe(76);
    expect(calculatePublicBatteryStcs(20, '2026-12-15')?.stcCount).toBe(119);
    expect(calculatePublicBatteryStcs(20, '2027-01-15')?.stcCount).toBe(100);
    expect(calculatePublicBatteryStcs(28, '2026-12-15')?.stcCount).toBe(152);
    expect(calculatePublicBatteryStcs(40, '2026-12-15')?.stcCount).toBe(164);
    expect(calculatePublicBatteryStcs(50, '2026-12-15')?.stcCount).toBe(174);
    expect(calculatePublicBatteryStcs(13.5, '2027-07-15')?.stcCount).toBe(70);
    // Round 27: guide bodies are generated from guides.ts, so assert the
    // claims on the generated pages, in guides.ts wording (the old
    // condensed prerender phrasing is gone by design).
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const body = (route: string) => pages.find((x) => x.route === route)!.body;
    const evidence = body('/guides/battery-stc-evidence-checklist');
    for (const claim of [
      '13.5 kWh usable is 91 STCs',
      '20 kWh is 119 STCs',
      '40 kWh is 164 STCs',
      '50 kWh — and any larger battery — is 174 STCs',
    ]) {
      expect(evidence).toContain(claim);
    }
    const jan2027 = body('/guides/jan-2027-battery-rebate-step-down');
    expect(jan2027).toContain('13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027, 15 STCs at risk');
    const worked = body('/guides/stc-calculator-worked-examples');
    expect(worked).toContain('28 kWh: 95.2 + (14 × 6.8 × 0.6) = 95.2 + 57.12 = 152.32, rounded down to 152 STCs');
    expect(worked).toContain('13.5 kWh falls from 76 to 70 STCs');
    const calculator = body('/calculator');
    expect(calculator).toContain('13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027');
  });

  it('solar worked examples in the prerender copy equal calculateSolarStcs', async () => {
    // 6.6 kW, 2026 (5 deeming years): Zone 1 53, Zone 2 50, Zone 3 45, Zone 4 39.
    // 2027 (4 years): Zone 3 36, Zone 4 31.
    expect(calculateSolarStcs(6.6, 1.622, 5).stcCount).toBe(53);
    expect(calculateSolarStcs(6.6, 1.536, 5).stcCount).toBe(50);
    expect(calculateSolarStcs(6.6, 1.382, 5).stcCount).toBe(45);
    expect(calculateSolarStcs(6.6, 1.185, 5).stcCount).toBe(39);
    expect(calculateSolarStcs(6.6, 1.382, 4).stcCount).toBe(36);
    expect(calculateSolarStcs(6.6, 1.185, 4).stcCount).toBe(31);
    // Round 27: generated from guides.ts — full arithmetic lines, not the
    // old condensed one-liner.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const worked = pages.find((x) => x.route === '/guides/stc-calculator-worked-examples')!.body;
    expect(worked).toContain('Zone 1: floor(6.6 × 1.622 × 5) = floor(53.526) = 53 STCs');
    expect(worked).toContain('Zone 3: floor(6.6 × 1.382 × 5) = floor(45.606) = 45 STCs');
    expect(worked).toContain('6.6 kW in Zone 3 installed in 2027: floor(6.6 × 1.382 × 4) = floor(36.48) = 36 STCs, down from 45 in 2026');
    expect(worked).toContain('In Zone 4 in 2027: floor(6.6 × 1.185 × 4) = floor(31.284) = 31 STCs, down from 39');
  });
});

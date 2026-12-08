import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';
import { isKnownSpaRoute } from '../src/shared/spaRoutes.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Round 27: guide bodies are generated from guides.ts, so prerender
// assertions read the generated PRERENDER_PAGES (what ships), not the
// script source. Importing the script writes dist files, as before.
async function prerenderPages() {
  const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
  return PRERENDER_PAGES as Array<{ route: string; body: string; title: string; description: string }>;
}

function prerenderLinkTargets(pages: Array<{ body: string }>): Set<string> {
  const targets = new Set<string>();
  for (const p of pages) {
    for (const m of p.body.matchAll(/href="([^"]+)"/g)) {
      // Link pairs are escaped (& -> &amp;); unescape before the check.
      const href = m[1].replace(/&amp;/g, '&');
      if (href.startsWith('/') || href.startsWith('#')) targets.add(href);
    }
  }
  return targets;
}

// Round 24 — product/SEO: every guide page cross-links to related guides
// (React + prerendered HTML, so crawlers see the links without JS), the
// January 2027 step-down guide gains the larger-battery worked examples,
// and the landing workflow tabs are wired to their panel (WCAG 4.1.2 /
// ARIA tab pattern). No pricing, personal-name or claim changes.

describe('Round 24 — related guides on every guide page', () => {
  it('every guide lists exactly 2 related guides, all real, none itself, no duplicates', () => {
    expect(GUIDES).toHaveLength(9);
    for (const g of GUIDES) {
      expect(g.related, g.slug).toHaveLength(2);
      expect(new Set(g.related).size, g.slug).toBe(2);
      for (const slug of g.related) {
        expect(slug, `${g.slug} -> ${slug}`).not.toBe(g.slug);
        expect(guideBySlug(slug), `${g.slug} -> ${slug}`).toBeDefined();
      }
    }
  });

  it('GuidePage renders a Related guides section linking to each related guide', () => {
    const page = read('src/pages/GuidesPage.tsx');
    expect(page).toContain('Related guides');
    expect(page).toContain('aria-labelledby="related-guides"');
    expect(page).toContain('guide.related.map');
    expect(page).toContain("to={`/guides/${rel.slug}`}");
  });

  it('prerender mirrors the related links in static HTML for all 9 guide routes', async () => {
    const pages = await prerenderPages();
    for (const g of GUIDES) {
      const body = pages.find((x) => x.route === `/guides/${g.slug}`)!.body;
      expect(body, g.slug).toContain('Related guides');
      // Structural guard (Round 24 fix, Round 27 form): the Related
      // section is generated last, after every content section — it
      // cannot be silently dropped the way the hand-written copy was.
      expect(body.match(/Related guides/g), g.slug).toHaveLength(1);
      const lastHeading = g.sections[g.sections.length - 1].heading;
      expect(body.indexOf('Related guides'), g.slug).toBeGreaterThan(body.indexOf(lastHeading));
      for (const slug of g.related) {
        const rel = guideBySlug(slug)!;
        expect(body, `${g.slug} -> ${slug}`).toContain(`/guides/${slug}`);
        // Prerender link text uses the short title (before any ': ...').
        expect(body, `${g.slug} -> ${slug}`).toContain(rel.title.split(':')[0]);
      }
    }
  });

  it('every internal link target in the prerendered pages resolves to a known SPA route', async () => {
    const pages = await prerenderPages();
    const hrefs = prerenderLinkTargets(pages);
    expect(hrefs.size).toBeGreaterThan(20);
    for (const href of hrefs) {
      // Strip any query string before the route check; skip page anchors.
      const path = href.split('?')[0];
      if (path.startsWith('#') || path.startsWith('/#')) continue;
      expect(isKnownSpaRoute(path), href).toBe(true);
    }
  });
});

describe('Round 24 — Jan 2027 guide: larger-battery worked examples', () => {
  it('40 kWh and 50 kWh at-risk counts match the calculator exactly', () => {
    expect(calculatePublicBatteryStcs(40, '2026-12-08')?.stcCount).toBe(164);
    expect(calculatePublicBatteryStcs(40, '2027-01-01')?.stcCount).toBe(137);
    expect(calculatePublicBatteryStcs(50, '2026-12-08')?.stcCount).toBe(174);
    expect(calculatePublicBatteryStcs(50, '2027-01-01')?.stcCount).toBe(146);
  });

  it('jan-2027 guide states the 40/50 kWh December vs January counts and the 27/28 at risk', () => {
    const guide = guideBySlug('jan-2027-battery-rebate-step-down')!;
    const text = guide.sections.flatMap((s) => s.points).join(' ');
    expect(text).toContain('40 kWh usable battery: 164 STCs in December 2026, 137 STCs in January 2027, 27 STCs at risk');
    expect(text).toContain('50 kWh usable battery: 174 STCs in December 2026, 146 STCs in January 2027, 28 STCs at risk');
    expect(text).toContain('Larger batteries lose more STCs in absolute terms');
  });

  it('prerender jan-2027 guide body and calculator worked examples carry the same figures', async () => {
    const pages = await prerenderPages();
    const body = (route: string) => pages.find((x) => x.route === route)!.body;
    // Guide body is generated from guides.ts (comma phrasing); the
    // calculator body keeps the hand-written em-dash phrasing.
    expect(body('/guides/jan-2027-battery-rebate-step-down')).toContain('40 kWh usable battery: 164 STCs in December 2026, 137 STCs in January 2027, 27 STCs at risk');
    expect(body('/guides/jan-2027-battery-rebate-step-down')).toContain('50 kWh usable battery: 174 STCs in December 2026, 146 STCs in January 2027, 28 STCs at risk');
    expect(body('/calculator')).toContain('40 kWh usable battery: 164 STCs in December 2026, 137 STCs in January 2027 — 27 STCs at risk');
    expect(body('/calculator')).toContain('50 kWh usable battery: 174 STCs in December 2026, 146 STCs in January 2027 — 28 STCs at risk');
  });
});

describe('Round 24 — landing workflow tabs wired to their panel', () => {
  it('each tab has an id + aria-controls and the panel is a tabpanel labelled by the active tab', () => {
    const landing = read('src/pages/LandingPage.tsx');
    expect(landing).toContain('id={`workflow-tab-${stage.id}`}');
    expect(landing).toContain('aria-controls={`workflow-panel-${stage.id}`}');
    expect(landing).toContain('role="tabpanel"');
    expect(landing).toContain('id={`workflow-panel-${activeStage.id}`}');
    expect(landing).toContain('aria-labelledby={`workflow-tab-${activeStage.id}`}');
  });
});

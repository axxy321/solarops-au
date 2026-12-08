import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';
import { isKnownSpaRoute } from '../src/shared/spaRoutes.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// The prerender script writes dist files on import, so tests read it as
// text and slice per-route blocks instead of importing PRERENDER_PAGES.
function prerenderBlock(route: string): string {
  const script = read('scripts/prerender-public.mjs');
  const start = script.indexOf(`{ route: '${route}'`);
  expect(start, route).toBeGreaterThanOrEqual(0);
  const next = script.indexOf('{ route: ', start + 10);
  return next === -1 ? script.slice(start) : script.slice(start, next);
}

function prerenderLinkTargets(): Set<string> {
  const script = read('scripts/prerender-public.mjs');
  const targets = new Set<string>();
  // Literal href="..." in NAV/FOOT, plus '/path' literals in link pairs.
  // The href regex also matches inside the .replace() patterns below
  // (href="[^"]*"), so only keep values that look like real link targets.
  for (const m of script.matchAll(/href="([^"]+)"/g)) {
    if (m[1].startsWith('/') || m[1].startsWith('#')) targets.add(m[1]);
  }
  for (const m of script.matchAll(/'(\/[\/a-z0-9_?=&-]*)/gi)) targets.add(m[1]);
  // Drop template placeholders (href="${canonical}" etc.) — not real targets.
  for (const t of [...targets]) if (t.startsWith('$')) targets.delete(t);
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

  it('prerender mirrors the related links in static HTML for all 9 guide routes', () => {
    const script = read('scripts/prerender-public.mjs');
    for (const g of GUIDES) {
      const body = prerenderBlock(`/guides/${g.slug}`);
      expect(body, g.slug).toContain('Related guides');
      // Structural guard (Round 24 fix): the Related section must be a
      // top-level section of the page() sections array — the previous
      // section must be closed (']],') before it starts. With only '],'
      // it becomes a silent third element of the last section and page()
      // drops it via [h, pts] destructuring.
      expect(body, g.slug).toMatch(/\]\],\n\s+\['Related guides'/);
      for (const slug of g.related) {
        const rel = guideBySlug(slug)!;
        expect(body, `${g.slug} -> ${slug}`).toContain(`'/guides/${slug}'`);
        // Prerender link text uses the short title (before any ': ...').
        expect(body, `${g.slug} -> ${slug}`).toContain(rel.title.split(':')[0]);
      }
    }
  });

  it('every internal link target in the prerender script resolves to a known SPA route', () => {
    const hrefs = prerenderLinkTargets();
    expect(hrefs.size).toBeGreaterThan(20);
    for (const href of hrefs) {
      // Strip any query string before the route check; skip page anchors.
      const path = href.split('?')[0];
      if (path.startsWith('/#') || path === '#main-content') continue;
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

  it('prerender jan-2027 guide body and calculator worked examples carry the same figures', () => {
    for (const route of ['/guides/jan-2027-battery-rebate-step-down', '/calculator']) {
      const body = prerenderBlock(route);
      expect(body, route).toContain('40 kWh usable battery: 164 STCs in December 2026, 137 STCs in January 2027 — 27 STCs at risk');
      expect(body, route).toContain('50 kWh usable battery: 174 STCs in December 2026, 146 STCs in January 2027 — 28 STCs at risk');
    }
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

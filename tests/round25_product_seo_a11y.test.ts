import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES } from '../src/shared/guides.ts';
import { SITE_URL, seoForPath } from '../src/lib/seo.ts';
import { isKnownSpaRoute } from '../src/shared/spaRoutes.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

/** Every public route: the 7 base pages (incl. /guides) + one per guide. */
const PUBLIC_ROUTES = [
  '/',
  '/manual', '/stc-trust', '/calculator', '/privacy', '/terms', '/guides',
  ...GUIDES.map((g) => `/guides/${g.slug}`),
];

function sitemapUrls(): Array<{ loc: string; lastmod: string }> {
  const sitemap = read('public/sitemap.xml');
  const out: Array<{ loc: string; lastmod: string }> = [];
  for (const block of sitemap.split('<url>').slice(1)) {
    const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1];
    const lastmod = block.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1];
    expect(loc, 'sitemap <url> without <loc>').toBeDefined();
    expect(lastmod, `${loc} without <lastmod>`).toBeDefined();
    out.push({ loc: loc!, lastmod: lastmod! });
  }
  return out;
}

function prerenderRoutes(): Array<{ route: string; dateModified?: string }> {
  const script = read('scripts/prerender-public.mjs');
  const out: Array<{ route: string; dateModified?: string }> = [];
  for (const m of script.matchAll(/\{ route: '([^']+)'/g)) {
    const start = m.index!;
    const next = script.indexOf('{ route: ', start + 10);
    const block = next === -1 ? script.slice(start) : script.slice(start, next);
    out.push({ route: m[1], dateModified: block.match(/dateModified: '([^']+)'/)?.[1] });
  }
  return out;
}

// Round 25 — product/SEO/a11y: (1) the Reference admin new-zone form no
// longer prefills effective_from 2026-01-01 (the CER zone ratings in force
// are effective 2020-01-01, unchanged since — migration 006); a new rule
// takes effect from the day it is entered, so the prefill is today, the
// same default the battery-factor form already uses. (2) The sitemap,
// prerender list and seo.ts entries are locked in parity — a new guide or
// public route cannot silently drift out of any one of them — and guide
// lastmod dates match the prerender dateModified. (3) The Settings tab
// bar uses the proper tab/tabpanel pattern (same as the landing workflow
// tabs, round 24) instead of bare aria-pressed toggle buttons. No pricing,
// personal-name or claim changes; no new figures.

describe('Round 25 — Reference admin zone prefill', () => {
  it('no 2026-01-01 prefill remains in ReferenceAdminPage', () => {
    const page = read('src/pages/ReferenceAdminPage.tsx');
    expect(page).not.toContain("'2026-01-01'");
    expect(page).not.toContain('"2026-01-01"');
  });

  it('the zone form defaults effective_from to today, initially and after add', () => {
    const page = read('src/pages/ReferenceAdminPage.tsx');
    const todayExpr = 'new Date().toISOString().slice(0, 10)';
    // Initial state + the reset in handleAddZone both use today's date.
    const uses = page.split(todayExpr).length - 1;
    expect(uses).toBeGreaterThanOrEqual(2);
    expect(page).toContain(`effective_from: ${todayExpr}`);
    // The comment records why 2026-01-01 was wrong, so a future edit
    // does not "fix" the prefill back to it.
    expect(page).toContain('2020-01-01');
    expect(page).toContain('migration 006');
  });

  it('the deeming form keeps its own (genuinely future-dated) default', () => {
    // Guard against over-correction: the deeming prefill is a new future
    // deeming year, not a statement about the zone ratings.
    const page = read('src/pages/ReferenceAdminPage.tsx');
    expect(page).toContain("effective_from: '2031-01-01'");
  });

  it('migration 006 is still present and matches the corrected seed', () => {
    const migration = read('supabase/migrations/006_reference_corrections.sql');
    expect(migration).toContain("SET effective_from = '2020-01-01'");
    expect(migration).toContain("WHERE effective_from = '2026-01-01'");
    expect(migration).toContain('standard_export_limit_single_kw = 10.0');
    expect(migration).toContain('standard_export_limit_three_kw = 30.0');
    // Seed parity: all 20 zone rows at 2020-01-01 in both seed copies.
    for (const f of ['server/referenceSeed.ts', 'supabase/seed_reference_data.sql']) {
      expect(read(f).match(/2020-01-01/g)?.length).toBeGreaterThanOrEqual(20);
    }
  });
});

describe('Round 25 — sitemap / prerender / seo parity', () => {
  it('the public route set is 7 base pages (incl. /guides) + 9 guides', () => {
    expect(GUIDES).toHaveLength(9);
    expect(PUBLIC_ROUTES).toHaveLength(7 + 9);
  });

  it('sitemap URLs are exactly the public routes, no duplicates, all real SPA routes', () => {
    const urls = sitemapUrls();
    expect(urls).toHaveLength(PUBLIC_ROUTES.length);
    const paths = urls.map((u) => u.loc.replace(SITE_URL, '') || '/');
    expect([...paths].sort()).toEqual([...PUBLIC_ROUTES].sort());
    expect(new Set(paths).size).toBe(paths.length);
    for (const p of paths) expect(isKnownSpaRoute(p), p).toBe(true);
  });

  it('prerender covers exactly the public routes', () => {
    const routes = prerenderRoutes().map((r) => r.route);
    expect(routes).toHaveLength(PUBLIC_ROUTES.length);
    expect([...routes].sort()).toEqual([...PUBLIC_ROUTES].sort());
    expect(new Set(routes).size).toBe(routes.length);
  });

  it('every public route has a dedicated seo.ts entry (no fallback title) and canonical', () => {
    for (const route of PUBLIC_ROUTES) {
      const meta = seoForPath(route);
      expect(meta.title, route).not.toBe('SolarOps AU — Solar & Battery Operations');
      expect(meta.canonical, route).toBe(`${SITE_URL}${route === '/' ? '/' : route}`);
      expect(meta.robots, route).toContain('index');
      expect(meta.description.length, route).toBeGreaterThan(0);
    }
  });

  it('guide lastmod dates match the prerender dateModified and seo dateModified', () => {
    const sitemap = new Map(sitemapUrls().map((u) => [u.loc.replace(SITE_URL, '') || '/', u.lastmod]));
    const prerender = new Map(prerenderRoutes().map((r) => [r.route, r.dateModified]));
    for (const g of GUIDES) {
      const route = `/guides/${g.slug}`;
      expect(sitemap.get(route), route).toBe('2026-12-08');
      expect(prerender.get(route), route).toBe('2026-12-08');
      expect(seoForPath(route).dateModified, route).toBe('2026-12-08');
    }
  });

  it('non-guide lastmods are valid YYYY-MM-DD dates', () => {
    for (const u of sitemapUrls()) {
      expect(u.lastmod).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(u.lastmod)), u.loc).toBe(false);
    }
  });

  it('robots.txt declares the sitemap and blocks private routes', () => {
    const robots = read('public/robots.txt');
    expect(robots).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`);
    for (const p of ['/admin', '/dashboard', '/jobs', '/settings', '/api/']) {
      expect(robots).toContain(`Disallow: ${p}`);
    }
    expect(robots).not.toContain('Disallow: /guides');
    expect(robots).not.toContain('Disallow: /calculator');
  });
});

describe('Round 25 — Settings tabs use the tab/tabpanel pattern', () => {
  const TABS = ['profile', 'security', 'team', 'accreditations', 'equipment', 'pricebook', 'integrations', 'billing'];

  it('one tablist with 8 tabs, each naming its panel', () => {
    const page = read('src/pages/SettingsPage.tsx');
    expect(page).toContain('role="tablist"');
    expect(page).toContain('aria-label="Settings sections"');
    expect(page).toContain('role="tab"');
    expect(page).toContain('aria-selected={tab === k}');
    expect(page).toContain('aria-controls={`settings-panel-${k}`}');
    expect(page).toContain('id={`settings-tab-${k}`}');
    // No bare toggle-button semantics left on the tab bar.
    expect(page).not.toContain('aria-pressed');
  });

  it('every tab has a matching tabpanel that names its tab', () => {
    const page = read('src/pages/SettingsPage.tsx');
    for (const k of TABS) {
      expect(page).toContain(`id="settings-panel-${k}"`);
      expect(page).toContain(`aria-labelledby="settings-tab-${k}"`);
      expect(page).toContain(`{tab === '${k}'`);
    }
    expect(page.match(/role="tabpanel"/g)?.length).toBe(TABS.length);
  });
});

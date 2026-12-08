import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_DATE_MODIFIED } from '../src/shared/guides.ts';
import { SITEMAP_META } from '../src/lib/seo.ts';

const root = process.cwd();
// Read the committed sitemap at module top, BEFORE the dynamic import
// of the prerender script below: importing it runs the script (it writes
// dist/ files), so the committed file must be captured first for the
// byte-identity check to mean anything.
const committedSitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');

function sitemapLastmod(sitemap: string, route: string): string | null {
  const m = sitemap.match(
    new RegExp(`<loc>https://www\\.ausolarops\\.website${route}</loc>[\\s\\S]*?<lastmod>([^<]+)</lastmod>`),
  );
  return m ? m[1] : null;
}

describe('Round 31: generated sitemap', () => {
  it('committed public/sitemap.xml is byte-identical to the generated output', async () => {
    const { buildSitemapXml } = await import('../scripts/prerender-public.mjs');
    expect(committedSitemap).toBe(buildSitemapXml());
  });

  it('/manual lastmod is 2026-12-08 (Round 27 rewrote the manual; the hand-edited sitemap still said 2026-12-06)', () => {
    expect(sitemapLastmod(committedSitemap, '/manual')).toBe('2026-12-08');
  });

  it('/privacy and /terms lastmod stays 2026-12-06: Round 18 only added a skip link to LegalPage, no legal text changed', () => {
    expect(sitemapLastmod(committedSitemap, '/privacy')).toBe('2026-12-06');
    expect(sitemapLastmod(committedSitemap, '/terms')).toBe('2026-12-06');
  });

  it('sitemap lists exactly the prerendered public routes — none missing, no extras, no private routes', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const routes = (PRERENDER_PAGES as Array<{ route: string }>).map((p) => p.route);
    const locs = [...committedSitemap.matchAll(/<loc>(https:\/\/www\.ausolarops\.website[^<]*)<\/loc>/g)]
      .map((m) => m[1].replace('https://www.ausolarops.website', '') || '/');
    expect(locs.sort()).toEqual([...routes].sort());
    for (const p of ['/login', '/admin', '/dashboard', '/jobs', '/settings', '/portal', '/accept']) {
      expect(committedSitemap).not.toContain(`ausolarops.website${p}<`);
    }
    // Every entry carries both hreflang alternates.
    for (const r of routes) {
      const loc = `https://www.ausolarops.website${r}`;
      expect(committedSitemap).toContain(`<xhtml:link rel="alternate" hreflang="en-AU" href="${loc}"/>`);
      expect(committedSitemap).toContain(`<xhtml:link rel="alternate" hreflang="x-default" href="${loc}"/>`);
    }
  });

  it('every lastmod matches its single source of truth (SITEMAP_META, or GUIDE_DATE_MODIFIED for guides)', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    for (const p of PRERENDER_PAGES as Array<{ route: string }>) {
      const expected = p.route.startsWith('/guides/')
        ? GUIDE_DATE_MODIFIED
        : SITEMAP_META[p.route]?.lastmod;
      expect(expected, `${p.route} has a sitemap lastmod source`).toBeTruthy();
      expect(sitemapLastmod(committedSitemap, p.route), p.route).toBe(expected);
      expect(expected).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    // And the constant covers every non-guide public route — a new page
    // cannot be prerendered without a sitemap entry (the generator throws).
    const nonGuide = (PRERENDER_PAGES as Array<{ route: string }>)
      .map((p) => p.route)
      .filter((r) => !r.startsWith('/guides/'));
    expect(Object.keys(SITEMAP_META).sort()).toEqual([...nonGuide].sort());
  });
});

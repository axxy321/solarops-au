import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const STALE_PRICES = ['$19', '$129', '$299', '$599'];
const CURRENT_PRICES = ['$5', '$99', '$249', '$499'];

// Recursively list files under dir, skipping build output, deps and VCS.
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

describe('round 22 — product/SEO: pricing, placeholder text, guide/SEO sync', () => {
  it('no stale $19/$129/$299/$599 pricing anywhere except round history notes and absence-asserting tests', () => {
    const offenders: string[] = [];
    for (const file of walk(root)) {
      const rel = path.relative(root, file);
      // Historical round notes document the old prices; tests assert their absence.
      if (/^FIXED-ROUND-.*\.md$/.test(rel) || rel.startsWith('tests/')) continue;
      if (!/\.(ts|tsx|js|mjs|html|json|md|xml|txt|sql|css|csv)$/.test(rel)) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const stale of STALE_PRICES) {
        if (text.includes(stale)) offenders.push(`${rel} contains ${stale}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('live pricing surfaces carry only the current $5/job, $99/$249/$499 AUD prices', () => {
    // Round 27: the manual's pricing lines live in src/shared/manualSections.ts
    // (ManualPage.tsx renders them); the prerender generates /manual from there.
    for (const file of ['index.html', 'src/pages/LandingPage.tsx', 'src/shared/manualSections.ts', 'scripts/prerender-public.mjs']) {
      const text = read(file);
      for (const price of CURRENT_PRICES) expect(text).toContain(price);
      for (const stale of STALE_PRICES) expect(text).not.toContain(stale);
    }
    for (const stale of STALE_PRICES) expect(read('src/pages/ManualPage.tsx')).not.toContain(stale);
    // JSON-LD offers in the shell are the current four plans, AUD.
    const ld = JSON.parse(read('index.html').match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    const software = ld['@graph'].find((n: any) => n['@type'] === 'SoftwareApplication');
    expect(software.offers.map((o: any) => o.price)).toEqual(['5', '99', '249', '499']);
    expect(software.offers.every((o: any) => o.priceCurrency === 'AUD')).toBe(true);
  });

  it('landing, guides, manual, STC trust, calculator and legal pages carry no placeholder or unwanted text', () => {
    const files = [
      'src/pages/LandingPage.tsx',
      'src/shared/guides.ts',
      'src/pages/ManualPage.tsx',
      'src/pages/StcTrustPage.tsx',
      'src/pages/CalculatorPage.tsx',
      'src/pages/LegalPage.tsx',
      'src/pages/GuidesPage.tsx',
      'scripts/prerender-public.mjs',
    ];
    for (const file of files) {
      const text = read(file);
      for (const junk of ['lorem ipsum', 'Lorem Ipsum', 'coming soon', 'Coming Soon', 'TODO', 'FIXME', 'TBD', 'XXX']) {
        expect(text, `${file} must not contain ${junk}`).not.toContain(junk);
      }
      // Operator is SolarOps AU only — no personal name anywhere public-facing.
      expect(text, `${file} must not name the operator`).not.toMatch(/Ankur|Vishwakarma/i);
      // No fabricated approval or guarantee claims.
      expect(text).not.toContain('NETCC approved');
      expect(text).not.toContain('guaranteed CER acceptance');
    }
  });

  it('guide slugs stay in sync across source, SEO meta, prerender and sitemap', async () => {
    // Source of truth: GUIDES in src/shared/guides.ts.
    const guidesSrc = read('src/shared/guides.ts');
    const fromGuides = [...guidesSrc.matchAll(/slug:'([a-z0-9-]+)'/g)].map((m) => m[1]).sort();
    expect(fromGuides.length).toBe(9);

    // seo.ts PUBLIC_PAGES keys.
    const seoSrc = read('src/lib/seo.ts');
    const fromSeo = [...seoSrc.matchAll(/'\/guides\/([a-z0-9-]+)':/g)].map((m) => m[1]).sort();
    expect(fromSeo).toEqual(fromGuides);

    // Prerender routes. Round 27: guide entries are generated from GUIDES,
    // so assert on the generated pages, not route literals in the script.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; dateModified?: string }>;
    const fromPrerender = pages
      .filter((p) => p.route.startsWith('/guides/'))
      .map((p) => p.route.replace('/guides/', ''))
      .sort();
    expect(fromPrerender).toEqual(fromGuides);
    // Every guide prerender entry carries the current dateModified.
    expect(pages.filter((p) => p.route.startsWith('/guides/')).every((p) => p.dateModified === '2026-12-08')).toBe(true);

    // Sitemap locs.
    const sitemap = read('public/sitemap.xml');
    const fromSitemap = [...sitemap.matchAll(/<loc>https:\/\/www\.ausolarops\.website\/guides\/([a-z0-9-]+)<\/loc>/g)]
      .map((m) => m[1])
      .sort();
    expect(fromSitemap).toEqual(fromGuides);
    // Sitemap lastmod for every guide matches the prerender dateModified.
    for (const slug of fromGuides) {
      const block = sitemap.match(new RegExp(`<loc>https://www\\.ausolarops\\.website/guides/${slug}</loc>[\\s\\S]*?<lastmod>([^<]+)</lastmod>`));
      expect(block?.[1]).toBe('2026-12-08');
    }
  });

  it('every public route has matching title/description in seo.ts and the prerender script', () => {
    const seoSrc = read('src/lib/seo.ts');
    const prerenderSrc = read('scripts/prerender-public.mjs');
    const routes = ['/', '/manual', '/stc-trust', '/calculator', '/guides', '/privacy', '/terms'];
    for (const route of routes) {
      expect(seoSrc).toContain(`'${route}':`);
      expect(prerenderSrc).toContain(`route: '${route}'`);
    }
    // Prerender and seo.ts agree on the home title (spot-check against drift).
    expect(prerenderSrc).toContain('SolarOps AU — Battery-Job Evidence Packs for Installers');
    expect(seoSrc).toContain('SolarOps AU — Battery-Job Evidence Packs for Installers');
  });
});

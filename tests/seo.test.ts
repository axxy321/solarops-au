import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { seoForPath } from '../src/lib/seo.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

describe('SEO', () => {
  it('index.html has canonical, hreflang, OG/Twitter and honest structured data', () => {
    const html = read('index.html');
    expect(html).toContain('<html lang="en-AU">');
    expect(html).toContain('rel="canonical" href="https://www.ausolarops.website/"');
    expect(html).toContain('hreflang="en-AU"');
    expect(html).toContain('property="og:image"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    const types = ld['@graph'].map((n: any) => n['@type']);
    expect(types).toEqual(expect.arrayContaining(['Organization', 'WebSite', 'WebPage', 'SoftwareApplication', 'FAQPage']));
    const software = ld['@graph'].find((n: any) => n['@type'] === 'SoftwareApplication');
    expect(software.offers.map((o: any) => o.price)).toEqual(['19', '129', '299', '599']);
    expect(software.offers.every((o: any) => o.priceCurrency === 'AUD')).toBe(true);
    // No fabricated ratings/reviews.
    expect(html).not.toContain('aggregateRating');
    expect(html).not.toContain('"@type": "Review"');
    expect(html).toContain('operated from India');
    expect(html).toContain('does not claim NETCC');
  });

  it('robots.txt blocks private routes and points at the sitemap', () => {
    const robots = read('public/robots.txt');
    expect(robots).toContain('Sitemap: https://www.ausolarops.website/sitemap.xml');
    for (const p of ['/api/', '/admin', '/login', '/dashboard', '/jobs/', '/settings', '/accept/', '/portal/']) {
      expect(robots).toContain(`Disallow: ${p}`);
    }
  });

  it('sitemap lists only public indexable pages with hreflang', () => {
    const sitemap = read('public/sitemap.xml');
    for (const u of ['/', '/manual', '/stc-trust', '/privacy', '/terms']) {
      expect(sitemap).toContain(`<loc>https://www.ausolarops.website${u}</loc>`);
    }
    expect(sitemap).toContain('hreflang="en-AU"');
    for (const p of ['/login', '/admin', '/dashboard', '/settings', '/portal']) {
      expect(sitemap).not.toContain(`ausolarops.website${p}<`);
    }
  });

  it('per-route meta: public pages indexable with own canonical, private noindex', () => {
    expect(seoForPath('/').robots).toContain('index, follow');
    expect(seoForPath('/manual').canonical).toBe('https://www.ausolarops.website/manual');
    expect(seoForPath('/manual/').canonical).toBe('https://www.ausolarops.website/manual');
    expect(seoForPath('/stc-trust').title).toContain('STC');
    for (const p of ['/login', '/admin', '/admin/login', '/dashboard', '/jobs/abc', '/settings', '/accept/token', '/portal/token', '/onboarding']) {
      expect(seoForPath(p).robots).toBe('noindex, nofollow');
    }
  });

  it('visible FAQ matches structured data and landing images are performant', () => {
    const landing = read('src/pages/LandingPage.tsx');
    expect(landing).toContain('id="faq"');
    expect(landing).toContain('Does SolarOps AU submit DNSP or STC applications for me?');
    expect(landing).toContain("loading={eager ? 'eager' : 'lazy'}");
    expect(landing).toContain('decoding="async"');
    expect((landing.match(/<h1/g) ?? []).length).toBe(1);
  });

  it('vercel headers noindex private routes', () => {
    const cfg = JSON.parse(read('vercel.json'));
    const noindex = cfg.headers.filter((h: any) => h.headers.some((x: any) => x.key === 'X-Robots-Tag')).map((h: any) => h.source);
    expect(noindex).toEqual(expect.arrayContaining(['/login', '/admin/:path*', '/dashboard', '/accept/:path*', '/portal/:path*']));
  });
});

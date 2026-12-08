import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { adjustLdJsonForPath, seoForPath } from '../src/lib/seo.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Minimal JPEG dimension reader (SOF0/SOF2 marker).
function jpegSize(buf: Buffer): { width: number; height: number } {
  let off = 2;
  while (off < buf.length - 1) {
    if (buf[off] !== 0xff) { off += 1; continue; }
    const marker = buf[off + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      return { height: buf.readUInt16BE(off + 5), width: buf.readUInt16BE(off + 7) };
    }
    const len = buf.readUInt16BE(off + 2);
    off += 2 + len;
  }
  throw new Error('no SOF marker found');
}

function pngSize(buf: Buffer): { width: number; height: number } {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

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
    expect(software.offers.map((o: any) => o.price)).toEqual(['5', '99', '249', '499']);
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
    for (const u of ['/', '/manual', '/stc-trust', '/privacy', '/terms', '/guides/stc-calculator-worked-examples']) {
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

  it('favicon: ICO contains a 48px entry (Google minimum) and a 48x48 PNG is linked', () => {
    const ico = fs.readFileSync(path.join(root, 'public/favicon.ico'));
    const count = ico.readUInt16LE(4);
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256);
    expect(sizes).toEqual(expect.arrayContaining([16, 32, 48]));
    const png48 = fs.readFileSync(path.join(root, 'public/favicon-48x48.png'));
    expect(pngSize(png48)).toEqual({ width: 48, height: 48 });
    const html = read('index.html');
    expect(html).toContain('sizes="48x48" href="/favicon-48x48.png"');
    expect(html).toContain('href="/favicon.ico"');
  });

  it('OG image is a dedicated 1200x630 JPEG under 300 KB, not the 1.2 MB hero', () => {
    const og = fs.readFileSync(path.join(root, 'public/og-image.jpg'));
    expect(og[0]).toBe(0xff);
    expect(og[1]).toBe(0xd8);
    expect(og.length).toBeLessThan(300 * 1024);
    expect(jpegSize(og)).toEqual({ width: 1200, height: 630 });
    const html = read('index.html');
    expect(html).toContain('property="og:image" content="https://www.ausolarops.website/og-image.jpg"');
    expect(html).toContain('property="og:image:secure_url" content="https://www.ausolarops.website/og-image.jpg"');
    expect(html).toContain('property="og:image:type" content="image/jpeg"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain('name="twitter:image" content="https://www.ausolarops.website/og-image.jpg"');
    expect(html).not.toContain('property="og:image" content="https://www.ausolarops.website/src/assets');
  });

  it('home meta description is short enough to display (<=160 chars) everywhere it is defined', () => {
    const html = read('index.html');
    const desc = html.match(/<meta name="description" content="([^"]*)" \/>/)![1];
    expect(desc.length).toBeLessThanOrEqual(160);
    expect(seoForPath('/').description.length).toBeLessThanOrEqual(160);
    const prerender = read('scripts/prerender-public.mjs');
    expect(prerender).not.toContain('Track quoting, DNSP status, install evidence');
  });

  it('landing images are compressed (hero was 1.2 MB)', () => {
    for (const f of [
      'src/assets/images/hero_australian_solar_home_1796453033091.jpg',
      'src/assets/images/field_battery_install_1796453034024.jpg',
      'src/assets/images/site_inspection_roof_1796453034636.jpg',
    ]) {
      expect(fs.statSync(path.join(root, f)).size).toBeLessThan(400 * 1024);
    }
  });

  it('adjustLdJsonForPath keeps home FAQ, strips it on sub-routes, and retargets WebPage', () => {
    const html = read('index.html');
    const raw = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
    const home = JSON.parse(adjustLdJsonForPath(raw, '/', seoForPath('/')));
    expect(home['@graph'].map((n: any) => n['@type'])).toContain('FAQPage');
    const manual = JSON.parse(adjustLdJsonForPath(raw, '/manual', seoForPath('/manual')));
    expect(manual['@graph'].map((n: any) => n['@type'])).not.toContain('FAQPage');
    const wp = manual['@graph'].find((n: any) => n['@type'] === 'WebPage');
    expect(wp.url).toBe('https://www.ausolarops.website/manual');
    expect(wp.name).toBe(seoForPath('/manual').title);
    expect(adjustLdJsonForPath('not json', '/manual', seoForPath('/manual'))).toBe('not json');
  });

  it('every public page title is 60 chars or fewer (no search truncation)', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    for (const p of PRERENDER_PAGES as Array<{ route: string; title: string }>) {
      expect(p.title.length, `${p.route} title`).toBeLessThanOrEqual(60);
    }
    for (const route of ['/', '/manual', '/stc-trust', '/calculator', '/guides', '/guides/battery-stc-evidence-checklist', '/guides/cer-photo-labelling-guide', '/guides/dnsp-tracking-guide', '/guides/jan-2027-battery-rebate-step-down', '/guides/nsw-cer-installer-portal-csip-aus', '/guides/stc-claim-pre-lodgement-checklist', '/guides/stc-calculator-worked-examples', '/guides/stc-agent-handoff-deep-dive', '/guides/victoria-solar-battery-rebate-stacking', '/privacy', '/terms']) {
      expect(seoForPath(route).title.length, `${route} SPA title`).toBeLessThanOrEqual(60);
    }
  });

  it('/calculator rewrite serves the prerendered page, not the SPA shell', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const rw = vercel.rewrites.find((r: any) => r.source === '/calculator');
    expect(rw.destination).toBe('/calculator/index.html');
  });

  it('no catch-all rewrite to /index.html: unknown public URLs must keep returning a real 404', () => {
    // Verified live 2026-12-08: /definitely-not-a-page-xyz and
    // /guides/no-such-guide both return Vercel 404. A catch-all SPA
    // rewrite would turn every typo URL into a 200 soft-404. Named app
    // routes (/login, /jobs/:id, ...) may still serve the SPA shell —
    // they are all noindex and render a client-side Not Found page for
    // unknown ids — but no rewrite source may be a wildcard that
    // catches unmatched public paths.
    const vercel = JSON.parse(read('vercel.json'));
    for (const r of vercel.rewrites as Array<{ source: string; destination: string }>) {
      // A root catch-all ((.*), /*, /:path*) would swallow unmatched
      // public paths into the SPA shell. The only (.*) source is the
      // /api/ prefix, which cannot match a public page URL.
      expect(r.source, r.source).not.toMatch(/^\/?(\(\.\*\)|\*|:path\*)/);
      if (r.source.includes('(.*)')) {
        expect(r.source.startsWith('/api/'), r.source).toBe(true);
      }
    }
    // Unknown guide slugs must 404 rather than fall back to the shell:
    // the slug rewrite targets a per-slug prerendered file that only
    // exists for real guides.
    const guideSlug = (vercel.rewrites as Array<{ source: string; destination: string }>)
      .find((r) => r.source === '/guides/:slug');
    expect(guideSlug?.destination).toBe('/guides/:slug/index.html');
  });
});

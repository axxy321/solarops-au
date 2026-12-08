import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Round 29 — product/SEO: unknown URLs get a branded 404 page, not
// Vercel's bare plain-text page (live 2026-12-08: /nonexistent-page-xyz
// and /guides/does-not-exist both returned Vercel's "The page could not
// be found / NOT_FOUND" with no branding and no way home) and not the
// home shell sent with a 404 status (what the Express server did —
// crawlers saw a 404 titled and bodied as the home page). The status
// stays a real 404 on both hosts; only the body changes. No pricing,
// personal-name or claim changes; the 404 copy promises nothing.

describe('Round 29 — branded 404 page', () => {
  it('the 404 copy is honest, branded and gives the visitor a way home', async () => {
    const { NOT_FOUND, PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    expect(NOT_FOUND.title).toBe('Page not found — SolarOps AU');
    expect(NOT_FOUND.body).toContain('<h1>Page not found</h1>');
    expect(NOT_FOUND.body).toContain('does not exist or may have moved');
    for (const href of ['/', '/calculator', '/guides', '/manual', '/stc-trust', '/login']) {
      expect(NOT_FOUND.body, href).toContain(`href="${href}"`);
    }
    // Not home-page copy, no pricing, no guarantee, no personal name.
    expect(NOT_FOUND.body).not.toContain('Battery-Job Evidence Packs');
    expect(NOT_FOUND.body).not.toContain('$5');
    expect(NOT_FOUND.body).not.toContain('guarantee');
    // A 404 is not a public route and must never be indexed via the sitemap.
    expect(PRERENDER_PAGES.some((p: { route: string }) => p.route === '/404')).toBe(false);
    expect(read('public/sitemap.xml')).not.toContain('404');
  });

  it('renderNotFound strips home-page meta and structured data from the shell', async () => {
    const { NOT_FOUND, renderNotFound } = await import('../scripts/prerender-public.mjs');
    const html = renderNotFound(read('dist/index.html'));
    expect(html).toContain(`<title>${NOT_FOUND.title}</title>`);
    expect(html).toContain(`content="${NOT_FOUND.description}"`);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    // A 404 must not canonicalize to home or claim the home URL.
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('hreflang=');
    expect(html).not.toContain('property="og:url"');
    expect(html).toContain(`<meta property="og:title" content="${NOT_FOUND.title}" />`);
    // JSON-LD keeps only the site-wide nodes: the home page's WebPage /
    // SoftwareApplication / FAQPage would misdescribe a missing page.
    const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
    const parsed = JSON.parse(ld);
    const types = parsed['@graph'].map((n: { '@type': string }) => n['@type']);
    expect(types).toContain('Organization');
    expect(types).toContain('WebSite');
    expect(types).not.toContain('WebPage');
    expect(types).not.toContain('SoftwareApplication');
    expect(types).not.toContain('FAQPage');
    // The branded body replaces the shell root, marked as the 404.
    expect(html).toContain('<div id="root" data-prerendered="/404">');
    expect(html).toContain('<h1>Page not found</h1>');
    expect(html).toContain('href="/guides"');
  });

  it('the prerender writes dist/404.html identical to renderNotFound(shell)', async () => {
    const { renderNotFound } = await import('../scripts/prerender-public.mjs');
    // Importing the prerender script runs its write loop (existing
    // Round 27 pattern), so dist/404.html must exist afterwards.
    const onDisk = read('dist/404.html');
    expect(onDisk).toBe(renderNotFound(read('dist/index.html')));
    expect(onDisk).toContain('Page not found');
  });

  it('the Express server serves 404.html — not the home shell — for unknown paths', () => {
    const serverSrc = read('server.ts');
    expect(serverSrc).toContain("path.join(distDir, '404.html')");
    expect(serverSrc).not.toContain(
      "res.status(404).sendFile(path.join(distDir, 'index.html'))",
    );
  });
});

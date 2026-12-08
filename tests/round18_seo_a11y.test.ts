import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { seoForPath } from '../src/lib/seo.ts';
import { GUIDES } from '../src/shared/guides.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Round 18: guide pages are articles (og:type + article:modified_time),
// every guide's modified date matches the sitemap lastmod, and every
// public page + the app shell carry a "Skip to main content" link
// (WCAG 2.4.1) whose target is the page's <main id="main-content">.

describe('Round 18 — guide og:type / modified dates', () => {
  it('seoForPath marks guides as articles with the sitemap date, other public pages as website', () => {
    for (const g of GUIDES) {
      const meta = seoForPath(`/guides/${g.slug}`);
      expect(meta.ogType).toBe('article');
      expect(meta.dateModified).toBe('2026-12-08');
      expect(meta.robots).toContain('index, follow');
    }
    expect(seoForPath('/guides').ogType).toBe('website');
    expect(seoForPath('/guides').dateModified).toBeUndefined();
    for (const p of ['/', '/manual', '/calculator', '/stc-trust', '/privacy', '/terms']) {
      expect(seoForPath(p).ogType).toBe('website');
      expect(seoForPath(p).dateModified).toBeUndefined();
    }
    expect(seoForPath('/login').ogType).toBe('website');
    expect(seoForPath('/login').robots).toBe('noindex, nofollow');
  });

  it('prerender: all 9 guide entries carry an explicit dateModified 2026-12-08', async () => {
    // Round 27: guide entries are generated from GUIDES, so assert on the
    // generated pages, not route literals in the script.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; dateModified?: string }>;
    const guideRoutes = pages.filter((p) => p.route.startsWith('/guides/'));
    expect(guideRoutes).toHaveLength(9);
    for (const p of guideRoutes) expect(p.dateModified).toBe('2026-12-08');
    // No guide may fall back to the stale 2026-12-06 default.
    for (const g of GUIDES) {
      expect(guideRoutes.some((p) => p.route === `/guides/${g.slug}`)).toBe(true);
    }
  });

  it('prerender: guide output gets og:type=article + article:modified_time, other pages keep website', () => {
    const script = read('scripts/prerender-public.mjs');
    expect(script).toContain(`<meta property="og:type" content="article" />`);
    expect(script).toContain(`<meta property="article:modified_time" content="${'${modified}'}" />`);
    expect(script).toContain(`<meta property="og:type" content="website" />`);
    expect(script).toContain('const isGuide = p.route.startsWith');
  });

  it('guide Article dateModified matches the sitemap lastmod for every guide', () => {
    const sitemap = read('public/sitemap.xml');
    for (const g of GUIDES) {
      const m = sitemap.match(
        new RegExp(`<loc>https://www\\.ausolarops\\.website/guides/${g.slug}</loc>[\\s\\S]*?<lastmod>([^<]+)</lastmod>`),
      );
      expect(m, `sitemap entry for ${g.slug}`).not.toBeNull();
      expect(m![1]).toBe('2026-12-08');
    }
  });

  it('applySeo sets og:type and article:modified_time, and removes a stale article meta off guides', () => {
    const seo = read('src/lib/seo.ts');
    expect(seo).toContain(`setMeta('meta[property="og:type"]', 'content', meta.ogType)`);
    expect(seo).toContain(`setMeta('meta[property="article:modified_time"]', 'content', meta.dateModified)`);
    expect(seo).toContain('articleMeta.remove()');
  });
});

describe('Round 18 — skip to main content (WCAG 2.4.1)', () => {
  it('SkipLink renders an anchor to #main-content with the .skip-link class', () => {
    const src = read('src/components/SkipLink.tsx');
    expect(src).toContain('href="#main-content"');
    expect(src).toContain('className="skip-link"');
    expect(src).toContain('Skip to main content');
  });

  it('index.css hides the skip link until keyboard focus, then shows it visibly', () => {
    const css = read('src/index.css');
    expect(css).toContain('.skip-link {');
    expect(css).toContain('top: -100%');
    expect(css).toContain('.skip-link:focus-visible {');
    expect(css).toContain('top: 1rem');
  });

  it('every prerendered public page shell carries the skip link and a main#main-content target', () => {
    const shells = [
      'src/pages/LandingPage.tsx',
      'src/pages/CalculatorPage.tsx',
      'src/pages/GuidesPage.tsx',
      'src/pages/ManualPage.tsx',
      'src/pages/StcTrustPage.tsx',
      'src/pages/LegalPage.tsx',
    ];
    for (const p of shells) {
      const src = read(p);
      expect(src, p).toContain('<SkipLink />');
      expect(src, p).toContain('<main id="main-content"');
      expect(src, p).toContain(`from '../components/SkipLink.tsx'`);
    }
    // The app shell covers every workspace page (dashboard, jobs, settings…).
    const layout = read('src/components/Layout.tsx');
    expect(layout).toContain('<SkipLink />');
    expect(layout).toContain('<main id="main-content"');
    expect(layout).toContain(`from './SkipLink.tsx'`);
    // Exactly one skip link and one main-content target per shell.
    for (const p of [...shells, 'src/components/Layout.tsx']) {
      const src = read(p);
      expect((src.match(/<SkipLink \/>/g) ?? []).length, p).toBe(1);
      expect((src.match(/<main id="main-content"/g) ?? []).length, p).toBe(1);
    }
  });

  it('prerendered static HTML carries the same skip link and main target (first paint, pre-hydration)', () => {
    const script = read('scripts/prerender-public.mjs');
    expect(script).toContain('const SKIP_LINK = `<a href="#main-content" class="skip-link">Skip to main content</a>`');
    expect(script).toContain('<main id="main-content">');
    expect(script).toContain('${SKIP_LINK}${NAV}<main id="main-content">');
  });
});

describe('Round 18 — earlier open items verified closed (not re-fixed)', () => {
  it('Round 12 label sweep: every form control is labelled (native label, aria-label, or wrapping label)', () => {
    // Source-level audit mirroring the manual Round 18 check: 209 controls,
    // 0 genuinely unlabeled. Field wrappers (<label> in OperationsPage) and
    // AuDateInput id-forwarding are real associations, not gaps.
    const pages = fs
      .readdirSync(path.join(root, 'src/pages'))
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => `src/pages/${f}`);
    const comps: string[] = [];
    (function walk(d: string) {
      for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (p.endsWith('.tsx')) comps.push(p);
      }
    })('src/components');
    let total = 0;
    let labelled = 0;
    for (const f of [...pages, ...comps]) {
      const src = read(f);
      const fors = new Set([...src.matchAll(/htmlFor=["']([^"']+)["']/g)].map((m) => m[1]));
      const dynFors = new Set([...src.matchAll(/htmlFor=\{([^}]+)\}/g)].map((m) => m[1].trim()));
      const labelRegions: Array<[number, number]> = [];
      const lr = /<label\b[\s\S]*?<\/label>/g;
      let lm: RegExpExecArray | null;
      while ((lm = lr.exec(src))) labelRegions.push([lm.index, lm.index + lm[0].length]);
      // <Field label="…"> in OperationsPage wraps children in a real <label>.
      const fieldRegions: Array<[number, number]> = [];
      const fr = /<Field\b[^>]*>[\s\S]*?<\/Field>/g;
      let fm: RegExpExecArray | null;
      while ((fm = fr.exec(src))) fieldRegions.push([fm.index, fm.index + fm[0].length]);
      const re = /<(input|select|textarea)\b([\s\S]*?)(\/>|>(?:[\s\S]*?)<\/\1>)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const [, , attrs] = m;
        if (/type=["']hidden["']/.test(attrs)) continue;
        total++;
        const id = (attrs.match(/\bid=["']([^"']+)["']/) || [])[1];
        const dynId = (attrs.match(/\bid=\{([^}]+)\}/) || [])[1]?.trim();
        const inLabel = labelRegions.some(([a, b]) => m!.index >= a && m!.index < b);
        const inField = fieldRegions.some(([a, b]) => m!.index >= a && m!.index < b);
        const ok =
          /aria-label=|aria-labelledby=/.test(attrs) ||
          (id !== undefined && fors.has(id)) ||
          (dynId !== undefined && dynFors.has(dynId)) ||
          inLabel ||
          inField;
        if (ok) labelled++;
        else expect(`unlabeled control in ${f}: ${attrs.slice(0, 80)}`).toBe('');
      }
    }
    expect(total).toBeGreaterThan(150);
    expect(labelled).toBe(total);
  });

  it('Round 12 long titles: every prerendered page title is 60 chars or under', async () => {
    // Round 27: guide titles are generated from seo.ts, so assert on the
    // generated pages, not title literals in the script.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    // Round 32: the dedicated /pricing page makes 17 public routes.
    const titles = (PRERENDER_PAGES as Array<{ title: string }>).map((p) => p.title);
    expect(titles.length).toBe(17);
    for (const t of titles) expect(t.length).toBeLessThanOrEqual(60);
  });
});

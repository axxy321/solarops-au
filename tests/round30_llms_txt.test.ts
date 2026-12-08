import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES } from '../src/shared/guides.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const SITE = 'https://www.ausolarops.website';

// Round 30 — product/SEO: public/llms.txt. The site already had robots.txt
// and sitemap.xml but no llms.txt, so LLM crawlers had no machine-readable
// summary of what SolarOps AU is, what it costs, and what it does not do.
// The file follows the llms.txt convention (title, summary blockquote,
// sections with absolute markdown links) and repeats only facts already
// published on the prerendered pages: real pricing, the 14-day trial,
// manual DNSP/STC submission, no NETCC/CER approval claim. It links every
// public route and every guide, and links nothing private.
describe('Round 30 — public llms.txt', () => {
  it('identifies the site and states the honest scope', () => {
    const llms = read('public/llms.txt');
    expect(llms.startsWith('# SolarOps AU\n')).toBe(true);
    expect(llms).toContain('> SolarOps AU is a compliance-first job and evidence-pack platform');
    expect(llms).toContain('built and operated from India');
    expect(llms).toContain('DNSP and STC submissions remain manual');
    expect(llms).toContain('does not claim NETCC or Clean Energy Regulator approval');
    expect(llms).toContain('Does not guarantee CER or DNSP approval');
    expect(llms).toContain('sales@ausolarops.website');
  });

  it('states the real pricing and trial, unchanged', () => {
    const llms = read('public/llms.txt');
    for (const price of ['$5 AUD per active job', '$99 AUD per month', '$249 AUD per month', '$499 AUD per month']) {
      expect(llms).toContain(price);
    }
    expect(llms).toContain('One 14-day free trial per ABN and owner account');
    expect(llms).toContain('billed through Paddle');
  });

  it('links every public route in the sitemap, and only absolute site URLs', () => {
    const llms = read('public/llms.txt');
    // The sitemap is the pinned list of public indexable routes (seo.test);
    // deriving the list from it keeps this test from importing
    // prerender-public.mjs, whose top-level build loop rewrites dist/ on
    // import — with ~20 test files importing it in parallel, a second
    // importer can read a truncated dist/index.html shell and poison dist.
    const sitemap = read('public/sitemap.xml');
    const routes = [...sitemap.matchAll(/<loc>https:\/\/www\.ausolarops\.website([^<]*)<\/loc>/g)].map((m) => m[1]);
    // Round 32: the dedicated /pricing page makes 17 public routes.
    expect(routes.length).toBe(17);
    for (const route of routes) {
      expect(llms, route).toContain(`(${SITE}${route})`);
    }
    // No relative markdown links: every link target is an absolute site URL.
    expect(llms).not.toContain('](/)');
    expect(llms).not.toContain('](guides/');
    const targets = [...llms.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) {
      expect(t.startsWith(SITE)).toBe(true);
    }
  });

  it('links every guide by slug with its exact title', () => {
    const llms = read('public/llms.txt');
    expect(GUIDES.length).toBe(9);
    for (const g of GUIDES) {
      expect(llms, g.slug).toContain(`[${g.title}](${SITE}/guides/${g.slug})`);
    }
  });

  it('links nothing private and makes no fake claims', () => {
    const llms = read('public/llms.txt');
    for (const p of ['/login', '/dashboard', '/admin', '/api/', '/jobs', '/settings', '/onboarding', '/customers']) {
      expect(llms, p).not.toContain(p);
    }
    // No fabricated ratings, reviews, testimonials or guarantees.
    for (const s of ['aggregateRating', 'Review', 'testimonial', '5-star', 'guaranteed CER', 'guaranteed approval', '#1', 'best solar', 'leading solar']) {
      expect(llms, s).not.toContain(s);
    }
    // No personal name anywhere in the file.
    expect(llms).not.toContain('Ankur');
  });
});

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES, GUIDE_SOURCES, guideBySlug } from '../src/shared/guides.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function prerenderPages() {
  const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
  return PRERENDER_PAGES as Array<{
    route: string;
    body: string;
    title: string;
    description: string;
    dateModified?: string;
  }>;
}

// Round 28 — product/SEO: every guide links out to the official source
// it tells readers to verify against, and the NSW backstop dates are
// attributed to the network they belong to.
//
// Audit that motivated this round (2026-12-08, all checked first):
// - Sitemap (17 URLs) = prerender (17 routes) = seo.ts — still in lock,
//   no fix needed (Round 25/26 tests already pin it).
// - No stale prices anywhere in src ($19/$129/$299/$599 absent; only the
//   live $5/job + $99/$249/$499 AUD), no rival-price claims (the only
//   OpenSolar/Pylon mentions are CSV-import header mapping, not claims).
// - No thin guide (thinnest is 530 words), no broken internal links,
//   all target="_blank" links already carry rel="noreferrer", wide
//   tables already sit in overflow-x-auto wrappers, empty states
//   already carry calls to action.
// - What WAS broken: all 9 guides cite CER / the REC Registry / Solar
//   Victoria / the NSW Government and repeatedly tell the reader to
//   "verify the current rules" — but linked to zero official sources.
// - Second find: the NSW guide stated the 22 February 2027 and
//   22 May 2027 backstop dates as NSW-wide. The current NSW portal page
//   and the June 2026 NSW factsheet carry neither date, and Ausgrid's
//   published dates (corroborated by multiple independent summaries of
//   them) show both dates are Ausgrid-network dates — Endeavour Energy
//   and Essential Energy phase in by postcode on their own dates.

describe('Round 28 — every guide carries verified official sources', () => {
  it('every guide has 2–3 sources, each an exact verified official URL', () => {
    expect(GUIDES).toHaveLength(9);
    // The allowlist is the set of URLs verified live on 2026-12-08:
    // CER SRES + STC calculator + create-STCs pages (cer.gov.au), the
    // REC Registry about page, Solar Victoria PV rebate, the NSW CER
    // Installer Portal page and the NSW backstop factsheet PDF. A new
    // source URL must be added here only after the same live check.
    const allowed = new Map(Object.values(GUIDE_SOURCES).map((s) => [s.url, s.label]));
    for (const g of GUIDES) {
      expect(g.sources.length, g.slug).toBeGreaterThanOrEqual(2);
      expect(g.sources.length, g.slug).toBeLessThanOrEqual(3);
      const urls = g.sources.map((s) => s.url);
      expect(new Set(urls).size, g.slug).toBe(urls.length);
      for (const s of g.sources) {
        expect(s.url.startsWith('https://'), `${g.slug} ${s.url}`).toBe(true);
        expect(allowed.get(s.url), `${g.slug} ${s.url}`).toBe(s.label);
      }
    }
  });

  it('GuidePage renders an Official sources section before Related guides', () => {
    const page = read('src/pages/GuidesPage.tsx');
    expect(page).toContain('Official sources');
    expect(page).toContain('aria-labelledby="official-sources"');
    expect(page).toContain('guide.sources.map');
    expect(page).toContain('target="_blank"');
    expect(page).toContain('rel="noreferrer"');
    // Sources sit between the content sections and Related guides, so
    // Related stays the final section (Round 24 structural guard).
    expect(page.indexOf('official-sources')).toBeLessThan(page.indexOf('related-guides'));
  });

  it('prerender mirrors the sources in static HTML, after the last content section and before Related', async () => {
    const pages = await prerenderPages();
    for (const g of GUIDES) {
      const body = pages.find((x) => x.route === `/guides/${g.slug}`)!.body;
      expect(body.match(/Official sources/g), g.slug).toHaveLength(1);
      const lastHeading = g.sections[g.sections.length - 1].heading;
      expect(body.indexOf('Official sources'), g.slug).toBeGreaterThan(body.indexOf(lastHeading));
      expect(body.indexOf('Official sources'), g.slug).toBeLessThan(body.indexOf('Related guides'));
      for (const s of g.sources) {
        expect(body, `${g.slug} ${s.url}`).toContain(esc(s.label));
        expect(body, `${g.slug} ${s.url}`).toContain(
          `<a href="${esc(s.url)}" target="_blank" rel="noreferrer">${esc(s.label)}</a>`,
        );
      }
    }
  });
});

describe('Round 28 — NSW backstop dates are Ausgrid dates, not NSW-wide', () => {
  it('the NSW guide attributes 22 Feb / 22 May 2027 to Ausgrid and says the other networks differ', () => {
    const guide = guideBySlug('nsw-cer-installer-portal-csip-aus')!;
    const text = guide.sections.flatMap((s) => s.points).join(' ');
    // The old NSW-wide phrasing is gone.
    expect(text).not.toContain(
      'All new and upgraded systems must be registered and backstop-enabled from 22 February 2027.',
    );
    expect(text).not.toContain('Systems approved before 23 November 2026 but not commissioned by 22 May 2027 must reapply.');
    // The dates stay, correctly scoped to Ausgrid; the network-start
    // dates (verified on the NSW portal page) are unchanged.
    expect(text).toContain('Endeavour Energy from 2 November 2026');
    expect(text).toContain('Ausgrid and Essential Energy from 23 November 2026');
    expect(text).toContain(
      'The 22 February 2027 date is Ausgrid’s published rollout-completion date: all new and upgraded systems on the Ausgrid network must be registered and backstop-enabled from 22 February 2027.',
    );
    expect(text).toContain(
      'Endeavour Energy and Essential Energy phase the backstop in by postcode on their own dates — check the network’s own page before relying on a date.',
    );
    expect(text).toContain(
      'Systems approved on the Ausgrid network before 23 November 2026 but not commissioned by 22 May 2027 must reapply.',
    );
    // Round 22 pins that still hold verbatim.
    expect(text).toContain('registered and backstop-enabled from 22 February 2027');
    expect(text).toContain('not commissioned by 22 May 2027 must reapply');
    expect(text).toContain('Free NSW training is available (20 CPD points)');
  });

  it('prerendered NSW guide carries the corrected attribution', async () => {
    const pages = await prerenderPages();
    const body = pages.find((x) => x.route === '/guides/nsw-cer-installer-portal-csip-aus')!.body;
    expect(body).toContain('22 February 2027');
    expect(body).toContain('22 May 2027');
    expect(body).toContain(esc('The 22 February 2027 date is Ausgrid’s published rollout-completion date'));
    expect(body).not.toContain('All new and upgraded systems must be registered and backstop-enabled from 22 February 2027.');
  });
});

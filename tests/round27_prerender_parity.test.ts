import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { GUIDES, GUIDE_DATE_MODIFIED, guideBySlug } from '../src/shared/guides.ts';
import { MANUAL_SECTIONS } from '../src/shared/manualSections.ts';
import { STC_RULE_CHANGE_LOG, STC_TRUST_REFERENCE } from '../src/shared/stcTrustReference.ts';
import { seoForPath } from '../src/lib/seo.ts';
import { calculateSolarStcs } from '../src/shared/compliance.ts';
import { calculatePublicBatteryStcs } from '../src/shared/batteryStc.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

// Same escaping as scripts/prerender-public.mjs so assertions match the
// generated HTML exactly.
const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const visibleWords = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .split(/\s+/)
    .filter(Boolean).length;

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
const bodyFor = (pages: Awaited<ReturnType<typeof prerenderPages>>, route: string) =>
  pages.find((x) => x.route === route)!.body;

// Round 27 — product/SEO: the prerendered public HTML is generated from
// the same source the React pages render. Before this round the crawler
// copy was a hand-written abridgement: 6 of 9 guides were missing whole
// sections, /manual showed a 7-bullet summary instead of its 15 sections,
// and /stc-trust showed 3 bullets instead of the zone/deeming tables and
// rule log. No pricing, personal-name or claim changes; no new figures —
// every number below is recomputed from the repo calculators.

describe('Round 27 — guide prerender bodies match guides.ts exactly', () => {
  it('every guide body carries its full intro, every section and every point', async () => {
    const pages = await prerenderPages();
    for (const g of GUIDES) {
      const body = bodyFor(pages, `/guides/${g.slug}`);
      expect(body, g.slug).toContain(`<h1>${esc(g.title)}</h1>`);
      expect(body, g.slug).toContain(esc(g.intro));
      for (const s of g.sections) {
        expect(body, `${g.slug} / ${s.heading}`).toContain(`<h2>${esc(s.heading)}</h2>`);
        for (const p of s.points) {
          expect(body, `${g.slug} / ${s.heading}`).toContain(esc(p));
        }
      }
      // Related guides: full titles, working links, after the last section.
      expect(body.match(/Related guides/g), g.slug).toHaveLength(1);
      for (const slug of g.related) {
        const rel = guideBySlug(slug)!;
        expect(body, `${g.slug} -> ${slug}`).toContain(`href="/guides/${slug}"`);
        expect(body, `${g.slug} -> ${slug}`).toContain(esc(rel.title));
      }
    }
  });

  it('the crawler copy of every guide is at least 500 words (Round 12 rule, now for prerender too)', async () => {
    const pages = await prerenderPages();
    for (const g of GUIDES) {
      const words = visibleWords(bodyFor(pages, `/guides/${g.slug}`));
      expect(words, `${g.slug} prerender words`).toBeGreaterThanOrEqual(500);
    }
  });

  it('guide meta comes from seo.ts, and the date is the single GUIDE_DATE_MODIFIED constant', async () => {
    const pages = await prerenderPages();
    expect(GUIDE_DATE_MODIFIED).toBe('2026-12-08');
    const sitemap = read('public/sitemap.xml');
    for (const g of GUIDES) {
      const p = pages.find((x) => x.route === `/guides/${g.slug}`)!;
      const meta = seoForPath(`/guides/${g.slug}`);
      expect(p.title, g.slug).toBe(meta.title);
      expect(p.description, g.slug).toBe(meta.description);
      expect(p.dateModified, g.slug).toBe(GUIDE_DATE_MODIFIED);
      expect(meta.dateModified, g.slug).toBe(GUIDE_DATE_MODIFIED);
      const block = sitemap.match(
        new RegExp(`<loc>https://www\\.ausolarops\\.website/guides/${g.slug}</loc>[\\s\\S]*?<lastmod>([^<]+)</lastmod>`),
      );
      expect(block?.[1], g.slug).toBe(GUIDE_DATE_MODIFIED);
    }
    // The constant is the only place the date is written.
    expect(read('src/lib/seo.ts')).toContain('GUIDE_DATE_MODIFIED');
    expect(read('scripts/prerender-public.mjs')).toContain('GUIDE_DATE_MODIFIED');
  });
});

describe('Round 27 — /manual prerender carries all 15 sections', () => {
  it('every manual section title and step is in the prerendered body', async () => {
    const pages = await prerenderPages();
    const body = bodyFor(pages, '/manual');
    expect(MANUAL_SECTIONS).toHaveLength(15);
    for (const s of MANUAL_SECTIONS) {
      expect(body, s.id).toContain(`<h2>${esc(s.title)}</h2>`);
      expect(body, s.id).toContain(`<section id="${s.id}">`);
      // Table-of-contents link to the section anchor.
      expect(body, s.id).toContain(`<a href="#${s.id}">${esc(s.title)}</a>`);
      for (const step of s.steps) {
        expect(body, `${s.id} / ${step.slice(0, 40)}`).toContain(esc(step));
      }
    }
    expect(body).toContain('What SolarOps does not do');
    expect(visibleWords(body)).toBeGreaterThanOrEqual(600);
  });
});

describe('Round 27 — /stc-trust prerender carries the reference tables', () => {
  it('zone ratings, deeming schedule, battery factor and rule log are all present', async () => {
    const pages = await prerenderPages();
    const body = bodyFor(pages, '/stc-trust');
    for (const z of STC_TRUST_REFERENCE.zoneRatings) {
      expect(body, `zone ${z.zone}`).toContain(`Zone ${z.zone} rating ${z.rating}, effective 2020-01-01 (unchanged since, no end date seeded)`);
    }
    for (const d of STC_TRUST_REFERENCE.deeming) {
      expect(body, `deeming ${d.installYear}`).toContain(
        `${d.installYear} installs: ${d.deemingYears} deeming year${d.deemingYears === 1 ? '' : 's'}, effective ${d.effectiveFrom} to ${d.effectiveTo}`,
      );
    }
    const b = STC_TRUST_REFERENCE.battery;
    expect(body).toContain(`Seeded battery factor: ${b.stcPerKwh} STCs per usable kWh, effective ${b.effectiveFrom} to ${b.effectiveTo}`);
    expect(body).toContain('first 14 usable kWh × 1.0, 14–28 kWh × 0.6, 28–50 kWh × 0.15');
    expect(body).toContain(esc(b.seedNote));
    for (const e of STC_RULE_CHANGE_LOG) {
      expect(body, e.item).toContain(esc(`${e.effectiveFrom} — ${e.item}: ${e.detail}`));
    }
    expect(body).toContain('href="/calculator"');
    expect(visibleWords(body)).toBeGreaterThanOrEqual(500);
  });

  it('prerendered worked examples equal the repo calculators', async () => {
    const pages = await prerenderPages();
    const body = bodyFor(pages, '/stc-trust');
    // Solar: 6.6 kW, 2026 (5 deeming years), all four zones.
    for (const z of STC_TRUST_REFERENCE.zoneRatings) {
      const expected = calculateSolarStcs(6.6, z.rating, 5).stcCount;
      expect(body, `zone ${z.zone}`).toContain(
        `Zone ${z.zone}: floor(6.6 × ${z.rating} × 5) = ${expected} STCs`,
      );
    }
    // Battery on the seeded 6.8 factor, tiered.
    expect(calculatePublicBatteryStcs(13.5, '2026-12-08')?.stcCount).toBe(91);
    expect(calculatePublicBatteryStcs(40, '2026-12-08')?.stcCount).toBe(164);
    expect(body).toContain('13.5 kWh usable battery: 91 STCs; 40 kWh usable battery: 164 STCs, rounded down.');
  });
});

describe('Round 27 — known open items re-checked', () => {
  it('Supabase migration 006 is unchanged and correct (still owner-only, not applied here)', () => {
    const migration = read('supabase/migrations/006_reference_corrections.sql');
    // Zone ratings 2026-01-01 -> 2020-01-01, Ausgrid 10/30 kW.
    expect(migration).toContain("SET effective_from = '2020-01-01'");
    expect(migration).toContain("WHERE effective_from = '2026-01-01'");
    expect(migration).toContain('standard_export_limit_single_kw = 10.0');
    expect(migration).toContain('standard_export_limit_three_kw = 30.0');
    expect(migration).toContain("WHERE dnsps_name = 'Ausgrid'");
    // It must not touch deeming or battery-factor rows: the executable
    // statements (comment lines stripped) name neither table.
    const statements = migration
      .split('\n')
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n')
      .toLowerCase();
    expect(statements).not.toContain('deeming');
    expect(statements).not.toContain('battery');
    // Seed parity: the values the migration writes match both seed copies.
    expect(read('server/referenceSeed.ts')).toContain("effective_from: '2020-01-01'");
    expect(read('supabase/seed_reference_data.sql')).toContain('2020-01-01');
  });

  it('prerender is generated from the shared data modules (no second hand-written copy)', () => {
    const script = read('scripts/prerender-public.mjs');
    expect(script).toContain("from '../src/shared/guides.ts'");
    expect(script).toContain("from '../src/shared/manualSections.ts'");
    expect(script).toContain("from '../src/shared/stcTrustReference.ts'");
    expect(script).toContain('GUIDES.map((g) => guideEntry(g))');
    expect(script).toContain('manualEntry()');
    expect(script).toContain('stcTrustEntry()');
  });
});

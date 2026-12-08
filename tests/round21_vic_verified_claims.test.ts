import { describe, expect, it } from 'vitest';
import { guideBySlug } from '../src/shared/guides.ts';

const VIC_SLUG = 'victoria-solar-battery-rebate-stacking';

// Round 21 — the 5 Victoria claims Round 20 labelled NOT VERIFIED were
// checked 2026-12-08 against Solar Victoria / CER primary sources
// (see ~/workspace/proactivity/solarops-vic-guide-verification-2026-12-08.md).
// Claim 1 was CONTRADICTED on the date (battery loan closed May 2025, not
// "earlier in 2026"); claims 2, 3, 5 VERIFIED; claim 4 PARTIALLY VERIFIED
// (CEC list + 5–100 kWh confirmed by CER; no income criterion stated).

describe('Round 21 — Victoria guide claims verified against primary sources', () => {
  const copy = () => {
    const g = guideBySlug(VIC_SLUG)!;
    return [g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
  };

  it('no NOT VERIFIED label remains in the Victoria guide', () => {
    expect(copy()).not.toContain('NOT VERIFIED');
  });

  it('battery loan closure states May 2025, never 2026', () => {
    const text = copy();
    expect(text).toContain('closed to new applications in May 2025');
    expect(text).not.toContain('earlier in 2026');
  });

  it('monthly release and loan-at-application carry the verified wording', () => {
    const text = copy();
    expect(text).toContain('Rebates are released each month');
    expect(text).toContain('From 1 May 2026, if you opt in for the loan, you must select it when you apply');
  });

  it('rental pathway states the verified limits and income basis', () => {
    const text = copy();
    expect(text).toContain('up to two rental properties per financial year');
    expect(text).toContain('renters’ combined household taxable income');
    expect(text).toContain('under $150,000 a year');
  });

  it('battery eligibility states the CER-verified list/size and the income wording', () => {
    const text = copy();
    expect(text).toContain('Clean Energy Council approved battery list');
    expect(text).toContain('between 5 and 100 kWh nominal capacity');
    expect(text).toContain('states no income criterion');
  });

  it('Solar Homes end date and VEU transition carry the verified wording', () => {
    const text = copy();
    expect(text).toContain('remain in place until 30 June 2027');
    expect(text).toContain('Victorian Energy Upgrades program from 1 July 2027');
  });

  it('prerendered Victoria guide matches the verified React copy', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const p = pages.find((x) => x.route === `/guides/${VIC_SLUG}`)!;
    expect(p).toBeDefined();
    expect(p.body).not.toContain('NOT VERIFIED');
    expect(p.body).toContain('May 2025');
    expect(p.body).not.toContain('earlier in 2026');
    expect(p.body).toContain('30 June 2027');
    expect(p.body).toContain('Victorian Energy Upgrades');
    expect(p.body).toContain('Clean Energy Council approved battery list');
    expect(p.body).toContain('5 and 100 kWh nominal capacity');
  });
});

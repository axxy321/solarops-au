import { describe, expect, it } from 'vitest';
import { GUIDES, guideBySlug } from '../src/shared/guides.ts';

const guideText = (slug: string) => {
  const g = guideBySlug(slug)!;
  return [g.title, g.description, g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
};

// Round 22 — verified guide corrections (B1–B6, C1–C3) applied 2026-12-08.
// D1–D5 stay as-is: agent prices, non-NSW DNSP timeframes, Endeavour limit
// (unasserted), portal URLs/doc lists, NSW flexible-exports detail.

describe('Round 22 — B1 Ausgrid export limit 10/30 kW', () => {
  it('dnsp-tracking-guide states Ausgrid 10/30 and no longer claims one limit for all networks', () => {
    const text = guideText('dnsp-tracking-guide');
    expect(text).toContain('Ausgrid (NSW) is 10 kW single phase, 30 kW three phase');
    expect(text).not.toContain('Every network in the SolarOps AU DNSP reference seed lists the same standard export limit');
    // Other networks still seed at 5/15 — stated as a seed value, not a universal rule.
    expect(text).toContain('Other networks in the SolarOps AU DNSP reference seed list 5 kW single phase, 15 kW three phase');
  });

  it('nsw guide states Ausgrid 10/30 and does not assert an Endeavour limit', () => {
    const text = guideText('nsw-cer-installer-portal-csip-aus');
    expect(text).toContain('Standard export limit: 10 kW single phase, 30 kW three phase');
    expect(text).toContain('Standard export limit: not stated here — confirm the current limit with Endeavour Energy');
    expect(text).not.toContain('Endeavour Energy in the reference data.\',\'Standard export limit: 5 kW');
  });
});

describe('Round 22 — B2 Victoria zones', () => {
  it('victoria guide names Zone 3 and Zone 4 areas and drops "most of Victoria is Zone 4"', () => {
    const text = guideText('victoria-solar-battery-rebate-stacking');
    expect(text).not.toContain('most of Victoria');
    expect(text).toContain('Melbourne, Geelong and Gippsland are Zone 4');
    expect(text).toContain('Ballarat, Bendigo and Mildura are Zone 3');
    expect(text).toContain('Verify the postcode zone in the REC Registry before quoting');
    expect(text).toContain('floor(6.6 × 1.185 × 5) = 39 STCs');
  });
});

describe('Round 22 — B3 zone ratings effective 2020-01-01', () => {
  it('worked-examples guide dates the zone ratings to 2020, not 2026', () => {
    const text = guideText('stc-calculator-worked-examples');
    expect(text).toContain('zone ratings effective 2020-01-01 (unchanged since)');
    expect(text).toContain('Zone ratings in the seeded reference data, effective 2020-01-01 (unchanged since)');
    expect(text).not.toContain('2026-01-01');
  });
});

describe('Round 22 — B4 Ausgrid Connect since 23 Nov 2026', () => {
  it('nsw guide carries the Ausgrid Connect portal and the verified timeframes', () => {
    const text = guideText('nsw-cer-installer-portal-csip-aus');
    expect(text).toContain('Ausgrid Connect (ausgrid.com.au/Connections)');
    expect(text).toContain('embedded-generation applications go through Ausgrid Connect since 23 November 2026');
    expect(text).toContain('auto-approved within 15 minutes');
    expect(text).toContain('multi-NMI, embedded-network or no-internet applications take 5 business days');
    expect(text).toContain('site export above 30 kW takes 10 business days');
  });
});

describe('Round 22 — B5 $40 clearing-house cap excluding GST', () => {
  it('every $40 cap mention in every guide carries "(excluding GST)"', () => {
    for (const g of GUIDES) {
      const text = [g.title, g.description, g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
      for (const sentence of text.split('. ')) {
        if (sentence.includes('$40')) expect(sentence).toContain('(excluding GST)');
      }
    }
    const worked = guideText('stc-calculator-worked-examples');
    expect(worked).toContain('At the $40 clearing-house cap (excluding GST) only');
    expect(worked).toContain('The $40 figure (excluding GST) is the maximum');
    expect(guideText('stc-agent-handoff-deep-dive')).toContain('The $40 clearing-house figure (excluding GST) is a cap only');
    expect(guideText('victoria-solar-battery-rebate-stacking')).toContain('At the $40 clearing-house cap (excluding GST) only');
  });
});

describe('Round 22 — B6 factor trigger wording', () => {
  it('no guide still says "installation / certification date" or "install / certification date"', () => {
    for (const g of GUIDES) {
      const text = [g.title, g.description, g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])].join('\n');
      expect(text).not.toContain('installation / certification date');
      expect(text).not.toContain('install / certification date');
    }
    expect(guideText('jan-2027-battery-rebate-step-down')).toContain(
      'installation date (the date the battery is certified for compliance)',
    );
    expect(guideText('stc-calculator-worked-examples')).toContain(
      'install date (the date the battery is certified for compliance)',
    );
  });
});

describe('Round 22 — C1 CSIP-AUS and CER Installer Portal verified', () => {
  it('nsw guide clarifies CER = NSW Consumer Energy Resources in title and intro', () => {
    const g = guideBySlug('nsw-cer-installer-portal-csip-aus')!;
    expect(g.title).toBe('NSW CER (Consumer Energy Resources): CSIP-AUS');
    expect(g.title.length).toBeLessThanOrEqual(60);
    expect(g.intro).toContain('NSW Government\u2019s Consumer Energy Resources program');
    expect(g.intro).toContain('not the Clean Energy Regulator');
    expect(g.description).toContain('CER = NSW Government Consumer Energy Resources, not the Clean Energy Regulator');
    expect(g.description.length).toBeLessThanOrEqual(160);
  });

  it('no NOT VERIFIED remains in the nsw guide; verified CSIP-AUS content is present', () => {
    const text = guideText('nsw-cer-installer-portal-csip-aus');
    expect(text).not.toContain('NOT VERIFIED');
    for (const line of [
      'Common Smart Inverter Profile\u2013Australia (IEEE 2030.5)',
      'dynamically adjust a system\u2019s export',
      'last-resort remote curtailment',
      'on AEMO direction',
      'new and upgraded systems up to 200 kW',
      'CEC Approved Inverters list',
      'approved Software Communication Client',
      'tested via the CER Installer Portal',
      'Endeavour Energy from 2 November 2026',
      'Ausgrid and Essential Energy from 23 November 2026',
      'registered and backstop-enabled from 22 February 2027',
      'not commissioned by 22 May 2027 must reapply',
      'Free NSW training is available (20 CPD points)',
    ]) expect(text).toContain(line);
  });
});

describe('Round 22 — C2 CER validation timing, C3 combined assignment form', () => {
  it('handoff guide states CER validation 4–6 weeks and keeps agent price NOT VERIFIED', () => {
    const text = guideText('stc-agent-handoff-deep-dive');
    expect(text).toContain('CER validation of a lodged claim usually takes 4–6 weeks');
    expect(text).toContain('registered-person account verification can take 6 weeks or longer');
    expect(text).not.toContain('this guide does not state how long the CER or an agent takes to process a claim');
    // D1: agent prices / payment timing stay NOT VERIFIED.
    expect(text).toContain('NOT VERIFIED — ask your agent');
  });

  it('handoff guide says CER permits a combined form, with only the agent-acceptance caveat', () => {
    const text = guideText('stc-agent-handoff-deep-dive');
    expect(text).toContain('The CER permits a combined form if it explicitly sets out that the assignment covers both solar PV and solar batteries');
    expect(text).toContain('Ask your agent whether they accept a combined form before you send the pack');
    expect(text).not.toContain('whether a particular agent accepts a combined assignment form');
  });
});

describe('Round 22 — prerender mirrors the corrected guide copy', () => {
  it('prerendered guide bodies carry the corrected values, not the old ones', async () => {
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string; title: string; description: string }>;
    const body = (slug: string) => pages.find((x) => x.route === `/guides/${slug}`)!.body;
    expect(body('dnsp-tracking-guide')).toContain('Ausgrid (NSW) is 10 kW single phase, 30 kW three phase');
    const nsw = pages.find((x) => x.route === '/guides/nsw-cer-installer-portal-csip-aus')!;
    expect(nsw.title).toBe('NSW CER (Consumer Energy Resources): CSIP-AUS — SolarOps AU');
    expect(nsw.title.length).toBeLessThanOrEqual(60);
    expect(nsw.body).toContain('<h1>NSW CER (Consumer Energy Resources): CSIP-AUS</h1>');
    expect(nsw.body).toContain('10 kW single phase, 30 kW three phase');
    expect(nsw.body).toContain('Ausgrid Connect');
    expect(nsw.body).toContain('auto-approved within 15 minutes');
    expect(nsw.body).toContain('Common Smart Inverter Profile');
    expect(nsw.body).toContain('22 February 2027');
    expect(nsw.body).toContain('22 May 2027');
    expect(nsw.body).not.toContain('NOT VERIFIED');
    expect(body('stc-calculator-worked-examples')).toContain('effective 2020-01-01 (unchanged since)');
    expect(body('stc-calculator-worked-examples')).toContain('$40 clearing-house cap (excluding GST)');
    expect(body('victoria-solar-battery-rebate-stacking')).toContain('Ballarat, Bendigo and Mildura are Zone 3');
    expect(body('victoria-solar-battery-rebate-stacking')).not.toContain('most of Victoria');
    expect(body('stc-agent-handoff-deep-dive')).toContain('usually takes 4–6 weeks');
    for (const p of pages.filter((x) => x.route.startsWith('/guides/'))) {
      expect(p.body).not.toContain('installation / certification date');
      expect(p.body).not.toContain('install / certification date');
    }
  });
});

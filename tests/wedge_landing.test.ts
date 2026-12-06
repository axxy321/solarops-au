import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  BATTERY_WORKED_EXAMPLES,
  SOLAR_WORKED_EXAMPLES,
  STC_RULE_CHANGE_LOG,
  STC_TRUST_REFERENCE,
} from '../src/pages/StcTrustPage.tsx';
import { calculateBatteryStcs, calculateSolarStcs } from '../src/shared/compliance.ts';

/**
 * Wedge repositioning (part A): battery-job evidence pack led by the
 * $19/job founding pilot, a public STC worked-examples page whose numbers
 * match the seeded reference data, and clean legal/support wording.
 */

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (rel: string) => readFile(path.join(root, rel), 'utf8');

describe('STC worked examples match seeded reference data', () => {
  it('6.6 kW 2026: Zone 3 = 45 STCs, Zone 4 = 39 STCs', () => {
    expect(SOLAR_WORKED_EXAMPLES).toHaveLength(2);
    const [zone3, zone4] = SOLAR_WORKED_EXAMPLES;
    expect(zone3).toMatchObject({ zone: 3, zoneRating: 1.382, deemingYears: 5, stcCount: 45 });
    expect(zone4).toMatchObject({ zone: 4, zoneRating: 1.185, deemingYears: 5, stcCount: 39 });
    // Independent recomputation, not just trusting the page constants.
    expect(calculateSolarStcs(6.6, 1.382, 5).stcCount).toBe(45);
    expect(calculateSolarStcs(6.6, 1.185, 5).stcCount).toBe(39);
    expect(Math.floor(6.6 * 1.382 * 5)).toBe(45);
    expect(Math.floor(6.6 * 1.185 * 5)).toBe(39);
  });

  it('seeded zone ratings, deeming schedule and battery factor carry effective dates', () => {
    expect(STC_TRUST_REFERENCE.zoneRatings.map((r) => [r.zone, r.rating])).toEqual([
      [1, 1.622],
      [2, 1.536],
      [3, 1.382],
      [4, 1.185],
    ]);
    expect(STC_TRUST_REFERENCE.zoneRatings.every((r) => r.effectiveFrom === '2026-01-01')).toBe(true);
    expect(STC_TRUST_REFERENCE.deeming.map((r) => [r.installYear, r.deemingYears])).toEqual([
      [2026, 5],
      [2027, 4],
      [2028, 3],
      [2029, 2],
      [2030, 1],
    ]);
    expect(STC_TRUST_REFERENCE.battery).toMatchObject({
      stcPerKwh: 6.8,
      effectiveFrom: '2026-05-01',
      effectiveTo: '2026-12-31',
    });
    expect(STC_TRUST_REFERENCE.battery.tiers).toEqual([
      { upToKwh: 14, multiplier: 1.0 },
      { upToKwh: 28, multiplier: 0.6 },
      { upToKwh: 50, multiplier: 0.15 },
    ]);
  });

  it('battery examples apply the seeded tiered factor', () => {
    const [a,b] = BATTERY_WORKED_EXAMPLES;
    expect(a).toMatchObject({ usableKwh: 13.5, stcCount: 91 });
    expect(b).toMatchObject({ usableKwh: 40, stcCount: 164 });
    expect(
      calculateBatteryStcs(20, {
        id: 'x',
        effective_from: '2026-01-01',
        effective_to: null,
        stc_per_kwh: 8.4,
        max_kwh_tier_rules_json: [
          { upToKwh: 14, multiplier: 1.0 },
          { upToKwh: 28, multiplier: 0.6 },
          { upToKwh: 50, multiplier: 0.15 },
        ],
        notes: '',
        updated_by_name: 'test',
        updated_at: '2026-01-01',
      }).batteryStcCount,
    ).toBe(147);
  });

  it('rule log is dated and derived from the seed values', () => {
    expect(STC_RULE_CHANGE_LOG.length).toBeGreaterThanOrEqual(7);
    for (const entry of STC_RULE_CHANGE_LOG) {
      expect(entry.effectiveFrom).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const text = STC_RULE_CHANGE_LOG.map((e) => `${e.item} ${e.detail}`).join('\n');
    expect(text).toContain('1.382');
    expect(text).toContain('1.185');
    expect(text).toContain('6.8 STCs per usable kWh');
    expect(text).toContain('2030');
  });
});

describe('landing wedge repositioning', () => {
  it('leads with the evidence pack and $19/job founding pilot, monthly secondary', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('battery-job compliance evidence pack, without chasing photos');
    expect(landing).toContain('accepted quote');
    expect(landing).toContain('STC-agent-ready evidence pack and customer handover');
    expect(landing).toContain('Start the founding pilot — $19/job');
    expect(landing).toContain('Start at $19 a job. Monthly plans when volume earns it.');
    expect(landing).toContain('Monthly plans are secondary');
    // Pay-per-job is listed before every monthly plan in the pricing data.
    const plansStart = landing.indexOf('const PRICING_PLANS');
    const payPerJob = landing.indexOf("name: 'Pay Per Job'", plansStart);
    for (const monthly of ["name: 'Solo'", "name: 'Team'", "name: 'Business'"]) {
      expect(payPerJob).toBeGreaterThan(plansStart);
      expect(payPerJob).toBeLessThan(landing.indexOf(monthly, plansStart));
    }
    expect(landing).toContain('Founding pilot — start here');
  });

  it('keeps India clarity and manual-submission / no-NETCC limits', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('Built and operated from India for Australian');
    expect(landing).toContain('does not auto-submit');
    expect(landing).toContain('does not claim NETCC approval');
    expect(landing).toContain('installer or retailer remains responsible');
    expect(landing).not.toMatch(/NETCC[- ]approved/i);
    expect(landing).not.toMatch(/auto-?submit(s|ted)? (your|the|DNSP|STC)/i);
    // Links to the STC trust page from nav/hero/compliance/footer.
    expect(landing.match(/\/stc-trust/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });
});

describe('STC trust page honesty', () => {
  it('labels seeded values, disclaims live CER feed, installer verifies', async () => {
    const page = await read('src/pages/StcTrustPage.tsx');
    expect(page).toContain('not a live feed from the Clean Energy Regulator');
    expect(page).toContain('static snapshot');
    expect(page).toContain('installer or retailer remains responsible for verifying');
    expect(page).toContain('does not auto-submit');
    expect(page).toContain('does not claim NETCC approval');
    expect(page).toContain('Built and operated from India for Australian');
    expect(page).toContain('not a price, a payment, or a guarantee that certificates will be');
  });

  it('route is registered for signed-out visitors', async () => {
    const app = await read('src/App.tsx');
    expect(app).toContain("import { StcTrustPage } from './pages/StcTrustPage.tsx';");
    expect(app).toContain('<Route path="/stc-trust" element={<StcTrustPage />} />');
  });
});

describe('legal/support wording', () => {
  it('AU-hours response is a target only, not a guarantee or SLA', async () => {
    const legal = await read('src/pages/LegalPage.tsx');
    expect(legal).toContain('next Australian business day');
    expect(legal).toContain('response target only — not a guarantee');
    expect(legal).toContain('service-level agreement');
    expect(legal).toContain('Support is provided from India');
    expect(legal).not.toMatch(/guarantee[sd]? (a )?(first )?response/i);
  });

  it('data exit and installer-responsible submissions are explicit', async () => {
    const legal = await read('src/pages/LegalPage.tsx');
    expect(legal).toContain('Data exit:');
    expect(legal).toContain('Export My Data (Owner)');
    expect(legal).toContain('structured JSON');
    expect(legal).toContain('installer or\n          retailer is responsible for eligibility');
    expect(legal).toContain('does not guarantee that STCs will be created');
    expect(legal).toContain('Australian Consumer Law');
    expect(legal).toContain('does not claim NETCC approval');
    expect(legal).toContain('/stc-trust');
  });
});

describe('landing transparency', () => {
  it('states India/AUD/pilot facts up front', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('SolarOps AU — built and operated from India');
    expect(landing).toContain('built and operated from India');
    expect(landing).toContain('Pricing is in AUD');
    expect(landing).toContain('$19/job founding pilot');
    expect(landing).toContain('Straight answers before you start.');
  });

  it('discloses manual submission, no approval claim, no guarantee', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('Submissions stay manual');
    expect(landing).toContain('does not claim NETCC or Clean');
    expect(landing).toContain('No 100% compliance guarantee');
    expect(landing).toContain('verifying zone, eligibility, approved products, documents and deadlines');
    expect(landing).not.toMatch(/audit-ready/i);
    expect(landing).not.toMatch(/live CER (postcode|zone|ratings)/i);
  });

  it('discloses email, Xero, Paddle, data exit and support limits', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('Customer email needs setup');
    expect(landing).toContain('SMTP from the SolarOps AU domain email');
    expect(landing).toContain('connect its own Xero organisation');
    expect(landing).toContain('sales and bank account codes');
    expect(landing).toContain('Verify your first invoice and payment sync');
    expect(landing).toContain('Payments via Paddle');
    expect(landing).toContain('export workspace data as structured JSON');
    expect(landing).toContain('Support from India');
    expect(landing).toContain('next Australian business day — a target only, not a guarantee or SLA');
    expect(landing).toContain('What it does not replace');
  });
});

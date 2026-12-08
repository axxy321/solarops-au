import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DNSP_ROWS, ZONE_ROWS } from '../server/referenceSeed.ts';
import { STC_RULE_CHANGE_LOG, STC_TRUST_REFERENCE } from '../src/pages/StcTrustPage.tsx';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

const ZONE_RATINGS: Record<number, number> = { 1: 1.622, 2: 1.536, 3: 1.382, 4: 1.185 };

describe('Round 23 — zone ratings effective 2020-01-01 (unchanged since)', () => {
  it('seed zone rows are all effective 2020-01-01 with unchanged ratings', () => {
    expect(ZONE_ROWS).toHaveLength(20);
    for (const row of ZONE_ROWS) {
      expect(row.rating).toBe(ZONE_RATINGS[row.zone]);
      expect(row.effective_from).toBe('2020-01-01');
      expect(row.effective_to).toBeNull();
    }
    expect(new Set(ZONE_ROWS.map((r) => r.zone))).toEqual(new Set([1, 2, 3, 4]));
  });

  it('SQL seed mirrors the 2020-01-01 zone dates', () => {
    const sql = read('supabase/seed_reference_data.sql');
    const zoneLines = sql.split('\n').filter((l) => l.includes("'CER Official Table'"));
    expect(zoneLines).toHaveLength(20);
    expect(zoneLines.every((l) => l.includes("'2020-01-01'"))).toBe(true);
    expect(zoneLines.some((l) => l.includes("'2026-01-01'"))).toBe(false);
  });

  it('STC Trust page matches the seed and says 2020-01-01 (unchanged since)', () => {
    expect(STC_TRUST_REFERENCE.zoneRatings.every((r) => r.effectiveFrom === '2020-01-01')).toBe(true);
    expect(STC_TRUST_REFERENCE.zoneRatings.map((r) => [r.zone, r.rating])).toEqual(
      Object.entries(ZONE_RATINGS).map(([zone, rating]) => [Number(zone), rating]),
    );
    const seedPairs = new Set(ZONE_ROWS.map((r) => `${r.zone}:${r.rating}`));
    for (const r of STC_TRUST_REFERENCE.zoneRatings) {
      expect(seedPairs.has(`${r.zone}:${r.rating}`)).toBe(true);
    }
    expect(STC_RULE_CHANGE_LOG[0]).toMatchObject({
      effectiveFrom: '2020-01-01',
      item: 'CER zone ratings (seeded)',
    });
    expect(STC_RULE_CHANGE_LOG[0].detail).toContain('unchanged since');
    const page = read('src/pages/StcTrustPage.tsx');
    expect(page).toContain('effective from 2020-01-01 (unchanged since)');
  });

  it('deeming and battery schedule dates were NOT moved to 2020', () => {
    // Guard against over-correction: only zone ratings changed.
    expect(STC_TRUST_REFERENCE.deeming[0]).toMatchObject({
      installYear: 2026,
      deemingYears: 5,
      effectiveFrom: '2026-01-01',
    });
    expect(STC_TRUST_REFERENCE.battery.effectiveFrom).toBe('2026-05-01');
  });
});

describe('Round 23 — Ausgrid 10 kW single / 30 kW three phase', () => {
  it('seed DNSP rows list Ausgrid at 10/30 and every other network at 5/15', () => {
    expect(DNSP_ROWS).toHaveLength(14);
    const ausgrid = DNSP_ROWS.find((r) => r.dnsps_name === 'Ausgrid');
    expect(ausgrid).toMatchObject({
      state: 'NSW',
      standard_export_limit_single_kw: 10.0,
      standard_export_limit_three_kw: 30.0,
    });
    for (const row of DNSP_ROWS.filter((r) => r.dnsps_name !== 'Ausgrid')) {
      expect(row.standard_export_limit_single_kw).toBe(5.0);
      expect(row.standard_export_limit_three_kw).toBe(15.0);
    }
    const essential = DNSP_ROWS.find((r) => r.dnsps_name === 'Essential Energy');
    expect(essential).toMatchObject({
      standard_export_limit_single_kw: 5.0,
      standard_export_limit_three_kw: 15.0,
    });
  });

  it('SQL seed mirrors Ausgrid 10.0 / 30.0', () => {
    const sql = read('supabase/seed_reference_data.sql');
    expect(sql).toContain("('Ausgrid', 'NSW', 10.0, 30.0,");
    expect(sql).not.toContain("('Ausgrid', 'NSW', 5.0, 15.0,");
  });
});

describe('Round 23 — migration 006 fixes the live database rows', () => {
  it('migration exists, is idempotent, and updates both tables', () => {
    const mig = read('supabase/migrations/006_reference_corrections.sql');
    expect(mig).toContain("UPDATE public.reference_zone_ratings");
    expect(mig).toContain("SET effective_from = '2020-01-01'");
    expect(mig).toContain("WHERE effective_from = '2026-01-01'");
    expect(mig).toContain("UPDATE public.reference_dnsps");
    expect(mig).toContain('standard_export_limit_single_kw = 10.0');
    expect(mig).toContain('standard_export_limit_three_kw = 30.0');
    expect(mig).toContain("WHERE dnsps_name = 'Ausgrid'");
    // Must not touch deeming or battery-factor rows.
    expect(mig).not.toContain('reference_deeming');
    expect(mig).not.toContain('reference_battery_factors');
  });
});

describe('Round 23 — Calculator matches the Round 22 corrections', () => {
  it('no "installation / certification date" phrasing remains on the Calculator', () => {
    const calc = read('src/pages/CalculatorPage.tsx');
    expect(calc).not.toContain('installation / certification date');
    expect(calc).not.toContain('install / certification date');
    expect(calc).not.toContain('Install / certification date');
    expect(calc).toContain('installation date (the date the battery is certified for compliance)');
  });

  it('every $40 clearing-house cap mention says (excluding GST)', () => {
    const calc = read('src/pages/CalculatorPage.tsx');
    const withGst = calc.split('clearing-house cap (excluding GST)').length - 1;
    expect(withGst).toBeGreaterThanOrEqual(3);
    expect(calc).not.toMatch(/clearing-house cap(?! \(excluding GST\))/);
  });
});

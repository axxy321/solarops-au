import { describe, expect, it } from 'vitest';
import { calculateBatteryStcs, calculateSolarStcs, lookupBatteryFactor } from '../src/shared/compliance.ts';
import { evaluateEvidenceReadiness } from '../src/shared/evidence.ts';
import { readFile } from 'node:fs/promises';

const rows = [
  { id:'a', effective_from:'2026-01-01', effective_to:'2026-04-30', stc_per_kwh:8.4, max_kwh_tier_rules_json:[{upToKwh:50,multiplier:1}], notes:'', updated_by_name:'CER', updated_at:'' },
  { id:'b', effective_from:'2026-05-01', effective_to:'2026-12-31', stc_per_kwh:6.8, max_kwh_tier_rules_json:[{upToKwh:14,multiplier:1},{upToKwh:28,multiplier:0.6},{upToKwh:50,multiplier:0.15}], notes:'', updated_by_name:'CER', updated_at:'' },
  { id:'c', effective_from:'2027-01-01', effective_to:'2027-06-30', stc_per_kwh:5.7, max_kwh_tier_rules_json:[{upToKwh:14,multiplier:1},{upToKwh:28,multiplier:0.6},{upToKwh:50,multiplier:0.15}], notes:'', updated_by_name:'CER', updated_at:'' },
] as any;

describe('CER STC accuracy', () => {
  it('solar worked examples', () => {
    expect(calculateSolarStcs(6.6,1.382,5).stcCount).toBe(45);
    expect(calculateSolarStcs(6.6,1.185,5).stcCount).toBe(39);
    expect(calculateSolarStcs(6.6,1.382,4).stcCount).toBe(36);
  });
  it('battery factor by install date and taper timing', () => {
    expect(lookupBatteryFactor(rows,'2026-04-30')?.stc_per_kwh).toBe(8.4);
    expect(calculateBatteryStcs(20,lookupBatteryFactor(rows,'2026-04-30')).batteryStcCount).toBe(168);
    expect(calculateBatteryStcs(40,lookupBatteryFactor(rows,'2026-12-06')).batteryStcCount).toBe(164);
    expect(calculateBatteryStcs(13.5,lookupBatteryFactor(rows,'2026-12-06')).batteryStcCount).toBe(91);
    expect(calculateBatteryStcs(40,lookupBatteryFactor(rows,'2027-01-01')).batteryStcCount).toBe(137);
    expect(calculateBatteryStcs(80,lookupBatteryFactor(rows,'2026-12-06')).batteryStcCount).toBe(174);
  });
  it('seed and migration carry CER schedule', async () => {
    const seed = await readFile(new URL('../supabase/seed_reference_data.sql', import.meta.url),'utf8');
    const mig = await readFile(new URL('../supabase/migrations/004_stc_accuracy.sql', import.meta.url),'utf8');
    for (const s of [seed,mig]) { expect(s).toContain('2026-05-01'); expect(s).toContain('6.8'); expect(s).toContain('2027-01-01'); expect(s).toContain('5.7'); }
    expect(mig).toContain('LABELLING_BATTERY');
  });
  it('battery labelling and metadata are blockers', () => {
    const r = evaluateEvidenceReadiness({ photos:[], equipment:[], design:{panel_qty:0,inverter_qty:0,battery_qty:1,battery_kwh:13.5} });
    expect(r.blockers.join('\n')).toMatch(/LABELLING_BATTERY/);
  });
});

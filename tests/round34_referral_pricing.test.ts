import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  INSTALLER_REFERRAL_HOW_IT_WORKS,
  INSTALLER_REFERRAL_REWARD_AUD,
  INSTALLER_REFERRAL_REWARD_TEXT,
  buildInstallerReferralMe,
  buildInstallerReferralRecord,
} from '../src/shared/installerReferral.ts';
import { getPricingPlan } from '../src/shared/pricing.ts';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// Round 34: the installer-referral reward was the last price copy
// outside src/shared/pricing.ts after Round 33 unified the other five
// surfaces (blocker modal, server Paddle plans, plan-intent labels,
// enforcement limits, price-id mapping). It hardcoded the Pay Per Job
// price as a numeric literal (5) plus three rendered "$5 value"
// strings, feeding rewardAud in both builders and the /api/referral/me
// response — so a Pay Per Job price edit would have moved every plan
// surface and silently left the referral reward stale. The reward IS
// the Pay Per Job price, so it is now derived from the shared module.
// No value changes in this round: the reward is still $5, the copy
// byte-identical.

describe('round34 referral reward derives from shared pricing', () => {
  it('reward equals the shared Pay Per Job priceAud', () => {
    const payPerJob = getPricingPlan('PAY_PER_JOB')!;
    expect(payPerJob.priceAud).toBe(5);
    expect(INSTALLER_REFERRAL_REWARD_AUD).toBe(payPerJob.priceAud);
  });

  it('reward copy renders the shared price, byte-identical to before', () => {
    expect(INSTALLER_REFERRAL_REWARD_TEXT).toBe(
      'When a workspace you refer completes its first paid job, you get one free Pay-Per-Job credit — a $5 value.',
    );
    expect(INSTALLER_REFERRAL_REWARD_TEXT).toContain(
      `$${getPricingPlan('PAY_PER_JOB')!.priceAud} value`,
    );
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[2]).toContain(
      `($${INSTALLER_REFERRAL_REWARD_AUD} value)`,
    );
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[2]).toBe(
      'When their workspace completes its first paid job, you get one free Pay-Per-Job credit ($5 value), honoured manually — see the note below.',
    );
  });

  it('both builders report the shared price as rewardAud', () => {
    const record = buildInstallerReferralRecord({
      referrerCode: 'SO-ABC123',
      referredEmail: 'other@example.com',
    });
    expect(record!.rewardAud).toBe(getPricingPlan('PAY_PER_JOB')!.priceAud);
    const me = buildInstallerReferralMe({ companyId: 'company-1', companyName: 'Test Solar Co' });
    expect(me!.rewardAud).toBe(getPricingPlan('PAY_PER_JOB')!.priceAud);
    expect(me!.rewardText).toBe(INSTALLER_REFERRAL_REWARD_TEXT);
  });

  it('installerReferral.ts imports the shared module and holds no price literal', () => {
    const src = read('src/shared/installerReferral.ts');
    expect(src).toContain("from './pricing.ts'");
    expect(src).toContain('getPricingPlan');
    expect(src).toContain('PAY_PER_JOB');
    // No hardcoded reward price anywhere in the file — not the numeric
    // literal, not a rendered "$5" string, not even in a comment — so a
    // future price edit cannot leave a stale copy here.
    expect(src).not.toContain('$5');
    expect(src).not.toMatch(/REWARD_AUD\s*=\s*5\b/);
  });

  it('no other $5 price copy remains outside the shared pricing module and prose', () => {
    // The remaining "$5" mentions are sentences, not price data
    // (landing/pricing/guide/manual copy, seo description, prerender
    // intro lines, index.html JSON-LD) — pinned by their own tests.
    // The only data copies were the five Round 33 surfaces plus this
    // referral reward; all six now derive from pricing.ts.
    for (const rel of [
      'src/components/BillingBlockerModal.tsx',
      'server/integrations.ts',
      'src/shared/planIntent.ts',
      'server/integrationLifecycle.ts',
      'server/gapClosure.ts',
      'src/shared/installerReferral.ts',
    ]) {
      expect(read(rel)).not.toContain('$5');
    }
  });
});

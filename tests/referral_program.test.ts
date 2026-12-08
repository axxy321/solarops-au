import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  INSTALLER_REFERRAL_CODE_PATTERN,
  INSTALLER_REFERRAL_HOW_IT_WORKS,
  INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE,
  INSTALLER_REFERRAL_REWARD_AUD,
  INSTALLER_REFERRAL_REWARD_TEXT,
  INSTALLER_REFERRAL_SITE_URL,
  INSTALLER_REFERRAL_USER_METADATA_KEY,
  buildInstallerReferralMe,
  buildInstallerReferralRecord,
  installerReferralCodeForCompany,
  installerReferralSignupLink,
  isValidInstallerReferralCode,
  parseInstallerReferralCode,
} from '../src/shared/installerReferral.ts';
import { referralCodeForCustomer } from '../src/shared/growth.ts';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('installer referral code (workspace, SO-XXXXXX)', () => {
  it('is deterministic, formatted SO-XXXXXX, and distinct per company', () => {
    const a = installerReferralCodeForCompany('company-1');
    expect(a).toBe(installerReferralCodeForCompany('company-1'));
    expect(a).toMatch(INSTALLER_REFERRAL_CODE_PATTERN);
    expect(a).toMatch(/^SO-[A-Z0-9]{6}$/);
    expect(installerReferralCodeForCompany('company-2')).not.toBe(a);
    expect(installerReferralCodeForCompany('')).toMatch(/^SO-[A-Z0-9]{6}$/);
  });

  it('never collides with the end-customer SOLAR- referral program', () => {
    // Same id, different program: different prefix and different suffix
    // (installer seed is namespaced separately from the customer code).
    const companyId = '550e8400-e29b-41d4-a716-446655440000';
    const installer = installerReferralCodeForCompany(companyId);
    const customer = referralCodeForCustomer(companyId);
    expect(installer).toMatch(/^SO-/);
    expect(customer).toMatch(/^SOLAR-/);
    expect(installer).not.toBe(customer);
    expect(installer.slice(3)).not.toBe(customer.slice(6));
  });

  it('parses only SO-XXXXXX codes (case-insensitive) and rejects the rest', () => {
    expect(parseInstallerReferralCode('SO-ABC123')).toBe('SO-ABC123');
    expect(parseInstallerReferralCode('  so-abc123  ')).toBe('SO-ABC123');
    expect(isValidInstallerReferralCode('SO-ABC123')).toBe(true);
    for (const bad of [
      'SOLAR-ABC123', // customer code — different program, never accepted
      'SO-ABC12', // too short
      'SO-ABC1234', // too long
      'SO-ABC-12', // dash inside the suffix
      'SO-ABC 12',
      'SO-',
      '',
      '   ',
      null,
      undefined,
      123,
    ]) {
      expect(parseInstallerReferralCode(bad)).toBeNull();
      expect(isValidInstallerReferralCode(bad)).toBe(false);
    }
  });
});

describe('installer referral signup link', () => {
  it('points at the real signup route (/login?mode=signup), never /signup', () => {
    // There is NO /signup route in App.tsx — signup is /login?mode=signup.
    const link = installerReferralSignupLink('SO-ABC123');
    expect(link).toBe(`${INSTALLER_REFERRAL_SITE_URL}/login?mode=signup&ref=SO-ABC123`);
    expect(link).not.toContain('/signup?');
    expect(link).not.toContain('/signup&');
    expect(new URL(link!).searchParams.get('ref')).toBe('SO-ABC123');
    expect(new URL(link!).searchParams.get('mode')).toBe('signup');
  });

  it('returns null for an invalid code instead of a broken link', () => {
    expect(installerReferralSignupLink('SOLAR-ABC123')).toBeNull();
    expect(installerReferralSignupLink('garbage')).toBeNull();
    expect(installerReferralSignupLink('')).toBeNull();
  });

  it('uses the live site as the base URL', () => {
    expect(INSTALLER_REFERRAL_SITE_URL).toBe('https://www.ausolarops.website');
  });
});

describe('installer referral reward — honest wording, no automatic credit', () => {
  it('is one $5 Pay-Per-Job credit for the referrer only', () => {
    expect(INSTALLER_REFERRAL_REWARD_AUD).toBe(5);
    expect(INSTALLER_REFERRAL_REWARD_TEXT).toContain('$5');
    expect(INSTALLER_REFERRAL_REWARD_TEXT).toContain('one free Pay-Per-Job credit');
    expect(INSTALLER_REFERRAL_REWARD_TEXT).toContain('first paid job');
  });

  it('says plainly the credit is NOT applied automatically', () => {
    expect(INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE).toContain('not applied automatically');
    expect(INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE).toContain('does not issue automatic Paddle credits');
    expect(INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE).toContain('sales@ausolarops.website');
    expect(INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE).toContain('honoured manually');
  });

  it('never promises the referred workspace a free job ("you both")', () => {
    for (const copy of [INSTALLER_REFERRAL_REWARD_TEXT, INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE]) {
      expect(copy.toLowerCase()).not.toContain('you both');
      expect(copy.toLowerCase()).not.toContain('both get');
    }
    const landing = read('src/pages/LandingPage.tsx');
    expect(landing.toLowerCase()).not.toContain('you both get');
    expect(landing).toContain('Refer an installer');
    // JSX wraps the sentence across lines in source; match across whitespace.
    expect(landing).toMatch(/does not get a free\s+job/);
  });

  it('how-it-works is 3 steps ending in the manual-honouring step', () => {
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS).toHaveLength(3);
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[0]).toContain('Share your referral link');
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[1]).toContain('sign up with your code');
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[2]).toContain('first paid job');
    expect(INSTALLER_REFERRAL_HOW_IT_WORKS[2]).toContain('honoured manually');
  });

  it('contains no old $19 pricing anywhere in the referral surfaces', () => {
    for (const rel of [
      'src/shared/installerReferral.ts',
      'src/components/InstallerReferralCard.tsx',
      'src/pages/GrowthPage.tsx',
      'src/pages/SettingsPage.tsx',
      'src/pages/AuthPage.tsx',
      'src/pages/LandingPage.tsx',
      'server/growthRoutes.ts',
      'server/routes.ts',
      // (this test file itself is excluded: it names the old price in
      // its own test title, which is not a user-facing price.)
    ]) {
      expect(read(rel)).not.toContain('$19');
    }
  });
});

describe('installer referral record (recorded, not a billing credit)', () => {
  it('builds a RECORDED record with manual honouring and no Paddle touch', () => {
    const record = buildInstallerReferralRecord({
      referrerCode: 'SO-ABC123',
      referredEmail: ' New@Example.com ',
      recordedAt: '2026-12-08T00:00:00.000Z',
    });
    expect(record).not.toBeNull();
    expect(record!.status).toBe('RECORDED');
    expect(record!.referrerCode).toBe('SO-ABC123');
    expect(record!.referredEmail).toBe('new@example.com');
    expect(record!.recordedAt).toBe('2026-12-08T00:00:00.000Z');
    expect(record!.qualifiesWhen).toContain('first Paddle payment');
    expect(record!.rewardAud).toBe(5);
    expect(record!.freeJobCredits).toBe(1);
    expect(record!.honouredManually).toBe(true);
  });

  it('returns null for an invalid referrer code', () => {
    expect(buildInstallerReferralRecord({ referrerCode: 'SOLAR-ABC123' })).toBeNull();
    expect(buildInstallerReferralRecord({ referrerCode: '' })).toBeNull();
  });
});

describe('GET /api/referral/me response', () => {
  it('derives code + link + honest reward text from the company id', () => {
    const me = buildInstallerReferralMe({
      companyId: '550e8400-e29b-41d4-a716-446655440000',
      companyName: 'Acme Solar',
    });
    expect(me).not.toBeNull();
    expect(me!.code).toBe(
      installerReferralCodeForCompany('550e8400-e29b-41d4-a716-446655440000')
    );
    expect(me!.signupLink).toBe(
      installerReferralSignupLink(installerReferralCodeForCompany('550e8400-e29b-41d4-a716-446655440000'))
    );
    expect(me!.companyName).toBe('Acme Solar');
    expect(me!.rewardAud).toBe(5);
    expect(me!.freeJobCredits).toBe(1);
    expect(me!.rewardText).toBe(INSTALLER_REFERRAL_REWARD_TEXT);
    expect(me!.manualCreditNote).toBe(INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE);
    expect(me!.howItWorks).toEqual([...INSTALLER_REFERRAL_HOW_IT_WORKS]);
    expect(me!.honouredManually).toBe(true);
    // No counts/earnings fields are ever returned.
    expect(me!).not.toHaveProperty('referralCount');
    expect(me!).not.toHaveProperty('earnings');
    expect(me!).not.toHaveProperty('totalEarned');
  });

  it('returns null without a company id', () => {
    expect(buildInstallerReferralMe({ companyId: '' })).toBeNull();
    expect(buildInstallerReferralMe({ companyId: '   ' })).toBeNull();
  });
});

describe('installer referral wiring (source checks)', () => {
  it('server registers a read-only GET /referral/me — no Paddle/billing write', () => {
    const src = read('server/growthRoutes.ts');
    expect(src).toContain("'/referral/me'");
    expect(src).toContain('buildInstallerReferralMe');
    // Read-only route guards present on the referral route.
    const referralBlock = src.slice(src.indexOf("'/referral/me'") - 600, src.indexOf("'/referral/me'") + 800);
    expect(referralBlock).toContain('requireAuth');
    expect(referralBlock).toContain('requireCompany');
    expect(referralBlock).toContain("requirePerm('read:all')");
    // No Paddle credit call or billing mutation anywhere near it.
    expect(src).not.toContain('createPaddleTransaction');
    expect(src).not.toMatch(/referral.*paddle.*credit/i);
    // No POST claim endpoint was invented: there is no referral table to
    // record a claim into, so claims go through signup-time capture.
    expect(src).not.toContain('/referral/claim');
  });

  it('server records a valid ?ref= code in user metadata at registration', () => {
    const src = read('server/routes.ts');
    expect(src).toContain('referralCode');
    expect(src).toContain('parseInstallerReferralCode');
    // The key itself lives in the shared module (imported by name here).
    expect(src).toContain('INSTALLER_REFERRAL_USER_METADATA_KEY');
    expect(src).toContain('user_metadata');
    expect(src).toContain('Referral code must look like SO-XXXXXX.');
    expect(INSTALLER_REFERRAL_USER_METADATA_KEY).toBe('referred_by_installer_code');
    // No companies.referral_code column write is invented anywhere
    // (the comment in routes.ts names the column only to say it does
    // not exist; the migrations below are the real check).
    expect(src).not.toMatch(/\breferral_code\s*:/);
    for (const rel of [
      'supabase/migrations/001_initial_schema.sql',
      'supabase/migrations/002_gap_closure.sql',
      'supabase/migrations/003_xero_account_codes.sql',
      'supabase/migrations/004_stc_accuracy.sql',
      'supabase/migrations/005_abn_trial_guard.sql',
    ]) {
      expect(read(rel)).not.toContain('referral_code');
    }
  });

  it('Growth page shows the installer referral card (separate from customer codes)', () => {
    const src = read('src/pages/GrowthPage.tsx');
    expect(src).toContain('InstallerReferralCard');
    expect(src).toContain('<InstallerReferralCard />');
    expect(src).toContain('workspace) referral');
  });

  it('referral card shows code + copy link + honest reward, no fake counts', () => {
    const src = read('src/components/InstallerReferralCard.tsx');
    expect(src).toContain('/referral/me');
    expect(src).toContain('Copy referral link');
    expect(src).toContain('No referral counts or earnings are shown here');
    expect(src).toContain('does not get a free job');
    expect(src).not.toContain('$19');
  });

  it('Settings billing tab points at the Growth referral card instead of duplicating it', () => {
    const src = read('src/pages/SettingsPage.tsx');
    expect(src).toContain('Refer a fellow installer');
    expect(src).toContain('Get your referral link on the Growth page');
    expect(src).toContain('to="/growth"');
  });

  it('Auth page captures ?ref=, shows it on signup, and sends it to register', () => {
    const src = read('src/pages/AuthPage.tsx');
    expect(src).toContain("searchParams.get('ref')");
    expect(src).toContain('parseInstallerReferralCode');
    expect(src).toContain('Referred by code');
    // The storage key lives in the shared module (imported by name here).
    expect(src).toContain('INSTALLER_REFERRAL_STORAGE_KEY');
    expect(src).toContain('referralCode');
    expect(src).toContain('/api/auth/register');
  });
});

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  createCompanySchema,
  isValidAbnChecksum,
  normalizeAbn,
  updateCompanySchema,
} from '../src/shared/validators.ts';
import {
  findDuplicateAbnCompany,
  trialEligibility,
} from '../server/trialGuard.ts';
import { billingAccessForCompany } from '../server/gapClosure.ts';

const companyInput = {
  full_name: 'Test Owner',
  name: 'Test Solar Co',
  phone: '0400000000',
  email: 'owner@example.com',
  address: '1 Test Street',
  suburb: 'Sydney',
  state: 'NSW' as const,
  postcode: '2000',
};

describe('ABN checksum validation (format/checksum only)', () => {
  it('accepts checksum-valid ABNs, spaced or hyphenated, and normalizes them', () => {
    // 51824753556 and 12345678012 both satisfy weighted mod-89.
    expect(isValidAbnChecksum('51824753556')).toBe(true);
    expect(isValidAbnChecksum('51 824 753 556')).toBe(true);
    expect(isValidAbnChecksum('12345678012')).toBe(true);
    expect(normalizeAbn('51-824-753-556')).toBe('51824753556');
    const parsed = createCompanySchema.parse({ ...companyInput, abn: '51 824 753 556' });
    expect(parsed.abn).toBe('51824753556');
  });

  it('rejects 11 digits that fail the checksum on onboarding and company update', () => {
    expect(isValidAbnChecksum('51824753557')).toBe(false);
    expect(isValidAbnChecksum('12345678901')).toBe(false);
    expect(isValidAbnChecksum('1234567890')).toBe(false);
    expect(isValidAbnChecksum('5182475355a')).toBe(false);
    const created = createCompanySchema.safeParse({ ...companyInput, abn: '51824753557' });
    expect(created.success).toBe(false);
    if (!created.success) {
      expect(created.error.issues[0]?.message).toContain('ABN checksum');
      expect(created.error.issues[0]?.message).toContain('not an ABN Lookup');
    }
    expect(updateCompanySchema.safeParse({ abn: '51824753557' }).success).toBe(false);
    expect(updateCompanySchema.safeParse({ abn: '51 824 753 556' }).success).toBe(true);
  });
});

describe('one workspace / one trial per ABN and owner', () => {
  it('finds duplicate ABN across spacing formats, excluding self on update', () => {
    const companies = [{ id: 'c1', abn: '51 824 753 556', email: 'a@example.com' }];
    expect(findDuplicateAbnCompany(companies, '51824753556')?.id).toBe('c1');
    expect(findDuplicateAbnCompany(companies, '51824753556', 'c1')).toBeNull();
    expect(findDuplicateAbnCompany(companies, '12345678012')).toBeNull();
  });

  it('grants the first trial and denies repeats by ABN, auth id, or email', () => {
    const base = {
      abn: '51824753556',
      ownerAuthId: 'auth-1',
      emails: ['Owner@Example.com', 'biz@example.com'],
    };
    expect(trialEligibility(base)).toMatchObject({ eligible: true, code: 'TRIAL_ELIGIBLE' });

    // Same ABN already claimed (even if that workspace was deleted).
    expect(
      trialEligibility({ ...base, priorClaims: [{ normalized_abn: '51824753556' }] })
    ).toMatchObject({ eligible: false, code: 'TRIAL_ALREADY_USED_ABN' });

    // Same owner account, different ABN.
    expect(
      trialEligibility({
        ...base,
        abn: '12345678012',
        priorOwners: [{ auth_id: 'auth-1', email: 'other@example.com', role: 'OWNER' }],
      })
    ).toMatchObject({ eligible: false, code: 'TRIAL_ALREADY_USED_OWNER' });

    // New auth account but same owner/business email (case-insensitive).
    expect(
      trialEligibility({
        ...base,
        ownerAuthId: 'auth-2',
        priorClaims: [{ owner_email: 'owner@example.com' }],
      })
    ).toMatchObject({ eligible: false, code: 'TRIAL_ALREADY_USED_OWNER' });
    expect(
      trialEligibility({
        ...base,
        ownerAuthId: 'auth-2',
        priorCompanies: [{ id: 'old', abn: '12345678012', email: 'BIZ@example.com' }],
      })
    ).toMatchObject({ eligible: false, code: 'TRIAL_ALREADY_USED_OWNER' });

    // Non-owner membership does not consume the trial.
    expect(
      trialEligibility({
        ...base,
        priorOwners: [{ auth_id: 'auth-1', email: 'owner@example.com', role: 'ADMIN' }],
      }).eligible
    ).toBe(true);
  });

  it('repeat workspace shape is billing-blocked (buy-plan popup), not grandfathered', () => {
    const access = billingAccessForCompany(
      {
        id: 'c-repeat',
        subscription_plan: 'FREE_TRIAL',
        subscription_status: 'INACTIVE',
        trial_started_at: null,
        trial_ends_at: null,
        paddle_customer_id: null,
        paddle_subscription_id: null,
        created_at: '2026-12-07T00:00:00.000Z',
      },
      new Date('2026-12-07T01:00:00Z')
    );
    expect(access).toMatchObject({ allowed: false, code: 'NO_SUBSCRIPTION', grandfathered: false });
  });

  it('routes enforce duplicate ABN 409, trial decision, and persistent claim', () => {
    const routes = fs.readFileSync(path.join(process.cwd(), 'server/routes.ts'), 'utf8');
    expect(routes).toContain("'ABN_ALREADY_REGISTERED'");
    expect(routes).toContain('loadTrialPriorRows');
    expect(routes).toContain('trialEligibility({');
    expect(routes).toContain("subscription_status: trial.eligible ? 'TRIALING' : 'INACTIVE'");
    expect(routes).toContain("from('trial_claims').insert({");
    expect(routes).toContain('findCompaniesByNormalizedAbn(');
  });

  it('migration 005 adds normalized unique ABN and trial_claims ledger with backfill', () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/005_abn_trial_guard.sql'),
      'utf8'
    );
    expect(sql).toContain('abn_normalized');
    expect(sql).toContain('companies_abn_normalized_unique');
    expect(sql).toContain('duplicate normalized ABNs already exist');
    expect(sql).toContain('create table if not exists public.trial_claims');
    expect(sql).toContain('normalized_abn text not null unique');
    expect(sql).toContain('owner_auth_id uuid not null unique');
    expect(sql).toContain('owner_email text not null unique');
    expect(sql).toContain('business_email text unique');
    expect(sql).toContain('enable row level security');
    expect(sql).toContain('on conflict do nothing');
  });

  it('UI labels ABN check honestly as checksum/format, not ABN Lookup', () => {
    for (const file of ['src/pages/OnboardingPage.tsx', 'src/pages/SettingsPage.tsx']) {
      const text = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
      expect(text).toContain('checksum');
      expect(text).toContain('ABN Lookup');
      expect(text).not.toContain('verified with ABN Lookup');
    }
    const onboarding = fs.readFileSync(
      path.join(process.cwd(), 'src/pages/OnboardingPage.tsx'),
      'utf8'
    );
    expect(onboarding).toContain('One\n                    14-day free trial per ABN and owner account/email');
  });
});

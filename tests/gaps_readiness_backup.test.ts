import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  emailSenderStatus,
  operatorPublicConfig,
  parseSenderAddress,
  resolveXeroAccountCodes,
  xeroReadiness,
} from '../src/shared/readiness.ts';
import { updateCompanySchema } from '../src/shared/validators.ts';
// Plain-JS CLI modules with exported logic for testing.
import { validateTenantExport } from '../scripts/verify-export.mjs';
import { fixtureTenantExport, runRestoreDrill } from '../scripts/restore-drill.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

describe('operator transparency config', () => {
  it('defaults cleanly: known India-based operator, AUD, no ABN/address claimed', () => {
    const config = operatorPublicConfig({});
    expect(config.builtAndOperatedFrom).toBe('India');
    expect(config.supportLocation).toBe('India');
    expect(config.pricingCurrency).toBe('AUD');
    expect(config.legalName).toBe('SolarOps AU');
    expect(config.abn).toBeNull();
    expect(config.postalAddress).toBeNull();
    expect(config.missing).not.toContain('OPERATOR_LEGAL_NAME');
    expect(config.missing).not.toContain('OPERATOR_ABN');
    expect(config.missing).not.toContain('OPERATOR_POSTAL_ADDRESS');
  });

  it('uses configured public operator details verbatim', () => {
    const config = operatorPublicConfig({
      OPERATOR_LEGAL_NAME: 'Example Operator',
      OPERATOR_ABN: '12 345 678 901',
      OPERATOR_POSTAL_ADDRESS: '1 Example Street, Sydney NSW 2000',
      OPERATOR_GOVERNING_LAW: 'New South Wales',
    });
    expect(config.legalName).toBe('Example Operator');
    expect(config.abn).toBe('12 345 678 901');
    expect(config.postalAddress).toBe('1 Example Street, Sydney NSW 2000');
    expect(config.governingLaw).toBe('New South Wales');
    expect(config.missing).not.toContain('OPERATOR_LEGAL_NAME');
  });

  it('landing, legal and settings state India operation and AU submission limits', async () => {
    const [landing, legal, settings] = await Promise.all([
      readFile(path.join(root, 'src/pages/LandingPage.tsx'), 'utf8'),
      readFile(path.join(root, 'src/pages/LegalPage.tsx'), 'utf8'),
      readFile(path.join(root, 'src/pages/SettingsPage.tsx'), 'utf8'),
    ]);
    for (const source of [landing, legal, settings]) {
      expect(source).toContain('India');
      expect(source).toMatch(/Australian solar and battery|Australian installers/);
    }
    expect(landing).toContain('tracking and record tools');
    expect(landing).toContain('Australian dollars (AUD)');
    expect(legal).toContain('accessed from India');
    expect(legal).toContain('SolarOps AU');
    expect(legal).toContain('does not claim NETCC approval');
    expect(legal).toContain('Australian Consumer Law');
    for (const source of [landing, legal, settings]) {
      expect(source).not.toContain('not yet published');
      expect(source).not.toContain('Missing public configuration');
      expect(source).not.toContain('Missing/invalid configuration');
      expect(source).not.toMatch(/OPERATOR_[A-Z_]+/);
    }
    expect(legal).not.toMatch(/ABN \d/);
  });
});

describe('email sender readiness', () => {
  it('flags onboarding@resend.dev as owner-only', () => {
    const status = emailSenderStatus({ RESEND_API_KEY: 'test', RESEND_FROM_EMAIL: 'SolarOps AU <onboarding@resend.dev>' });
    expect(status.ownerOnly).toBe(true);
    expect(status.customerEmailReady).toBe(false);
    expect(status.warning).toContain('only to the account owner');
    expect(status.warning).toContain('verified sending domain');
  });

  it('accepts a custom-domain sender shape and rejects invalid senders', () => {
    expect(parseSenderAddress('SolarOps AU <hello@example.com.au>')).toBe('hello@example.com.au');
    expect(parseSenderAddress('not an email')).toBeNull();
    const status = emailSenderStatus({ RESEND_API_KEY: 'test', RESEND_FROM_EMAIL: 'hello@example.com.au' });
    expect(status.customerEmailReady).toBe(true);
    expect(status.warning).toBeNull();
    expect(emailSenderStatus({ RESEND_API_KEY: 'test', RESEND_FROM_EMAIL: 'nope' }).validSender).toBe(false);
  });
});

describe('xero readiness', () => {
  it('shows missing account codes and exact redirect URI to register', () => {
    const readiness = xeroReadiness(
      { APP_URL: 'https://solarops-au.vercel.app/' },
      { readyToConnect: false, missing: ['XERO_CLIENT_ID'], invalid: [] },
    );
    expect(readiness.redirectUriToRegister).toBe(
      'https://solarops-au.vercel.app/api/integrations/xero/callback',
    );
    expect(readiness.missing).toContain('XERO_SALES_ACCOUNT_CODE');
    expect(readiness.missing).toContain('XERO_BANK_ACCOUNT_CODE');
    expect(readiness.syncReady).toBe(false);
  });

  it('prefers per-company codes over env fallback and reflects them in readiness', () => {
    const env = { XERO_SALES_ACCOUNT_CODE: '999', XERO_BANK_ACCOUNT_CODE: '888' };
    const company = { xero_sales_account_code: ' 200 ', xero_bank_account_code: '090' };
    expect(resolveXeroAccountCodes(env, company)).toMatchObject({
      salesAccountCode: '200',
      bankAccountCode: '090',
      salesAccountCodeSource: 'company',
      bankAccountCodeSource: 'company',
      companyAccountCodesConfigured: true,
      accountCodesConfigured: true,
    });
    const readiness = xeroReadiness(env, { readyToConnect: true, missing: [], invalid: [] }, company);
    expect(readiness.syncReady).toBe(true);
    expect(readiness.missing).not.toContain('XERO_SALES_ACCOUNT_CODE');
    expect(readiness.missing).not.toContain('XERO_BANK_ACCOUNT_CODE');
  });

  it('falls back to env codes pre-migration / before company codes are saved', () => {
    const codes = resolveXeroAccountCodes(
      { XERO_SALES_ACCOUNT_CODE: '200', XERO_BANK_ACCOUNT_CODE: '090' },
      { xero_sales_account_code: '', xero_bank_account_code: null },
    );
    expect(codes).toMatchObject({
      salesAccountCode: '200',
      bankAccountCode: '090',
      salesAccountCodeSource: 'environment',
      bankAccountCodeSource: 'environment',
      companyAccountCodesConfigured: false,
      accountCodesConfigured: true,
    });
    // One company code + one env fallback still resolves both.
    expect(
      resolveXeroAccountCodes(
        { XERO_BANK_ACCOUNT_CODE: '090' },
        { xero_sales_account_code: '201' },
      ),
    ).toMatchObject({ salesAccountCode: '201', bankAccountCode: '090' });
  });

  it('validates company Xero codes and migration 003 has no default codes', async () => {
    const parsed = updateCompanySchema.parse({
      xero_sales_account_code: ' 200 ',
      xero_bank_account_code: '090',
    });
    expect(parsed.xero_sales_account_code).toBe('200');
    expect(parsed.xero_bank_account_code).toBe('090');
    expect(() =>
      updateCompanySchema.parse({ xero_sales_account_code: 'x'.repeat(51) }),
    ).toThrow();
    const migration = await readFile(
      path.join(root, 'supabase/migrations/003_xero_account_codes.sql'),
      'utf8',
    );
    expect(migration).toContain('xero_sales_account_code text not null default \'\'');
    expect(migration).toContain('xero_bank_account_code text not null default \'\'');
    expect(migration).not.toMatch(/default '(200|090)'/);
    const settings = await readFile(path.join(root, 'src/pages/SettingsPage.tsx'), 'utf8');
    expect(settings).toContain("your own Xero");
    expect(settings).toContain('Examples only');
    expect(settings).toContain('could not be stored yet');
    expect(settings).not.toContain('migration 003');
  });
});

describe('tenant export verification and restore drill', () => {
  let dir: string | null = null;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = null;
  });

  it('validates fixture export and rejects secrets/cross-company rows', () => {
    const fixture = fixtureTenantExport();
    expect(validateTenantExport(fixture).ok).toBe(true);
    const withSecret: any = structuredClone(fixture);
    withSecret.tables.users[0].auth_id = 'secret';
    expect(validateTenantExport(withSecret).ok).toBe(false);
    const crossCompany: any = structuredClone(fixture);
    crossCompany.tables.jobs[0].company_id = 'other-company';
    expect(validateTenantExport(crossCompany).errors.join(' ')).toContain('different company_id');
  });

  it('runs a local fixture restore drill with matching counts and no live data', async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'solarops-drill-test-'));
    const target = path.join(dir, 'restored');
    const result: any = await runRestoreDrill({ payload: fixtureTenantExport(), targetDir: target });
    expect(result.ok).toBe(true);
    expect(result.liveDataUsed).toBe(false);
    expect(result.databaseConnected).toBe(false);
    expect(result.restoredCounts).toEqual(result.tableCounts);
    const report = JSON.parse(await readFile(path.join(target, 'drill-report.json'), 'utf8'));
    expect(report.ok).toBe(true);
    await expect(runRestoreDrill({ payload: fixtureTenantExport(), targetDir: target })).rejects.toThrow(
      /new or empty/,
    );
  });
});

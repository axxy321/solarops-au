export type EnvLike = Record<string, string | undefined>;

export interface OperatorPublicConfig {
  legalName: string | null;
  abn: string | null;
  privacyEmail: string | null;
  supportEmail: string | null;
  postalAddress: string | null;
  effectiveDate: string | null;
  governingLaw: string | null;
  exportWindow: string | null;
  backupRetention: string | null;
  serviceProviders: string | null;
  analytics: string | null;
  liabilityCap: string | null;
  planTerms: string | null;
  /** True only when every public legal-detail field below is configured. */
  configured: boolean;
  /** Environment variable names still needing real operator values. */
  missing: string[];
  builtAndOperatedFrom: 'India';
  builtFor: 'Australian solar and battery installers';
  supportLocation: 'India';
  pricingCurrency: 'AUD';
}

export interface EmailSenderStatus {
  configured: boolean;
  provider: 'smtp' | 'resend' | 'none';
  smtpConfigured: boolean;
  resendConfigured: boolean;
  sender: string;
  senderDomain: string | null;
  validSender: boolean;
  ownerOnly: boolean;
  customerEmailReady: boolean;
  warning: string | null;
}

export interface CompanyXeroAccountCodes {
  xero_sales_account_code?: string | null;
  xero_bank_account_code?: string | null;
}

export type XeroAccountCodeSource = 'company' | 'environment' | null;

export interface ResolvedXeroAccountCodes {
  salesAccountCode: string | null;
  bankAccountCode: string | null;
  salesAccountCodeSource: XeroAccountCodeSource;
  bankAccountCodeSource: XeroAccountCodeSource;
  companyAccountCodesConfigured: boolean;
  accountCodesConfigured: boolean;
}

export interface XeroReadiness extends ResolvedXeroAccountCodes {
  readyToConnect: boolean;
  syncReady: boolean;
  missing: string[];
  invalid: string[];
  redirectUri: string | null;
  redirectUriToRegister: string;
}

const OPERATOR_FIELDS = [
  ['legalName', 'OPERATOR_LEGAL_NAME'],
  ['abn', 'OPERATOR_ABN'],
  ['privacyEmail', 'OPERATOR_PRIVACY_EMAIL'],
  ['supportEmail', 'OPERATOR_SUPPORT_EMAIL'],
  ['postalAddress', 'OPERATOR_POSTAL_ADDRESS'],
  ['effectiveDate', 'OPERATOR_EFFECTIVE_DATE'],
  ['governingLaw', 'OPERATOR_GOVERNING_LAW'],
  ['exportWindow', 'OPERATOR_EXPORT_WINDOW'],
  ['backupRetention', 'OPERATOR_BACKUP_RETENTION'],
  ['serviceProviders', 'OPERATOR_SERVICE_PROVIDERS'],
  ['analytics', 'OPERATOR_ANALYTICS'],
  ['liabilityCap', 'OPERATOR_LIABILITY_CAP'],
  ['planTerms', 'OPERATOR_PLAN_TERMS'],
] as const;

function clean(value: string | undefined): string | null {
  const trimmed = (value || '').trim();
  return trimmed || null;
}

export function operatorPublicConfig(env: EnvLike): OperatorPublicConfig {
  const values = Object.fromEntries(
    OPERATOR_FIELDS.map(([field, envName]) => [field, clean(env[envName])]),
  ) as Record<(typeof OPERATOR_FIELDS)[number][0], string | null>;
  // Legal name has a known default below; ABN and postal address are
  // optional and are omitted unless actually configured.
  const optionalFields = new Set(['legalName', 'abn', 'postalAddress']);
  const missing = OPERATOR_FIELDS.filter(
    ([field]) => !optionalFields.has(field) && !values[field],
  ).map(([, envName]) => envName);
  return {
    ...values,
    // Known operator identity; configured values above still take precedence.
    // ABN and postal address remain null unless actually configured.
    legalName: values.legalName || 'SolarOps AU',
    configured: missing.length === 0,
    missing,
    builtAndOperatedFrom: 'India',
    builtFor: 'Australian solar and battery installers',
    supportLocation: 'India',
    pricingCurrency: 'AUD',
  };
}

export function parseSenderAddress(sender: string): string | null {
  const value = sender.trim();
  const bracketed = value.match(/<([^<>\s]+@[^<>\s]+)>/);
  const bare = value.match(/^[^\s<>]+@[^\s<>]+$/);
  const address = bracketed?.[1] || bare?.[0] || null;
  if (!address) return null;
  const [local, domain, ...rest] = address.split('@');
  if (!local || !domain || rest.length || !domain.includes('.')) return null;
  return address.toLowerCase();
}

export function smtpConfigured(env: EnvLike): boolean {
  return Boolean(clean(env.SMTP_HOST) && clean(env.SMTP_USER) && clean(env.SMTP_PASS));
}

export function emailSenderStatus(env: EnvLike): EmailSenderStatus {
  const smtp = smtpConfigured(env);
  const resend = Boolean(clean(env.RESEND_API_KEY));
  const provider = smtp ? 'smtp' : resend ? 'resend' : 'none';
  const configured = provider !== 'none';
  const sender = smtp
    ? clean(env.SMTP_FROM) || `SolarOps AU <${clean(env.SMTP_USER)}>`
    : clean(env.RESEND_FROM_EMAIL) || 'SolarOps AU <onboarding@resend.dev>';
  const address = parseSenderAddress(sender);
  const senderDomain = address?.split('@')[1] || null;
  const ownerOnly = provider === 'resend' && senderDomain === 'resend.dev';
  const validSender = Boolean(address);
  let warning: string | null = null;
  if (!configured) warning = 'Email delivery is not configured yet.';
  else if (!validSender) warning = 'The configured email sender address is not valid.';
  else if (ownerOnly) {
    warning =
      'Customer email is not ready yet: the current sender can deliver only to the account owner. A verified sending domain is required before emailing customers.';
  }
  return {
    configured,
    provider,
    smtpConfigured: smtp,
    resendConfigured: resend,
    sender,
    senderDomain,
    validSender,
    ownerOnly,
    customerEmailReady: configured && validSender && !ownerOnly,
    warning,
  };
}

export function xeroRedirectUri(env: EnvLike): string | null {
  const explicit = clean(env.XERO_REDIRECT_URI);
  if (explicit) return explicit;
  const appUrl = clean(env.APP_URL);
  return appUrl ? `${appUrl.replace(/\/$/, '')}/api/integrations/xero/callback` : null;
}

/**
 * Resolve Xero account codes for one company. Codes saved on the company
 * (from that customer's own Xero chart of accounts) always win; the
 * XERO_*_ACCOUNT_CODE environment variables are only a legacy/operator
 * fallback for deployments that have not moved codes into Settings yet.
 */
export function resolveXeroAccountCodes(
  env: EnvLike,
  company?: CompanyXeroAccountCodes | null,
): ResolvedXeroAccountCodes {
  const companySales = clean(company?.xero_sales_account_code || undefined);
  const companyBank = clean(company?.xero_bank_account_code || undefined);
  const envSales = clean(env.XERO_SALES_ACCOUNT_CODE);
  const envBank = clean(env.XERO_BANK_ACCOUNT_CODE);
  const salesAccountCode = companySales || envSales;
  const bankAccountCode = companyBank || envBank;
  return {
    salesAccountCode,
    bankAccountCode,
    salesAccountCodeSource: companySales ? 'company' : envSales ? 'environment' : null,
    bankAccountCodeSource: companyBank ? 'company' : envBank ? 'environment' : null,
    companyAccountCodesConfigured: Boolean(companySales && companyBank),
    accountCodesConfigured: Boolean(salesAccountCode && bankAccountCode),
  };
}

export function xeroReadiness(
  env: EnvLike,
  base: { readyToConnect: boolean; missing: string[]; invalid: string[] },
  company?: CompanyXeroAccountCodes | null,
): XeroReadiness {
  const codes = resolveXeroAccountCodes(env, company);
  const accountMissing = [
    ...(codes.salesAccountCode ? [] : ['XERO_SALES_ACCOUNT_CODE']),
    ...(codes.bankAccountCode ? [] : ['XERO_BANK_ACCOUNT_CODE']),
  ];
  const redirectUri = xeroRedirectUri(env);
  return {
    ...codes,
    readyToConnect: base.readyToConnect,
    syncReady: base.readyToConnect && codes.accountCodesConfigured,
    missing: [...new Set([...base.missing, ...accountMissing])],
    invalid: [...base.invalid],
    redirectUri,
    redirectUriToRegister:
      redirectUri || 'https://solarops-au.vercel.app/api/integrations/xero/callback',
  };
}

import crypto from 'crypto';
import { getPricingPlan, planLimits, PRICING_PLANS } from '../src/shared/pricing.ts';

/**
 * Pure, testable integration lifecycle helpers.
 *
 * Nothing in this module reads process.env, touches the database, or makes a
 * live network call on its own: key material, secrets, configuration and the
 * fetch implementation are all injected by the caller. That keeps every
 * decision here unit-testable and keeps "configured / connected / synced"
 * claims truthful — a helper only reports success when its inputs actually
 * prove it.
 */

export class IntegrationLifecycleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'IntegrationLifecycleError';
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

// ---------------------------------------------------------------------------
// AES-256-GCM token payload encryption
// ---------------------------------------------------------------------------

/**
 * Explicit key material. A bare passphrase string is deliberately NOT
 * accepted: the caller must state the encoding so a 32-character password can
 * never be silently mistaken for a 32-byte key.
 */
export type EncryptionKeyMaterial =
  | Uint8Array
  | { value: string; encoding: 'base64' | 'base64url' | 'hex' };

const AES_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

export function parseEncryptionKey(material: EncryptionKeyMaterial): Buffer {
  let key: Buffer;
  if (material instanceof Uint8Array) {
    key = Buffer.from(material);
  } else if (isRecord(material) && typeof material.value === 'string') {
    const value = material.value.trim();
    if (material.encoding === 'hex') {
      if (!/^[0-9a-fA-F]{64}$/.test(value)) {
        throw new IntegrationLifecycleError(
          'INVALID_ENCRYPTION_KEY',
          'Hex encryption key must be exactly 64 hex characters (32 bytes).'
        );
      }
      key = Buffer.from(value, 'hex');
    } else if (material.encoding === 'base64' || material.encoding === 'base64url') {
      const pattern =
        material.encoding === 'base64' ? /^[A-Za-z0-9+/]+={0,2}$/ : /^[A-Za-z0-9_-]+={0,2}$/;
      if (!value || !pattern.test(value)) {
        throw new IntegrationLifecycleError(
          'INVALID_ENCRYPTION_KEY',
          `Encryption key is not valid ${material.encoding}.`
        );
      }
      key = Buffer.from(value, material.encoding);
      // Buffer.from is lenient about stray characters; require a clean
      // round-trip (ignoring padding) so malformed material is rejected.
      const roundTrip = key.toString(material.encoding).replace(/=+$/, '');
      if (roundTrip !== value.replace(/=+$/, '')) {
        throw new IntegrationLifecycleError(
          'INVALID_ENCRYPTION_KEY',
          `Encryption key is not valid ${material.encoding}.`
        );
      }
    } else {
      throw new IntegrationLifecycleError(
        'INVALID_ENCRYPTION_KEY',
        'Encryption key encoding must be base64, base64url, or hex.'
      );
    }
  } else {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTION_KEY',
      'Encryption key material must be 32 raw bytes or { value, encoding }.'
    );
  }

  if (key.length !== AES_KEY_BYTES) {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTION_KEY',
      `AES-256 encryption key must be exactly 32 bytes; received ${key.length}.`
    );
  }
  if (key.every((byte) => byte === 0)) {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTION_KEY',
      'Encryption key must not be all zero bytes.'
    );
  }
  return key;
}

export interface EncryptedTokenPayload {
  version: 1;
  algorithm: 'AES-256-GCM';
  /** base64url, 12 bytes */
  iv: string;
  /** base64url, 16 bytes */
  authTag: string;
  /** base64url ciphertext of the JSON-serialised payload */
  ciphertext: string;
  createdAt: string;
}

export interface EncryptTokenOptions {
  /** Additional authenticated data, e.g. `xero:${companyId}`. Must match on decrypt. */
  aad?: string;
  now?: Date;
  /** Test seam only; production callers must let a random IV be generated. */
  iv?: Uint8Array;
}

export function encryptTokenPayload<T>(
  payload: T,
  keyMaterial: EncryptionKeyMaterial,
  options: EncryptTokenOptions = {}
): EncryptedTokenPayload {
  const key = parseEncryptionKey(keyMaterial);
  if (payload === undefined) {
    throw new IntegrationLifecycleError('INVALID_TOKEN_PAYLOAD', 'Token payload must not be undefined.');
  }
  let plaintext: string;
  try {
    plaintext = JSON.stringify(payload) as string;
  } catch {
    throw new IntegrationLifecycleError(
      'INVALID_TOKEN_PAYLOAD',
      'Token payload must be JSON-serialisable.'
    );
  }
  if (typeof plaintext !== 'string') {
    throw new IntegrationLifecycleError(
      'INVALID_TOKEN_PAYLOAD',
      'Token payload must be JSON-serialisable.'
    );
  }
  const iv = options.iv ? Buffer.from(options.iv) : crypto.randomBytes(GCM_IV_BYTES);
  if (iv.length !== GCM_IV_BYTES) {
    throw new IntegrationLifecycleError('INVALID_IV', `GCM IV must be ${GCM_IV_BYTES} bytes.`);
  }
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: GCM_TAG_BYTES });
  if (options.aad) cipher.setAAD(Buffer.from(options.aad, 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    version: 1,
    algorithm: 'AES-256-GCM',
    iv: iv.toString('base64url'),
    authTag: cipher.getAuthTag().toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
    createdAt: (options.now ?? new Date()).toISOString(),
  };
}

function decodeEnvelopePart(value: unknown, expectedBytes: number | null, field: string): Buffer {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTED_PAYLOAD',
      `Encrypted payload field "${field}" is missing or not base64url.`
    );
  }
  const buf = Buffer.from(value, 'base64url');
  if (expectedBytes !== null && buf.length !== expectedBytes) {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTED_PAYLOAD',
      `Encrypted payload field "${field}" must decode to ${expectedBytes} bytes.`
    );
  }
  return buf;
}

export function decryptTokenPayload<T>(
  envelope: EncryptedTokenPayload,
  keyMaterial: EncryptionKeyMaterial,
  options: { aad?: string } = {}
): T {
  const key = parseEncryptionKey(keyMaterial);
  if (!isRecord(envelope) || envelope.version !== 1 || envelope.algorithm !== 'AES-256-GCM') {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTED_PAYLOAD',
      'Encrypted payload envelope is missing or has an unsupported version/algorithm.'
    );
  }
  const iv = decodeEnvelopePart(envelope.iv, GCM_IV_BYTES, 'iv');
  const authTag = decodeEnvelopePart(envelope.authTag, GCM_TAG_BYTES, 'authTag');
  const ciphertext = decodeEnvelopePart(envelope.ciphertext, null, 'ciphertext');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
      authTagLength: GCM_TAG_BYTES,
    });
    if (options.aad) decipher.setAAD(Buffer.from(options.aad, 'utf8'));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    return JSON.parse(plaintext) as T;
  } catch {
    // Wrong key, tampered ciphertext/tag, and AAD mismatch are
    // indistinguishable by design; never leak which one it was.
    throw new IntegrationLifecycleError(
      'DECRYPTION_FAILED',
      'Encrypted token payload could not be decrypted (wrong key or tampered data).'
    );
  }
}

/** Serialise an envelope for a single text column. */
export function serializeEncryptedTokenPayload(envelope: EncryptedTokenPayload): string {
  return JSON.stringify(envelope);
}

export function parseEncryptedTokenPayload(serialized: string): EncryptedTokenPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTED_PAYLOAD',
      'Serialised encrypted payload is not valid JSON.'
    );
  }
  if (!isRecord(parsed) || parsed.version !== 1 || parsed.algorithm !== 'AES-256-GCM') {
    throw new IntegrationLifecycleError(
      'INVALID_ENCRYPTED_PAYLOAD',
      'Serialised encrypted payload has an unsupported version/algorithm.'
    );
  }
  // Validate part shapes eagerly so a corrupt row fails here, not later.
  decodeEnvelopePart(parsed.iv, GCM_IV_BYTES, 'iv');
  decodeEnvelopePart(parsed.authTag, GCM_TAG_BYTES, 'authTag');
  decodeEnvelopePart(parsed.ciphertext, null, 'ciphertext');
  return parsed as unknown as EncryptedTokenPayload;
}

// ---------------------------------------------------------------------------
// Signed, expiring OAuth state
// ---------------------------------------------------------------------------

export type OAuthStateSecret = string | Uint8Array;

function parseStateSecret(secret: OAuthStateSecret): Buffer {
  const buf = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : Buffer.from(secret ?? []);
  if (buf.length < 32) {
    throw new IntegrationLifecycleError(
      'INVALID_OAUTH_STATE_SECRET',
      'OAuth state secret must be at least 32 bytes.'
    );
  }
  return buf;
}

export interface OAuthStateClaims {
  companyId: string;
  provider: string;
  nonce: string;
  /** Issued-at, epoch seconds. */
  iat: number;
  /** Expiry, epoch seconds. */
  exp: number;
}

export interface CreateOAuthStateOptions {
  companyId: string;
  provider?: string;
  secret: OAuthStateSecret;
  ttlSeconds?: number;
  now?: Date;
  /** Test seam; production callers must let a random nonce be generated. */
  nonce?: string;
}

const DEFAULT_STATE_TTL_SECONDS = 600;
const MAX_STATE_TTL_SECONDS = 3600;
const STATE_CLOCK_SKEW_SECONDS = 60;

export function createOAuthState(options: CreateOAuthStateOptions): string {
  const secret = parseStateSecret(options.secret);
  const companyId = nonEmptyString(options.companyId);
  if (!companyId) {
    throw new IntegrationLifecycleError('INVALID_OAUTH_STATE', 'OAuth state requires a companyId.');
  }
  const ttl = options.ttlSeconds ?? DEFAULT_STATE_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl <= 0 || ttl > MAX_STATE_TTL_SECONDS) {
    throw new IntegrationLifecycleError(
      'INVALID_OAUTH_STATE',
      `OAuth state ttlSeconds must be an integer between 1 and ${MAX_STATE_TTL_SECONDS}.`
    );
  }
  const iat = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const claims: OAuthStateClaims = {
    companyId,
    provider: nonEmptyString(options.provider) ?? 'xero',
    nonce: nonEmptyString(options.nonce) ?? crypto.randomBytes(16).toString('base64url'),
    iat,
    exp: iat + ttl,
  };
  const body = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export type VerifyOAuthStateResult =
  | { valid: true; claims: OAuthStateClaims }
  | { valid: false; code: string; reason: string };

export function verifyOAuthState(
  state: string,
  options: {
    secret: OAuthStateSecret;
    expectedCompanyId?: string;
    expectedProvider?: string;
    now?: Date;
  }
): VerifyOAuthStateResult {
  // A misconfigured secret is a server bug and throws; a bad state value is
  // attacker-controlled input and returns a typed failure instead.
  const secret = parseStateSecret(options.secret);
  const invalid = (code: string, reason: string): VerifyOAuthStateResult => ({
    valid: false,
    code,
    reason,
  });

  if (typeof state !== 'string' || !state.includes('.')) {
    return invalid('MALFORMED_STATE', 'OAuth state is malformed.');
  }
  const [body, signature, ...rest] = state.split('.');
  if (!body || !signature || rest.length > 0) {
    return invalid('MALFORMED_STATE', 'OAuth state is malformed.');
  }
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, 'base64url');
  } catch {
    return invalid('BAD_SIGNATURE', 'OAuth state signature is invalid.');
  }
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return invalid('BAD_SIGNATURE', 'OAuth state signature is invalid.');
  }

  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return invalid('MALFORMED_STATE', 'OAuth state payload is malformed.');
  }
  if (
    !isRecord(claims) ||
    !nonEmptyString(claims.companyId) ||
    !nonEmptyString(claims.provider) ||
    !nonEmptyString(claims.nonce) ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number'
  ) {
    return invalid('MALFORMED_STATE', 'OAuth state payload is missing required claims.');
  }
  const parsed = claims as unknown as OAuthStateClaims;
  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (parsed.iat > nowSeconds + STATE_CLOCK_SKEW_SECONDS) {
    return invalid('STATE_NOT_YET_VALID', 'OAuth state was issued in the future.');
  }
  if (parsed.exp <= nowSeconds) {
    return invalid('STATE_EXPIRED', 'OAuth state has expired. Start the connection again.');
  }
  if (options.expectedCompanyId && parsed.companyId !== options.expectedCompanyId) {
    return invalid('COMPANY_MISMATCH', 'OAuth state does not belong to this company.');
  }
  if (options.expectedProvider && parsed.provider !== options.expectedProvider) {
    return invalid('PROVIDER_MISMATCH', 'OAuth state does not belong to this provider.');
  }
  return { valid: true, claims: parsed };
}

// ---------------------------------------------------------------------------
// Truthful configuration reporting (names only — never secret values)
// ---------------------------------------------------------------------------

export type EnvLike = Record<string, string | undefined>;

export interface ProviderConfiguration {
  configured: boolean;
  /** Names of required variables that are absent or blank. */
  missing: string[];
  /** Names of variables that are present but invalid. */
  invalid: string[];
}

export interface IntegrationConfiguration {
  xero: ProviderConfiguration & {
    /** OAuth client credentials + redirect are present. */
    oauthConfigured: boolean;
    /** Encrypted token storage + signed state are available. */
    tokenStorageConfigured: boolean;
    /** Everything needed to connect AND persist tokens for later sync. */
    readyToConnect: boolean;
  };
  paddle: ProviderConfiguration & {
    checkoutConfigured: boolean;
    webhookConfigured: boolean;
  };
  encryption: ProviderConfiguration;
  oauthState: ProviderConfiguration;
}

export const ENCRYPTION_KEY_ENV_VAR = 'INTEGRATION_TOKEN_ENCRYPTION_KEY';
export const OAUTH_STATE_SECRET_ENV_VAR = 'OAUTH_STATE_SECRET';

function present(env: EnvLike, name: string): boolean {
  return Boolean((env[name] || '').trim());
}

function missingOf(env: EnvLike, names: string[]): string[] {
  return names.filter((name) => !present(env, name));
}

export function getIntegrationConfiguration(env: EnvLike): IntegrationConfiguration {
  const encryptionMissing = missingOf(env, [ENCRYPTION_KEY_ENV_VAR]);
  const encryptionInvalid: string[] = [];
  if (encryptionMissing.length === 0) {
    try {
      const rawKey = (env[ENCRYPTION_KEY_ENV_VAR] as string).trim();
      parseEncryptionKey({
        value: rawKey,
        encoding: /^[0-9a-fA-F]{64}$/.test(rawKey) ? 'hex' : 'base64',
      });
    } catch {
      encryptionInvalid.push(ENCRYPTION_KEY_ENV_VAR);
    }
  }
  const encryption: ProviderConfiguration = {
    configured: encryptionMissing.length === 0 && encryptionInvalid.length === 0,
    missing: encryptionMissing,
    invalid: encryptionInvalid,
  };

  const stateMissing = missingOf(env, [OAUTH_STATE_SECRET_ENV_VAR]);
  const stateInvalid: string[] = [];
  if (stateMissing.length === 0) {
    try {
      parseStateSecret((env[OAUTH_STATE_SECRET_ENV_VAR] as string).trim());
    } catch {
      stateInvalid.push(OAUTH_STATE_SECRET_ENV_VAR);
    }
  }
  const oauthState: ProviderConfiguration = {
    configured: stateMissing.length === 0 && stateInvalid.length === 0,
    missing: stateMissing,
    invalid: stateInvalid,
  };

  const xeroOauthMissing = missingOf(env, ['XERO_CLIENT_ID', 'XERO_CLIENT_SECRET']);
  if (!present(env, 'XERO_REDIRECT_URI') && !present(env, 'APP_URL')) {
    xeroOauthMissing.push('XERO_REDIRECT_URI');
  }
  const oauthConfigured = xeroOauthMissing.length === 0;
  const tokenStorageConfigured = encryption.configured && oauthState.configured;
  const xeroMissing = [
    ...xeroOauthMissing,
    ...encryption.missing,
    ...oauthState.missing,
  ];
  const xeroInvalid = [...encryption.invalid, ...oauthState.invalid];

  const paddleCoreMissing = missingOf(env, ['PADDLE_API_KEY', 'PADDLE_CLIENT_TOKEN']);
  const paddlePriceMissing = missingOf(
    env,
    (['SOLO', 'TEAM', 'BUSINESS', 'PAY_PER_JOB'] as const).map(
      (id) => getPricingPlan(id)!.paddlePriceIdEnvVar,
    ),
  );
  const paddleWebhookMissing = missingOf(env, ['PADDLE_WEBHOOK_SECRET']);
  const checkoutConfigured = paddleCoreMissing.length === 0 && paddlePriceMissing.length === 0;
  const webhookConfigured = paddleWebhookMissing.length === 0;

  return {
    xero: {
      configured: oauthConfigured && tokenStorageConfigured,
      missing: xeroMissing,
      invalid: xeroInvalid,
      oauthConfigured,
      tokenStorageConfigured,
      readyToConnect: oauthConfigured && tokenStorageConfigured,
    },
    paddle: {
      configured: checkoutConfigured && webhookConfigured,
      missing: [...paddleCoreMissing, ...paddlePriceMissing, ...paddleWebhookMissing],
      invalid: [],
      checkoutConfigured,
      webhookConfigured,
    },
    encryption,
    oauthState,
  };
}

// ---------------------------------------------------------------------------
// Xero invoice / payment payload builders
// ---------------------------------------------------------------------------

function round2(value: number): number {
  // Nudge by a hair so values like 10000.005 (stored slightly below the
  // decimal) round half-up instead of down.
  return Math.round((value + Math.sign(value) * 1e-9) * 100) / 100;
}

function requireDate(value: string, field: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', `${field} must be a YYYY-MM-DD date.`);
  }
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', `${field} is not a real calendar date.`);
  }
  return value;
}

function requireFinite(value: number, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', `${field} must be a finite number.`);
  }
  return value;
}

export interface XeroInvoiceLineInput {
  description: string;
  quantity: number;
  /** Unit amount in the invoice currency. Exclusive of tax unless lineAmountTypes says otherwise. */
  unitAmount: number;
  /** Xero account code supplied by the caller; never invented here. */
  accountCode: string;
  taxType?: string;
  itemCode?: string;
}

export interface XeroInvoiceInput {
  /** Provide contactId (existing Xero contact) or contactName. */
  contactId?: string;
  contactName?: string;
  invoiceNumber: string;
  date: string;
  dueDate?: string;
  reference?: string;
  currencyCode?: string;
  status?: 'DRAFT' | 'SUBMITTED' | 'AUTHORISED';
  lineAmountTypes?: 'Exclusive' | 'Inclusive' | 'NoTax';
  lineItems: XeroInvoiceLineInput[];
}

export interface XeroInvoicePayload {
  Invoices: Array<Record<string, unknown>>;
}

export function buildXeroInvoicePayload(input: XeroInvoiceInput): XeroInvoicePayload {
  const contactId = nonEmptyString(input.contactId);
  const contactName = nonEmptyString(input.contactName);
  if (!contactId && !contactName) {
    throw new IntegrationLifecycleError(
      'INVALID_XERO_PAYLOAD',
      'Xero invoice requires a contactId or contactName.'
    );
  }
  if (!nonEmptyString(input.invoiceNumber)) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', 'Xero invoice requires an invoiceNumber.');
  }
  if (!Array.isArray(input.lineItems) || input.lineItems.length === 0) {
    throw new IntegrationLifecycleError(
      'INVALID_XERO_PAYLOAD',
      'Xero invoice requires at least one line item.'
    );
  }
  const lineItems = input.lineItems.map((line, index) => {
    if (!nonEmptyString(line.description)) {
      throw new IntegrationLifecycleError(
        'INVALID_XERO_PAYLOAD',
        `Line item ${index + 1} requires a description.`
      );
    }
    if (!nonEmptyString(line.accountCode)) {
      throw new IntegrationLifecycleError(
        'INVALID_XERO_PAYLOAD',
        `Line item ${index + 1} requires an accountCode.`
      );
    }
    const quantity = requireFinite(line.quantity, `Line item ${index + 1} quantity`);
    const unitAmount = requireFinite(line.unitAmount, `Line item ${index + 1} unitAmount`);
    if (quantity <= 0) {
      throw new IntegrationLifecycleError(
        'INVALID_XERO_PAYLOAD',
        `Line item ${index + 1} quantity must be greater than zero.`
      );
    }
    if (unitAmount < 0) {
      throw new IntegrationLifecycleError(
        'INVALID_XERO_PAYLOAD',
        `Line item ${index + 1} unitAmount must not be negative.`
      );
    }
    return {
      Description: line.description.trim(),
      Quantity: quantity,
      UnitAmount: round2(unitAmount),
      AccountCode: line.accountCode.trim(),
      ...(nonEmptyString(line.taxType) ? { TaxType: line.taxType!.trim() } : {}),
      ...(nonEmptyString(line.itemCode) ? { ItemCode: line.itemCode!.trim() } : {}),
    };
  });

  return {
    Invoices: [
      {
        Type: 'ACCREC',
        Contact: contactId ? { ContactID: contactId } : { Name: contactName },
        Date: requireDate(input.date, 'date'),
        ...(input.dueDate ? { DueDate: requireDate(input.dueDate, 'dueDate') } : {}),
        InvoiceNumber: input.invoiceNumber.trim(),
        ...(nonEmptyString(input.reference) ? { Reference: input.reference!.trim() } : {}),
        Status: input.status ?? 'AUTHORISED',
        CurrencyCode: (nonEmptyString(input.currencyCode) ?? 'AUD').toUpperCase(),
        LineAmountTypes: input.lineAmountTypes ?? 'Exclusive',
        LineItems: lineItems,
      },
    ],
  };
}

export interface XeroPaymentInput {
  xeroInvoiceId: string;
  /** Xero bank account code or id; supplied by the caller, never invented. */
  accountCode?: string;
  accountId?: string;
  date: string;
  amount: number;
  reference?: string;
}

export interface XeroPaymentPayload {
  Payments: Array<Record<string, unknown>>;
}

export function buildXeroPaymentPayload(input: XeroPaymentInput): XeroPaymentPayload {
  if (!nonEmptyString(input.xeroInvoiceId)) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', 'Xero payment requires a xeroInvoiceId.');
  }
  const accountCode = nonEmptyString(input.accountCode);
  const accountId = nonEmptyString(input.accountId);
  if (!accountCode && !accountId) {
    throw new IntegrationLifecycleError(
      'INVALID_XERO_PAYLOAD',
      'Xero payment requires an accountCode or accountId.'
    );
  }
  const amount = requireFinite(input.amount, 'amount');
  if (amount <= 0) {
    throw new IntegrationLifecycleError('INVALID_XERO_PAYLOAD', 'Xero payment amount must be greater than zero.');
  }
  return {
    Payments: [
      {
        Invoice: { InvoiceID: input.xeroInvoiceId.trim() },
        Account: accountId ? { AccountID: accountId } : { Code: accountCode },
        Date: requireDate(input.date, 'date'),
        Amount: round2(amount),
        ...(nonEmptyString(input.reference) ? { Reference: input.reference!.trim() } : {}),
      },
    ],
  };
}

// ---------------------------------------------------------------------------
// Xero sync via an injected fetch-like function
// ---------------------------------------------------------------------------

export interface FetchLikeResponse {
  status: number;
  headers?: { get(name: string): string | null } | Record<string, string>;
  json(): Promise<unknown>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<FetchLikeResponse>;

export type XeroSyncResult =
  | {
      ok: true;
      configured: true;
      status: 'SYNCED';
      httpStatus: number;
      /** Xero InvoiceID or PaymentID, as returned by Xero. */
      xeroId: string;
      xeroStatus: string | null;
    }
  | {
      ok: false;
      configured: boolean;
      status: 'UNCONFIGURED' | 'FAILED';
      code: string;
      reason: string;
      httpStatus: number | null;
      retryable: boolean;
      retryAfterSeconds?: number;
      validationMessages?: string[];
    };

const XERO_API_BASE = 'https://api.xero.com/api.xro/2.0';

function headerValue(
  headers: FetchLikeResponse['headers'],
  name: string
): string | null {
  if (!headers) return null;
  if (typeof (headers as { get?: unknown }).get === 'function') {
    return (headers as { get(name: string): string | null }).get(name);
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? record[key] : null;
}

function xeroValidationMessages(body: unknown): string[] {
  const messages: string[] = [];
  if (!isRecord(body)) return messages;
  const elements = Array.isArray(body.Elements) ? body.Elements : [];
  for (const element of elements) {
    if (!isRecord(element)) continue;
    const errors = Array.isArray(element.ValidationErrors) ? element.ValidationErrors : [];
    for (const error of errors) {
      if (isRecord(error) && nonEmptyString(error.Message)) messages.push(error.Message as string);
    }
  }
  if (messages.length === 0 && nonEmptyString(body.Message)) {
    messages.push(body.Message as string);
  }
  return messages;
}

/**
 * Pure mapping of a Xero HTTP response to a sync result. Success is only
 * reported when Xero returned the created record's id — a 2xx without one is
 * a malformed response, not a sync.
 */
export function mapXeroSyncResponse(params: {
  kind: 'invoice' | 'payment';
  httpStatus: number;
  body: unknown;
  headers?: FetchLikeResponse['headers'];
}): XeroSyncResult {
  const { kind, httpStatus, body } = params;
  const collectionKey = kind === 'invoice' ? 'Invoices' : 'Payments';
  const idKey = kind === 'invoice' ? 'InvoiceID' : 'PaymentID';

  if (httpStatus >= 200 && httpStatus < 300) {
    const records = isRecord(body) && Array.isArray(body[collectionKey]) ? body[collectionKey] : [];
    const first = records.find((r) => isRecord(r)) as Record<string, unknown> | undefined;
    const xeroId = first ? nonEmptyString(first[idKey]) : null;
    if (!xeroId) {
      return {
        ok: false,
        configured: true,
        status: 'FAILED',
        code: 'MALFORMED_RESPONSE',
        reason: `Xero returned HTTP ${httpStatus} without a ${idKey}; treating the ${kind} as not synced.`,
        httpStatus,
        retryable: false,
      };
    }
    const validationMessages = first ? xeroValidationMessages({ Elements: [first] }) : [];
    if (validationMessages.length > 0 || (first && first.HasErrors === true)) {
      return {
        ok: false,
        configured: true,
        status: 'FAILED',
        code: 'VALIDATION_FAILED',
        reason: validationMessages[0] ?? `Xero rejected the ${kind}.`,
        httpStatus,
        retryable: false,
        validationMessages,
      };
    }
    return {
      ok: true,
      configured: true,
      status: 'SYNCED',
      httpStatus,
      xeroId,
      xeroStatus: first ? nonEmptyString(first.Status) : null,
    };
  }

  const validationMessages = xeroValidationMessages(body);
  const base = {
    ok: false as const,
    configured: true,
    status: 'FAILED' as const,
    httpStatus,
    ...(validationMessages.length ? { validationMessages } : {}),
  };
  if (httpStatus === 401) {
    return { ...base, code: 'AUTH_EXPIRED', reason: 'Xero access token was rejected; refresh or reconnect.', retryable: false };
  }
  if (httpStatus === 403) {
    return { ...base, code: 'FORBIDDEN', reason: 'Xero denied access for this tenant or scope.', retryable: false };
  }
  if (httpStatus === 429) {
    const retryAfter = Number(headerValue(params.headers, 'retry-after'));
    return {
      ...base,
      code: 'RATE_LIMITED',
      reason: 'Xero rate limit reached.',
      retryable: true,
      ...(Number.isFinite(retryAfter) && retryAfter > 0
        ? { retryAfterSeconds: Math.ceil(retryAfter) }
        : {}),
    };
  }
  if (httpStatus === 400) {
    return {
      ...base,
      code: 'VALIDATION_FAILED',
      reason: validationMessages[0] ?? `Xero rejected the ${kind} payload.`,
      retryable: false,
    };
  }
  if (httpStatus >= 500) {
    return { ...base, code: 'XERO_UNAVAILABLE', reason: `Xero returned HTTP ${httpStatus}.`, retryable: true };
  }
  return { ...base, code: 'XERO_ERROR', reason: `Xero returned HTTP ${httpStatus}.`, retryable: false };
}

async function syncXeroRecord(params: {
  kind: 'invoice' | 'payment';
  fetchFn?: FetchLike;
  accessToken?: string | null;
  tenantId?: string | null;
  payload: XeroInvoicePayload | XeroPaymentPayload;
  idempotencyKey?: string;
}): Promise<XeroSyncResult> {
  const missing: string[] = [];
  if (!params.fetchFn) missing.push('fetch function');
  if (!nonEmptyString(params.accessToken)) missing.push('Xero access token');
  if (!nonEmptyString(params.tenantId)) missing.push('Xero tenant id');
  if (missing.length > 0) {
    // Truthful unconfigured result: no request is attempted and nothing is
    // reported as synced.
    return {
      ok: false,
      configured: false,
      status: 'UNCONFIGURED',
      code: 'XERO_UNCONFIGURED',
      reason: `Xero sync is not configured (missing: ${missing.join(', ')}). Nothing was sent.`,
      httpStatus: null,
      retryable: false,
    };
  }
  const path = params.kind === 'invoice' ? 'Invoices' : 'Payments';
  let response: FetchLikeResponse;
  try {
    response = await params.fetchFn!(`${XERO_API_BASE}/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.accessToken!.trim()}`,
        'Xero-Tenant-Id': params.tenantId!.trim(),
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(nonEmptyString(params.idempotencyKey)
          ? { 'Idempotency-Key': params.idempotencyKey!.trim() }
          : {}),
      },
      body: JSON.stringify(params.payload),
    });
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 'FAILED',
      code: 'NETWORK_ERROR',
      reason: err instanceof Error ? err.message : 'Could not reach Xero.',
      httpStatus: null,
      retryable: true,
    };
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return mapXeroSyncResponse({
    kind: params.kind,
    httpStatus: response.status,
    body,
    headers: response.headers,
  });
}

export function syncXeroInvoice(params: {
  fetchFn?: FetchLike;
  accessToken?: string | null;
  tenantId?: string | null;
  invoice: XeroInvoiceInput;
  idempotencyKey?: string;
}): Promise<XeroSyncResult> {
  return syncXeroRecord({
    kind: 'invoice',
    fetchFn: params.fetchFn,
    accessToken: params.accessToken,
    tenantId: params.tenantId,
    payload: buildXeroInvoicePayload(params.invoice),
    idempotencyKey: params.idempotencyKey,
  });
}

export function syncXeroPayment(params: {
  fetchFn?: FetchLike;
  accessToken?: string | null;
  tenantId?: string | null;
  payment: XeroPaymentInput;
  idempotencyKey?: string;
}): Promise<XeroSyncResult> {
  return syncXeroRecord({
    kind: 'payment',
    fetchFn: params.fetchFn,
    accessToken: params.accessToken,
    tenantId: params.tenantId,
    payload: buildXeroPaymentPayload(params.payment),
    idempotencyKey: params.idempotencyKey,
  });
}

// ---------------------------------------------------------------------------
// Paddle subscription lifecycle: plan limits, reducer, enforcement
// ---------------------------------------------------------------------------

export type PlanId = 'SOLO' | 'TEAM' | 'BUSINESS' | 'PAY_PER_JOB';
export type SubscriptionPlanId = PlanId | 'FREE_TRIAL';
export type SubscriptionStatus =
  | 'TRIALING'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'PAUSED'
  | 'CANCELED'
  | 'INACTIVE';

/**
 * Limits derived from the shared pricing module (src/shared/pricing.ts),
 * so the enforced caps can never drift from the published plans.
 * `null` means unlimited. FREE_TRIAL mirrors SOLO until product decides
 * otherwise — callers can override via enforcement options.
 */
export const PLAN_LIMITS: Record<
  SubscriptionPlanId,
  { seats: number | null; jobsPerMonth: number | null }
> = {
  FREE_TRIAL: planLimits(getPricingPlan('SOLO')!),
  ...Object.fromEntries(PRICING_PLANS.map((p) => [p.id, planLimits(p)])),
} as Record<SubscriptionPlanId, { seats: number | null; jobsPerMonth: number | null }>;

export interface SubscriptionState {
  companyId: string | null;
  planId: SubscriptionPlanId | null;
  status: SubscriptionStatus;
  paddleCustomerId: string | null;
  paddleSubscriptionId: string | null;
  trialEndsAt: string | null;
  currentPeriodEndsAt: string | null;
  pastDueSince: string | null;
  pausedAt: string | null;
  canceledAt: string | null;
  lastEventId: string | null;
  lastEventAt: string | null;
}

export function initialSubscriptionState(companyId?: string | null): SubscriptionState {
  return {
    companyId: companyId ?? null,
    planId: null,
    status: 'INACTIVE',
    paddleCustomerId: null,
    paddleSubscriptionId: null,
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    pastDueSince: null,
    pausedAt: null,
    canceledAt: null,
    lastEventId: null,
    lastEventAt: null,
  };
}

export interface PaddleSubscriptionEvent {
  event_id?: string;
  event_type?: string;
  occurred_at?: string;
  data?: {
    id?: string;
    customer_id?: string;
    status?: string;
    custom_data?: { company_id?: string; plan_id?: string } | null;
    current_billing_period?: { starts_at?: string; ends_at?: string } | null;
    next_billed_at?: string | null;
    trial_ends_at?: string | null;
    paused_at?: string | null;
    canceled_at?: string | null;
    items?: Array<{ price?: { id?: string } | null; price_id?: string }> | null;
  } | null;
}

export interface ReducePaddleEventResult {
  state: SubscriptionState;
  applied: boolean;
  /** Machine-readable reason when the event was ignored. */
  ignoredReason?: string;
}

const PADDLE_STATUS_MAP: Record<string, SubscriptionStatus> = {
  trialing: 'TRIALING',
  trial: 'TRIALING',
  active: 'ACTIVE',
  past_due: 'PAST_DUE',
  paused: 'PAUSED',
  canceled: 'CANCELED',
  cancelled: 'CANCELED',
};

const EVENT_TYPE_STATUS_MAP: Record<string, SubscriptionStatus> = {
  'subscription.trialing': 'TRIALING',
  'subscription.activated': 'ACTIVE',
  'subscription.resumed': 'ACTIVE',
  'subscription.past_due': 'PAST_DUE',
  'subscription.paused': 'PAUSED',
  'subscription.canceled': 'CANCELED',
};

function isPlanId(value: unknown): value is SubscriptionPlanId {
  return (
    value === 'SOLO' ||
    value === 'TEAM' ||
    value === 'BUSINESS' ||
    value === 'PAY_PER_JOB' ||
    value === 'FREE_TRIAL'
  );
}

function validIsoOrNull(value: unknown): string | null {
  const text = nonEmptyString(value);
  if (!text) return null;
  const time = Date.parse(text);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/**
 * Reduce one (already signature-verified) Paddle webhook event into
 * subscription state. Pure: the input state is never mutated. Duplicate,
 * stale, foreign-company and non-subscription events are ignored with a
 * reason rather than guessed at.
 */
export function reducePaddleSubscriptionEvent(
  state: SubscriptionState,
  event: PaddleSubscriptionEvent,
  options: { priceIdToPlan?: Record<string, SubscriptionPlanId> } = {}
): ReducePaddleEventResult {
  const ignored = (ignoredReason: string): ReducePaddleEventResult => ({
    state,
    applied: false,
    ignoredReason,
  });

  const eventType = nonEmptyString(event?.event_type);
  if (!eventType || !eventType.startsWith('subscription.')) {
    return ignored('NOT_SUBSCRIPTION_EVENT');
  }
  const data = isRecord(event.data) ? (event.data as NonNullable<PaddleSubscriptionEvent['data']>) : null;
  if (!data) return ignored('MISSING_EVENT_DATA');

  const eventCompanyId = nonEmptyString(data.custom_data?.company_id);
  if (state.companyId && eventCompanyId && eventCompanyId !== state.companyId) {
    return ignored('COMPANY_MISMATCH');
  }

  const eventId = nonEmptyString(event.event_id);
  if (eventId && state.lastEventId === eventId) return ignored('DUPLICATE_EVENT');

  const occurredAt = validIsoOrNull(event.occurred_at);
  if (occurredAt && state.lastEventAt && Date.parse(occurredAt) < Date.parse(state.lastEventAt)) {
    return ignored('STALE_EVENT');
  }

  let status: SubscriptionStatus | undefined;
  const rawStatus = nonEmptyString(data.status)?.toLowerCase();
  if (rawStatus) {
    status = PADDLE_STATUS_MAP[rawStatus];
    if (!status) return ignored('UNKNOWN_STATUS');
  } else {
    status = EVENT_TYPE_STATUS_MAP[eventType];
    if (!status) {
      // e.g. subscription.created / .updated with no status: do not invent one.
      return ignored('MISSING_STATUS');
    }
  }

  let planId = state.planId;
  const customPlan = data.custom_data?.plan_id;
  if (isPlanId(customPlan)) {
    planId = customPlan;
  } else if (options.priceIdToPlan && Array.isArray(data.items)) {
    for (const item of data.items) {
      const priceId = nonEmptyString(item?.price?.id) ?? nonEmptyString(item?.price_id);
      if (priceId && options.priceIdToPlan[priceId]) {
        planId = options.priceIdToPlan[priceId];
        break;
      }
    }
  }

  const trialEndsAt =
    validIsoOrNull(data.trial_ends_at) ??
    (status === 'TRIALING' ? validIsoOrNull(data.next_billed_at) : null) ??
    (status === 'TRIALING' ? state.trialEndsAt : null);

  const next: SubscriptionState = {
    companyId: state.companyId ?? eventCompanyId,
    planId,
    status,
    paddleCustomerId: nonEmptyString(data.customer_id) ?? state.paddleCustomerId,
    paddleSubscriptionId: nonEmptyString(data.id) ?? state.paddleSubscriptionId,
    trialEndsAt: status === 'ACTIVE' ? null : trialEndsAt,
    currentPeriodEndsAt:
      validIsoOrNull(data.current_billing_period?.ends_at) ??
      validIsoOrNull(data.next_billed_at) ??
      state.currentPeriodEndsAt,
    pastDueSince:
      status === 'PAST_DUE'
        ? state.status === 'PAST_DUE' && state.pastDueSince
          ? state.pastDueSince
          : occurredAt
        : null,
    pausedAt:
      status === 'PAUSED' ? validIsoOrNull(data.paused_at) ?? occurredAt ?? state.pausedAt : null,
    canceledAt:
      status === 'CANCELED'
        ? validIsoOrNull(data.canceled_at) ?? occurredAt ?? state.canceledAt
        : state.canceledAt,
    lastEventId: eventId ?? state.lastEventId,
    lastEventAt: occurredAt ?? state.lastEventAt,
  };
  return { state: next, applied: true };
}

// --- Enforcement decisions ---------------------------------------------------

export interface EnforcementOptions {
  now?: Date;
  /** Days of continued access after entering PAST_DUE. Default 7. */
  pastDueGraceDays?: number;
  /** Override PLAN_LIMITS for this decision. */
  limits?: { seats: number | null; jobsPerMonth: number | null };
}

export interface AccessDecision {
  allowed: boolean;
  code: string;
  reason: string;
  status: SubscriptionStatus;
  planId: SubscriptionPlanId | null;
  /** When access ends, if known (trial end, grace end, or period end). */
  accessUntil: string | null;
  warning?: string;
}

export function evaluateSubscriptionAccess(
  state: SubscriptionState,
  options: EnforcementOptions = {}
): AccessDecision {
  const now = options.now ?? new Date();
  const base = { status: state.status, planId: state.planId };
  const deny = (code: string, reason: string, accessUntil: string | null = null): AccessDecision => ({
    ...base,
    allowed: false,
    code,
    reason,
    accessUntil,
  });
  const allow = (
    code: string,
    reason: string,
    accessUntil: string | null = null,
    warning?: string
  ): AccessDecision => ({ ...base, allowed: true, code, reason, accessUntil, ...(warning ? { warning } : {}) });

  if (!state.planId && state.status !== 'INACTIVE') {
    return deny('UNKNOWN_PLAN', 'Subscription has no recognised plan; access cannot be granted.');
  }

  switch (state.status) {
    case 'ACTIVE':
      return allow('ACTIVE', 'Subscription is active.', state.currentPeriodEndsAt);
    case 'TRIALING': {
      if (state.trialEndsAt && Date.parse(state.trialEndsAt) <= now.getTime()) {
        return deny('TRIAL_EXPIRED', 'Trial has ended. Choose a plan to continue.', state.trialEndsAt);
      }
      if (!state.trialEndsAt || Number.isNaN(Date.parse(state.trialEndsAt))) {
        return deny('TRIAL_END_UNKNOWN', 'Trial end date is missing. Choose a plan to continue.');
      }
      return allow('TRIALING', 'Trial is in progress.', state.trialEndsAt);
    }
    case 'PAST_DUE': {
      const graceDays = options.pastDueGraceDays ?? 7;
      if (!state.pastDueSince || Number.isNaN(Date.parse(state.pastDueSince))) {
        return deny('PAST_DUE_GRACE_EXPIRED', 'Payment is past due and the grace period cannot be verified.');
      }
      const graceEndsAt = new Date(
        Date.parse(state.pastDueSince) + graceDays * 24 * 60 * 60 * 1000
      );
      if (graceEndsAt.getTime() <= now.getTime()) {
        return deny(
          'PAST_DUE_GRACE_EXPIRED',
          'Payment is past due and the grace period has ended.',
          graceEndsAt.toISOString()
        );
      }
      return allow(
        'PAST_DUE_GRACE',
        'Payment is past due; access continues during the grace period.',
        graceEndsAt.toISOString()
      );
    }
    case 'PAUSED':
      return deny('SUBSCRIPTION_PAUSED', 'Subscription is paused. Resume it to continue.');
    case 'CANCELED': {
      if (state.currentPeriodEndsAt && Date.parse(state.currentPeriodEndsAt) > now.getTime()) {
        return allow(
          'CANCELED_ACCESS_UNTIL_PERIOD_END',
          'Subscription is canceled but paid access runs to the period end.',
          state.currentPeriodEndsAt
        );
      }
      return deny('SUBSCRIPTION_CANCELED', 'Subscription is canceled.', state.currentPeriodEndsAt);
    }
    case 'INACTIVE':
    default:
      return deny('NO_SUBSCRIPTION', 'No active subscription or trial.');
  }
}

export interface UsageDecision extends AccessDecision {
  limit: number | null;
  used: number;
  remaining: number | null;
}

function requireUsageCount(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new IntegrationLifecycleError(
      'INVALID_USAGE',
      `${field} must be a non-negative integer.`
    );
  }
  return value;
}

function usageDecision(
  state: SubscriptionState,
  options: EnforcementOptions,
  kind: 'seats' | 'jobsPerMonth',
  used: number,
  limitCode: string,
  limitReason: string
): UsageDecision {
  const access = evaluateSubscriptionAccess(state, options);
  const limits = options.limits ?? (state.planId ? PLAN_LIMITS[state.planId] : null);
  const limit = limits ? limits[kind] : null;
  const remaining = limit === null ? null : Math.max(0, limit - used);
  if (!access.allowed) return { ...access, limit, used, remaining };
  if (limit !== null && used >= limit) {
    return { ...access, allowed: false, code: limitCode, reason: limitReason, limit, used, remaining };
  }
  return { ...access, limit, used, remaining };
}

export function canAddSeat(
  state: SubscriptionState,
  params: EnforcementOptions & { seatsUsed: number }
): UsageDecision {
  const seatsUsed = requireUsageCount(params.seatsUsed, 'seatsUsed');
  return usageDecision(
    state,
    params,
    'seats',
    seatsUsed,
    'SEAT_LIMIT_REACHED',
    'Seat limit reached for this plan. Upgrade to add more team members.'
  );
}

export function canCreateJob(
  state: SubscriptionState,
  params: EnforcementOptions & { jobsThisMonth: number }
): UsageDecision & { billablePerJob: boolean } {
  const jobsThisMonth = requireUsageCount(params.jobsThisMonth, 'jobsThisMonth');
  const decision = usageDecision(
    state,
    params,
    'jobsPerMonth',
    jobsThisMonth,
    'JOB_LIMIT_REACHED',
    'Monthly job limit reached for this plan. Upgrade to create more jobs.'
  );
  return { ...decision, billablePerJob: state.planId === 'PAY_PER_JOB' };
}

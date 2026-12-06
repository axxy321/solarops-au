import { describe, expect, it, vi } from 'vitest';
import {
  buildXeroInvoicePayload,
  buildXeroPaymentPayload,
  canAddSeat,
  canCreateJob,
  createOAuthState,
  decryptTokenPayload,
  encryptTokenPayload,
  evaluateSubscriptionAccess,
  getIntegrationConfiguration,
  initialSubscriptionState,
  mapXeroSyncResponse,
  parseEncryptedTokenPayload,
  parseEncryptionKey,
  reducePaddleSubscriptionEvent,
  serializeEncryptedTokenPayload,
  syncXeroInvoice,
  syncXeroPayment,
  verifyOAuthState,
  type FetchLike,
  type SubscriptionState,
} from '../server/integrationLifecycle.ts';

const KEY_BYTES = Buffer.alloc(32, 7);
const KEY_B64 = KEY_BYTES.toString('base64');
const STATE_SECRET = 'test-state-secret-that-is-long-enough-1234';
const NOW = new Date('2026-12-06T00:00:00.000Z');

describe('AES-256-GCM token payload encryption', () => {
  it('round-trips a token payload and never stores it in plaintext', () => {
    const payload = { accessToken: 'xero-access', refreshToken: 'xero-refresh', expiresAt: 123 };
    const envelope = encryptTokenPayload(payload, { value: KEY_B64, encoding: 'base64' }, { now: NOW });
    expect(envelope.algorithm).toBe('AES-256-GCM');
    expect(envelope.version).toBe(1);
    expect(JSON.stringify(envelope)).not.toContain('xero-access');
    expect(decryptTokenPayload(envelope, KEY_BYTES)).toEqual(payload);
  });

  it('uses a fresh IV per encryption', () => {
    const a = encryptTokenPayload({ t: 1 }, KEY_BYTES);
    const b = encryptTokenPayload({ t: 1 }, KEY_BYTES);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('accepts hex and base64url key material for the same key', () => {
    const envelope = encryptTokenPayload({ t: 'v' }, { value: KEY_BYTES.toString('hex'), encoding: 'hex' });
    expect(
      decryptTokenPayload(envelope, { value: KEY_BYTES.toString('base64url'), encoding: 'base64url' })
    ).toEqual({ t: 'v' });
    expect(parseEncryptionKey(KEY_BYTES)).toHaveLength(32);
  });

  it('rejects wrong-length, malformed, all-zero and passphrase key material', () => {
    expect(() => parseEncryptionKey(Buffer.alloc(16, 1))).toThrow(/exactly 32 bytes/);
    expect(() => parseEncryptionKey(Buffer.alloc(32, 0))).toThrow(/all zero/);
    expect(() => parseEncryptionKey({ value: 'not!!base64', encoding: 'base64' })).toThrow();
    expect(() => parseEncryptionKey({ value: 'abcd', encoding: 'hex' })).toThrow(/64 hex/);
    // A 32-character passphrase is not a 32-byte key and must not be accepted as one.
    expect(() =>
      encryptTokenPayload({ t: 1 }, 'a-32-character-passphrase-here!!' as never)
    ).toThrow();
    expect(() =>
      parseEncryptionKey({ value: Buffer.alloc(31, 3).toString('base64'), encoding: 'base64' })
    ).toThrow(/exactly 32 bytes/);
  });

  it('fails decryption with the wrong key, tampered ciphertext, or mismatched AAD', () => {
    const envelope = encryptTokenPayload({ t: 'secret' }, KEY_BYTES, { aad: 'xero:company-1' });
    expect(() => decryptTokenPayload(envelope, Buffer.alloc(32, 9), { aad: 'xero:company-1' })).toThrow(
      /could not be decrypted/
    );
    expect(() => decryptTokenPayload(envelope, KEY_BYTES, { aad: 'xero:company-2' })).toThrow(
      /could not be decrypted/
    );
    expect(() => decryptTokenPayload(envelope, KEY_BYTES)).toThrow(/could not be decrypted/);
    const tampered = { ...envelope, ciphertext: Buffer.from('tampered-bytes').toString('base64url') };
    expect(() => decryptTokenPayload(tampered, KEY_BYTES, { aad: 'xero:company-1' })).toThrow(
      /could not be decrypted/
    );
    expect(decryptTokenPayload(envelope, KEY_BYTES, { aad: 'xero:company-1' })).toEqual({ t: 'secret' });
  });

  it('rejects malformed envelopes and non-serialisable payloads', () => {
    expect(() => encryptTokenPayload(undefined, KEY_BYTES)).toThrow(/must not be undefined/);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => encryptTokenPayload(circular, KEY_BYTES)).toThrow(/JSON-serialisable/);
    expect(() =>
      decryptTokenPayload({ version: 2 } as never, KEY_BYTES)
    ).toThrow(/unsupported version/);
    expect(() => parseEncryptedTokenPayload('not json')).toThrow(/not valid JSON/);
  });

  it('serialises to a single string and parses back', () => {
    const envelope = encryptTokenPayload({ refreshToken: 'r' }, KEY_BYTES);
    const parsed = parseEncryptedTokenPayload(serializeEncryptedTokenPayload(envelope));
    expect(decryptTokenPayload(parsed, KEY_BYTES)).toEqual({ refreshToken: 'r' });
  });
});

describe('signed expiring OAuth state', () => {
  it('creates and verifies state with company/provider claims', () => {
    const state = createOAuthState({ companyId: 'company-1', secret: STATE_SECRET, now: NOW });
    const result = verifyOAuthState(state, {
      secret: STATE_SECRET,
      expectedCompanyId: 'company-1',
      expectedProvider: 'xero',
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.claims.companyId).toBe('company-1');
      expect(result.claims.exp - result.claims.iat).toBe(600);
      expect(result.claims.nonce).toBeTruthy();
    }
  });

  it('rejects expired, tampered, wrong-secret and mismatched state', () => {
    const state = createOAuthState({ companyId: 'company-1', secret: STATE_SECRET, ttlSeconds: 60, now: NOW });
    expect(
      verifyOAuthState(state, { secret: STATE_SECRET, now: new Date(NOW.getTime() + 61_000) })
    ).toMatchObject({ valid: false, code: 'STATE_EXPIRED' });
    expect(
      verifyOAuthState(state, { secret: 'another-secret-that-is-long-enough-99', now: NOW })
    ).toMatchObject({ valid: false, code: 'BAD_SIGNATURE' });
    const [body, sig] = state.split('.');
    const forgedBody = Buffer.from(
      JSON.stringify({ companyId: 'company-2', provider: 'xero', nonce: 'n', iat: 1, exp: 9999999999 })
    ).toString('base64url');
    expect(verifyOAuthState(`${forgedBody}.${sig}`, { secret: STATE_SECRET, now: NOW })).toMatchObject({
      valid: false,
      code: 'BAD_SIGNATURE',
    });
    expect(verifyOAuthState(body, { secret: STATE_SECRET, now: NOW })).toMatchObject({
      valid: false,
      code: 'MALFORMED_STATE',
    });
    expect(
      verifyOAuthState(state, { secret: STATE_SECRET, expectedCompanyId: 'company-2', now: NOW })
    ).toMatchObject({ valid: false, code: 'COMPANY_MISMATCH' });
    // The raw company id used as state today must not verify.
    expect(verifyOAuthState('company-1', { secret: STATE_SECRET, now: NOW }).valid).toBe(false);
  });

  it('validates secret strength and ttl bounds', () => {
    expect(() => createOAuthState({ companyId: 'c', secret: 'short' })).toThrow(/at least 32 bytes/);
    expect(() => createOAuthState({ companyId: 'c', secret: STATE_SECRET, ttlSeconds: 0 })).toThrow();
    expect(() => createOAuthState({ companyId: 'c', secret: STATE_SECRET, ttlSeconds: 7200 })).toThrow();
    expect(() => createOAuthState({ companyId: ' ', secret: STATE_SECRET })).toThrow(/companyId/);
  });
});

describe('truthful unconfigured helpers', () => {
  it('reports everything missing for an empty environment, without inventing readiness', () => {
    const config = getIntegrationConfiguration({});
    expect(config.xero.configured).toBe(false);
    expect(config.xero.readyToConnect).toBe(false);
    expect(config.xero.missing).toContain('XERO_CLIENT_ID');
    expect(config.xero.missing).toContain('INTEGRATION_TOKEN_ENCRYPTION_KEY');
    expect(config.paddle.configured).toBe(false);
    expect(config.paddle.checkoutConfigured).toBe(false);
    expect(config.paddle.webhookConfigured).toBe(false);
    expect(config.encryption.configured).toBe(false);
  });

  it('distinguishes OAuth-only Xero from connect-ready (token storage required)', () => {
    const oauthOnly = getIntegrationConfiguration({
      XERO_CLIENT_ID: 'id',
      XERO_CLIENT_SECRET: 'secret',
      XERO_REDIRECT_URI: 'https://example.test/callback',
    });
    expect(oauthOnly.xero.oauthConfigured).toBe(true);
    expect(oauthOnly.xero.tokenStorageConfigured).toBe(false);
    expect(oauthOnly.xero.readyToConnect).toBe(false);

    const ready = getIntegrationConfiguration({
      XERO_CLIENT_ID: 'id',
      XERO_CLIENT_SECRET: 'secret',
      APP_URL: 'https://example.test',
      INTEGRATION_TOKEN_ENCRYPTION_KEY: KEY_B64,
      OAUTH_STATE_SECRET: STATE_SECRET,
    });
    expect(ready.xero.readyToConnect).toBe(true);
    expect(ready.xero.missing).toEqual([]);
  });

  it('flags present-but-invalid key material and never echoes secret values', () => {
    const config = getIntegrationConfiguration({
      INTEGRATION_TOKEN_ENCRYPTION_KEY: 'a-32-character-passphrase-here!!',
      OAUTH_STATE_SECRET: 'short',
      PADDLE_API_KEY: 'pdl_live_secret_value',
    });
    expect(config.encryption.configured).toBe(false);
    expect(config.encryption.invalid).toEqual(['INTEGRATION_TOKEN_ENCRYPTION_KEY']);
    expect(config.oauthState.invalid).toEqual(['OAUTH_STATE_SECRET']);
    expect(JSON.stringify(config)).not.toContain('pdl_live_secret_value');
    expect(JSON.stringify(config)).not.toContain('passphrase');
  });

  it('reports Paddle checkout/webhook readiness separately', () => {
    const config = getIntegrationConfiguration({
      PADDLE_API_KEY: 'k',
      PADDLE_CLIENT_TOKEN: 't',
      PADDLE_PRICE_ID_SOLO: 'pri_1',
      PADDLE_PRICE_ID_TEAM: 'pri_2',
      PADDLE_PRICE_ID_BUSINESS: 'pri_3',
      PADDLE_PRICE_ID_PAY_PER_JOB: 'pri_4',
    });
    expect(config.paddle.checkoutConfigured).toBe(true);
    expect(config.paddle.webhookConfigured).toBe(false);
    expect(config.paddle.configured).toBe(false);
    expect(config.paddle.missing).toEqual(['PADDLE_WEBHOOK_SECRET']);
  });
});

const INVOICE_INPUT = {
  contactName: 'Test Customer',
  invoiceNumber: 'INV-1001',
  date: '2026-12-06',
  dueDate: '2026-12-20',
  reference: 'SO-1001',
  lineItems: [
    { description: 'Solar installation', quantity: 1, unitAmount: 10000.005, accountCode: '200', taxType: 'OUTPUT' },
  ],
};

describe('Xero payload builders', () => {
  it('builds an ACCREC invoice payload with rounded amounts', () => {
    const payload = buildXeroInvoicePayload(INVOICE_INPUT);
    expect(payload.Invoices).toHaveLength(1);
    expect(payload.Invoices[0]).toMatchObject({
      Type: 'ACCREC',
      Contact: { Name: 'Test Customer' },
      InvoiceNumber: 'INV-1001',
      Date: '2026-12-06',
      DueDate: '2026-12-20',
      Status: 'AUTHORISED',
      CurrencyCode: 'AUD',
      LineAmountTypes: 'Exclusive',
    });
    const lines = payload.Invoices[0].LineItems as Array<Record<string, unknown>>;
    expect(lines[0]).toMatchObject({ AccountCode: '200', TaxType: 'OUTPUT', UnitAmount: 10000.01 });
  });

  it('prefers an existing contact id and validates invoice inputs', () => {
    const payload = buildXeroInvoicePayload({ ...INVOICE_INPUT, contactId: 'contact-9' });
    expect(payload.Invoices[0].Contact).toEqual({ ContactID: 'contact-9' });
    expect(() => buildXeroInvoicePayload({ ...INVOICE_INPUT, contactName: ' ' })).toThrow(/contactId or contactName/);
    expect(() => buildXeroInvoicePayload({ ...INVOICE_INPUT, lineItems: [] })).toThrow(/at least one line/);
    expect(() =>
      buildXeroInvoicePayload({
        ...INVOICE_INPUT,
        lineItems: [{ description: 'x', quantity: 0, unitAmount: 1, accountCode: '200' }],
      })
    ).toThrow(/quantity/);
    expect(() =>
      buildXeroInvoicePayload({
        ...INVOICE_INPUT,
        lineItems: [{ description: 'x', quantity: 1, unitAmount: 1, accountCode: '' }],
      })
    ).toThrow(/accountCode/);
    expect(() => buildXeroInvoicePayload({ ...INVOICE_INPUT, date: '2026-02-30' })).toThrow(/calendar date/);
    expect(() => buildXeroInvoicePayload({ ...INVOICE_INPUT, date: '06/12/2026' })).toThrow(/YYYY-MM-DD/);
  });

  it('builds a payment payload and validates it', () => {
    const payload = buildXeroPaymentPayload({
      xeroInvoiceId: 'xero-inv-1',
      accountCode: '090',
      date: '2026-12-06',
      amount: 11000,
      reference: 'Bank transfer',
    });
    expect(payload.Payments[0]).toMatchObject({
      Invoice: { InvoiceID: 'xero-inv-1' },
      Account: { Code: '090' },
      Amount: 11000,
    });
    expect(() =>
      buildXeroPaymentPayload({ xeroInvoiceId: 'x', date: '2026-12-06', amount: 1 })
    ).toThrow(/accountCode or accountId/);
    expect(() =>
      buildXeroPaymentPayload({ xeroInvoiceId: 'x', accountCode: '090', date: '2026-12-06', amount: 0 })
    ).toThrow(/greater than zero/);
  });
});

function mockFetch(status: number, body: unknown, headers?: Record<string, string>) {
  const calls: Array<{ url: string; init: { method: string; headers: Record<string, string>; body: string } }> = [];
  const fetchFn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return {
      status,
      headers: { get: (name: string) => headers?.[name.toLowerCase()] ?? null },
      json: async () => body,
    };
  };
  return { fetchFn, calls };
}

describe('Xero sync with injected fetch (no live calls)', () => {
  it('posts the invoice with tenant/idempotency headers and maps the created id', async () => {
    const { fetchFn, calls } = mockFetch(200, {
      Invoices: [{ InvoiceID: 'xero-inv-1', Status: 'AUTHORISED' }],
    });
    const result = await syncXeroInvoice({
      fetchFn,
      accessToken: 'token',
      tenantId: 'tenant-1',
      invoice: INVOICE_INPUT,
      idempotencyKey: 'inv-1001-v1',
    });
    expect(result).toMatchObject({ ok: true, status: 'SYNCED', xeroId: 'xero-inv-1', xeroStatus: 'AUTHORISED' });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.xero.com/api.xro/2.0/Invoices');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers['Xero-Tenant-Id']).toBe('tenant-1');
    expect(calls[0].init.headers.Authorization).toBe('Bearer token');
    expect(calls[0].init.headers['Idempotency-Key']).toBe('inv-1001-v1');
    expect(JSON.parse(calls[0].init.body).Invoices[0].InvoiceNumber).toBe('INV-1001');
  });

  it('syncs a payment and maps the payment id', async () => {
    const { fetchFn, calls } = mockFetch(200, { Payments: [{ PaymentID: 'pay-1', Status: 'AUTHORISED' }] });
    const result = await syncXeroPayment({
      fetchFn,
      accessToken: 'token',
      tenantId: 'tenant-1',
      payment: { xeroInvoiceId: 'xero-inv-1', accountCode: '090', date: '2026-12-06', amount: 100 },
    });
    expect(result).toMatchObject({ ok: true, xeroId: 'pay-1' });
    expect(calls[0].url).toContain('/Payments');
  });

  it('returns truthful UNCONFIGURED without calling fetch when token/tenant/fetch is missing', async () => {
    const fetchFn = vi.fn(async () => {
      throw new Error('must not be called');
    }) as unknown as FetchLike;
    for (const params of [
      { fetchFn, accessToken: null, tenantId: 't' },
      { fetchFn, accessToken: 'tok', tenantId: '' },
      { accessToken: 'tok', tenantId: 't' },
    ]) {
      const result = await syncXeroInvoice({ ...params, invoice: INVOICE_INPUT });
      expect(result).toMatchObject({ ok: false, configured: false, status: 'UNCONFIGURED', httpStatus: null });
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('maps auth, validation, rate-limit and server errors', async () => {
    const base = { accessToken: 'tok', tenantId: 't', invoice: INVOICE_INPUT };
    expect(
      await syncXeroInvoice({ ...base, fetchFn: mockFetch(401, {}).fetchFn })
    ).toMatchObject({ ok: false, code: 'AUTH_EXPIRED', retryable: false });
    expect(
      await syncXeroInvoice({
        ...base,
        fetchFn: mockFetch(400, {
          Elements: [{ ValidationErrors: [{ Message: 'Account code is invalid' }] }],
        }).fetchFn,
      })
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', validationMessages: ['Account code is invalid'] });
    expect(
      await syncXeroInvoice({ ...base, fetchFn: mockFetch(429, {}, { 'retry-after': '30' }).fetchFn })
    ).toMatchObject({ ok: false, code: 'RATE_LIMITED', retryable: true, retryAfterSeconds: 30 });
    expect(
      await syncXeroInvoice({ ...base, fetchFn: mockFetch(503, {}).fetchFn })
    ).toMatchObject({ ok: false, code: 'XERO_UNAVAILABLE', retryable: true });
  });

  it('does not claim synced for a 2xx without an id, or a record with validation errors', () => {
    expect(mapXeroSyncResponse({ kind: 'invoice', httpStatus: 200, body: { Invoices: [{}] } })).toMatchObject({
      ok: false,
      code: 'MALFORMED_RESPONSE',
    });
    expect(
      mapXeroSyncResponse({
        kind: 'invoice',
        httpStatus: 200,
        body: { Invoices: [{ InvoiceID: 'x', HasErrors: true, ValidationErrors: [{ Message: 'Bad line' }] }] },
      })
    ).toMatchObject({ ok: false, code: 'VALIDATION_FAILED', validationMessages: ['Bad line'] });
  });

  it('maps a thrown fetch to a retryable network error', async () => {
    const result = await syncXeroInvoice({
      fetchFn: async () => {
        throw new Error('socket hang up');
      },
      accessToken: 'tok',
      tenantId: 't',
      invoice: INVOICE_INPUT,
    });
    expect(result).toMatchObject({ ok: false, code: 'NETWORK_ERROR', retryable: true, httpStatus: null });
  });
});

function paddleEvent(overrides: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  return {
    event_id: 'evt_1',
    event_type: 'subscription.created',
    occurred_at: '2026-12-01T00:00:00.000Z',
    data: {
      id: 'sub_1',
      customer_id: 'ctm_1',
      status: 'trialing',
      next_billed_at: '2026-12-15T00:00:00.000Z',
      custom_data: { company_id: 'company-1', plan_id: 'TEAM' },
      ...data,
    },
    ...overrides,
  };
}

describe('Paddle subscription event reducer', () => {
  it('applies trialing, then active (clearing trial end), without mutating prior state', () => {
    const initial = initialSubscriptionState('company-1');
    const trial = reducePaddleSubscriptionEvent(initial, paddleEvent());
    expect(trial.applied).toBe(true);
    expect(trial.state).toMatchObject({
      status: 'TRIALING',
      planId: 'TEAM',
      paddleSubscriptionId: 'sub_1',
      paddleCustomerId: 'ctm_1',
      trialEndsAt: '2026-12-15T00:00:00.000Z',
    });
    expect(initial.status).toBe('INACTIVE');

    const active = reducePaddleSubscriptionEvent(
      trial.state,
      paddleEvent(
        { event_id: 'evt_2', event_type: 'subscription.activated', occurred_at: '2026-12-15T00:00:00.000Z' },
        { status: 'active', current_billing_period: { ends_at: '2027-01-15T00:00:00.000Z' } }
      )
    );
    expect(active.state).toMatchObject({
      status: 'ACTIVE',
      trialEndsAt: null,
      currentPeriodEndsAt: '2027-01-15T00:00:00.000Z',
    });
  });

  it('tracks past_due (keeping first past-due date), paused, resumed and canceled', () => {
    let state = reducePaddleSubscriptionEvent(initialSubscriptionState('company-1'), paddleEvent()).state;
    state = reducePaddleSubscriptionEvent(
      state,
      paddleEvent(
        { event_id: 'evt_2', event_type: 'subscription.past_due', occurred_at: '2026-12-16T00:00:00.000Z' },
        { status: 'past_due' }
      )
    ).state;
    expect(state).toMatchObject({ status: 'PAST_DUE', pastDueSince: '2026-12-16T00:00:00.000Z' });

    state = reducePaddleSubscriptionEvent(
      state,
      paddleEvent(
        { event_id: 'evt_3', event_type: 'subscription.updated', occurred_at: '2026-12-18T00:00:00.000Z' },
        { status: 'past_due' }
      )
    ).state;
    expect(state.pastDueSince).toBe('2026-12-16T00:00:00.000Z');

    state = reducePaddleSubscriptionEvent(
      state,
      paddleEvent(
        { event_id: 'evt_4', event_type: 'subscription.paused', occurred_at: '2026-12-20T00:00:00.000Z' },
        { status: 'paused', paused_at: '2026-12-20T00:00:00.000Z' }
      )
    ).state;
    expect(state).toMatchObject({ status: 'PAUSED', pastDueSince: null, pausedAt: '2026-12-20T00:00:00.000Z' });

    state = reducePaddleSubscriptionEvent(
      state,
      paddleEvent(
        { event_id: 'evt_5', event_type: 'subscription.resumed', occurred_at: '2026-12-22T00:00:00.000Z' },
        { status: 'active' }
      )
    ).state;
    expect(state).toMatchObject({ status: 'ACTIVE', pausedAt: null });

    state = reducePaddleSubscriptionEvent(
      state,
      paddleEvent(
        { event_id: 'evt_6', event_type: 'subscription.canceled', occurred_at: '2026-12-25T00:00:00.000Z' },
        { status: 'canceled', canceled_at: '2026-12-25T00:00:00.000Z' }
      )
    ).state;
    expect(state).toMatchObject({ status: 'CANCELED', canceledAt: '2026-12-25T00:00:00.000Z' });
  });

  it('ignores duplicate, stale, foreign-company, non-subscription and unknown-status events', () => {
    const state = reducePaddleSubscriptionEvent(initialSubscriptionState('company-1'), paddleEvent()).state;
    expect(reducePaddleSubscriptionEvent(state, paddleEvent())).toMatchObject({
      applied: false,
      ignoredReason: 'DUPLICATE_EVENT',
    });
    expect(
      reducePaddleSubscriptionEvent(
        state,
        paddleEvent({ event_id: 'evt_old', occurred_at: '2026-11-01T00:00:00.000Z' }, { status: 'active' })
      )
    ).toMatchObject({ applied: false, ignoredReason: 'STALE_EVENT' });
    expect(
      reducePaddleSubscriptionEvent(
        state,
        paddleEvent(
          { event_id: 'evt_x', occurred_at: '2026-12-02T00:00:00.000Z' },
          { custom_data: { company_id: 'company-2', plan_id: 'SOLO' } }
        )
      )
    ).toMatchObject({ applied: false, ignoredReason: 'COMPANY_MISMATCH' });
    expect(
      reducePaddleSubscriptionEvent(state, paddleEvent({ event_id: 'evt_t', event_type: 'transaction.completed' }))
    ).toMatchObject({ applied: false, ignoredReason: 'NOT_SUBSCRIPTION_EVENT' });
    expect(
      reducePaddleSubscriptionEvent(
        state,
        paddleEvent({ event_id: 'evt_u', occurred_at: '2026-12-02T00:00:00.000Z' }, { status: 'mystery' })
      )
    ).toMatchObject({ applied: false, ignoredReason: 'UNKNOWN_STATUS' });
    expect(state.status).toBe('TRIALING');
  });

  it('derives status from event type and plan from price id when custom data is absent', () => {
    const result = reducePaddleSubscriptionEvent(
      initialSubscriptionState('company-1'),
      paddleEvent(
        { event_type: 'subscription.past_due' },
        { status: undefined, custom_data: { company_id: 'company-1' }, items: [{ price: { id: 'pri_team' } }] }
      ),
      { priceIdToPlan: { pri_team: 'TEAM' } }
    );
    expect(result.state).toMatchObject({ status: 'PAST_DUE', planId: 'TEAM' });

    const noStatus = reducePaddleSubscriptionEvent(
      initialSubscriptionState('company-1'),
      paddleEvent({ event_type: 'subscription.updated' }, { status: undefined })
    );
    expect(noStatus).toMatchObject({ applied: false, ignoredReason: 'MISSING_STATUS' });
  });
});

function subscription(overrides: Partial<SubscriptionState> = {}): SubscriptionState {
  return {
    ...initialSubscriptionState('company-1'),
    planId: 'TEAM',
    status: 'ACTIVE',
    currentPeriodEndsAt: '2027-01-15T00:00:00.000Z',
    ...overrides,
  };
}

describe('plan limits and enforcement decisions', () => {
  it('enforces seat limits per plan, with unlimited plans uncapped', () => {
    expect(canAddSeat(subscription({ planId: 'SOLO' }), { seatsUsed: 1, now: NOW })).toMatchObject({
      allowed: true,
      limit: 2,
      remaining: 1,
    });
    expect(canAddSeat(subscription({ planId: 'SOLO' }), { seatsUsed: 2, now: NOW })).toMatchObject({
      allowed: false,
      code: 'SEAT_LIMIT_REACHED',
      remaining: 0,
    });
    expect(canAddSeat(subscription({ planId: 'BUSINESS' }), { seatsUsed: 20, now: NOW }).allowed).toBe(false);
    expect(canAddSeat(subscription({ planId: 'PAY_PER_JOB' }), { seatsUsed: 500, now: NOW })).toMatchObject({
      allowed: true,
      limit: null,
      remaining: null,
    });
  });

  it('enforces monthly job limits and flags pay-per-job billing', () => {
    expect(canCreateJob(subscription({ planId: 'TEAM' }), { jobsThisMonth: 99, now: NOW }).allowed).toBe(true);
    expect(canCreateJob(subscription({ planId: 'TEAM' }), { jobsThisMonth: 100, now: NOW })).toMatchObject({
      allowed: false,
      code: 'JOB_LIMIT_REACHED',
    });
    expect(canCreateJob(subscription({ planId: 'BUSINESS' }), { jobsThisMonth: 10000, now: NOW }).allowed).toBe(true);
    expect(canCreateJob(subscription({ planId: 'PAY_PER_JOB' }), { jobsThisMonth: 10000, now: NOW })).toMatchObject({
      allowed: true,
      billablePerJob: true,
    });
    expect(() => canCreateJob(subscription(), { jobsThisMonth: -1 })).toThrow(/non-negative integer/);
    expect(() => canAddSeat(subscription(), { seatsUsed: 1.5 })).toThrow(/non-negative integer/);
  });

  it('allows a live trial and denies an expired one', () => {
    const trial = subscription({ status: 'TRIALING', trialEndsAt: '2026-12-15T00:00:00.000Z' });
    expect(evaluateSubscriptionAccess(trial, { now: NOW })).toMatchObject({ allowed: true, code: 'TRIALING' });
    expect(
      evaluateSubscriptionAccess(trial, { now: new Date('2026-12-16T00:00:00.000Z') })
    ).toMatchObject({ allowed: false, code: 'TRIAL_EXPIRED' });
    expect(canCreateJob(trial, { jobsThisMonth: 0, now: new Date('2026-12-16T00:00:00.000Z') }).allowed).toBe(false);
  });

  it('allows past-due during grace, denies after, and honours a custom grace', () => {
    const pastDue = subscription({ status: 'PAST_DUE', pastDueSince: '2026-12-01T00:00:00.000Z' });
    expect(evaluateSubscriptionAccess(pastDue, { now: NOW })).toMatchObject({
      allowed: true,
      code: 'PAST_DUE_GRACE',
      accessUntil: '2026-12-08T00:00:00.000Z',
    });
    expect(
      evaluateSubscriptionAccess(pastDue, { now: new Date('2026-12-09T00:00:00.000Z') })
    ).toMatchObject({ allowed: false, code: 'PAST_DUE_GRACE_EXPIRED' });
    expect(evaluateSubscriptionAccess(pastDue, { now: NOW, pastDueGraceDays: 3 }).allowed).toBe(false);
  });

  it('denies paused/inactive/unknown-plan, and canceled only after period end', () => {
    expect(evaluateSubscriptionAccess(subscription({ status: 'PAUSED' }), { now: NOW })).toMatchObject({
      allowed: false,
      code: 'SUBSCRIPTION_PAUSED',
    });
    expect(
      evaluateSubscriptionAccess(initialSubscriptionState('company-1'), { now: NOW })
    ).toMatchObject({ allowed: false, code: 'NO_SUBSCRIPTION' });
    expect(evaluateSubscriptionAccess(subscription({ planId: null }), { now: NOW })).toMatchObject({
      allowed: false,
      code: 'UNKNOWN_PLAN',
    });
    const canceled = subscription({ status: 'CANCELED', currentPeriodEndsAt: '2026-12-31T00:00:00.000Z' });
    expect(evaluateSubscriptionAccess(canceled, { now: NOW })).toMatchObject({
      allowed: true,
      code: 'CANCELED_ACCESS_UNTIL_PERIOD_END',
    });
    expect(
      evaluateSubscriptionAccess(canceled, { now: new Date('2027-01-01T00:00:00.000Z') })
    ).toMatchObject({ allowed: false, code: 'SUBSCRIPTION_CANCELED' });
    // Seat/job checks surface the access denial, not a limit error.
    expect(canAddSeat(subscription({ status: 'PAUSED' }), { seatsUsed: 0, now: NOW })).toMatchObject({
      allowed: false,
      code: 'SUBSCRIPTION_PAUSED',
    });
  });

  it('warns instead of silently passing when trial/grace dates are unknown', () => {
    const trial = evaluateSubscriptionAccess(subscription({ status: 'TRIALING', trialEndsAt: null }), { now: NOW });
    expect(trial.allowed).toBe(true);
    expect(trial.warning).toMatch(/unknown/);
    const pastDue = evaluateSubscriptionAccess(subscription({ status: 'PAST_DUE', pastDueSince: null }), {
      now: NOW,
    });
    expect(pastDue.allowed).toBe(true);
    expect(pastDue.warning).toMatch(/unknown/);
  });
});

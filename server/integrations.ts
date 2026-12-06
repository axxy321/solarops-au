import crypto from 'crypto';
import { Resend } from 'resend';
import { getPaddleEnvironment } from './supabase.ts';
import { createOAuthState, getIntegrationConfiguration } from './integrationLifecycle.ts';

export interface PaddlePlan {
  id: 'SOLO' | 'TEAM' | 'BUSINESS' | 'PAY_PER_JOB';
  name: string;
  audience: string;
  priceLabel: string;
  cadence: string;
  seatsIncluded: string;
  jobsIncluded: string;
  priceIdEnvVar: string;
  priceId: string | null;
}

export function getPaddlePlans(): PaddlePlan[] {
  return [
    {
      id: 'SOLO',
      name: 'Solo',
      audience: 'For owner-operator accredited installers',
      priceLabel: '$129 AUD',
      cadence: 'per month',
      seatsIncluded: 'Up to 2 seats',
      jobsIncluded: '25 jobs / month',
      priceIdEnvVar: 'PADDLE_PRICE_ID_SOLO',
      priceId: (process.env.PADDLE_PRICE_ID_SOLO || '').trim() || null,
    },
    {
      id: 'TEAM',
      name: 'Team',
      audience: 'For growing 2–8 person solar crews',
      priceLabel: '$299 AUD',
      cadence: 'per month',
      seatsIncluded: 'Up to 8 seats',
      jobsIncluded: '100 jobs / month',
      priceIdEnvVar: 'PADDLE_PRICE_ID_TEAM',
      priceId: (process.env.PADDLE_PRICE_ID_TEAM || '').trim() || null,
    },
    {
      id: 'BUSINESS',
      name: 'Business',
      audience: 'For multi-crew residential & battery teams',
      priceLabel: '$599 AUD',
      cadence: 'per month',
      seatsIncluded: 'Up to 20 seats',
      jobsIncluded: 'Unlimited jobs',
      priceIdEnvVar: 'PADDLE_PRICE_ID_BUSINESS',
      priceId: (process.env.PADDLE_PRICE_ID_BUSINESS || '').trim() || null,
    },
    {
      id: 'PAY_PER_JOB',
      name: 'Pay Per Job',
      audience: 'For seasonal or low-volume compliance packs',
      priceLabel: '$19 AUD',
      cadence: 'per job created',
      seatsIncluded: 'Unlimited seats',
      jobsIncluded: 'Billed per active job',
      priceIdEnvVar: 'PADDLE_PRICE_ID_PAY_PER_JOB',
      priceId: (process.env.PADDLE_PRICE_ID_PAY_PER_JOB || '').trim() || null,
    },
  ];
}

export async function createPaddleTransaction(params: {
  planId: PaddlePlan['id'];
  companyId: string;
  companyName: string;
  customerEmail: string;
}): Promise<{
  ok: boolean;
  configured: boolean;
  transactionId?: string;
  checkoutUrl?: string;
  error?: string;
}> {
  const apiKey = (process.env.PADDLE_API_KEY || '').trim();
  const env = getPaddleEnvironment();
  if (!apiKey) {
    return {
      ok: false,
      configured: false,
      error: 'Paddle Billing is not connected. Set PADDLE_API_KEY, PADDLE_CLIENT_TOKEN, and plan Price IDs in server secrets.',
    };
  }

  const plan = getPaddlePlans().find((p) => p.id === params.planId);
  if (!plan || !plan.priceId) {
    return {
      ok: false,
      configured: false,
      error: `Paddle Price ID (${plan?.priceIdEnvVar ?? 'PADDLE_PRICE_ID_*'}) is not configured for plan ${params.planId}.`,
    };
  }

  const baseUrl = env === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com';

  try {
    const response = await fetch(`${baseUrl}/transactions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [{ price_id: plan.priceId, quantity: 1 }],
        custom_data: {
          company_id: params.companyId,
          plan_id: params.planId,
          company_name: params.companyName,
        },
        billing_details: undefined,
      }),
    });

    const json = (await response.json()) as {
      data?: { id?: string; checkout?: { url?: string } };
      error?: { detail?: string };
    };

    if (!response.ok || !json.data?.id) {
      return {
        ok: false,
        configured: true,
        error: json.error?.detail || `Paddle API returned HTTP ${response.status}`,
      };
    }

    return {
      ok: true,
      configured: true,
      transactionId: json.data.id,
      checkoutUrl: json.data.checkout?.url,
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : 'Failed to reach Paddle API',
    };
  }
}

export function verifyPaddleWebhookSignature(rawBody: string, signatureHeader: string | undefined): boolean {
  const secret = (process.env.PADDLE_WEBHOOK_SECRET || '').trim();
  if (!secret || !signatureHeader) return false;

  const parts = Object.fromEntries(
    signatureHeader.split(';').map((pair) => {
      const [k, v] = pair.split('=');
      return [k?.trim(), v?.trim()];
    })
  );
  const ts = parts.ts;
  const h1 = parts.h1;
  if (!ts || !h1) return false;

  const signedPayload = `${ts}:${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(h1, 'hex'));
  } catch {
    return false;
  }
}

export function getResendFromEmail(): string {
  return (process.env.RESEND_FROM_EMAIL || 'SolarOps AU <onboarding@resend.dev>').trim();
}

export async function sendTransactionalEmail(params: {
  to: string;
  subject: string;
  html: string;
  replyTo?: string;
  attachments?: Array<{ filename: string; content: Buffer }>;
}): Promise<{ sent: boolean; configured: boolean; id?: string; reason?: string }> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return {
      sent: false,
      configured: false,
      reason: 'Email delivery is not configured yet. Add RESEND_API_KEY in Secrets to enable emails.',
    };
  }

  try {
    const resend = new Resend(apiKey);
    const from = getResendFromEmail();
    const { data, error } = await resend.emails.send({
      from,
      to: [params.to],
      replyTo: params.replyTo,
      subject: params.subject,
      html: params.html,
      attachments: params.attachments,
    });
    if (error) {
      return { sent: false, configured: true, reason: error.message };
    }
    return { sent: true, configured: true, id: data?.id };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      reason: err instanceof Error ? err.message : 'Failed to send email.',
    };
  }
}

function xeroOAuthEnv() {
  return {
    clientId: (process.env.XERO_CLIENT_ID || '').trim(),
    clientSecret: (process.env.XERO_CLIENT_SECRET || '').trim(),
    redirectUri: (
      process.env.XERO_REDIRECT_URI ||
      (process.env.APP_URL ? `${process.env.APP_URL.replace(/\/$/, '')}/api/integrations/xero/callback` : '')
    ).trim(),
  };
}

/**
 * Xero connect URL with an HMAC-signed, expiring `state` binding the flow to
 * this company. The URL is only offered when OAuth credentials AND encrypted
 * token storage + state secret are configured — otherwise connecting would
 * discard the tokens and falsely report "connected".
 */
export function getXeroOAuthConnectUrl(companyId: string): {
  configured: boolean;
  url?: string;
  reason?: string;
  missing?: string[];
} {
  const config = getIntegrationConfiguration(process.env).xero;
  const { clientId, redirectUri } = xeroOAuthEnv();
  if (!config.readyToConnect || !clientId || !redirectUri) {
    const missing = [...config.missing, ...config.invalid];
    return {
      configured: false,
      missing,
      reason:
        'Xero is not connected. Configure XERO_CLIENT_ID, XERO_CLIENT_SECRET, XERO_REDIRECT_URI (or APP_URL), INTEGRATION_TOKEN_ENCRYPTION_KEY and OAUTH_STATE_SECRET in server secrets, then connect your Xero organisation. Tokens are stored encrypted; without that storage the connection cannot sync invoices.',
    };
  }
  let state: string;
  try {
    state = createOAuthState({
      companyId,
      provider: 'xero',
      secret: (process.env.OAUTH_STATE_SECRET || '').trim(),
    });
  } catch {
    return {
      configured: false,
      missing: ['OAUTH_STATE_SECRET'],
      reason: 'Xero is not connected. OAUTH_STATE_SECRET must be at least 32 bytes.',
    };
  }
  const scopes = encodeURIComponent('openid profile email accounting.transactions accounting.contacts offline_access');
  const url = `https://login.xero.com/identity/connect/authorize?response_type=code&client_id=${encodeURIComponent(
    clientId
  )}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scopes}&state=${encodeURIComponent(state)}`;
  return { configured: true, url };
}

export interface XeroTokenExchange {
  ok: true;
  tenantId: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scope: string | null;
}

/**
 * Exchange an OAuth code for tokens + tenant. Callers MUST persist the
 * tokens encrypted (integration_tokens) before claiming Xero is connected;
 * this function never stores or logs them.
 */
export async function exchangeXeroCodeForTokens(
  code: string
): Promise<XeroTokenExchange | { ok: false; reason: string }> {
  const { clientId, clientSecret, redirectUri } = xeroOAuthEnv();
  if (!clientId || !clientSecret || !redirectUri) {
    return { ok: false, reason: 'Xero is not configured on this server.' };
  }
  try {
    const tokenRes = await fetch('https://identity.xero.com/connect/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenRes.ok) {
      return { ok: false, reason: `Xero token exchange failed (${tokenRes.status}).` };
    }
    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokenJson.access_token) {
      return { ok: false, reason: 'Xero did not return an access token.' };
    }
    const connRes = await fetch('https://api.xero.com/connections', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    if (!connRes.ok) {
      return { ok: false, reason: `Xero connections lookup failed (${connRes.status}).` };
    }
    const tenants = (await connRes.json()) as Array<{ tenantId?: string }>;
    const tenantId = tenants?.[0]?.tenantId;
    if (!tenantId) {
      return { ok: false, reason: 'No Xero organisation was found for this account.' };
    }
    return {
      ok: true,
      tenantId,
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token ?? null,
      expiresAt:
        typeof tokenJson.expires_in === 'number'
          ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
          : null,
      scope: tokenJson.scope ?? null,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Xero connection failed.' };
  }
}

/** Refresh an expired Xero access token. Returns new tokens to re-encrypt. */
export async function refreshXeroTokens(
  refreshToken: string
): Promise<
  | { ok: true; accessToken: string; refreshToken: string | null; expiresAt: string | null }
  | { ok: false; reason: string }
> {
  const { clientId, clientSecret } = xeroOAuthEnv();
  if (!clientId || !clientSecret) return { ok: false, reason: 'Xero is not configured on this server.' };
  try {
    const res = await fetch('https://identity.xero.com/connect/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
    });
    if (!res.ok) return { ok: false, reason: `Xero token refresh failed (${res.status}). Reconnect Xero.` };
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };
    if (!json.access_token) return { ok: false, reason: 'Xero did not return an access token on refresh.' };
    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token ?? refreshToken,
      expiresAt:
        typeof json.expires_in === 'number'
          ? new Date(Date.now() + json.expires_in * 1000).toISOString()
          : null,
    };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'Xero token refresh failed.' };
  }
}

/**
 * Back-compat wrapper: tenant id only. New code must use
 * exchangeXeroCodeForTokens and persist tokens encrypted before reporting
 * a connection.
 */
export async function exchangeXeroCodeForTenant(
  code: string
): Promise<{ ok: true; tenantId: string } | { ok: false; reason: string }> {
  const result = await exchangeXeroCodeForTokens(code);
  return result.ok ? { ok: true, tenantId: result.tenantId } : result;
}

import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { PublicAppConfig } from '../src/shared/types.ts';
import { emailSenderStatus, operatorPublicConfig, xeroReadiness } from '../src/shared/readiness.ts';
import { getIntegrationConfiguration } from './integrationLifecycle.ts';
import { aiConfigured } from './ai.ts';

export const PRIVATE_BUCKET = 'solarops-private';

let cachedAdmin: SupabaseClient | null = null;
let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || '').trim();
  const publishableKey = (
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    ''
  ).trim();
  const secretKey = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const jwksUrl = (
    process.env.SUPABASE_JWKS_URL ||
    (url ? `${url}/auth/v1/.well-known/jwks.json` : '')
  ).trim();

  return {
    url,
    publishableKey,
    secretKey,
    jwksUrl,
    isConfigured: Boolean(url && publishableKey && secretKey),
  };
}

let bucketEnsured = false;

export function getPaddleEnvironment(): 'production' | 'sandbox' {
  const explicit = (process.env.PADDLE_ENVIRONMENT || '').trim().toLowerCase();
  if (explicit === 'production' || explicit === 'sandbox') {
    return explicit;
  }
  const clientToken = (process.env.PADDLE_CLIENT_TOKEN || '').trim();
  const apiKey = (process.env.PADDLE_API_KEY || '').trim();
  if (clientToken.startsWith('live_') || apiKey.startsWith('pdl_live_')) {
    return 'production';
  }
  return 'sandbox';
}

export function getPublicAppConfig(): PublicAppConfig {
  const sb = getSupabaseEnv();
  const paddleEnv = getPaddleEnvironment();
  const paddleClientToken = (process.env.PADDLE_CLIENT_TOKEN || '').trim();
  const paddleApiKey = (process.env.PADDLE_API_KEY || '').trim();

  return {
    supabaseUrl: sb.url,
    supabasePublishableKey: sb.publishableKey,
    supabaseConfigured: sb.isConfigured,
    paddleClientToken,
    paddleEnvironment: paddleEnv,
    paddleConfigured: Boolean(paddleApiKey && paddleClientToken),
    resendConfigured: emailSenderStatus(process.env).resendConfigured,
    smtpConfigured: emailSenderStatus(process.env).smtpConfigured,
    emailConfigured: emailSenderStatus(process.env).configured,
    xeroConfigured: getIntegrationConfiguration(process.env).xero.readyToConnect,
    aiConfigured: aiConfigured(process.env),
    operator: operatorPublicConfig(process.env),
    email: emailSenderStatus(process.env),
    xeroReadiness: xeroReadiness(process.env, getIntegrationConfiguration(process.env).xero),
  };
}

export function getAdminClient(): SupabaseClient {
  const env = getSupabaseEnv();
  if (!env.isConfigured) {
    throw new Error('SUPABASE_NOT_CONFIGURED');
  }
  if (!cachedAdmin) {
    cachedAdmin = createClient(env.url, env.secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return cachedAdmin;
}

export async function ensurePrivateStorageBucket(): Promise<void> {
  if (bucketEnsured) return;
  try {
    const admin = getAdminClient();
    const { data: buckets } = await admin.storage.listBuckets();
    const exists = (buckets || []).some((b) => b.name === PRIVATE_BUCKET);
    if (!exists) {
      await admin.storage.createBucket(PRIVATE_BUCKET, {
        public: false,
        fileSizeLimit: 20 * 1024 * 1024,
      });
    }
    bucketEnsured = true;
  } catch {
    // Non-fatal: storage upload will report any actual permission error
  }
}

export interface VerifiedAuthUser {
  authId: string;
  email: string;
  /**
   * Authenticator Assurance Level claim from the verified token
   * ('aal1' = password/email code only, 'aal2' = TOTP challenge passed).
   * Undefined only for tokens that carry no aal claim.
   */
  aal?: string;
}

/** Decode (not verify) the aal claim; only used on already-verified tokens. */
function decodeAalClaim(token: string): string | undefined {
  try {
    const payload = token.split('.')[1];
    if (!payload) return undefined;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { aal?: unknown };
    return typeof parsed.aal === 'string' ? parsed.aal : undefined;
  } catch {
    return undefined;
  }
}

export async function verifySupabaseToken(token: string): Promise<VerifiedAuthUser | null> {
  const env = getSupabaseEnv();
  if (!env.isConfigured || !token) return null;

  // Primary path (round 5): verify locally against the cached JWKS. This is
  // a pure signature + expiry check — no network round-trip on the hot path.
  // The Auth REST lookup below used to cost EVERY authenticated request a
  // full Supabase round-trip (~300 ms from the Vercel function, plus a fresh
  // TLS handshake on a cold start), before the handler's own queries even
  // started. jose validates the signature, `exp`, `iss` and `aud`; the
  // issuer/audience are the values Supabase Auth puts on its access tokens
  // (verified against a real token: iss `<url>/auth/v1`, aud `authenticated`).
  if (env.jwksUrl) {
    try {
      if (!cachedJwks) {
        cachedJwks = createRemoteJWKSet(new URL(env.jwksUrl));
      }
      const issuer = `${env.url.replace(/\/+$/, '')}/auth/v1`;
      const { payload } = await jwtVerify(token, cachedJwks, {
        issuer,
        audience: 'authenticated',
      });
      if (typeof payload.sub === 'string') {
        return {
          authId: payload.sub,
          email: typeof payload.email === 'string' ? payload.email : '',
          aal: typeof payload.aal === 'string' ? payload.aal : undefined,
        };
      }
    } catch {
      // Fall through to the Auth REST lookup below.
    }
  }

  // Fallback: ask the Auth server directly. Covers tokens issued before a
  // key rotation, JWKS outages, and any token local verification rejects.
  // (Local verification cannot detect a revoked session — accepted
  // trade-off for this app: sessions are 1 h, and this is the verification
  // method Supabase documents for server-side checks.)
  try {
    const admin = getAdminClient();
    const { data, error } = await admin.auth.getUser(token);
    if (!error && data.user) {
      return {
        authId: data.user.id,
        email: data.user.email || '',
        // Token was just verified by the Auth server, so reading its aal
        // claim here is safe.
        aal: decodeAalClaim(token),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function formatDbError(error: unknown): { status: number; code: string; message: string } {
  const errObj = error as { code?: string; message?: string; details?: string } | null;
  const code = errObj?.code || '';
  const msg = errObj?.message || 'Database request failed';

  if (msg === 'SUPABASE_NOT_CONFIGURED') {
    return {
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      message: 'Supabase environment variables are not configured on the server.',
    };
  }

  if (code === 'PGRST205' || code === '42P01' || msg.includes('Could not find the table')) {
    return {
      status: 503,
      code: 'SCHEMA_NOT_INITIALIZED',
      message:
        'Database tables have not been created yet. Run supabase/migrations/001_initial_schema.sql and supabase/seed_reference_data.sql in Supabase SQL Editor.',
    };
  }

  if (code === '23505') {
    return {
      status: 409,
      code: 'DUPLICATE_RECORD',
      message: 'A record with this unique value already exists.',
    };
  }

  return {
    status: 500,
    code: code || 'DATABASE_ERROR',
    message: msg,
  };
}

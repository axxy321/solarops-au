import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { PublicAppConfig } from '../src/shared/types.ts';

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
    resendConfigured: Boolean((process.env.RESEND_API_KEY || '').trim()),
    xeroConfigured: Boolean(
      (process.env.XERO_CLIENT_ID || '').trim() && (process.env.XERO_CLIENT_SECRET || '').trim()
    ),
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
}

export async function verifySupabaseToken(token: string): Promise<VerifiedAuthUser | null> {
  const env = getSupabaseEnv();
  if (!env.isConfigured || !token) return null;

  try {
    const admin = getAdminClient();
    const { data, error } = await admin.auth.getUser(token);
    if (!error && data.user) {
      return {
        authId: data.user.id,
        email: data.user.email || '',
      };
    }
  } catch {
    // Fall through to JWKS verification if Auth REST lookup fails transiently
  }

  if (env.jwksUrl) {
    try {
      if (!cachedJwks) {
        cachedJwks = createRemoteJWKSet(new URL(env.jwksUrl));
      }
      const { payload } = await jwtVerify(token, cachedJwks);
      if (typeof payload.sub === 'string') {
        return {
          authId: payload.sub,
          email: typeof payload.email === 'string' ? payload.email : '',
        };
      }
    } catch {
      return null;
    }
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

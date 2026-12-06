// Round 5: verifySupabaseToken verifies locally against the JWKS first,
// with no Supabase round-trip on the hot path.
//
// The test spins up a local JWKS server (one RSA key) and points
// SUPABASE_JWKS_URL at it, while SUPABASE_URL points at 127.0.0.1:9
// (connection refused instantly). A valid token verifying under those
// conditions proves the local path: the Auth REST fallback could not have
// succeeded, because there is no reachable Auth server at all.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { verifySupabaseToken } from '../server/supabase.ts';

const KID = 'round5-test-key';
const ISSUER = 'http://127.0.0.1:9/auth/v1';
const SUBJECT = 'auth-user-round5';
const EMAIL = 'round5@example.com';

let server: Server;
let jwksUrl: string;
let jwksHits = 0;
let privateKey: CryptoKey;

async function signToken(overrides: {
  sub?: string;
  email?: string | null;
  iss?: string;
  aud?: string;
  expSecondsFromNow?: number;
} = {}): Promise<string> {
  const jwt = new SignJWT({
    ...(overrides.email === null ? {} : { email: overrides.email ?? EMAIL }),
  })
    .setProtectedHeader({ alg: 'RS256', kid: KID })
    .setIssuer(overrides.iss ?? ISSUER)
    .setAudience(overrides.aud ?? 'authenticated')
    .setSubject(overrides.sub ?? SUBJECT)
    .setIssuedAt()
    .setExpirationTime(`${overrides.expSecondsFromNow ?? 3600}s`);
  return jwt.sign(privateKey);
}

beforeAll(async () => {
  const { publicKey, privateKey: priv } = await generateKeyPair('RS256');
  privateKey = priv;
  const jwk = (await exportJWK(publicKey)) as JWK;
  jwk.kid = KID;
  jwk.alg = 'RS256';
  jwk.use = 'sig';

  server = createServer((_req, res) => {
    jwksHits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('JWKS server did not bind');
  jwksUrl = `http://127.0.0.1:${address.port}/.well-known/jwks.json`;

  // SUPABASE_URL is deliberately unroutable: the Auth REST fallback cannot
  // succeed against it, so any successful verification must be local.
  process.env.SUPABASE_URL = 'http://127.0.0.1:9';
  process.env.SUPABASE_JWKS_URL = jwksUrl;
  process.env.SUPABASE_PUBLISHABLE_KEY = 'round5-test-publishable';
  process.env.SUPABASE_SECRET_KEY = 'round5-test-secret';
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_JWKS_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;
});

describe('verifySupabaseToken (JWKS-first, round 5)', () => {
  it('verifies a valid token locally with no reachable Auth server', async () => {
    const token = await signToken();
    const result = await verifySupabaseToken(token);
    expect(result).toEqual({ authId: SUBJECT, email: EMAIL });
    // The JWKS endpoint was actually consulted — the verification is local,
    // not a bypass.
    expect(jwksHits).toBeGreaterThanOrEqual(1);
  });

  it('returns an empty email when the token carries no email claim', async () => {
    const token = await signToken({ email: null });
    const result = await verifySupabaseToken(token);
    expect(result).toEqual({ authId: SUBJECT, email: '' });
  });

  it('rejects an expired token', async () => {
    const token = await signToken({ expSecondsFromNow: -60 });
    await expect(verifySupabaseToken(token)).resolves.toBeNull();
  }, 30000);

  it('rejects a token with the wrong audience', async () => {
    const token = await signToken({ aud: 'someone-else' });
    await expect(verifySupabaseToken(token)).resolves.toBeNull();
  }, 30000);

  it('rejects a token with the wrong issuer', async () => {
    const token = await signToken({ iss: 'https://evil.example.com/auth/v1' });
    await expect(verifySupabaseToken(token)).resolves.toBeNull();
  }, 30000);

  it('rejects a token signed with an unknown key', async () => {
    const { privateKey: otherKey } = await generateKeyPair('RS256');
    const token = await new SignJWT({ email: EMAIL })
      .setProtectedHeader({ alg: 'RS256', kid: 'unknown-key' })
      .setIssuer(ISSUER)
      .setAudience('authenticated')
      .setSubject(SUBJECT)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(otherKey);
    await expect(verifySupabaseToken(token)).resolves.toBeNull();
  }, 30000);

  it('rejects garbage input', async () => {
    await expect(verifySupabaseToken('not-a-jwt')).resolves.toBeNull();
    await expect(verifySupabaseToken('')).resolves.toBeNull();
  }, 30000);
});

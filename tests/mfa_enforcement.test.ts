// MFA sign-in challenge enforcement (AAL2).
//
// Client: decideMfaGate + routing precedence (challenge before workspace/
// onboarding, no-factor users unaffected).
// Server: requireAuth rejects an AAL1 token when the account has a
// verified TOTP factor, allows AAL2, allows AAL1 with no factor, and
// fails open only when factor status cannot be determined.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { decideMfaGate, decodeAalClaim, pickVerifiedTotpFactor } from '../src/lib/mfaGate.ts';
import { resolveAuthRouteState } from '../src/lib/authRouting.ts';

const factorState = vi.hoisted(() => ({
  mode: 'verified' as 'verified' | 'none' | 'unverified' | 'error',
  aal: 'aal1' as string | undefined,
}));

vi.mock('../server/supabase.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../server/supabase.ts')>();
  return {
    ...actual,
    verifySupabaseToken: async (token: string) => {
      if (token !== 'test-token') return null;
      return { authId: 'auth-mfa-user', email: 'mfa@example.test', aal: factorState.aal };
    },
    getAdminClient: () => ({
      auth: {
        admin: {
          getUserById: async () => {
            if (factorState.mode === 'error') return { data: null, error: { message: 'auth down' } };
            const factors =
              factorState.mode === 'verified'
                ? [{ factor_type: 'totp', status: 'verified' }]
                : factorState.mode === 'unverified'
                  ? [{ factor_type: 'totp', status: 'unverified' }]
                  : [];
            return { data: { user: { id: 'auth-mfa-user', factors } }, error: null };
          },
        },
      },
    }),
  };
});

import { clearMfaFactorCache, requireAuth } from '../server/middleware.ts';

function fakeReqRes() {
  const req = { headers: { authorization: 'Bearer test-token' } } as never;
  const res = {
    statusCode: 0,
    payload: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.payload = body;
      return this;
    },
  };
  return { req, res };
}

describe('decideMfaGate', () => {
  it('challenges AAL1 session when nextLevel is aal2 (verified factor)', () => {
    expect(decideMfaGate({ currentLevel: 'aal1', nextLevel: 'aal2' })).toBe('challenge');
  });
  it('allows no-factor users (aal1/aal1) unaffected', () => {
    expect(decideMfaGate({ currentLevel: 'aal1', nextLevel: 'aal1' })).toBe('allow');
  });
  it('allows sessions already at aal2', () => {
    expect(decideMfaGate({ currentLevel: 'aal2', nextLevel: 'aal2' })).toBe('allow');
  });
  it('allows when levels are missing', () => {
    expect(decideMfaGate({ currentLevel: null, nextLevel: null })).toBe('allow');
    expect(decideMfaGate({ currentLevel: undefined, nextLevel: undefined })).toBe('allow');
  });
});

describe('pickVerifiedTotpFactor / decodeAalClaim', () => {
  it('picks only verified totp factors', () => {
    expect(pickVerifiedTotpFactor([{ id: '1', factor_type: 'totp', status: 'unverified' }])).toBeNull();
    expect(
      pickVerifiedTotpFactor([
        { id: '1', factor_type: 'phone', status: 'verified' },
        { id: '2', factor_type: 'totp', status: 'verified' },
      ])?.id
    ).toBe('2');
    expect(pickVerifiedTotpFactor(null)).toBeNull();
  });
  it('decodes aal claim, null on garbage', () => {
    const payload = Buffer.from(JSON.stringify({ aal: 'aal2' })).toString('base64url');
    expect(decodeAalClaim(`h.${payload}.s`)).toBe('aal2');
    expect(decodeAalClaim('not-a-jwt')).toBeNull();
    expect(decodeAalClaim(null)).toBeNull();
  });
});

describe('auth routing MFA precedence', () => {
  const base = {
    loading: false,
    hasSession: true,
    hasActiveCompany: true,
    schemaNotInitialized: false,
    profileLoading: false,
    profileError: false,
    profileResolved: true,
  };
  it('mfaRequired routes to challenge even with a company', () => {
    expect(resolveAuthRouteState({ ...base, mfaRequired: true })).toBe('mfa-challenge');
  });
  it('mfaRequired outranks onboarding', () => {
    expect(
      resolveAuthRouteState({ ...base, hasActiveCompany: false, mfaRequired: true })
    ).toBe('mfa-challenge');
  });
  it('no MFA requirement keeps workspace/onboarding routing', () => {
    expect(resolveAuthRouteState({ ...base, mfaRequired: false })).toBe('workspace');
    expect(resolveAuthRouteState({ ...base, hasActiveCompany: false })).toBe('onboarding');
  });
  it('signed-out still wins over MFA flag', () => {
    expect(resolveAuthRouteState({ ...base, hasSession: false, mfaRequired: true })).toBe('signed-out');
  });
});

describe('requireAuth MFA enforcement (server)', () => {
  beforeEach(() => {
    clearMfaFactorCache();
    factorState.mode = 'verified';
    factorState.aal = 'aal1';
  });

  it('rejects AAL1 token when a verified TOTP factor exists', async () => {
    const { req, res } = fakeReqRes();
    const next = vi.fn();
    await requireAuth(req, res as never, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.payload).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('allows AAL2 token with a verified factor', async () => {
    factorState.aal = 'aal2';
    const { req, res } = fakeReqRes();
    const next = vi.fn();
    await requireAuth(req, res as never, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('allows AAL1 token when no factor exists (unaffected)', async () => {
    factorState.mode = 'none';
    const { req, res } = fakeReqRes();
    const next = vi.fn();
    await requireAuth(req, res as never, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('allows AAL1 token when factor is only unverified', async () => {
    factorState.mode = 'unverified';
    const { req, res } = fakeReqRes();
    const next = vi.fn();
    await requireAuth(req, res as never, next);
    expect(next).toHaveBeenCalledOnce();
  });

  it('fails open only when factor status cannot be determined', async () => {
    factorState.mode = 'error';
    const { req, res } = fakeReqRes();
    const next = vi.fn();
    await requireAuth(req, res as never, next);
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('client wiring + STC pack ZIP route readiness', () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

  it('auth context gates profile load on AAL check and verifies via challengeAndVerify', () => {
    const ctx = read('src/lib/authContext.tsx');
    expect(ctx).toContain('getAuthenticatorAssuranceLevel');
    expect(ctx).toContain('decideMfaGate');
    expect(ctx).toContain('challengeAndVerify');
    expect(ctx).toContain('mfaRequired');
    const app = read('src/App.tsx');
    expect(app).toContain("routeState === 'mfa-challenge'");
    expect(app).toContain('MfaChallengePage');
  });

  it('pack.zip route is registered with auth/company/read:all and zip headers', () => {
    const routes = read('server/routes.ts');
    expect(routes).toContain("router.get('/jobs/:id/stc/pack.zip', requireAuth, requireCompany, requirePerm('read:all')");
    expect(routes).toContain('application/zip');
    expect(routes).toContain('STC-Agent-Pack-');
    expect(routes).toContain('buildEvidencePack');
    const tab = read('src/components/job/JobInstallStcTab.tsx');
    expect(tab).toContain('/stc/pack.zip');
  });
});

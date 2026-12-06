// MFA sign-in challenge gate (AAL2 enforcement).
//
// Supabase password (and email-OTP) sign-in produces an AAL1 session even
// when the account has a verified TOTP factor. Supabase reports this via
// getAuthenticatorAssuranceLevel(): currentLevel 'aal1', nextLevel 'aal2'
// means a verified factor exists and the session must be stepped up with
// challengeAndVerify() before the app should show any workspace data.
//
// Users with no verified factor report nextLevel 'aal1' and are completely
// unaffected. A session already at 'aal2' is allowed through.

export type MfaGateDecision = 'allow' | 'challenge';

export interface AalLevels {
  currentLevel: string | null | undefined;
  nextLevel: string | null | undefined;
}

export function decideMfaGate(levels: AalLevels): MfaGateDecision {
  if (levels.currentLevel === 'aal2') return 'allow';
  if (levels.nextLevel === 'aal2') return 'challenge';
  return 'allow';
}

export interface MfaFactorLike {
  id: string;
  factor_type?: string;
  status?: string;
}

/** First verified TOTP factor, or null when the account has none. */
export function pickVerifiedTotpFactor<T extends MfaFactorLike>(factors: T[] | null | undefined): T | null {
  if (!factors) return null;
  return factors.find((f) => f.factor_type === 'totp' && f.status === 'verified') ?? null;
}

/**
 * Read the `aal` claim from a JWT without verifying it. UI routing hint
 * only (e.g. suppressing the optimistic workspace snapshot for a session
 * that still owes a TOTP challenge) — never an authorization decision;
 * the server verifies the token signature and re-checks MFA itself.
 */
export function decodeAalClaim(accessToken: string | null | undefined): string | null {
  if (!accessToken) return null;
  try {
    const payload = accessToken.split('.')[1];
    if (!payload) return null;
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = JSON.parse(atob(padded)) as { aal?: unknown };
    return typeof json.aal === 'string' ? json.aal : null;
  } catch {
    return null;
  }
}

const MFA_REQUIRED_KEY_PREFIX = 'solarops:mfa-required:';

/**
 * Remember (per user, on this device) that the account has a verified
 * TOTP factor, so a later cold load with an AAL1 session does not flash
 * the optimistic workspace snapshot before the challenge screen. This is
 * a rendering hint only; the authoritative check is
 * getAuthenticatorAssuranceLevel() on every session.
 */
export function rememberMfaRequired(userId: string, required: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (required) localStorage.setItem(`${MFA_REQUIRED_KEY_PREFIX}${userId}`, '1');
    else localStorage.removeItem(`${MFA_REQUIRED_KEY_PREFIX}${userId}`);
  } catch {
    // Storage unavailable — the live AAL check still gates the app.
  }
}

export function wasMfaRequired(userId: string | null | undefined): boolean {
  try {
    if (typeof localStorage === 'undefined' || !userId) return false;
    return localStorage.getItem(`${MFA_REQUIRED_KEY_PREFIX}${userId}`) === '1';
  } catch {
    return false;
  }
}

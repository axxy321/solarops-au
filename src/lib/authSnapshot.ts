import type { Session } from '@supabase/supabase-js';
import type { BillingAccess, Company, CompanyUser } from '../shared/types.ts';
import { setAuthContext } from './api.ts';
import { decodeAalClaim, wasMfaRequired } from './mfaGate.ts';

// --- Optimistic auth snapshot (round 4, bug 1) ----------------------------
// Cold loads used to show a full-page "Loading SolarOps AU..." splash for
// 1-3 s while init ran (fetch config + getSession + /me), even for a
// returning user whose session and workspace were already on the device.
// This module lets the app render immediately from what the device already
// knows, then verify in the background:
//
//   - the Supabase session stored in localStorage by supabase-js
//     (`sb-<project-ref>-auth-token`), valid only while unexpired;
//   - a snapshot of the user's memberships + active company, written on
//     every successful profile load.
//
// The snapshot is a rendering shortcut only: every API call still carries
// the real token and is authorised server-side, so a stale snapshot can
// show at most the user's own last-known workspace for a few seconds
// before verification reconciles it (and a revoked session is cleared
// back to the login screen). Nothing here is fake data.

export interface MembershipWithCompany extends CompanyUser {
  company: Company;
  billing?: BillingAccess | null;
}

export interface OptimisticAuth {
  session: Session;
  memberships: MembershipWithCompany[];
  activeCompanyId: string | null;
}

const SNAPSHOT_KEY = 'solarops:auth-snapshot';
const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000; // 24 h; memberships change rarely
const SESSION_SAFETY_MARGIN_S = 60;

interface StoredSnapshot {
  memberships: MembershipWithCompany[];
  activeCompanyId: string | null;
  at: number;
}

/** The valid Supabase session stored on this device, if one exists. */
export function readStoredSession(): Session | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !/^sb-.*-auth-token$/.test(key)) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<Session> | null;
      if (!parsed || typeof parsed.access_token !== 'string' || !parsed.access_token) continue;
      const expiresAt = typeof parsed.expires_at === 'number' ? parsed.expires_at : 0;
      if (expiresAt * 1000 < Date.now() + SESSION_SAFETY_MARGIN_S * 1000) continue;
      return parsed as Session;
    }
    return null;
  } catch {
    return null;
  }
}

function readSnapshot(): StoredSnapshot | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSnapshot | null;
    if (!parsed || !Array.isArray(parsed.memberships) || typeof parsed.at !== 'number') return null;
    if (Date.now() - parsed.at > SNAPSHOT_TTL_MS) {
      localStorage.removeItem(SNAPSHOT_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeAuthSnapshot(memberships: MembershipWithCompany[], activeCompanyId: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const snapshot: StoredSnapshot = { memberships, activeCompanyId, at: Date.now() };
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Storage unavailable: the snapshot is an optimisation, not a
    // requirement — the normal splash path still works.
  }
}

export function clearAuthSnapshot(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(SNAPSHOT_KEY);
  } catch {
    // Ignore — the in-memory state is cleared separately.
  }
}

/**
 * The optimistic auth state for the first render, or null when there is
 * nothing trustworthy on the device (first visit, expired session, or
 * stale snapshot) — in that case the caller keeps the loading splash.
 *
 * Side effect, by design: when an optimistic state is returned, the API
 * auth context (token + company) is set synchronously here, inside the
 * AuthProvider's state initializer. That runs before any page mounts, so
 * the pages' first background fetches already carry the real token even
 * though the provider's verification effect has not run yet. The call is
 * idempotent (same values every time) and only ever sets the token the
 * device already holds.
 */
export function readOptimisticAuth(): OptimisticAuth | null {
  const session = readStoredSession();
  if (!session) return null;
  // MFA: a device that knows this account has a verified TOTP factor must
  // not flash the workspace snapshot for an AAL1 session that still owes
  // a challenge. The live AAL check in authContext decides for real.
  if (decodeAalClaim(session.access_token) !== 'aal2' && wasMfaRequired(session.user?.id)) {
    return null;
  }
  const snapshot = readSnapshot();
  if (!snapshot) return null;
  setAuthContext(session.access_token, snapshot.activeCompanyId);
  return { session, memberships: snapshot.memberships, activeCompanyId: snapshot.activeCompanyId };
}

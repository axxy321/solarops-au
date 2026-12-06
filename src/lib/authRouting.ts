// Round 6 — sign-in landing race.
//
// App used to treat "session exists, company is null" as proof that the
// user had not onboarded. That state also occurs for a short window after
// every fresh sign-in: Supabase emits the session before /me has returned
// the user's memberships. An onboarded user therefore landed on
// /onboarding until the profile request caught up.
//
// Keep those states distinct. While the profile/company resolution is in
// flight and no company is known yet, routing stays in a resolving state;
// only a completed profile load with no company (or an uninitialised
// schema) may route to onboarding.
export type AuthRouteState =
  | 'loading'
  | 'signed-out'
  | 'mfa-challenge'
  | 'resolving-profile'
  | 'profile-error'
  | 'onboarding'
  | 'workspace';

export interface AuthRouteInput {
  loading: boolean;
  hasSession: boolean;
  hasActiveCompany: boolean;
  schemaNotInitialized: boolean;
  profileLoading: boolean;
  profileError: boolean;
  /** True only after /me has completed for the current session user. */
  profileResolved?: boolean;
  /**
   * True when the session is AAL1 but the account has a verified TOTP
   * factor (nextLevel 'aal2'): the TOTP challenge must be completed
   * before any workspace/onboarding route is shown.
   */
  mfaRequired?: boolean;
}

export function resolveAuthRouteState(input: AuthRouteInput): AuthRouteState {
  if (input.loading) return 'loading';
  if (!input.hasSession) return 'signed-out';
  // MFA step-up outranks profile/company routing: no workspace data and
  // no onboarding until the TOTP challenge raises the session to AAL2.
  if (input.mfaRequired) return 'mfa-challenge';
  // Never infer "company-less" from a not-yet-resolved profile, even if a
  // loading flag toggles early during sign-in state transitions.
  if (!input.hasActiveCompany && input.profileError) return 'profile-error';
  if (!input.hasActiveCompany && (input.profileLoading || input.profileResolved === false)) {
    return 'resolving-profile';
  }
  if (input.schemaNotInitialized || !input.hasActiveCompany) return 'onboarding';
  return 'workspace';
}

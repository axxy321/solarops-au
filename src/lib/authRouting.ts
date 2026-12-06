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
}

export function resolveAuthRouteState(input: AuthRouteInput): AuthRouteState {
  if (input.loading) return 'loading';
  if (!input.hasSession) return 'signed-out';
  if (!input.hasActiveCompany && input.profileLoading) return 'resolving-profile';
  if (!input.hasActiveCompany && input.profileError) return 'profile-error';
  if (input.schemaNotInitialized || !input.hasActiveCompany) return 'onboarding';
  return 'workspace';
}

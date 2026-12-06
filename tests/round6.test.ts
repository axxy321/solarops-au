import { describe, expect, it } from 'vitest';
import { resolveAuthRouteState } from '../src/lib/authRouting.ts';

describe('round 6 — sign-in company-resolution routing', () => {
  it('does not route a freshly signed-in user to onboarding while /me is resolving', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: true,
        profileError: false,
      })
    ).toBe('resolving-profile');
  });

  it('routes an onboarded user to the workspace once the company resolves', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: true,
        schemaNotInitialized: false,
        profileLoading: false,
        profileError: false,
      })
    ).toBe('workspace');
  });

  it('keeps a known workspace visible during a background profile refresh', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: true,
        schemaNotInitialized: false,
        profileLoading: true,
        profileError: false,
      })
    ).toBe('workspace');
  });

  it('still routes a genuinely company-less user to onboarding after resolution', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: false,
        profileError: false,
      })
    ).toBe('onboarding');
  });

  it('still routes an uninitialised schema to onboarding after resolution', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: false,
        schemaNotInitialized: true,
        profileLoading: false,
        profileError: false,
      })
    ).toBe('onboarding');
  });

  it('does not treat a failed profile lookup as company-less', () => {
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: true,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: false,
        profileError: true,
      })
    ).toBe('profile-error');
  });

  it('keeps signed-out and initial-loading states distinct', () => {
    expect(
      resolveAuthRouteState({
        loading: true,
        hasSession: false,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: true,
        profileError: false,
      })
    ).toBe('loading');
    expect(
      resolveAuthRouteState({
        loading: false,
        hasSession: false,
        hasActiveCompany: false,
        schemaNotInitialized: false,
        profileLoading: false,
        profileError: false,
      })
    ).toBe('signed-out');
  });
});

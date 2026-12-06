import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { Company, PublicAppConfig, TeamInvite } from '../shared/types.ts';
import { ApiError, apiFetch, fetchPublicConfig, getBrowserSupabase, setAuthContext } from './api.ts';
import {
  clearAuthSnapshot,
  readOptimisticAuth,
  writeAuthSnapshot,
  type MembershipWithCompany,
} from './authSnapshot.ts';

export type { MembershipWithCompany };

export interface InviteWithCompany extends TeamInvite {
  company?: { id: string; name: string; state: string };
}

interface AuthContextValue {
  loading: boolean;
  profileLoading: boolean;
  profileError: string | null;
  config: PublicAppConfig | null;
  supabase: SupabaseClient | null;
  session: Session | null;
  memberships: MembershipWithCompany[];
  pendingInvites: InviteWithCompany[];
  activeMembership: MembershipWithCompany | null;
  activeCompany: Company | null;
  schemaNotInitialized: boolean;
  authError: string | null;
  switchCompany: (companyId: string) => void;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Optimistic first render (round 4, bug 1): when this device already
  // holds a valid session + a fresh membership snapshot, start from them
  // instead of the full-page splash — verification still runs in the
  // background and reconciles (or clears) this state. First visit, an
  // expired session, or a stale snapshot falls back to the splash path.
  const [optimistic] = useState(() => readOptimisticAuth());
  const [loading, setLoading] = useState(!optimistic);
  // Round 6: a session can exist before /me has resolved whether that
  // user belongs to a company. Track that window separately so App does
  // not mistake "company not loaded yet" for "company-less user" and
  // route an onboarded user to /onboarding after sign-in.
  const [profileLoading, setProfileLoading] = useState(() => !optimistic?.memberships.length);
  const profileRequestRef = useRef(0);
  const sessionUserIdRef = useRef<string | null>(optimistic?.session.user.id ?? null);
  const [config, setConfig] = useState<PublicAppConfig | null>(null);
  const [supabase, setSupabase] = useState<SupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(optimistic?.session ?? null);
  const [memberships, setMemberships] = useState<MembershipWithCompany[]>(optimistic?.memberships ?? []);
  const [pendingInvites, setPendingInvites] = useState<InviteWithCompany[]>([]);
  const [activeCompanyId, setActiveCompanyId] = useState<string | null>(optimistic?.activeCompanyId ?? null);
  const [schemaNotInitialized, setSchemaNotInitialized] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const loadMe = useCallback(async (accessToken: string, preferredCompanyId?: string | null) => {
    const requestId = ++profileRequestRef.current;
    setProfileLoading(true);
    setProfileError(null);
    setAuthContext(accessToken, preferredCompanyId ?? null);
    try {
      const data = await apiFetch<{
        memberships: MembershipWithCompany[];
        pendingInvites: InviteWithCompany[];
      }>('/me');
      // A newer auth/profile request superseded this one (for example a
      // sign-out or account switch while /me was in flight). Never let
      // the stale response repopulate memberships or the snapshot.
      if (requestId !== profileRequestRef.current) return;
      setSchemaNotInitialized(false);
      setAuthError(null);
      setProfileError(null);
      setMemberships(data.memberships);
      setPendingInvites(data.pendingInvites);

      const nextCompanyId =
        preferredCompanyId && data.memberships.some((m) => m.company_id === preferredCompanyId)
          ? preferredCompanyId
          : data.memberships[0]?.company_id ?? null;

      setActiveCompanyId(nextCompanyId);
      setAuthContext(accessToken, nextCompanyId);
      writeAuthSnapshot(data.memberships, nextCompanyId);
    } catch (err) {
      if (requestId !== profileRequestRef.current) return;
      if (err instanceof ApiError && err.code === 'SCHEMA_NOT_INITIALIZED') {
        setSchemaNotInitialized(true);
        setProfileError(null);
        setAuthError(err.message);
      } else if (err instanceof ApiError && err.status === 401) {
        // The token is dead (revoked/expired server-side): the optimistic
        // snapshot must not keep showing a workspace for it.
        clearAuthSnapshot();
        setAuthContext(null, null);
        sessionUserIdRef.current = null;
        setSession(null);
        setMemberships([]);
        setPendingInvites([]);
        setActiveCompanyId(null);
        setProfileError(null);
        setAuthError(err.message);
      } else {
        const message = err instanceof Error ? err.message : 'Failed to load user profile.';
        setProfileError(message);
        setAuthError(message);
      }
    } finally {
      if (requestId === profileRequestRef.current) setProfileLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    let unsub: (() => void) | null = null;

    async function init() {
      try {
        const cfg = await fetchPublicConfig();
        if (!mounted) return;
        setConfig(cfg);
        const sb = getBrowserSupabase(cfg);
        setSupabase(sb);

        if (!sb) {
          setProfileLoading(false);
          setLoading(false);
          return;
        }

        const { data } = await sb.auth.getSession();
        if (!mounted) return;
        sessionUserIdRef.current = data.session?.user.id ?? null;
        if (data.session) setProfileLoading(true);
        setSession(data.session);
        if (data.session?.access_token) {
          await loadMe(data.session.access_token);
        } else {
          // No live session: an optimistic snapshot must not linger.
          profileRequestRef.current += 1;
          clearAuthSnapshot();
          setAuthContext(null, null);
          setProfileLoading(false);
          setProfileError(null);
          setMemberships([]);
          setPendingInvites([]);
          setActiveCompanyId(null);
        }

        const { data: listener } = sb.auth.onAuthStateChange(async (_event, nextSession) => {
          if (!mounted) return;
          if (nextSession?.access_token) {
            const nextUserId = nextSession.user.id;
            if (sessionUserIdRef.current && sessionUserIdRef.current !== nextUserId) {
              // Account switch without an intervening sign-out: do not
              // keep showing the previous user's workspace while the new
              // profile resolves.
              profileRequestRef.current += 1;
              clearAuthSnapshot();
              setMemberships([]);
              setPendingInvites([]);
              setActiveCompanyId(null);
              setSchemaNotInitialized(false);
              setProfileError(null);
            }
            sessionUserIdRef.current = nextUserId;
            // Set this before exposing the session to routing. This is
            // the round-6 race fix: App must see "profile resolving",
            // not "signed in with no company", until /me returns.
            setProfileLoading(true);
            setSession(nextSession);
            await loadMe(nextSession.access_token);
          } else {
            profileRequestRef.current += 1;
            sessionUserIdRef.current = null;
            clearAuthSnapshot();
            setAuthContext(null, null);
            setProfileLoading(false);
            setProfileError(null);
            setSession(null);
            setMemberships([]);
            setPendingInvites([]);
            setActiveCompanyId(null);
          }
        });
        unsub = () => listener.subscription.unsubscribe();
      } catch (err) {
        if (mounted) {
          setProfileLoading(false);
          setProfileError(err instanceof Error ? err.message : 'Failed to load user profile.');
          // Never surface a raw parse/network error on the login screen
          // (round 2, bug 11): show a friendly message; the login page
          // offers a retry.
          const message =
            err instanceof Error && err.message && !err.message.includes('Unexpected token')
              ? err.message
              : 'The server could not be reached. Please check your connection and try again.';
          setAuthError(message);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    }

    init();
    return () => {
      mounted = false;
      unsub?.();
    };
  }, [loadMe]);

  const switchCompany = useCallback(
    (companyId: string) => {
      setActiveCompanyId(companyId);
      writeAuthSnapshot(memberships, companyId);
      if (session?.access_token) {
        setAuthContext(session.access_token, companyId);
      }
    },
    [session, memberships]
  );

  const refreshProfile = useCallback(async () => {
    if (session?.access_token) {
      await loadMe(session.access_token, activeCompanyId);
    }
  }, [session, activeCompanyId, loadMe]);

  const signOut = useCallback(async () => {
    // Sign out must feel instant: clear local state first so the app
    // navigates to /login immediately, then end the server session in the
    // background. Waiting for supabase.auth.signOut() before clearing
    // state is what made sign-out take several silent seconds (round 2,
    // bug 4).
    profileRequestRef.current += 1;
    sessionUserIdRef.current = null;
    clearAuthSnapshot();
    setAuthContext(null, null);
    setProfileLoading(false);
    setProfileError(null);
    setSession(null);
    setMemberships([]);
    setPendingInvites([]);
    setActiveCompanyId(null);
    if (supabase) {
      await supabase.auth.signOut().catch(() => {
        // Local session is already cleared; a failed server sign-out is
        // not something the user can act on.
      });
    }
  }, [supabase]);

  const activeMembership =
    memberships.find((m) => m.company_id === activeCompanyId) ?? memberships[0] ?? null;

  return (
    <AuthContext.Provider
      value={{
        loading,
        profileLoading,
        profileError,
        config,
        supabase,
        session,
        memberships,
        pendingInvites,
        activeMembership,
        activeCompany: activeMembership?.company ?? null,
        schemaNotInitialized,
        authError,
        switchCompany,
        refreshProfile,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

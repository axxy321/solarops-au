import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, Mail, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { readLoginCredentials } from '../lib/authForm.ts';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

const ACCESS_DENIED_KEY = 'solarops:admin-access-denied';

/**
 * Separate Platform Admin sign-in at /admin/login.
 *
 * This is deliberately not the installer /login page: no sign-up, no
 * email OTP, no password reset. After password sign-in the account is
 * checked against /me — only an allowlisted platform admin
 * (isPlatformAdmin) is sent to /admin. Any other account is signed
 * straight back out and shown an access-denied message, so a normal
 * workspace login can never linger on the admin side.
 */
export const AdminLoginPage: React.FC = () => {
  const { config, supabase, session, platformAdmin, platformAdminResolved, profileResolved, signOut } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    // The denied notice survives the sign-out route switch the same way
    // AuthPage's "signed out" notice does: sessionStorage flag, read
    // once on mount, cleared below.
    try {
      return sessionStorage.getItem(ACCESS_DENIED_KEY) === '1'
        ? 'Access denied. That account is not a platform admin, so it has been signed out.'
        : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      sessionStorage.removeItem(ACCESS_DENIED_KEY);
    } catch {
      // Storage unavailable — nothing to clear.
    }
  }, []);

  // Already signed in as a platform admin (including right after the
  // MFA challenge, which replaces this page until it passes): go
  // straight to the admin dashboard.
  useEffect(() => {
    if (session && profileResolved && platformAdminResolved && platformAdmin) {
      navigate('/admin', { replace: true });
    }
  }, [session, profileResolved, platformAdminResolved, platformAdmin, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setBusy(true);

    // Read the form's real values first: autofill can leave React state
    // behind (same fix as the installer login, round 3 bug 7).
    const { email: normalizedEmail, password: formPassword } = readLoginCredentials(
      e.currentTarget instanceof HTMLFormElement ? new FormData(e.currentTarget) : null,
      { email, password },
    );

    try {
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password: formPassword,
      });
      if (signInError) throw signInError;
      const accessToken = data.session?.access_token;
      if (!accessToken) {
        throw new Error('Sign-in did not return a session. Please try again.');
      }

      // Verify platform-admin access before letting this session stay:
      // /me reports isPlatformAdmin only for allowlisted accounts.
      const res = await fetch('/api/me', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const json = (await res.json().catch(() => ({}))) as {
        isPlatformAdmin?: boolean;
        code?: string;
        error?: string;
      };

      if (res.status === 403 && json.code === 'MFA_REQUIRED') {
        // AAL1 session with a verified factor: the auth gate swaps this
        // page for the MFA challenge; after it passes, the effect above
        // redirects an admin to /admin. Do not sign out.
        setError('Multi-factor verification is required to finish signing in.');
        return;
      }
      if (!res.ok || json.isPlatformAdmin !== true) {
        try {
          sessionStorage.setItem(ACCESS_DENIED_KEY, '1');
        } catch {
          // The in-page error below still shows if this mount survives.
        }
        await signOut();
        setError(
          res.ok
            ? 'Access denied. That account is not a platform admin, so it has been signed out.'
            : 'Could not verify platform admin access, so that account has been signed out. Please try again.',
        );
        return;
      }

      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const checkingSession = Boolean(session && (!profileResolved || !platformAdminResolved));
  const signedInNotAdmin = Boolean(session && profileResolved && platformAdminResolved && !platformAdmin && !busy);

  return (
    <div className="min-h-screen bg-[#0B1F3A] flex flex-col">
      <SkipLink />
      <header className="mx-auto w-full max-w-lg px-6 pt-8">
        <Link to="/" className="inline-flex group" aria-label="SolarOps AU home">
          <Logo tone="light" markClassName="h-10 w-10" textClassName="text-xl group-hover:text-amber-300 transition-colors" />
        </Link>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-lg px-6 py-10 my-auto">
        <div className="rounded-xl border border-white/10 bg-white p-7 sm:p-9">
          <div className="flex items-start justify-between border-b border-slate-200 pb-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-widest text-amber-700">
                Restricted access
              </p>
              <h1 className="mt-1 text-xl font-bold tracking-tight text-[#0B1F3A]">
                Platform Admin sign-in
              </h1>
              <p className="mt-1 text-xs text-slate-500">
                For the SolarOps AU platform operator only. Installer accounts sign in at the
                normal login page.
              </p>
            </div>
            <ShieldCheck className="h-6 w-6 text-amber-600 shrink-0" />
          </div>

          {config && !config.supabaseConfigured ? (
            <p className="mt-5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Database setup is required before admin sign-in is available.
            </p>
          ) : checkingSession ? (
            <p className="mt-5 text-sm text-slate-600" role="status" aria-live="polite">
              Checking admin access…
            </p>
          ) : signedInNotAdmin ? (
            <div className="mt-5">
              <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-800">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <p>
                  Access denied. You are signed in as{' '}
                  <span className="font-semibold">{session?.user.email}</span>, which is not a
                  platform admin account.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                className="mt-4 w-full rounded-md bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] transition-colors"
              >
                Sign out and use the admin account
              </button>
              <Link
                to="/dashboard"
                className="mt-3 block text-center text-xs font-semibold text-slate-500 hover:text-[#0B1F3A]"
              >
                Back to my workspace
              </Link>
            </div>
          ) : (
            <>
              {error && (
                <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  {error}
                </div>
              )}
              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="admin-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Admin Email
                  </label>
                  <div className="relative">
                    <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-email"
                      name="email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Admin email address"
                      className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-[#0B1F3A] focus:outline-none transition-colors"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="admin-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <KeyRound className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="admin-password"
                      name="password"
                      type="password"
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Admin password"
                      className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-[#0B1F3A] focus:outline-none transition-colors"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy || !supabase}
                  className="w-full rounded-md bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] active:scale-[0.99] disabled:opacity-50 transition-all duration-150"
                >
                  {busy ? 'Verifying admin access…' : 'Sign in to Platform Admin'}
                </button>
              </form>
            </>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between text-xs font-semibold">
          <Link to="/" className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white transition-colors">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to overview
          </Link>
          <Link to="/login" className="text-slate-300 hover:text-white transition-colors">
            Installer sign-in
          </Link>
        </div>
      </main>
    </div>
  );
};

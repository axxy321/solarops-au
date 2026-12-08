import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

/**
 * Shown after password/email-code sign-in when the account has a verified
 * TOTP factor but the session is still AAL1. No workspace data is loaded
 * until the 6-digit authenticator code raises the session to AAL2.
 */
export const MfaChallengePage: React.FC = () => {
  const { session, verifyMfaChallenge, signOut } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length !== 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await verifyMfaChallenge(code);
      // On success the auth context clears the gate and routing moves to
      // the workspace/onboarding automatically.
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'That code could not be verified. Check your authenticator app and try again.'
      );
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <SkipLink />
      <main id="main-content" tabIndex={-1} className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-7 sm:p-9">
        <div className="flex items-center gap-3 text-[#0B1F3A]">
          <ShieldCheck className="h-6 w-6 text-amber-600" />
          <h1 className="text-xl font-bold tracking-tight">Two-factor verification</h1>
        </div>
        <p className="mt-3 text-sm text-slate-600 leading-relaxed">
          {session?.user?.email ? (
            <>
              Signed in as <span className="font-semibold text-slate-800">{session.user.email}</span>.{' '}
            </>
          ) : null}
          This account has an authenticator app enrolled, so one more step is required before the
          workspace opens. Enter the current 6-digit code from your authenticator app.
        </p>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800" role="alert">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="mfa-challenge-code" className="block text-xs font-semibold text-slate-700 mb-1.5">
              6-digit authenticator code
            </label>
            <input
              id="mfa-challenge-code"
              type="text"
              inputMode="numeric"
              pattern="\d{6}"
              maxLength={6}
              required
              autoComplete="one-time-code"
              autoFocus
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit code"
              className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-[#0B1F3A] focus:border-[#0B1F3A] focus:outline-none transition-colors"
            />
          </div>
          <button
            type="submit"
            disabled={busy || code.length !== 6}
            className="w-full rounded-md bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50 transition-all duration-150"
          >
            {busy ? 'Verifying…' : 'Verify and continue'}
          </button>
        </form>

        <p className="mt-5 text-xs text-slate-500 leading-relaxed">
          Lost access to your authenticator app? There is no self-service bypass — contact your
          workspace owner or SolarOps support to have the factor reset after identity checks.
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="mt-4 w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800"
        >
          Sign out and use a different account
        </button>
      </div>
      </main>
    </>
  );
};

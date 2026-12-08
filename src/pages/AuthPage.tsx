import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Database, KeyRound, Mail, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import { readLoginCredentials } from '../lib/authForm.ts';
import {
  INSTALLER_REFERRAL_STORAGE_KEY,
  parseInstallerReferralCode,
} from '../shared/installerReferral.ts';
import {
  parsePlanIntent,
  planIntentSummary,
  readStoredPlanIntent,
  storePlanIntent,
  type PlanIntentId,
} from '../shared/planIntent.ts';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';

type AuthMode = 'login' | 'signup' | 'otp' | 'reset';

const AUTH_BACKDROP = '/src/assets/images/hero_australian_solar_home_1796453033091.jpg';
const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

function parseModeParam(value: string | null): AuthMode {
  if (value === 'signup' || value === 'otp' || value === 'reset') return value;
  return 'login';
}

export const AuthPage: React.FC = () => {
  const { config, supabase, authError } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [mode, setMode] = useState<AuthMode>(() => parseModeParam(searchParams.get('mode')));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [otpStep, setOtpStep] = useState<'request' | 'verify'>('request');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Installer referral code (?ref=SO-XXXXXX) from a fellow installer's
  // referral link. Validated (SO-XXXXXX only — customer SOLAR- codes are
  // a different program and are ignored here), shown on signup, and
  // recorded with the new account (Supabase user metadata) plus a
  // localStorage copy as a fallback. No free job is promised to the
  // person signing up — the reward goes to the referrer, manually.
  const [referralCode, setReferralCode] = useState<string | null>(null);
  // Selected plan (?plan=SOLO|TEAM|BUSINESS|PAY_PER_JOB) from a pricing
  // card. Validated against the allowlist — anything else is dropped,
  // never trusted. Stored in localStorage (and recorded with the new
  // account at signup) so the choice survives to Settings > Billing.
  // It selects nothing and pays for nothing: new workspaces always start
  // on the 14-day free trial and the plan is subscribed in Billing.
  const [planIntent, setPlanIntent] = useState<PlanIntentId | null>(null);

  useEffect(() => {
    const fromUrl = parsePlanIntent(searchParams.get('plan'));
    if (fromUrl) {
      setPlanIntent(fromUrl);
      storePlanIntent(fromUrl);
      return;
    }
    const stored = readStoredPlanIntent();
    if (stored) setPlanIntent(stored);
    // Once on mount: the link's ?plan= is the capture point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const fromUrl = parseInstallerReferralCode(searchParams.get('ref'));
    if (fromUrl) {
      setReferralCode(fromUrl);
      try {
        localStorage.setItem(INSTALLER_REFERRAL_STORAGE_KEY, fromUrl);
      } catch {
        // Storage unavailable — the code still travels with the signup
        // request below via state.
      }
      return;
    }
    try {
      const stored = parseInstallerReferralCode(
        localStorage.getItem(INSTALLER_REFERRAL_STORAGE_KEY)
      );
      if (stored) setReferralCode(stored);
    } catch {
      // Storage unavailable — signup proceeds without a referral code.
    }
    // Once on mount: the link's ?ref= is the capture point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // "Signed out" confirmation (round 3, bug 6): Layout signals sign-out
  // via ?signedOut=1 and a sessionStorage flag (the URL param alone is
  // not enough — /login is not a signed-in route, so the param is lost in
  // the route switch). Show once, then clear both signals.
  const [signedOut, setSignedOut] = useState(() => {
    if (searchParams.get('signedOut') === '1') return true;
    try {
      return sessionStorage.getItem('solarops:signed-out') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      sessionStorage.removeItem('solarops:signed-out');
    } catch {
      // Storage unavailable — nothing to clear.
    }
    if (searchParams.get('signedOut') === '1') {
      const next = new URLSearchParams(searchParams);
      next.delete('signedOut');
      setSearchParams(next, { replace: true });
    }
    // Once on mount: the signals are one-shot, not live state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const requested = searchParams.get('mode');
    if (requested) {
      setMode(parseModeParam(requested));
    }
  }, [searchParams]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setSignedOut(false);
    setError(null);
    setMessage(null);
    setOtpCode('');
    setNewPassword('');
    setOtpStep('request');
    setResetStep('request');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError(null);
    setMessage(null);
    setSignedOut(false);
    setBusy(true);

    // Read the form's real values first: autofill can leave React state
    // behind (round 3, bug 7). Falls back to state when the form has
    // nothing (e.g. a programmatic submit).
    const { email: normalizedEmail, password: formPassword } = readLoginCredentials(
      e.currentTarget instanceof HTMLFormElement ? new FormData(e.currentTarget) : null,
      { email, password },
    );

    try {
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: formPassword,
        });
        if (err) throw err;
      } else if (mode === 'signup') {
        if (formPassword.length < 8) {
          throw new Error('Password must be at least 8 characters.');
        }
        const regRes = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: normalizedEmail,
            password: formPassword,
            ...(referralCode ? { referralCode } : {}),
            ...(planIntent ? { planIntent } : {}),
          }),
        });
        const regJson = (await regRes.json().catch(() => ({}))) as { error?: string };
        if (!regRes.ok) {
          throw new Error(regJson.error || 'Could not create account.');
        }
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: formPassword,
        });
        if (signInErr) throw signInErr;
      } else if (mode === 'otp') {
        if (otpStep === 'request') {
          const res = await fetch('/api/auth/otp/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: normalizedEmail }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
            expiresMinutes?: number;
          };
          if (!res.ok) {
            throw new Error(json.error || 'Could not send verification code.');
          }
          setOtpStep('verify');
          setOtpCode('');
          setMessage(
            `We emailed a 6-digit sign-in code to ${normalizedEmail}. It expires in ${json.expiresMinutes ?? 10} minutes.`
          );
        } else {
          const res = await fetch('/api/auth/otp/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: normalizedEmail, code: otpCode.trim() }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
            tokenHash?: string;
          };
          if (!res.ok || !json.tokenHash) {
            throw new Error(json.error || 'Invalid verification code.');
          }
          const { error: verifyErr } = await supabase.auth.verifyOtp({
            token_hash: json.tokenHash,
            type: 'magiclink',
          });
          if (verifyErr) throw verifyErr;
        }
      } else if (mode === 'reset') {
        if (resetStep === 'request') {
          const res = await fetch('/api/auth/password-reset/request', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: normalizedEmail }),
          });
          const json = (await res.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
          };
          if (!res.ok) {
            throw new Error(json.error || 'Could not send password reset code.');
          }
          setResetStep('confirm');
          setOtpCode('');
          setNewPassword('');
          setMessage(
            json.message ||
              'If an account exists for that email, a 6-digit password reset code has been sent.'
          );
        } else {
          if (newPassword.length < 8) {
            throw new Error('New password must be at least 8 characters.');
          }
          const res = await fetch('/api/auth/password-reset/confirm', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: normalizedEmail,
              code: otpCode.trim(),
              newPassword,
            }),
          });
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          if (!res.ok) {
            throw new Error(json.error || 'Could not reset password.');
          }
          setPassword('');
          setOtpCode('');
          setNewPassword('');
          setResetStep('request');
          setMode('login');
          setMessage('Password updated. Sign in with your new password.');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResendCode = async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    const normalizedEmail = email.trim().toLowerCase();
    try {
      const endpoint = mode === 'otp' ? '/api/auth/otp/request' : '/api/auth/password-reset/request';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Could not resend code.');
      }
      setMessage(`A fresh 6-digit code has been sent to ${normalizedEmail}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resend code.');
    } finally {
      setBusy(false);
    }
  };

  const formViewKey = `${mode}-${mode === 'otp' ? otpStep : mode === 'reset' ? resetStep : 'base'}`;

  // Email-dependent flows (password reset + email OTP) cannot work while
  // email delivery is unconfigured — the server 503s and the request
  // silently goes nowhere. Disable those buttons up front with the reason
  // visible, instead of letting the user tap a dead button (round 2,
  // bug 9). When config has not loaded yet, leave the buttons enabled and
  // let the server answer.
  const emailUnavailable = Boolean(config && !config.emailConfigured && (mode === 'reset' || mode === 'otp'));

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-slate-50">
      <SkipLink />
      {/* Left Architectural Column with Measured Scrim */}
      <div className="relative lg:col-span-5 bg-[#0B1F3A] text-white p-8 lg:p-12 flex flex-col justify-between overflow-hidden">
        <img
          src={AUTH_BACKDROP}
          alt=""
          aria-hidden="true"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-20 mix-blend-luminosity pointer-events-none select-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-[#071426]/90 via-[#0B1F3A]/85 to-[#071426]/95 pointer-events-none"
        />

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: EASE_OUT_EXPO }}
          className="relative z-10"
        >
          <Link to="/" className="inline-flex group" aria-label="SolarOps AU home">
            <Logo tone="light" markClassName="h-10 w-10" textClassName="text-xl group-hover:text-amber-300 transition-colors" />
          </Link>

          <h1 className="mt-12 text-3xl lg:text-4xl font-bold tracking-tight leading-[1.12] text-white">
            One job record from lead to handover, with Australian compliance built in.
          </h1>
          <p className="mt-4 text-sm text-slate-300 leading-relaxed max-w-md">
            Built for Australian residential solar and battery installers. Manage quoting, DNSP
            approvals, on-site install evidence, CER STC packs, state schemes, handovers, and
            invoicing in one workspace.
          </p>

          <dl className="mt-10 space-y-5 border-t border-white/15 pt-8 text-sm">
            <div>
              <dt className="font-semibold text-amber-400">Compliance Checks at Every Stage</dt>
              <dd className="mt-1 text-slate-300 leading-relaxed">
                Verify site surveys, DNSP approvals, installer accreditations, serial numbers, and
                handover documents before each job moves forward.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-amber-400">Australian CER &amp; DNSP Calculations</dt>
              <dd className="mt-1 text-slate-300 leading-relaxed">
                Calculate solar and battery STCs by zone and deeming period alongside DNSP export
                limits and state scheme eligibility.
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-amber-400">On-Site Field App</dt>
              <dd className="mt-1 text-slate-300 leading-relaxed">
                Capture GPS-stamped site photos, equipment serials, commissioning checks, and
                sign-offs on site—even without mobile reception.
              </dd>
            </div>
          </dl>
        </motion.div>

        <p className="relative z-10 mt-10 text-xs text-slate-400">
          SolarOps AU · Australian Solar &amp; Battery Operations
        </p>
      </div>

      {/* Right Auth Column — the page's main content (sign-in / signup form). */}
      <main id="main-content" tabIndex={-1} className="lg:col-span-7 flex flex-col justify-between p-6 sm:p-12">
        <div className="w-full max-w-lg mx-auto">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#0B1F3A] transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to overview
          </Link>
        </div>

        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, delay: 0.05, ease: EASE_OUT_EXPO }}
          className="w-full max-w-lg mx-auto my-auto py-8"
        >
          {config && !config.supabaseConfigured ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8">
              <div className="flex items-center gap-3 text-[#0B1F3A]">
                <Database className="h-6 w-6 text-amber-600" />
                <h2 className="text-xl font-bold">Database Setup Required</h2>
              </div>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                This workspace has not been connected to a database yet. Ask your administrator to
                complete workspace configuration before signing in.
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-7 sm:p-9">
              <div className="flex items-center justify-between border-b border-slate-200 pb-5">
                <div>
                  <h2 className="text-xl font-bold tracking-tight text-[#0B1F3A]">
                    {mode === 'login'
                      ? 'Sign in to your account'
                      : mode === 'signup'
                      ? 'Create an account'
                      : mode === 'otp'
                      ? 'Sign in with email code'
                      : 'Reset your password'}
                  </h2>
                  <p className="mt-1 text-xs text-slate-500">
                    {mode === 'reset'
                      ? resetStep === 'request'
                        ? 'Step 1 of 2 · Request a 6-digit verification code by email.'
                        : 'Step 2 of 2 · Enter the code and choose a new password.'
                      : mode === 'otp'
                      ? otpStep === 'request'
                        ? 'Step 1 of 2 · We will email a one-time 6-digit code.'
                        : 'Step 2 of 2 · Enter the 6-digit code from your inbox.'
                      : 'Manage your solar and battery jobs, compliance packs, and handovers.'}
                  </p>
                </div>
                <ShieldCheck className="h-6 w-6 text-amber-600 shrink-0" />
              </div>

              {/* Mode Switcher with Sliding Active Indicator */}
              {mode === 'reset' ? (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0B1F3A]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Sign In
                </button>
              ) : (
                <div className="mt-5 grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-1">
                  {(
                    [
                      { key: 'login', label: 'Sign In' },
                      { key: 'signup', label: 'Create Account' },
                      { key: 'otp', label: 'Email OTP' },
                    ] as const
                  ).map((item) => {
                    const active = mode === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() => switchMode(item.key)}
                        className={`relative rounded-md py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                          active ? 'text-[#0B1F3A]' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {active && (
                          <motion.span
                            layoutId="auth-mode-tab"
                            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                            className="absolute inset-0 rounded-md bg-white shadow-sm"
                          />
                        )}
                        <span className="relative z-10">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {mode === 'signup' && planIntent && (
                <div
                  role="status"
                  className="mt-4 rounded-lg border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-900"
                >
                  You selected the {planIntentSummary(planIntent)} plan — it will be waiting for you
                  in Settings → Billing. You still start on the 14-day free trial, and you can pick
                  any plan there after setup.
                </div>
              )}

              {mode === 'signup' && referralCode && (
                <div
                  role="status"
                  className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
                >
                  Referred by code <span className="font-mono font-semibold">{referralCode}</span> —
                  this code will be saved with your new account so the installer who referred you can
                  be credited. No free job is included for this signup.
                </div>
              )}

              <AnimatePresence mode="wait">
                {(error || authError) && (
                  <motion.div
                    key="auth-error"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    role="alert"
                    className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800"
                  >
                    {error || authError}
                    {!error && authError && !config && (
                      <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="ml-2 font-semibold text-red-900 underline underline-offset-2"
                      >
                        Try again
                      </button>
                    )}
                  </motion.div>
                )}

                {message && (
                  <motion.div
                    key="auth-msg"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    role="status"
                    className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
                  >
                    {message}
                  </motion.div>
                )}

                {signedOut && (
                  <motion.div
                    key="auth-signed-out"
                    initial={{ opacity: 0, y: -4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    role="status"
                    className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900"
                  >
                    You have signed out.
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence mode="wait">
                <motion.form
                  key={formViewKey}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.16, ease: EASE_OUT_EXPO }}
                  onSubmit={handleSubmit}
                  className="mt-6 space-y-4"
                >
                  <div>
                    <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      Work Email
                    </label>
                    <div className="relative">
                      <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-email"
                        name="email"
                        type="email"
                        required
                        autoComplete="email"
                        disabled={(mode === 'otp' && otpStep === 'verify') || (mode === 'reset' && resetStep === 'confirm')}
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Work email address"
                        className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-[#0B1F3A] focus:outline-none disabled:bg-slate-50 disabled:text-slate-500 transition-colors"
                      />
                    </div>
                  </div>

                  {(mode === 'login' || mode === 'signup') && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
                          Password
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => switchMode('reset')}
                            className="text-xs font-semibold text-amber-700 hover:text-amber-800"
                          >
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <KeyRound className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          id="auth-password"
                          name="password"
                          type="password"
                          required
                          minLength={8}
                          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-[#0B1F3A] focus:outline-none transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  {((mode === 'otp' && otpStep === 'verify') || (mode === 'reset' && resetStep === 'confirm')) && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label htmlFor="auth-otp-code" className="block text-xs font-semibold text-slate-700">
                          6-Digit Verification Code
                        </label>
                        <button
                          type="button"
                          disabled={busy || emailUnavailable}
                          onClick={handleResendCode}
                          className="text-xs font-semibold text-amber-700 hover:text-amber-800 disabled:opacity-50"
                        >
                          Resend code
                        </button>
                      </div>
                      <input
                        id="auth-otp-code"
                        type="text"
                        inputMode="numeric"
                        pattern="\d{6}"
                        maxLength={6}
                        required
                        autoComplete="one-time-code"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="Enter 6-digit code"
                        className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-[#0B1F3A] focus:border-[#0B1F3A] focus:outline-none transition-colors"
                      />
                    </div>
                  )}

                  {mode === 'reset' && resetStep === 'confirm' && (
                    <div>
                      <label htmlFor="auth-new-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                        New Password
                      </label>
                      <div className="relative">
                        <KeyRound className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          id="auth-new-password"
                          type="password"
                          required
                          minLength={8}
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Minimum 8 characters"
                          className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-[#0B1F3A] focus:outline-none transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  {emailUnavailable && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      {mode === 'reset'
                        ? 'Password reset emails are not available until email delivery is configured. Ask your workspace admin to connect SMTP email in Settings.'
                        : 'Email sign-in codes are not available until email delivery is configured. Ask your workspace admin to connect SMTP email in Settings.'}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={busy || emailUnavailable}
                    className="w-full rounded-md bg-[#0B1F3A] py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] active:scale-[0.99] disabled:opacity-50 transition-all duration-150"
                  >
                    {busy
                      ? 'Please wait...'
                      : mode === 'login'
                      ? 'Sign In'
                      : mode === 'signup'
                      ? 'Create Account & Set Up Company'
                      : mode === 'otp'
                      ? otpStep === 'request'
                        ? 'Send 6-Digit Sign-In Code'
                        : 'Verify Code & Sign In'
                      : resetStep === 'request'
                      ? 'Send Password Reset Code'
                      : 'Update Password'}
                  </button>

                  {((mode === 'otp' && otpStep === 'verify') || (mode === 'reset' && resetStep === 'confirm')) && (
                    <button
                      type="button"
                      onClick={() => {
                        setOtpCode('');
                        setError(null);
                        setMessage(null);
                        if (mode === 'otp') setOtpStep('request');
                        if (mode === 'reset') setResetStep('request');
                      }}
                      className="w-full text-center text-xs font-semibold text-slate-500 hover:text-slate-800"
                    >
                      Use a different email address
                    </button>
                  )}
                </motion.form>
              </AnimatePresence>
            </div>
          )}
        </motion.div>

        <div className="w-full max-w-lg mx-auto text-right">
          <Link
            to="/admin/login"
            className="text-[11px] font-medium text-slate-400 hover:text-[#0B1F3A] transition-colors"
          >
            Platform admin sign-in
          </Link>
        </div>
      </main>
    </div>
  );
};

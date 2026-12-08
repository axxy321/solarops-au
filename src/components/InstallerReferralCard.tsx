import React, { useEffect, useState } from 'react';
import { Check, Copy, Link2, Users } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import {
  buildInstallerReferralMe,
  type InstallerReferralMeResponse,
} from '../shared/installerReferral.ts';

const secondaryBtn =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap transition-colors';

/**
 * "Refer a fellow installer" card (workspace referral — not the
 * end-customer SOLAR- referral codes on this page).
 *
 * Loads GET /api/referral/me (read-only, derived from the company id).
 * If that request fails, falls back to deriving the same code/link
 * client-side from the signed-in company id — the derivation is
 * deterministic, so the fallback shows the identical code, never a
 * guessed one. Shows no referral counts or earnings: none are tracked.
 */
export const InstallerReferralCard: React.FC = () => {
  const { activeCompany } = useAuth();
  const [data, setData] = useState<InstallerReferralMeResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiFetch<InstallerReferralMeResponse>('/referral/me')
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch(() => {
        if (cancelled) return;
        // Fallback: same deterministic derivation, client-side.
        const fallback = activeCompany?.id
          ? buildInstallerReferralMe({ companyId: activeCompany.id, companyName: activeCompany.name })
          : null;
        if (fallback) {
          setData(fallback);
          setLoadError(null);
        } else {
          setLoadError('Could not load your referral link right now. Please try again later.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeCompany?.id, activeCompany?.name]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
    } catch {
      setLoadError('Copy failed — select the text and copy it manually.');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
        <Users className="h-4 w-4 text-amber-600" />
        Refer a fellow installer
      </h2>
      <p className="mt-1 text-xs text-slate-500">
        Your workspace referral link is for other Australian solar and battery installers — not your
        customers (customer referral codes are shown per customer below).
      </p>

      {loadError && !data && <p className="mt-4 text-sm text-red-700">{loadError}</p>}

      {data ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-xs font-semibold text-slate-500">Your code</span>
            <code className="break-all rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-[#0B1F3A]">
              {data.code}
            </code>
            <button type="button" className={secondaryBtn} onClick={() => void copyText('code', data.code)}>
              {copiedKey === 'code' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedKey === 'code' ? 'Copied' : 'Copy code'}
            </button>
          </div>

          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              readOnly
              aria-label="Your installer referral link"
              className="w-full min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0B1F3A] focus:outline-none"
              value={data.signupLink}
              onFocus={(e) => e.target.select()}
            />
            <button
              type="button"
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] whitespace-nowrap transition-colors"
              onClick={() => void copyText('link', data.signupLink)}
            >
              {copiedKey === 'link' ? <Check className="h-4 w-4" /> : <Link2 className="h-4 w-4" />}
              {copiedKey === 'link' ? 'Copied' : 'Copy referral link'}
            </button>
          </div>

          <p className="mt-4 text-sm font-semibold text-slate-900">{data.rewardText}</p>
          <p className="mt-1 text-xs leading-relaxed text-slate-600">{data.manualCreditNote}</p>

          <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-slate-700">
            {data.howItWorks.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>

          <p className="mt-4 text-xs text-slate-500">
            No referral counts or earnings are shown here — a referral only counts once the referred
            workspace has made its first Paddle payment, and the credit is honoured manually (see
            above). The referred workspace does not get a free job from this program.
          </p>
        </>
      ) : (
        !loadError && <p className="mt-4 text-sm text-slate-600">Loading your referral link…</p>
      )}

    </section>
  );
};

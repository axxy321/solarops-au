import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { apiFetch } from '../lib/api.ts';
import type { BillingAccess } from '../shared/types.ts';

const PLANS = [
  { id: 'PAY_PER_JOB', name: 'Pay Per Job', price: '$19 AUD', cadence: 'per job', detail: 'Unlimited seats · billed per active job' },
  { id: 'SOLO', name: 'Solo', price: '$129 AUD', cadence: 'per month', detail: 'Up to 2 seats · 25 jobs/month' },
  { id: 'TEAM', name: 'Team', price: '$299 AUD', cadence: 'per month', detail: 'Up to 8 seats · 100 jobs/month' },
  { id: 'BUSINESS', name: 'Business', price: '$599 AUD', cadence: 'per month', detail: 'Up to 20 seats · unlimited jobs' },
] as const;

export const BillingBlockerModal: React.FC<{
  billing: BillingAccess;
  canManageBilling: boolean;
}> = ({ billing, canManageBilling }) => {
  const [open, setOpen] = useState(!billing.allowed);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!billing.allowed) setOpen(true);
  }, [billing.allowed, billing.code]);

  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener('solarops:billing-required', reopen);
    return () => window.removeEventListener('solarops:billing-required', reopen);
  }, []);

  if (billing.allowed || !open) return null;

  const checkout = async (planId: string) => {
    setBusyPlan(planId);
    setError(null);
    try {
      const res = await apiFetch<{ checkoutUrl?: string; transactionId?: string }>(
        '/billing/paddle/checkout',
        { method: 'POST', body: JSON.stringify({ planId }) }
      );
      if (res.checkoutUrl) {
        window.location.assign(res.checkoutUrl);
      } else {
        setError('Paddle checkout did not return a checkout link. Try Settings > Billing.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paddle checkout unavailable.');
    } finally {
      setBusyPlan(null);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-slate-950/60 px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="billing-blocker-title"
    >
      <div className="max-h-[calc(100dvh-2rem)] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-6 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-wide text-amber-700">Plan required</p>
        <h2 id="billing-blocker-title" className="mt-1 text-xl font-bold text-[#0B1F3A]">
          Buy a plan to keep making changes
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          {billing.reason} This workspace is read-only until a plan is bought: you can still view
          and export your existing data, but creating or editing jobs, customers and other records
          is blocked.
        </p>
        {error && (
          <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            {error}
          </p>
        )}
        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {PLANS.map((plan) => (
            <div key={plan.id} className="rounded-lg border border-slate-200 p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-bold text-[#0B1F3A]">{plan.name}</h3>
                <p className="text-sm font-bold text-[#0B1F3A]">
                  {plan.price} <span className="font-normal text-slate-500">{plan.cadence}</span>
                </p>
              </div>
              <p className="mt-1 text-xs text-slate-500">{plan.detail}</p>
              <button
                type="button"
                disabled={!canManageBilling || busyPlan !== null}
                onClick={() => void checkout(plan.id)}
                className="mt-3 w-full rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busyPlan === plan.id ? 'Opening Paddle checkout…' : `Buy ${plan.name} via Paddle`}
              </button>
            </div>
          ))}
        </div>
        {!canManageBilling && (
          <p className="mt-3 text-sm text-slate-600">
            Ask your workspace owner to buy a plan — only owners can manage billing.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <a
            href="/settings?tab=security"
            className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Settings &amp; data export
          </a>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Continue read-only
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};

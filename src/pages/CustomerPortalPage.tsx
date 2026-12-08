import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Check, Circle, LoaderCircle } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { formatDateAU } from '../lib/formatDate.ts';
import { formatStatusLabel } from '../components/UI.tsx';
import { SkipLink, useSkipLinkProvided } from '../components/SkipLink.tsx';

interface PortalTimelineStep {
  label: string;
  status: string;
  date: string | null;
}

interface PortalPayload {
  companyName: string;
  customerFirstName: string;
  jobNumber: string;
  stage: string;
  timeline: PortalTimelineStep[];
}

function stepState(status: string): 'done' | 'current' | 'upcoming' {
  const s = status.toUpperCase();
  if (['DONE', 'COMPLETED', 'COMPLETE', 'APPROVED', 'PAID', 'ACCEPTED'].includes(s)) return 'done';
  if (['CURRENT', 'IN_PROGRESS', 'ACTIVE', 'IN PROGRESS'].includes(s)) return 'current';
  return 'upcoming';
}

export const CustomerPortalPage: React.FC = () => {
  const { token } = useParams();
  const [data, setData] = useState<PortalPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    apiFetch<PortalPayload>(`/public/portal/${encodeURIComponent(token || '')}`)
      .then((res) => {
        if (!cancelled) setData({ ...res, timeline: res.timeline ?? [] });
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'This portal link is not available.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // Round 19: this page renders standalone on the signed-out route AND
  // inside AppLayout when signed in. Inside the layout the shell already
  // provides the skip link and the main-content target, so render a
  // plain div there (and the page-level SkipLink suppresses itself)
  // instead of duplicating the link and the target.
  const inAppLayout = useSkipLinkProvided();
  const Main = inAppLayout ? 'div' : 'main';

  return (
    <>
      <SkipLink />
      <Main id={inAppLayout ? undefined : 'main-content'} tabIndex={inAppLayout ? undefined : -1} className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">SolarOps AU customer portal</p>

        {error && (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800" role="alert">
            {error}
          </div>
        )}
        {!data && !error && <p role="status" className="mt-5 text-sm text-slate-600">Loading your job status…</p>}

        {data && (
          <>
            <h1 className="mt-2 text-2xl font-bold text-[#0B1F3A]">
              Hi {data.customerFirstName}, here&apos;s your job status
            </h1>
            <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-3">
              <div className="min-w-0">
                <dt className="font-semibold text-slate-500">Company</dt>
                <dd className="break-words">{data.companyName}</dd>
              </div>
              <div className="min-w-0">
                <dt className="font-semibold text-slate-500">Job</dt>
                <dd className="font-mono tabular-nums">{data.jobNumber}</dd>
              </div>
              <div className="min-w-0">
                <dt className="font-semibold text-slate-500">Current stage</dt>
                <dd className="font-semibold text-[#0B1F3A]">{formatStatusLabel(data.stage)}</dd>
              </div>
            </dl>

            <section className="mt-8">
              <h2 className="text-sm font-bold text-[#0B1F3A]">Progress</h2>
              {data.timeline.length === 0 ? (
                <p className="mt-3 text-sm text-slate-600">No progress steps to show yet.</p>
              ) : (
                <ol className="mt-4">
                  {data.timeline.map((step, index) => {
                    const state = stepState(step.status);
                    const isLast = index === data.timeline.length - 1;
                    return (
                      <li key={`${step.label}-${index}`} className="relative flex gap-3 pb-6 last:pb-0">
                        {!isLast && (
                          <span
                            aria-hidden="true"
                            className={`absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-0.5 ${
                              state === 'done' ? 'bg-emerald-500' : 'bg-slate-200'
                            }`}
                          />
                        )}
                        <span
                          aria-hidden="true"
                          className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
                            state === 'done'
                              ? 'border-emerald-600 bg-emerald-600 text-white'
                              : state === 'current'
                                ? 'border-amber-500 bg-amber-50 text-amber-700'
                                : 'border-slate-300 bg-white text-slate-400'
                          }`}
                        >
                          {state === 'done' ? (
                            <Check className="h-4 w-4" />
                          ) : state === 'current' ? (
                            <LoaderCircle className="h-4 w-4" />
                          ) : (
                            <Circle className="h-3.5 w-3.5" />
                          )}
                        </span>
                        <div className="min-w-0 pt-0.5">
                          <p
                            className={`text-sm font-semibold ${
                              state === 'upcoming' ? 'text-slate-500' : 'text-slate-900'
                            }`}
                          >
                            {step.label}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            {formatStatusLabel(step.status)}
                            {step.date ? ` · ${formatDateAU(step.date)}` : ''}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>

            <p className="mt-8 border-t border-slate-100 pt-4 text-xs text-slate-500">
              Questions about your job? Please contact {data.companyName} directly.
            </p>
          </>
        )}
      </div>
      </Main>
    </>
  );
};

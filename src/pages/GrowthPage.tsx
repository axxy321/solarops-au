import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  BatteryCharging,
  CalendarClock,
  Check,
  Copy,
  Link2,
  RefreshCw,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, formatAud } from '../lib/api.ts';
import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';
import { EmptyState, ErrorState, PageHeader, TableSkeleton, formatStatusLabel } from '../components/UI.tsx';
import { InstallerReferralCard } from '../components/InstallerReferralCard.tsx';
import { Jan2027DeadlineBanner } from '../components/Jan2027DeadlineBanner.tsx';

export interface RebateAlert {
  jobId: string;
  jobNumber: string;
  customerName: string;
  changeDate: string;
  currentFactor: number;
  nextFactor: number;
  batteryKwh: number;
  currentStcs: number;
  nextStcs: number;
  stcsAtRisk: number;
  valueAtRiskAud: number | null;
  daysUntilChange: number;
  severity: string;
  /** Install record date, or null when not installed/recorded. */
  installDate?: string | null;
}

interface FollowUpItem {
  key: string;
  jobId: string;
  jobNumber: string;
  customerId: string;
  customerName: string;
  kind: string;
  day: number;
  dueAt: string;
  status: string;
  optOut: boolean;
}

interface RetrofitCandidate {
  customerId: string;
  customerName: string;
  suburb: string | null;
  state: string | null;
  existingSystemKw: number | null;
  lastJobNumber: string | null;
  retrofitStatus: string;
  optOut: boolean;
}

interface GrowthCustomer {
  id: string;
  name: string;
  suburb: string | null;
  state: string | null;
  referralCode: string | null;
  referralSource: string | null;
  referralStatus: string;
  reviewStatus: string;
  optOut: boolean;
  retrofitStatus: string;
  hasHandover: boolean;
}

interface PortalLink {
  id: string;
  jobId: string;
  jobNumber: string;
  expiresAt: string;
  revokedAt: string | null;
  createdAt: string;
}

interface GrowthJob {
  id: string;
  jobNumber: string;
  customerName: string;
  status: string;
}

interface GrowthData {
  settings: { googleReviewUrl: string | null };
  rebateAlerts: RebateAlert[];
  followUpQueue: FollowUpItem[];
  retrofitCandidates: RetrofitCandidate[];
  customers: GrowthCustomer[];
  portalLinks: PortalLink[];
  jobs: GrowthJob[];
}

interface DraftResult {
  draft: string;
  autoSent: boolean;
  aiUsed: boolean;
}

const EMPTY: GrowthData = {
  settings: { googleReviewUrl: null },
  rebateAlerts: [],
  followUpQueue: [],
  retrofitCandidates: [],
  customers: [],
  portalLinks: [],
  jobs: [],
};

const REVIEW_STATUSES = ['NOT_ASKED', 'ASKED', 'REVIEWED', 'DECLINED'];
const REFERRAL_STATUSES = ['NONE', 'INVITED', 'REFERRED', 'CONVERTED', 'DECLINED'];
const RETROFIT_STATUSES = ['UNKNOWN', 'ELIGIBLE', 'CONTACTED', 'QUOTED', 'INSTALLED', 'NOT_INTERESTED', 'INELIGIBLE'];

const inputClass =
  'w-full min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#0B1F3A] focus:outline-none';
const primaryBtn =
  'inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50 whitespace-nowrap transition-colors';
const secondaryBtn =
  'inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap transition-colors';
const sectionClass = 'rounded-xl border border-slate-200 bg-white p-5';

function humanise(value: string | null | undefined): string {
  if (!value) return '—';
  return formatStatusLabel(value);
}

function severityClass(severity: string): string {
  const s = severity.toUpperCase();
  if (s === 'CRITICAL' || s === 'HIGH') return 'border-red-200 bg-red-50 text-red-900';
  if (s === 'MEDIUM' || s === 'WARNING') return 'border-amber-200 bg-amber-50 text-amber-900';
  return 'border-slate-200 bg-slate-50 text-slate-800';
}

/** Status select that keeps an unknown server value selectable instead of
 * silently rewriting it to the first known option. */
const StatusSelect: React.FC<{
  label: string;
  value: string;
  options: string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}> = ({ label, value, options, disabled, onChange }) => {
  const all = options.includes(value) ? options : [value, ...options];
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-semibold text-slate-500">{label}</span>
      <select
        aria-label={label}
        className={inputClass}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        {all.map((option) => (
          <option key={option} value={option}>
            {humanise(option)}
          </option>
        ))}
      </select>
    </label>
  );
};

export const GrowthPage: React.FC = () => {
  const [data, setData] = useState<GrowthData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [googleReviewUrl, setGoogleReviewUrl] = useState('');
  const googleUrlDirty = useRef(false);
  const [draft, setDraft] = useState<(DraftResult & { title: string }) | null>(null);
  const [draftText, setDraftText] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [portalJobId, setPortalJobId] = useState('');
  const [createdPortal, setCreatedPortal] = useState<{ url: string; expiresAt: string } | null>(null);
  const draftRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<Partial<GrowthData>>('/growth');
      const next: GrowthData = {
        settings: { googleReviewUrl: res.settings?.googleReviewUrl ?? null },
        rebateAlerts: res.rebateAlerts ?? [],
        followUpQueue: res.followUpQueue ?? [],
        retrofitCandidates: res.retrofitCandidates ?? [],
        customers: res.customers ?? [],
        portalLinks: res.portalLinks ?? [],
        jobs: res.jobs ?? [],
      };
      setData(next);
      if (!googleUrlDirty.current) setGoogleReviewUrl(next.settings.googleReviewUrl ?? '');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load growth data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (draft) draftRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [draft]);

  const run = async (key: string, action: () => Promise<void>, successNotice?: string) => {
    setBusyKey(key);
    setError(null);
    setNotice(null);
    try {
      await action();
      if (successNotice) setNotice(successNotice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That action failed. Please try again.');
    } finally {
      setBusyKey(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
    } catch {
      setError('Copy failed — select the text and copy it manually.');
    }
  };

  const requestDraft = (customerId: string, customerName: string, kind: string) =>
    run(`draft:${customerId}:${kind}`, async () => {
      const res = await apiFetch<DraftResult>(`/growth/customers/${customerId}/draft`, {
        method: 'POST',
        body: JSON.stringify({ kind: ['review','referral','retrofit','followup'].includes(kind) ? kind : 'followup' }),
      });
      setDraft({ ...res, title: `${humanise(kind)} draft for ${customerName}` });
      setDraftText(res.draft ?? '');
    });

  const patchCustomer = (customerId: string, fields: Record<string, unknown>, successNotice: string) =>
    run(`customer:${customerId}`, async () => {
      await apiFetch(`/growth/customers/${customerId}/profile`, {
        method: 'PATCH',
        body: JSON.stringify(fields),
      });
      await load();
    }, successNotice);

  if (loading) {
    return (
      <div>
        <PageHeader
          title="Growth"
          subtitle="Rebate alerts, follow-ups, reviews, referrals, battery retrofits and customer portal links."
        />
        <TableSkeleton rows={5} cols={4} />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Growth"
        subtitle="Rebate alerts, follow-ups, reviews, referrals, battery retrofits and customer portal links. Drafts are for you to review and send yourself — nothing is auto-sent."
      />

      {error && <ErrorState message={error} onRetry={load} />}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" role="status">
          {notice}
        </div>
      )}

      {/* Installer (workspace) referral — distinct from the per-customer
          SOLAR- referral codes in "Reviews & referrals" below. */}
      <InstallerReferralCard />

      {draft && (
        <section ref={draftRef} className="rounded-xl border border-amber-200 bg-amber-50 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
                <Sparkles className="h-4 w-4 text-amber-600" />
                {draft.title}
              </h2>
              <p className="mt-1 text-xs text-slate-600">
                {draft.aiUsed ? 'AI-assisted draft. ' : 'Template draft. '}
                Not sent — review it, edit if needed, copy it and send it yourself. Nothing is auto-sent.
              </p>
            </div>
            <button type="button" className={secondaryBtn} onClick={() => setDraft(null)}>
              <X className="h-3.5 w-3.5" /> Close
            </button>
          </div>
          <textarea
            aria-label="Draft message"
            className={`${inputClass} mt-4 min-h-36 leading-relaxed`}
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
          />
          <button type="button" className={`${primaryBtn} mt-3`} onClick={() => void copyText('draft', draftText)}>
            {copiedKey === 'draft' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copiedKey === 'draft' ? 'Copied' : 'Copy draft'}
          </button>
        </section>
      )}

      {/* Rebate step-down alerts */}
      <section className={sectionClass}>
        <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
          <AlertTriangle className="h-4 w-4 text-amber-600" />
          Battery rebate step-down alerts
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Jobs whose battery STCs drop at the next step-down. Verify current rules and eligibility yourself before
          repricing or promising a value.
        </p>
        {data.rebateAlerts.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No rebate step-down alerts right now.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {data.rebateAlerts.map((alert) => (
              <li key={alert.jobId} className={`rounded-lg border p-4 ${severityClass(alert.severity)}`}>
                {alert.changeDate === '2027-01-01' && (
                  <div className="mb-3">
                    <Jan2027DeadlineBanner
                      batteryKwh={alert.batteryKwh}
                      installDate={alert.installDate}
                      jobId={alert.jobId}
                      jobNumber={alert.jobNumber}
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <Link to={`/jobs/${alert.jobId}`} className="font-semibold hover:underline">
                    {alert.jobNumber} · {alert.customerName}
                  </Link>
                  <span className="text-xs font-bold uppercase tracking-wide">{humanise(alert.severity)}</span>
                </div>
                <p className="mt-1.5 text-sm leading-relaxed">
                  {alert.batteryKwh} kWh battery: factor {alert.currentFactor} → {alert.nextFactor} on{' '}
                  {formatDateAU(alert.changeDate)} ({alert.daysUntilChange}{' '}
                  {alert.daysUntilChange === 1 ? 'day' : 'days'} remaining). STCs {alert.currentStcs} →{' '}
                  {alert.nextStcs} — {alert.stcsAtRisk} STCs at risk
                  {alert.valueAtRiskAud != null ? ` (${formatAud(alert.valueAtRiskAud)} at your STC price)` : ''}.
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Follow-up queue */}
      <section className={sectionClass}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
              <CalendarClock className="h-4 w-4 text-amber-600" />
              Follow-up queue
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Generate the queue from your jobs, then draft and send each follow-up yourself — nothing is auto-sent.
            </p>
          </div>
          <button
            type="button"
            className={primaryBtn}
            disabled={busyKey !== null}
            onClick={() =>
              void run(
                'generate-follow-ups',
                async () => {
                  await apiFetch('/growth/follow-ups/generate', { method: 'POST', body: JSON.stringify({}) });
                  await load();
                },
                'Follow-up queue generated.'
              )
            }
          >
            <RefreshCw className="h-4 w-4" />
            {busyKey === 'generate-follow-ups' ? 'Generating…' : 'Generate follow-ups'}
          </button>
        </div>
        {data.followUpQueue.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No follow-ups queued. Generate the queue to build it from your jobs.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {data.followUpQueue.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    {humanise(item.kind)} · Day {item.day} — {item.customerName}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    <Link to={`/jobs/${item.jobId}`} className="font-medium text-[#0B1F3A] hover:underline">
                      {item.jobNumber}
                    </Link>{' '}
                    · Due {formatDateTimeAU(item.dueAt)} · {humanise(item.status)}
                    {item.optOut ? ' · Opted out' : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className={secondaryBtn}
                  disabled={busyKey !== null || item.optOut}
                  title={item.optOut ? 'This customer has opted out' : undefined}
                  onClick={() => void requestDraft(item.customerId, item.customerName, item.kind)}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {busyKey === `draft:${item.customerId}:${item.kind}` ? 'Drafting…' : 'Draft'}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Reviews & referrals */}
      <section className={sectionClass}>
        <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
          <Star className="h-4 w-4 text-amber-600" />
          Reviews &amp; referrals
        </h2>
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'settings',
              async () => {
                await apiFetch('/growth/settings', {
                  method: 'POST',
                  body: JSON.stringify({ googleReviewUrl: googleReviewUrl.trim() }),
                });
                googleUrlDirty.current = false;
                await load();
              },
              'Google review link saved.'
            );
          }}
        >
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">Google review URL</span>
            <input
              type="url"
              inputMode="url"
              placeholder="https://g.page/r/…"
              className={inputClass}
              value={googleReviewUrl}
              onChange={(e) => {
                googleUrlDirty.current = true;
                setGoogleReviewUrl(e.target.value);
              }}
            />
          </label>
          <button type="submit" className={`${primaryBtn} self-end`} disabled={busyKey !== null}>
            {busyKey === 'settings' ? 'Saving…' : 'Save review link'}
          </button>
        </form>

        {data.customers.length === 0 ? (
          <div className="mt-5">
            <EmptyState
              icon={<Users className="h-6 w-6" />}
              title="No customers yet"
              description="Customers appear here for review and referral tracking once they are added to your workspace."
            />
          </div>
        ) : (
          <ul className="mt-5 grid gap-4 lg:grid-cols-2">
            {data.customers.map((customer) => {
              const busy = busyKey === `customer:${customer.id}`;
              return (
                <li key={customer.id} className="min-w-0 rounded-lg border border-slate-200 p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="font-semibold text-slate-900">{customer.name}</p>
                    <span className="text-xs text-slate-500">
                      {[customer.suburb, customer.state].filter(Boolean).join(', ') || '—'}
                      {customer.hasHandover ? ' · Handover done' : ''}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-xs font-semibold text-slate-500">Referral code</span>
                    {customer.referralCode ? (
                      <>
                        <code className="break-all rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-[#0B1F3A]">
                          {customer.referralCode}
                        </code>
                        <button
                          type="button"
                          className={secondaryBtn}
                          onClick={() => void copyText(`code:${customer.id}`, customer.referralCode ?? '')}
                        >
                          {copiedKey === `code:${customer.id}` ? (
                            <Check className="h-3.5 w-3.5" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedKey === `code:${customer.id}` ? 'Copied' : 'Copy code'}
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-slate-500">No code yet</span>
                    )}
                    {customer.referralSource && (
                      <span className="text-xs text-slate-500">Source: {humanise(customer.referralSource)}</span>
                    )}
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <StatusSelect
                      label="Review status"
                      value={customer.reviewStatus}
                      options={REVIEW_STATUSES}
                      disabled={busyKey !== null}
                      onChange={(value) =>
                        void patchCustomer(customer.id, { reviewStatus: value }, 'Review status updated.')
                      }
                    />
                    <StatusSelect
                      label="Referral status"
                      value={customer.referralStatus}
                      options={REFERRAL_STATUSES}
                      disabled={busyKey !== null}
                      onChange={(value) =>
                        void patchCustomer(customer.id, { referralStatus: value }, 'Referral status updated.')
                      }
                    />
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busyKey !== null || customer.optOut}
                      title={customer.optOut ? 'This customer has opted out' : undefined}
                      onClick={() => void requestDraft(customer.id, customer.name, 'review')}
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Review draft
                    </button>
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busyKey !== null || customer.optOut}
                      title={customer.optOut ? 'This customer has opted out' : undefined}
                      onClick={() => void requestDraft(customer.id, customer.name, 'referral')}
                    >
                      <Sparkles className="h-3.5 w-3.5" /> Referral draft
                    </button>
                    <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[#0B1F3A]"
                        checked={customer.optOut}
                        disabled={busyKey !== null}
                        onChange={(e) =>
                          void patchCustomer(
                            customer.id,
                            { optOut: e.target.checked },
                            e.target.checked ? 'Customer opted out.' : 'Customer opted back in.'
                          )
                        }
                      />
                      Opted out{busy ? '…' : ''}
                    </label>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Battery retrofit candidates */}
      <section className={sectionClass}>
        <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
          <BatteryCharging className="h-4 w-4 text-amber-600" />
          Battery retrofit candidates
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Past solar customers who may suit a battery retrofit. Draft outreach, review it and send it yourself,
          subject to consent and opt-outs — nothing is auto-sent.
        </p>
        {data.retrofitCandidates.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No retrofit candidates right now.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {data.retrofitCandidates.map((candidate) => (
              <li key={candidate.customerId} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900">{candidate.customerName}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {[candidate.suburb, candidate.state].filter(Boolean).join(', ') || '—'}
                      {candidate.existingSystemKw != null ? ` · Existing system ${candidate.existingSystemKw} kW` : ''}
                      {candidate.lastJobNumber ? ` · Last job ${candidate.lastJobNumber}` : ''}
                      {candidate.optOut ? ' · Opted out' : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="w-44 max-w-full">
                      <StatusSelect
                        label="Retrofit status"
                        value={candidate.retrofitStatus}
                        options={RETROFIT_STATUSES}
                        disabled={busyKey !== null}
                        onChange={(value) =>
                          void patchCustomer(candidate.customerId, { retrofitStatus: value }, 'Retrofit status updated.')
                        }
                      />
                    </div>
                    <button
                      type="button"
                      className={secondaryBtn}
                      disabled={busyKey !== null || candidate.optOut}
                      title={candidate.optOut ? 'This customer has opted out' : undefined}
                      onClick={() => void requestDraft(candidate.customerId, candidate.customerName, 'retrofit')}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {busyKey === `draft:${candidate.customerId}:retrofit` ? 'Drafting…' : 'Retrofit draft'}
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Customer portal links */}
      <section className={sectionClass}>
        <h2 className="flex items-center gap-2 font-bold text-[#0B1F3A]">
          <Link2 className="h-4 w-4 text-amber-600" />
          Customer portal links
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          Create a status link for a job and share it with the customer yourself. The full link is shown once, when
          you create it — copy it then. Revoke a link any time to stop it working.
        </p>
        <form
          className="mt-4 flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!portalJobId) return;
            void run('create-portal-link', async () => {
              const res = await apiFetch<{ url: string; expiresAt: string }>(
                `/jobs/${portalJobId}/portal-link`,
                { method: 'POST', body: JSON.stringify({}) }
              );
              setCreatedPortal(res);
              await load();
            }, 'Portal link created — copy it below and share it with the customer yourself.');
          }}
        >
          <label className="min-w-0 flex-1">
            <span className="mb-1 block text-[11px] font-semibold text-slate-500">Job</span>
            <select
              aria-label="Job for portal link"
              required
              className={inputClass}
              value={portalJobId}
              onChange={(e) => setPortalJobId(e.target.value)}
            >
              <option value="">Select a job…</option>
              {data.jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.jobNumber} · {job.customerName} · {humanise(job.status)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className={`${primaryBtn} self-end`}
            disabled={busyKey !== null || !portalJobId || data.jobs.length === 0}
          >
            <Link2 className="h-4 w-4" />
            {busyKey === 'create-portal-link' ? 'Creating…' : 'Create portal link'}
          </button>
        </form>
        {data.jobs.length === 0 && <p className="mt-3 text-sm text-slate-600">No jobs available for a portal link yet.</p>}

        {createdPortal && (
          <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
            <p className="text-xs font-semibold text-emerald-900">
              New portal link — expires {formatDateTimeAU(createdPortal.expiresAt)}
            </p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                readOnly
                aria-label="New portal link"
                className={`${inputClass} font-mono text-xs`}
                value={createdPortal.url}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                className={primaryBtn}
                onClick={() => void copyText('portal-link', createdPortal.url)}
              >
                {copiedKey === 'portal-link' ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                {copiedKey === 'portal-link' ? 'Copied' : 'Copy link'}
              </button>
            </div>
          </div>
        )}

        {data.portalLinks.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No portal links created yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {data.portalLinks.map((link) => (
              <li key={link.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    <Link to={`/jobs/${link.jobId}`} className="hover:underline">
                      {link.jobNumber}
                    </Link>
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Created {formatDateTimeAU(link.createdAt)} · Expires {formatDateTimeAU(link.expiresAt)}
                    {link.revokedAt ? ` · Revoked ${formatDateTimeAU(link.revokedAt)}` : ''}
                  </p>
                </div>
                {link.revokedAt ? (
                  <span className="text-xs font-semibold text-red-700">Revoked</span>
                ) : (
                  <button
                    type="button"
                    className={secondaryBtn}
                    disabled={busyKey !== null}
                    onClick={() =>
                      void run(
                        `revoke:${link.id}`,
                        async () => {
                          await apiFetch(`/growth/portal-links/${link.id}/revoke`, {
                            method: 'PATCH',
                            body: JSON.stringify({}),
                          });
                          await load();
                        },
                        'Portal link revoked.'
                      )
                    }
                  >
                    {busyKey === `revoke:${link.id}` ? 'Revoking…' : 'Revoke'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
};

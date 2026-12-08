import { formatDateTimeAU } from '../lib/formatDate.ts';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  Lock,
  Trash2,
} from 'lucide-react';
import { ApiError, apiFetch, getListCache, setListCache } from '../lib/api.ts';
import { validateJobStageTransition } from '../shared/compliance.ts';
import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';
import type { PreLodgementResult } from '../shared/preLodgement.ts';
import {
  JOB_STAGE_ORDER,
  type Accreditation,
  type EquipmentLibraryItem,
  type JobBundle,
  type ReferenceBatteryFactor,
  type ReferenceDeeming,
  type ReferenceDnsp,
  type ReferenceStateScheme,
  type ReferenceZoneRating,
  type StcValidationItem,
} from '../shared/types.ts';
import { ConfirmModal, ErrorState, formatStatusLabel, StatusText, TableSkeleton } from '../components/UI.tsx';
import { formatAddressLine, formatPhaseLabel } from '../shared/format.ts';
import { JobSurveyTab } from '../components/job/JobSurveyTab.tsx';
import { JobDesignQuoteTab, getDraftSystemKw } from '../components/job/JobDesignQuoteTab.tsx';
import { JobContractDnspTab } from '../components/job/JobContractDnspTab.tsx';
import { JobInstallStcTab } from '../components/job/JobInstallStcTab.tsx';
import { JobSchemesHandoverInvoiceTab } from '../components/job/JobSchemesHandoverInvoiceTab.tsx';
import { JobAiPanel } from '../components/job/JobAiPanel.tsx';

type TabKey = 'survey' | 'design_quote' | 'contract_dnsp' | 'install_stc' | 'handover_invoice';

/** The 5 job workspace sections, in tab order — single source for the
    tab bar and the arrow-key handler (index → key), round 26. */
const JOB_TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'survey', label: '1. Site Survey' },
  { key: 'design_quote', label: '2. Design & Quote' },
  { key: 'contract_dnsp', label: '3. Contract & DNSP' },
  { key: 'install_stc', label: '4. Install & STC Pack' },
  { key: 'handover_invoice', label: '5. Schemes, Handover & Invoice' },
];

interface ReferenceBundle {
  zoneRatings: ReferenceZoneRating[];
  deeming: ReferenceDeeming[];
  batteryFactors: ReferenceBatteryFactor[];
  dnsps: ReferenceDnsp[];
  stateSchemes: ReferenceStateScheme[];
}

interface JobDetailCache {
  bundle: JobBundle;
  stcValidation: StcValidationItem[];
  preLodgement: PreLodgementResult | null;
  reference: ReferenceBundle;
  accreditations: Accreditation[];
  equipmentLibrary: EquipmentLibraryItem[];
}

const EMPTY_REFERENCE: ReferenceBundle = {
  zoneRatings: [],
  deeming: [],
  batteryFactors: [],
  dnsps: [],
  stateSchemes: [],
};

export const JobDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  // Seed from the short-lived list cache so revisits render instantly
  // instead of flashing a skeleton on every navigation (round 2, bug 8).
  const [bundle, setBundle] = useState<JobBundle | null>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.bundle ?? null
  );
  const [stcValidation, setStcValidation] = useState<StcValidationItem[]>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.stcValidation ?? []
  );
  const [preLodgement, setPreLodgement] = useState<PreLodgementResult | null>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.preLodgement ?? null
  );
  const [reference, setReference] = useState<ReferenceBundle>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.reference ?? EMPTY_REFERENCE
  );
  const [accreditations, setAccreditations] = useState<Accreditation[]>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.accreditations ?? []
  );
  const [equipmentLibrary, setEquipmentLibrary] = useState<EquipmentLibraryItem[]>(
    () => getListCache<JobDetailCache>(`job-detail:${id}`)?.equipmentLibrary ?? []
  );

  const [activeTab, setActiveTab] = useState<TabKey>('survey');
  const [loading, setLoading] = useState(() => getListCache<JobDetailCache>(`job-detail:${id}`) === null);
  const [error, setError] = useState<string | null>(null);
  const [stageError, setStageError] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    if (!id) return;
    const seq = ++loadSeqRef.current;
    const isCurrent = () => seq === loadSeqRef.current;
    // On an id change the component is reused, not remounted: seed the new
    // job from cache (or blank to a skeleton when there is none) before
    // the background refresh, so the previous job is never shown as the
    // current one.
    const cached = getListCache<JobDetailCache>(`job-detail:${id}`);
    if (cached) {
      setBundle(cached.bundle);
      setStcValidation(cached.stcValidation);
      setPreLodgement(cached.preLodgement ?? null);
      setReference(cached.reference);
      setAccreditations(cached.accreditations);
      setEquipmentLibrary(cached.equipmentLibrary);
    } else {
      setLoading(true);
    }
    setError(null);

    // Round 6 minor: first open used to wait for job + reference +
    // settings/company as one Promise.all before rendering anything, so
    // the slowest supporting endpoint held the whole job behind a
    // skeleton. Start all three together, but render the job as soon as
    // its own bundle arrives; reference/settings populate their tabs
    // when they land. Errors from the supporting calls become a banner
    // above the job instead of blanking it.
    const settle = async <T,>(promise: Promise<T>) => {
      try {
        return { ok: true as const, value: await promise };
      } catch (error) {
        return { ok: false as const, error };
      }
    };
    const jobPromise = settle(
      apiFetch<{ bundle: JobBundle; stcValidation: StcValidationItem[]; preLodgement: PreLodgementResult | null }>(`/jobs/${id}`)
    );
    const referencePromise = settle(apiFetch<ReferenceBundle>('/reference'));
    const settingsPromise = settle(
      apiFetch<{ accreditations: Accreditation[]; equipmentLibrary: EquipmentLibraryItem[] }>(
        '/settings/company'
      )
    );

    const jobResult = await jobPromise;
    if (!isCurrent()) return;
    if (jobResult.ok) {
      setBundle(jobResult.value.bundle);
      setStcValidation(jobResult.value.stcValidation);
      setPreLodgement(jobResult.value.preLodgement ?? null);
      setLoading(false);
    } else {
      setError(jobResult.error instanceof Error ? jobResult.error.message : 'Failed to load job record.');
      setLoading(false);
    }

    const [referenceResult, settingsResult] = await Promise.all([referencePromise, settingsPromise]);
    if (!isCurrent()) return;
    if (referenceResult.ok) setReference(referenceResult.value);
    if (settingsResult.ok) {
      setAccreditations(settingsResult.value.accreditations);
      setEquipmentLibrary(settingsResult.value.equipmentLibrary);
    }
    if (jobResult.ok && referenceResult.ok && settingsResult.ok) {
      setListCache(`job-detail:${id}`, {
        bundle: jobResult.value.bundle,
        stcValidation: jobResult.value.stcValidation,
        preLodgement: jobResult.value.preLodgement ?? null,
        reference: referenceResult.value,
        accreditations: settingsResult.value.accreditations,
        equipmentLibrary: settingsResult.value.equipmentLibrary,
      });
    } else if (jobResult.ok && (!referenceResult.ok || !settingsResult.ok)) {
      const supportError = !referenceResult.ok ? referenceResult.error : !settingsResult.ok ? settingsResult.error : null;
      setError(
        supportError instanceof Error
          ? supportError.message
          : 'Some supporting job data could not be loaded.'
      );
    }
  }, [id]);
  useEffect(() => {
    load();
  }, [load]);

  const handleAdvanceStage = async (targetStatus: string) => {
    if (!id) return;
    setBusy(true);
    setStageError(null);
    try {
      await apiFetch(`/jobs/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: targetStatus }),
      });
      await load();
    } catch (err) {
      if (err instanceof ApiError && err.reasons) {
        setStageError(err.reasons);
      } else {
        setStageError([err instanceof Error ? err.message : 'Stage transition blocked.']);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteJob = async () => {
    if (!id) return;
    setBusy(true);
    try {
      await apiFetch(`/jobs/${id}`, { method: 'DELETE' });
      navigate('/jobs');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive/delete job.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !bundle) return <TableSkeleton rows={6} cols={4} />;
  // A background refresh failing must not blank a job we already have
  // cached — the error shows as a banner above the cached job instead.
  if (!bundle) return <ErrorState message={error || 'Job not found.'} onRetry={load} />;

  const currentIdx = JOB_STAGE_ORDER.indexOf(bundle.job.status);
  const nextStage = currentIdx >= 0 && currentIdx < JOB_STAGE_ORDER.length - 1 ? JOB_STAGE_ORDER[currentIdx + 1] : null;
  const nextCheck = nextStage ? validateJobStageTransition(nextStage, bundle) : null;

  return (
    <div className="space-y-6">
      {error && <ErrorState message={error} onRetry={load} />}
      {/* Top Job Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link to="/jobs" className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-[#0B1F3A] mb-2">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Jobs
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold font-mono text-[#0B1F3A]">{bundle.job.job_number}</h1>
            <span className="text-slate-300">·</span>
            <span className="text-lg font-semibold text-slate-900">
              {bundle.customer ? `${bundle.customer.first_name} ${bundle.customer.last_name}` : 'Customer'}
            </span>
            <span className="text-slate-300">·</span>
            <StatusText status={bundle.job.status} />
          </div>
          <p className="text-xs text-slate-600 mt-1">
            {formatAddressLine({
              address: bundle.job.site_address,
              suburb: bundle.job.suburb,
              state: bundle.job.state,
              postcode: bundle.job.postcode,
            })}{' '}
            · {bundle.job.dnsps_name || 'DNSP Unassigned'} · {formatPhaseLabel(bundle.job.phase_type)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {nextStage && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleAdvanceStage(nextStage)}
              className={`inline-flex items-center gap-1.5 rounded-md px-4 py-2 text-xs font-semibold text-white whitespace-nowrap transition-colors ${
                nextCheck?.allowed
                  ? 'bg-emerald-700 hover:bg-emerald-800'
                  : 'bg-[#0B1F3A] hover:bg-[#132C4E]'
              }`}
            >
              {!nextCheck?.allowed && <Lock className="h-3.5 w-3.5 text-amber-400" />}
              Advance to {formatStatusLabel(nextStage)}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setDeleteOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete / Archive
          </button>
        </div>
      </div>

      {/* Sticky Compliance Progress Bar */}
      <div className="sticky top-16 z-20 rounded-lg border border-slate-200 bg-white/95 backdrop-blur px-4 py-3 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-max">
          {JOB_STAGE_ORDER.slice(0, 14).map((st, idx) => {
            const isCompleted = idx < currentIdx;
            const isCurrent = idx === currentIdx;
            const check = idx === currentIdx + 1 ? validateJobStageTransition(st, bundle) : null;
            return (
              <React.Fragment key={st}>
                <button
                  type="button"
                  onClick={() => handleAdvanceStage(st)}
                  title={
                    check && !check.allowed
                      ? `Blocked: ${check.reasons.join(' | ')}`
                      : `Move to ${formatStatusLabel(st)}`
                  }
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold whitespace-nowrap transition-colors ${
                    isCurrent
                      ? 'bg-[#0B1F3A] text-white'
                      : isCompleted
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : check && !check.allowed
                      ? 'bg-amber-50 text-amber-900 border border-amber-200'
                      : 'text-slate-500 hover:bg-slate-100'
                  }`}
                >
                  {isCompleted && <Check className="h-3 w-3 text-emerald-600" />}
                  {check && !check.allowed && <Lock className="h-3 w-3 text-amber-700" />}
                  {formatStatusLabel(st)}
                </button>
                {idx < 13 && <span className="text-slate-300 text-xs">/</span>}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Blocked Stage Reasons Alert */}
      {(stageError || (nextCheck && !nextCheck.allowed)) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4 text-amber-700" />
            {stageError
              ? 'Stage Transition Blocked by Compliance Gate'
              : `Requirements to unlock ${formatStatusLabel(nextStage!)}:`}
          </div>
          <ul className="mt-2 list-disc pl-5 space-y-1">
            {(stageError || nextCheck?.reasons || []).map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Main Split: Left Audit Timeline + Right Compliance Tabs */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <aside className="xl:col-span-3 space-y-5">
          <div className="rounded-lg border border-slate-200 bg-white p-5 text-xs space-y-2.5">
            <h2 className="text-sm font-bold text-[#0B1F3A] border-b border-slate-100 pb-2">Job Summary</h2>
            <div className="flex justify-between">
              <span className="text-slate-500">Customer</span>
              <span className="font-semibold text-slate-900 text-right">
                {bundle.customer ? `${bundle.customer.first_name} ${bundle.customer.last_name}` : '—'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Phone</span>
              <span className="font-mono text-slate-800">{bundle.customer?.phone || '—'}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">System Size</span>
              <span className="font-mono font-semibold text-[#0B1F3A]">
                {bundle.design
                  ? `${bundle.design.system_kw} kW`
                  : `${getDraftSystemKw()} kW (draft — not saved)`}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Battery</span>
              <span className="font-mono text-slate-800">
                {bundle.design?.battery_kwh ? `${bundle.design.battery_kwh} kWh` : 'None'}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">Pre-lodgement Checks</span>
              <span className="font-mono font-semibold">
                {preLodgement
                  ? `${preLodgement.passed}/${preLodgement.total} PASS`
                  : `${stcValidation.filter((v) => v.status === 'PASS').length}/${stcValidation.length} PASS`}
              </span>
            </div>
          </div>

          <JobAiPanel jobId={bundle.job.id} />

          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-[#0B1F3A] flex items-center gap-1.5 border-b border-slate-100 pb-2 mb-3">
              <Clock className="h-4 w-4 text-amber-600" />
              Compliance Audit Log
            </h2>
            {bundle.auditLogs.length === 0 ? (
              <p className="text-xs text-slate-500">No audit entries recorded yet.</p>
            ) : (
              <ol className="space-y-3 max-h-[480px] overflow-y-auto pr-1">
                {bundle.auditLogs.map((log) => (
                  <li key={log.id} className="border-b border-slate-100 pb-2.5 last:border-0 text-xs">
                    <p className="font-semibold text-slate-900">{log.action.replace(/_/g, ' ')}</p>
                    <p className="text-slate-500 mt-0.5">
                      {log.user_name} · <span className="font-mono">{formatDateTimeAU(log.created_at)}</span>
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>

        <div className="xl:col-span-9 space-y-5">
          {/* Workspace Section Tabs with Sliding Highlight — proper
              tab/tabpanel wiring (round 26; was bare toggle buttons
              with no panel link). Arrow keys move focus and activate
              (shared handleTabListKeyDown); roving tabindex keeps Tab
              entering the tablist once. */}
          <div
            role="tablist"
            aria-label="Job workspace sections"
            onKeyDown={(e) => handleTabListKeyDown(e, (i) => setActiveTab(JOB_TABS[i].key))}
            className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1"
          >
            {JOB_TABS.map((t) => {
              const isActive = activeTab === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  id={`job-tab-${t.key}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`job-tab-panel-${t.key}`}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => setActiveTab(t.key as TabKey)}
                  className={`relative rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                    isActive ? 'text-[#0B1F3A]' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="job-detail-active-tab"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-lg bg-white shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              role="tabpanel"
              id={`job-tab-panel-${activeTab}`}
              aria-labelledby={`job-tab-${activeTab}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'survey' && <JobSurveyTab bundle={bundle} onSaved={load} />}
              {activeTab === 'design_quote' && (
                <JobDesignQuoteTab
                  bundle={bundle}
                  reference={reference}
                  accreditations={accreditations}
                  equipmentLibrary={equipmentLibrary}
                  onSaved={load}
                />
              )}
              {activeTab === 'contract_dnsp' && (
                <JobContractDnspTab bundle={bundle} referenceDnsps={reference.dnsps} onSaved={load} />
              )}
              {activeTab === 'install_stc' && (
                <JobInstallStcTab
                  bundle={bundle}
                  stcValidation={stcValidation}
                  preLodgement={preLodgement}
                  accreditations={accreditations}
                  onSaved={load}
                />
              )}
              {activeTab === 'handover_invoice' && (
                <JobSchemesHandoverInvoiceTab
                  bundle={bundle}
                  referenceSchemes={reference.stateSchemes}
                  onSaved={load}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <ConfirmModal
        open={deleteOpen}
        title="Delete or Archive Job"
        description={`Delete ${bundle.job.job_number}? If an STC claim has already been submitted, SolarOps AU will safely archive the job instead of deleting it.`}
        confirmLabel="Confirm"
        busy={busy}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={handleDeleteJob}
      />
    </div>
  );
};

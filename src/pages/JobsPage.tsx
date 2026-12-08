import { formatDateAU } from '../lib/formatDate.ts';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Briefcase, Download, LayoutGrid, List, Plus, Search, Upload } from 'lucide-react';
import { apiFetch, exportToCsv, getListCache, invalidateListCache, setListCache } from '../lib/api.ts';
import { JOB_STAGE_ORDER, type Customer, type Job, type ReferenceDnsp } from '../shared/types.ts';
import { formatAddressLine, formatDnspPhase } from '../shared/format.ts';
import { createJobSchema } from '../shared/validators.ts';
import { suggestDnspForPostcode } from '../shared/compliance.ts';
import {
  jobCsvTemplate,
  jobDuplicateKey,
  validateJobCsv,
  type CsvImportResult,
  type CsvPreview,
  type JobImportData,
} from '../shared/csvImport.ts';
import {
  EmptyState,
  ErrorState,
  formatStatusLabel,
  Modal,
  PageHeader,
  StatusText,
  TableSkeleton,
} from '../components/UI.tsx';

const AU_STATES = ['NSW', 'QLD', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;

export type CreateJobGate = 'loading' | 'empty' | 'ready';

/**
 * Which state the Create Job modal is in (round 2, bug 2). The modal must
 * never tell the user "you need at least one real customer" while the
 * customer list is still loading — a customer created moments ago (on this
 * page or on /customers) is usable immediately, no reload.
 */
export function getCreateJobGate(loading: boolean, customerCount: number): CreateJobGate {
  if (loading && customerCount === 0) return 'loading';
  if (customerCount === 0) return 'empty';
  return 'ready';
}

export const JobsPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Seed from the short-lived list cache so revisits render instantly
  // instead of flashing a skeleton on every navigation (round 2, bug 8).
  const [jobs, setJobs] = useState<Job[]>(() => getListCache<Job[]>('jobs:list') ?? []);
  const [customers, setCustomers] = useState<Customer[]>(() => getListCache<Customer[]>('customers:list') ?? []);
  const [dnsps, setDnsps] = useState<ReferenceDnsp[]>(
    () => getListCache<{ dnsps: ReferenceDnsp[] }>('reference:list')?.dnsps ?? []
  );
  const [loading, setLoading] = useState(() => getListCache<Job[]>('jobs:list') === null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');

  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'ALL');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(searchParams.get('create') === '1');
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importCsv, setImportCsv] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importPreview, setImportPreview] = useState<CsvPreview<JobImportData> | null>(null);
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);
  const [slowCreate, setSlowCreate] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [form, setForm] = useState({
    customer_id: '',
    source: 'Direct',
    site_address: '',
    suburb: '',
    state: 'NSW' as (typeof AU_STATES)[number],
    postcode: '',
    dnsps_name: '',
    phase_type: 'SINGLE' as 'SINGLE' | 'THREE',
    existing_system_kw: 0,
    notes: '',
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const [jobsRes, custRes, refRes] = await Promise.all([
        apiFetch<{ jobs: Job[] }>('/jobs'),
        apiFetch<{ customers: Customer[] }>('/customers'),
        apiFetch<{ dnsps: ReferenceDnsp[] }>('/reference'),
      ]);
      setJobs(jobsRes.jobs);
      setListCache('jobs:list', jobsRes.jobs);
      setCustomers(custRes.customers);
      setListCache('customers:list', custRes.customers);
      setDnsps(refRes.dnsps);
      setListCache('reference:list', refRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load jobs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep filters in sync when navigating to /jobs?q=... / ?status=... /
  // ?create=1 while already on this page (global search, dashboard cards):
  // React Router reuses this component, so useState initialisers alone
  // would ignore the new URL.
  useEffect(() => {
    setSearch(searchParams.get('q') || '');
    setStatusFilter(searchParams.get('status') || 'ALL');
    if (searchParams.get('create') === '1') setCreateOpen(true);
  }, [searchParams]);

  // The Create Job modal must never decide "no customers" from a list that
  // is still loading (or stale from an earlier visit): refresh the customer
  // list every time the modal opens, so a customer created moments ago —
  // on this page or on /customers — is selectable immediately, no reload.
  const refreshCustomers = useCallback(async () => {
    try {
      const custRes = await apiFetch<{ customers: Customer[] }>('/customers');
      setCustomers(custRes.customers);
      setListCache('customers:list', custRes.customers);
    } catch {
      // Keep the list we already have; the modal still works from cache.
    }
  }, []);

  useEffect(() => {
    if (createOpen) void refreshCustomers();
  }, [createOpen, refreshCustomers]);

  const handleCustomerPick = (customerId: string) => {
    const cust = customers.find((c) => c.id === customerId);
    if (cust) {
      // Postcode-based DNSP default (Ausgrid for Sydney 2000, etc.);
      // fall back to the first DNSP listed for the state when the
      // postcode has no mapped network.
      const suggestedDnsp =
        suggestDnspForPostcode(cust.postcode, dnsps) ??
        dnsps.find((d) => d.state === cust.state)?.dnsps_name ??
        '';
      setForm((prev) => ({
        ...prev,
        customer_id: customerId,
        site_address: cust.address,
        suburb: cust.suburb,
        state: cust.state as (typeof AU_STATES)[number],
        postcode: cust.postcode,
        dnsps_name: suggestedDnsp,
      }));
    } else {
      setForm((prev) => ({ ...prev, customer_id: customerId }));
    }
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const parsed = createJobSchema.safeParse({
      ...form,
      existing_system_kw: Number(form.existing_system_kw) || 0,
    });
    if (!parsed.success) {
      setFormErr(parsed.error.issues[0]?.message || 'Check all required job fields.');
      return;
    }
    setBusy(true);
    setSlowCreate(false);
    // Honest feedback for a genuinely slow first request (cold serverless
    // function + several DB round trips): only appears if the request is
    // actually taking a while — it is not a fake progress bar.
    const slowTimer = setTimeout(() => setSlowCreate(true), 3000);
    try {
      const res = await apiFetch<{ job: Job }>('/jobs', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      invalidateListCache('jobs');
      setCreateOpen(false);
      setSearchParams({});
      navigate(`/jobs/${res.job.id}`);
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Unable to create job.');
    } finally {
      clearTimeout(slowTimer);
      setSlowCreate(false);
      setBusy(false);
    }
  };

  const downloadJobTemplate = () => {
    const blob = new Blob([jobCsvTemplate()], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'solarops-jobs-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportErr(null);
    setImportResult(null);
    try {
      const text = await file.text();
      setImportCsv(text);
      setImportFileName(file.name);
      // Preview only: jobs are linked to existing customers by
      // customer_email (or customer_id). Nothing is created until Import
      // is clicked, and the server re-validates the same CSV text,
      // re-checks the customer belongs to this company, and applies the
      // plan job limit before inserting.
      const existingJobKeys = jobs.flatMap((j) => [
        jobDuplicateKey(j.customer_id, j.site_address, j.postcode),
        ...(j.customer ? [jobDuplicateKey(j.customer.email, j.site_address, j.postcode)] : []),
      ]);
      setImportPreview(
        validateJobCsv(text, {
          knownCustomerEmails: customers.map((c) => c.email),
          knownCustomerIds: customers.map((c) => c.id),
          existingJobKeys,
        })
      );
    } catch {
      setImportErr('Could not read that file. Choose a .csv file and try again.');
    }
  };

  const handleImportCommit = async () => {
    if (!importCsv || !importPreview || importPreview.valid.length === 0) return;
    setImportBusy(true);
    setImportErr(null);
    try {
      const result = await apiFetch<CsvImportResult>('/import/jobs', {
        method: 'POST',
        body: JSON.stringify({ csv: importCsv }),
      });
      setImportResult(result);
      invalidateListCache('jobs');
      await load();
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Job import failed. Nothing was imported by this request.');
    } finally {
      setImportBusy(false);
    }
  };

  const closeImport = () => {
    setImportOpen(false);
    setImportCsv('');
    setImportFileName('');
    setImportPreview(null);
    setImportResult(null);
    setImportErr(null);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      if (statusFilter !== 'ALL' && j.status !== statusFilter) return false;
      if (stateFilter !== 'ALL' && j.state !== stateFilter) return false;
      if (!q) return true;
      const custName = j.customer ? `${j.customer.first_name} ${j.customer.last_name}` : '';
      return `${j.job_number} ${custName} ${j.site_address} ${j.suburb} ${j.postcode} ${j.dnsps_name}`
        .toLowerCase()
        .includes(q);
    });
  }, [jobs, search, statusFilter, stateFilter]);

  const kanbanStages = ['LEAD', 'SURVEY', 'QUOTE', 'CONTRACT', 'DNSP_PENDING', 'DNSP_APPROVED', 'SCHEDULED', 'INSTALLING', 'EVIDENCE_REVIEW', 'STC_READY', 'STC_SUBMITTED', 'HANDOVER_DONE', 'INVOICED', 'PAID'] as const;

  return (
    <div>
      <PageHeader
        title="Jobs Pipeline"
        subtitle="Track every installation from enquiry through DNSP approval, STC submission, and handover."
        actions={
          <>
            <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-xs font-semibold ${
                  viewMode === 'list' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                List
              </button>
              <button
                type="button"
                onClick={() => setViewMode('kanban')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-xs font-semibold ${
                  viewMode === 'kanban' ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Kanban
              </button>
            </div>
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportToCsv(
                    'solarops-jobs.csv',
                    filtered.map((j) => ({
                      job_number: j.job_number,
                      status: j.status,
                      customer: j.customer ? `${j.customer.first_name} ${j.customer.last_name}` : '',
                      site_address: j.site_address,
                      suburb: j.suburb,
                      state: j.state,
                      postcode: j.postcode,
                      dnsp: j.dnsps_name,
                      phase_type: j.phase_type,
                      scheduled_date: j.scheduled_date || '',
                      created_at: j.created_at,
                    }))
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            )}
            <button
              type="button"
              onClick={() => { setImportOpen(true); void refreshCustomers(); }}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Import CSV
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Create Job
            </button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {/* Filter Bar */}
      <div className="mb-5 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input aria-label="Search job number, customer, address, or DNSP"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search job #, customer, address, or DNSP..."
            className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>
        <select aria-label="Filter by stage"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All Stages</option>
          {JOB_STAGE_ORDER.map((s) => (
            <option key={s} value={s}>
              {formatStatusLabel(s)}
            </option>
          ))}
        </select>
        <select aria-label="Filter by state"
          value={stateFilter}
          onChange={(e) => setStateFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="ALL">All States</option>
          {AU_STATES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <TableSkeleton rows={6} cols={6} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Briefcase className="h-6 w-6" />}
          title="No jobs yet"
          description="Create your first job to start quote, DNSP, install and STC in one place."
          actionLabel="Create Job"
          onAction={() => setCreateOpen(true)}
        />
      ) : viewMode === 'list' ? (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4 hidden md:table-cell">Site Address</th>
                <th className="py-3 px-4 hidden lg:table-cell">DNSP / Phase</th>
                <th className="py-3 px-4">Stage</th>
                <th className="py-3 px-4 text-right hidden lg:table-cell">Scheduled</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((j) => (
                <tr
                  key={j.id}
                  onClick={() => navigate(`/jobs/${j.id}`)}
                  className="hover:bg-slate-50 cursor-pointer"
                >
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A] tabular-nums whitespace-nowrap">
                    {j.job_number}
                  </td>
                  <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                    {j.customer ? `${j.customer.first_name} ${j.customer.last_name}` : '—'}
                    {/* Mobile: the address lives under the name so the table
                        fits 375px without horizontal scrolling (round 3,
                        bug 4); the Site Address column is hidden below md. */}
                    <span className="block md:hidden mt-0.5 text-xs font-normal text-slate-500 whitespace-normal">
                      {formatAddressLine({
                        address: j.site_address,
                        suburb: j.suburb,
                        state: j.state,
                        postcode: j.postcode,
                      })}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-slate-600 hidden md:table-cell">
                    {formatAddressLine({
                      address: j.site_address,
                      suburb: j.suburb,
                      state: j.state,
                      postcode: j.postcode,
                    })}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap hidden lg:table-cell">
                    {formatDnspPhase(j.dnsps_name, j.phase_type)}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText status={j.status} />
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap hidden lg:table-cell">
                    {formatDateAU(j.scheduled_date)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {kanbanStages.map((stage) => {
            const stageJobs = filtered.filter((j) => j.status === stage);
            return (
              <div
                key={stage}
                className="w-72 shrink-0 rounded-lg border border-slate-200 bg-slate-100/70 p-3 flex flex-col"
              >
                <div className="flex items-center justify-between pb-2.5 mb-2 border-b border-slate-200">
                  <span className="text-xs font-bold text-[#0B1F3A]">{formatStatusLabel(stage)}</span>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">{stageJobs.length}</span>
                </div>
                <div className="space-y-2.5 flex-1">
                  {stageJobs.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4 text-center">No jobs</p>
                  ) : (
                    stageJobs.map((j) => (
                      <Link
                        key={j.id}
                        to={`/jobs/${j.id}`}
                        className="block rounded-md border border-slate-200 bg-white p-3 hover:border-[#0B1F3A] transition-colors"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-mono font-bold text-[#0B1F3A]">{j.job_number}</span>
                          <span className="text-slate-500">{j.state}</span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-slate-900 truncate">
                          {j.customer ? `${j.customer.first_name} ${j.customer.last_name}` : 'Customer'}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 truncate">
                          {formatAddressLine({
                            address: j.site_address,
                            suburb: j.suburb,
                            state: j.state,
                            postcode: j.postcode,
                          })}
                        </p>
                      </Link>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={createOpen} title="Create New Solar / Battery Job" onClose={() => setCreateOpen(false)}>
        {getCreateJobGate(loading, customers.length) === 'loading' ? (
          <p className="text-sm text-slate-600">Loading customers…</p>
        ) : getCreateJobGate(loading, customers.length) === 'empty' ? (
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              You need at least one real customer before creating a job.
            </p>
            <button
              type="button"
              onClick={() => navigate('/customers')}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white"
            >
              Go to Customers to Add One
            </button>
          </div>
        ) : (
          <form onSubmit={handleCreateJob} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {formErr && (
              <div className="sm:col-span-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {formErr}
              </div>
            )}
            <div className="sm:col-span-2">
              <label htmlFor="jobs-customer" className="block text-xs font-semibold text-slate-700 mb-1">Customer *</label>
              <select id="jobs-customer"
                required
                value={form.customer_id}
                onChange={(e) => handleCustomerPick(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.first_name} {c.last_name} — {c.suburb} {c.state}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="job-site-address" className="block text-xs font-semibold text-slate-700 mb-1">Site Street Address *</label>
              <input
                id="job-site-address"
                required
                value={form.site_address}
                onChange={(e) => setForm({ ...form, site_address: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="jobs-suburb" className="block text-xs font-semibold text-slate-700 mb-1">Suburb *</label>
              <input id="jobs-suburb"
                required
                value={form.suburb}
                onChange={(e) => setForm({ ...form, suburb: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="jobs-state" className="block text-xs font-semibold text-slate-700 mb-1">State *</label>
                <select id="jobs-state"
                  value={form.state}
                  onChange={(e) => setForm({ ...form, state: e.target.value as (typeof AU_STATES)[number] })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {AU_STATES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="jobs-postcode" className="block text-xs font-semibold text-slate-700 mb-1">Postcode *</label>
                <input id="jobs-postcode"
                  required
                  maxLength={4}
                  value={form.postcode}
                  onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="jobs-dnsp-network" className="block text-xs font-semibold text-slate-700 mb-1">DNSP Network</label>
              <select id="jobs-dnsp-network"
                value={form.dnsps_name}
                onChange={(e) => setForm({ ...form, dnsps_name: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="">Select DNSP...</option>
                {dnsps
                  .filter((d) => d.state === form.state)
                  .map((d) => (
                    <option key={d.id} value={d.dnsps_name}>
                      {d.dnsps_name} ({d.state})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor="jobs-supply-phase" className="block text-xs font-semibold text-slate-700 mb-1">Supply Phase *</label>
              <select id="jobs-supply-phase"
                value={form.phase_type}
                onChange={(e) => setForm({ ...form, phase_type: e.target.value as 'SINGLE' | 'THREE' })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="SINGLE">Single Phase</option>
                <option value="THREE">Three Phase</option>
              </select>
            </div>
            <div>
              <label htmlFor="jobs-lead-source" className="block text-xs font-semibold text-slate-700 mb-1">Lead Source</label>
              <input id="jobs-lead-source"
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="jobs-existing-system-kw" className="block text-xs font-semibold text-slate-700 mb-1">Existing System (kW)</label>
              <input id="jobs-existing-system-kw"
                type="number"
                step="0.1"
                min="0"
                value={form.existing_system_kw}
                onChange={(e) => setForm({ ...form, existing_system_kw: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="jobs-job-notes" className="block text-xs font-semibold text-slate-700 mb-1">Job Notes</label>
              <textarea id="jobs-job-notes"
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {slowCreate && (
              <p className="sm:col-span-2 text-xs text-slate-500">
                Still creating — please keep this open. The first request can take a few seconds.
              </p>
            )}
            <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
              >
                {busy ? 'Creating...' : 'Create Job'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={importOpen} title="Import Jobs from CSV" onClose={closeImport}>
        <div className="space-y-4 text-sm text-slate-700">
          <p>
            Download the template, or use a Pylon/OpenSolar-style export — common headers (full name, contact email/phone, installation address, city, postal code) are mapped automatically. Choose the file to preview it.
            Each row must name an existing customer by <span className="font-mono">customer_email</span> (import
            customers first if needed). Nothing is created until you click Import. Rows with errors,
            unknown customers, and rows that duplicate an existing job (same customer and site
            address) are skipped and reported. Imported jobs start at the Lead stage and count
            towards your plan job limit.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadJobTemplate} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Download className="h-3.5 w-3.5" /> Download template
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Upload className="h-3.5 w-3.5" /> Choose CSV file
              <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void handleImportFile(e.target.files?.[0])} />
            </label>
            {importFileName && <span className="self-center text-xs text-slate-500">{importFileName}</span>}
          </div>
          {importErr && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{importErr}</div>}
          {importPreview && !importResult && (
            <div className="space-y-3">
              {importPreview.headerErrors.map((msg) => (
                <div key={msg} className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{msg}</div>
              ))}
              <p className="text-xs font-semibold text-slate-700">
                Preview: {importPreview.totalRows} row(s) — {importPreview.valid.length} ready to import,{' '}
                {importPreview.issues.filter((i) => i.kind === 'duplicate').length} duplicate(s) to skip,{' '}
                {new Set(importPreview.issues.filter((i) => i.kind === 'error').map((i) => i.row)).size} row(s) with errors.
              </p>
              {importPreview.valid.length > 0 && (
                <div className="max-h-48 overflow-auto rounded-md border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead><tr className="bg-slate-50"><th className="px-3 py-2">Row</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Site</th><th className="px-3 py-2">Phase</th></tr></thead>
                    <tbody>
                      {importPreview.valid.slice(0, 20).map(({ row, data }) => (
                        <tr key={row} className="border-t border-slate-100"><td className="px-3 py-1.5">{row}</td><td className="px-3 py-1.5">{data.customer_email || data.customer_id}</td><td className="px-3 py-1.5">{data.site_address}, {data.suburb} {data.state} {data.postcode}</td><td className="px-3 py-1.5">{data.phase_type}</td></tr>
                      ))}
                    </tbody>
                  </table>
                  {importPreview.valid.length > 20 && <p className="px-3 py-2 text-xs text-slate-500">Showing first 20 of {importPreview.valid.length} ready rows.</p>}
                </div>
              )}
              {importPreview.issues.length > 0 && (
                <ul className="max-h-40 space-y-1 overflow-auto rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  {importPreview.issues.slice(0, 50).map((issue, i) => (
                    <li key={i}>Row {issue.row}: {issue.message}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {importResult && (
            <div className="space-y-2 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
              <p>Import finished: {importResult.created} created{importResult.createdJobNumbers?.length ? ` (${importResult.createdJobNumbers.join(', ')})` : ''}, {importResult.skippedDuplicates} duplicate(s) skipped, {importResult.rejected} row(s) rejected, out of {importResult.totalRows}.</p>
              {importResult.issues.length > 0 && (
                <ul className="max-h-40 space-y-1 overflow-auto">
                  {importResult.issues.slice(0, 50).map((issue, i) => <li key={i}>Row {issue.row}: {issue.message}</li>)}
                </ul>
              )}
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={closeImport} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">{importResult ? 'Done' : 'Cancel'}</button>
            {!importResult && (
              <button type="button" disabled={importBusy || !importPreview || importPreview.valid.length === 0} onClick={() => void handleImportCommit()} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50">
                {importBusy ? 'Importing...' : `Import ${importPreview?.valid.length ?? 0} job(s)`}
              </button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

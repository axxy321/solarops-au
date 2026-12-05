import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Briefcase, Download, LayoutGrid, List, Plus, Search } from 'lucide-react';
import { apiFetch, exportToCsv, getListCache, invalidateListCache, setListCache } from '../lib/api.ts';
import { JOB_STAGE_ORDER, type Customer, type Job, type ReferenceDnsp } from '../shared/types.ts';
import { formatAddressLine, formatDnspPhase } from '../shared/format.ts';
import { createJobSchema } from '../shared/validators.ts';
import { suggestDnspForPostcode } from '../shared/compliance.ts';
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
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search job #, customer, address, or DNSP..."
            className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>
        <select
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
        <select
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
                    {j.scheduled_date || '—'}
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Customer *</label>
              <select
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Suburb *</label>
              <input
                required
                value={form.suburb}
                onChange={(e) => setForm({ ...form, suburb: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">State *</label>
                <select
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">Postcode *</label>
                <input
                  required
                  maxLength={4}
                  value={form.postcode}
                  onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">DNSP Network</label>
              <select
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
              <label className="block text-xs font-semibold text-slate-700 mb-1">Supply Phase *</label>
              <select
                value={form.phase_type}
                onChange={(e) => setForm({ ...form, phase_type: e.target.value as 'SINGLE' | 'THREE' })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="SINGLE">Single Phase</option>
                <option value="THREE">Three Phase</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Lead Source</label>
              <input
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Existing System (kW)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={form.existing_system_kw}
                onChange={(e) => setForm({ ...form, existing_system_kw: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Job Notes</label>
              <textarea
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
    </div>
  );
};

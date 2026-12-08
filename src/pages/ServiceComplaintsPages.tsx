import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';
import { AuDateInput, AuDateTimeInput } from '../components/AuDateInput.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Plus, Wrench } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ComplaintRecord, Job, ServiceRecord } from '../shared/types.ts';
import { formatAddressLine } from '../shared/format.ts';
import { EmptyState, ErrorState, Modal, PageHeader, StatusText, TableSkeleton, formatStatusLabel } from '../components/UI.tsx';

export const ServicePage: React.FC = () => {
  const [services, setServices] = useState<Array<ServiceRecord & { job?: Job }>>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    job_id: '',
    service_type: 'WARRANTY_CHECK' as 'WARRANTY_CHECK' | 'BATTERY_HEALTH' | 'INVERTER_REPLACEMENT',
    due_date: new Date().toISOString().slice(0, 10),
    notes: '',
    scheduled_at: '',
    estimated_cost_aud: '',
    warranty_claim_ref: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sRes, jRes] = await Promise.all([
        apiFetch<{ services: Array<ServiceRecord & { job?: Job }> }>('/services'),
        apiFetch<{ jobs: Job[] }>('/jobs'),
      ]);
      setServices(sRes.services);
      setJobs(jRes.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load service jobs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/services', {
        method: 'POST',
        body: JSON.stringify({
          job_id: form.job_id,
          service_type: form.service_type,
          due_date: form.due_date,
          notes: form.notes,
          scheduled_at: form.scheduled_at ? new Date(form.scheduled_at).toISOString() : null,
          estimated_cost_aud: form.estimated_cost_aud === '' ? undefined : Number(form.estimated_cost_aud),
          warranty_claim_ref: form.warranty_claim_ref || undefined,
        }),
      });
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to schedule service.');
    } finally {
      setBusy(false);
    }
  };

  const handleDone = async (id: string) => {
    await apiFetch(`/services/${id}/done`, { method: 'PATCH' });
    await load();
  };

  const handleStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/services/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Service update failed.');
    }
  };

  return (
    <div>
      <PageHeader
        title="Service & Warranty Tracker"
        subtitle="Schedule warranty checks, battery health inspections, and inverter replacements."
        actions={
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]"
          >
            <Plus className="h-4 w-4" />
            Schedule Service
          </button>
        }
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : services.length === 0 ? (
        <EmptyState
          icon={<Wrench className="h-6 w-6" />}
          title="No service tasks yet"
          description="Schedule post-install warranty inspections, battery health checks, or inverter replacements linked to real jobs."
          actionLabel="Schedule Service"
          onAction={() => setOpen(true)}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Service Type</th>
                <th className="py-3 px-4">Due Date</th>
                <th className="py-3 px-4">Visit / Cost</th>
                <th className="py-3 px-4">Notes</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {services.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                    <Link to={`/jobs/${s.job_id}`} className="hover:underline">
                      {s.job?.job_number || s.job_id.slice(0, 8)}
                    </Link>
                  </td>
                  <td className="py-3 px-4 font-medium">{formatStatusLabel(s.service_type)}</td>
                  <td className="py-3 px-4 font-mono text-xs">{formatDateAU(s.due_date)}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {formatDateTimeAU(s.scheduled_at, 'Not scheduled')}
                    {Number(s.estimated_cost_aud || 0) > 0 ? ` · Est $${Number(s.estimated_cost_aud).toFixed(2)}` : ''}
                    {Number(s.actual_cost_aud || 0) > 0 ? ` · Actual $${Number(s.actual_cost_aud).toFixed(2)}` : ''}
                    {s.warranty_claim_ref ? ` · Warranty ${s.warranty_claim_ref}` : ''}
                    {s.assigned_user_id ? ' · Assigned' : ''}
                  </td>
                  <td className="py-3 px-4 text-slate-600">{s.notes || '—'}</td>
                  <td className="py-3 px-4">
                    <StatusText status={s.status} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    {['OPEN', 'SCHEDULED', 'IN_PROGRESS'].includes(s.status) && (
                      <select
                        aria-label="Service status"
                        value={s.status}
                        onChange={(e) => handleStatus(s.id, e.target.value)}
                        className="mr-3 rounded-md border border-slate-300 px-2 py-1 text-xs bg-white"
                      >
                        <option value="OPEN">Open</option>
                        <option value="SCHEDULED">Scheduled</option>
                        <option value="IN_PROGRESS">In progress</option>
                        <option value="CANCELLED">Cancelled</option>
                      </select>
                    )}
                    {s.status !== 'DONE' && s.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => handleDone(s.id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Done
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} title="Schedule Service Task" onClose={() => setOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="service-job" className="block text-xs font-semibold text-slate-700 mb-1">Job *</label>
            <select id="service-job"
              required
              value={form.job_id}
              onChange={(e) => setForm({ ...form, job_id: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Select job...</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.job_number} — {formatAddressLine({ address: j.site_address, suburb: j.suburb, state: j.state, postcode: j.postcode })}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="service-service-type" className="block text-xs font-semibold text-slate-700 mb-1">Service Type *</label>
            <select id="service-service-type"
              value={form.service_type}
              onChange={(e) =>
                setForm({
                  ...form,
                  service_type: e.target.value as 'WARRANTY_CHECK' | 'BATTERY_HEALTH' | 'INVERTER_REPLACEMENT',
                })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="WARRANTY_CHECK">Warranty Check</option>
              <option value="BATTERY_HEALTH">Battery Health Inspection</option>
              <option value="INVERTER_REPLACEMENT">Inverter Replacement</option>
            </select>
          </div>
          <div>
            <label htmlFor="service-due-date" className="block text-xs font-semibold text-slate-700 mb-1">Due Date *</label>
            <AuDateInput id="service-due-date" required value={form.due_date} onChange={(v) => setForm({ ...form, due_date: v })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="service-visit-date-time" className="block text-xs font-semibold text-slate-700 mb-1">Visit Date/Time</label>
              <AuDateTimeInput id="service-visit-date-time" value={form.scheduled_at} onChange={(v) => setForm({ ...form, scheduled_at: v })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="service-estimated-cost-aud" className="block text-xs font-semibold text-slate-700 mb-1">Estimated Cost (AUD)</label>
              <input id="service-estimated-cost-aud" type="number" min="0" step="0.01" value={form.estimated_cost_aud} onChange={(e) => setForm({ ...form, estimated_cost_aud: e.target.value })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>
          <div>
            <label htmlFor="service-warranty-claim-reference" className="block text-xs font-semibold text-slate-700 mb-1">Warranty Claim Reference</label>
            <input id="service-warranty-claim-reference" value={form.warranty_claim_ref} onChange={(e) => setForm({ ...form, warranty_claim_ref: e.target.value })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="service-notes" className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <textarea id="service-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white"
            >
              Save Service
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export const ComplaintsPage: React.FC = () => {
  const [complaints, setComplaints] = useState<Array<ComplaintRecord & { job?: Job }>>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    job_id: '',
    category: 'Installation Workmanship',
    description: '',
    coordinator_name: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [cRes, jRes] = await Promise.all([
        apiFetch<{ complaints: Array<ComplaintRecord & { job?: Job }> }>('/complaints'),
        apiFetch<{ jobs: Job[] }>('/jobs'),
      ]);
      setComplaints(cRes.complaints);
      setJobs(jRes.jobs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load NETCC complaints.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/complaints', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          job_id: form.job_id || null,
        }),
      });
      setOpen(false);
      setForm({ job_id: '', category: 'Installation Workmanship', description: '', coordinator_name: '' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to log complaint.');
    } finally {
      setBusy(false);
    }
  };

  const handleResolve = async (id: string) => {
    await apiFetch(`/complaints/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'RESOLVED', resolution_notes: 'Resolved and closed.' }),
    });
    await load();
  };

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div>
      <PageHeader
        title="NETCC Complaints Register"
        subtitle="Automatically calculates NETCC 15 business day response due date and 25 business day final resolution deadline."
        actions={
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]"
          >
            <Plus className="h-4 w-4" />
            Log Complaint
          </button>
        }
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : complaints.length === 0 ? (
        <EmptyState
          icon={<AlertCircle className="h-6 w-6" />}
          title="No complaints logged"
          description="Log customer complaints here to track NETCC 15-day response and 25-day final resolution compliance deadlines."
          actionLabel="Log Complaint"
          onAction={() => setOpen(true)}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job / Category</th>
                <th className="py-3 px-4">Description</th>
                <th className="py-3 px-4">Coordinator</th>
                <th className="py-3 px-4">15-Day Response Due</th>
                <th className="py-3 px-4">25-Day Final Due</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {complaints.map((c) => {
                const isOverdue = c.status !== 'RESOLVED' && c.response_due_date < todayIso;
                return (
                  <tr key={c.id} className={isOverdue ? 'bg-red-50/70' : 'hover:bg-slate-50'}>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">{formatStatusLabel(c.category)}</div>
                      {c.job && (
                        <Link to={`/jobs/${c.job.id}`} className="font-mono text-xs text-[#0B1F3A] hover:underline">
                          {c.job.job_number}
                        </Link>
                      )}
                    </td>
                    <td className="py-3 px-4 text-slate-600 max-w-xs">{c.description}</td>
                    <td className="py-3 px-4 font-medium">{c.coordinator_name}</td>
                    <td
                      className={`py-3 px-4 font-mono text-xs tabular-nums ${
                        isOverdue ? 'font-bold text-red-700' : 'text-slate-700'
                      }`}
                    >
                      {formatDateAU(c.response_due_date)} {isOverdue ? '(OVERDUE)' : ''}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums">{formatDateAU(c.final_due_date)}</td>
                    <td className="py-3 px-4">
                      <StatusText status={c.status} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      {c.status !== 'RESOLVED' && (
                        <button
                          type="button"
                          onClick={() => handleResolve(c.id)}
                          className="text-xs font-semibold text-emerald-700 hover:underline"
                        >
                          Mark Resolved
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={open} title="Log NETCC Customer Complaint" onClose={() => setOpen(false)}>
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="service-related-job-optional" className="block text-xs font-semibold text-slate-700 mb-1">Related Job (optional)</label>
            <select id="service-related-job-optional"
              value={form.job_id}
              onChange={(e) => setForm({ ...form, job_id: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">General company complaint</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.job_number} — {formatAddressLine({ address: j.site_address, suburb: j.suburb, state: j.state, postcode: j.postcode })}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="service-category" className="block text-xs font-semibold text-slate-700 mb-1">Category *</label>
            <input id="service-category"
              required
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="service-assigned-coordinator-name" className="block text-xs font-semibold text-slate-700 mb-1">Assigned Coordinator Name *</label>
            <input id="service-assigned-coordinator-name"
              required
              value={form.coordinator_name}
              onChange={(e) => setForm({ ...form, coordinator_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="service-description" className="block text-xs font-semibold text-slate-700 mb-1">Description *</label>
            <textarea id="service-description"
              required
              rows={3}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white"
            >
              Log Complaint
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Plus, Search, Trash2, Users } from 'lucide-react';
import { apiFetch, exportToCsv, getListCache, invalidateListCache, setListCache } from '../lib/api.ts';
import type { Customer } from '../shared/types.ts';
import { formatAddressLine } from '../shared/format.ts';
import { customerSchema } from '../shared/validators.ts';
import { ConfirmModal, EmptyState, ErrorState, Modal, PageHeader, TableSkeleton } from '../components/UI.tsx';

const AU_STATES = ['NSW', 'QLD', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;

export const CustomersPage: React.FC = () => {
  // Seed from the short-lived list cache so revisits render instantly
  // instead of flashing a skeleton on every navigation (round 2, bug 8).
  const [customers, setCustomers] = useState<Customer[]>(() => getListCache<Customer[]>('customers:list') ?? []);
  const [loading, setLoading] = useState(() => getListCache<Customer[]>('customers:list') === null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);

  const [form, setForm] = useState({
    first_name: '',
    last_name: '',
    email: '',
    phone: '',
    address: '',
    suburb: '',
    state: 'NSW' as (typeof AU_STATES)[number],
    postcode: '',
    property_type: 'RESIDENTIAL' as 'RESIDENTIAL' | 'COMMERCIAL' | 'STRATA' | 'RURAL',
    notes: '',
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ customers: Customer[] }>('/customers');
      setCustomers(res.customers);
      setListCache('customers:list', res.customers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load customers.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return customers.filter((c) => {
      if (stateFilter !== 'ALL' && c.state !== stateFilter) return false;
      if (!q) return true;
      return `${c.first_name} ${c.last_name} ${c.email} ${c.phone} ${c.address} ${c.suburb} ${c.postcode}`
        .toLowerCase()
        .includes(q);
    });
  }, [customers, search, stateFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormErr(null);
    const parsed = customerSchema.safeParse(form);
    if (!parsed.success) {
      setFormErr(parsed.error.issues[0]?.message || 'Check required fields.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/customers', { method: 'POST', body: JSON.stringify(parsed.data) });
      invalidateListCache('customers');
      setCreateOpen(false);
      setForm({
        first_name: '',
        last_name: '',
        email: '',
        phone: '',
        address: '',
        suburb: '',
        state: 'NSW',
        postcode: '',
        property_type: 'RESIDENTIAL',
        notes: '',
      });
      await load();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to create customer.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/customers/${deleteTarget.id}`, { method: 'DELETE' });
      invalidateListCache('customers');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive customer.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Customers"
        subtitle="Property owners and site contacts linked to installation jobs."
        actions={
          <>
            {filtered.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportToCsv(
                    'solarops-customers.csv',
                    filtered.map((c) => ({
                      first_name: c.first_name,
                      last_name: c.last_name,
                      email: c.email,
                      phone: c.phone,
                      address: c.address,
                      suburb: c.suburb,
                      state: c.state,
                      postcode: c.postcode,
                      property_type: c.property_type,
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
              Add Customer
            </button>
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {/* Filter Bar */}
      <div className="mb-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, email, suburb, or postcode..."
            className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>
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
        <TableSkeleton rows={5} cols={5} />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="h-6 w-6" />}
          title="No customers yet"
          description="Add a homeowner or property contact first, then link them to solar and battery installation jobs."
          actionLabel="Add Customer"
          onAction={() => setCreateOpen(true)}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4">Address</th>
                <th className="py-3 px-4">Property Type</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                    {c.first_name} {c.last_name}
                  </td>
                  <td className="py-3 px-4 text-slate-600">
                    <div>{c.email}</div>
                    <div className="text-xs text-slate-500 font-mono tabular-nums">{c.phone}</div>
                  </td>
                  <td className="py-3 px-4 text-slate-600">
                    {formatAddressLine({
                      address: c.address,
                      suburb: c.suburb,
                      state: c.state,
                      postcode: c.postcode,
                    })}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">{c.property_type}</td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      title="Archive customer"
                      className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={createOpen} title="Add Customer" onClose={() => setCreateOpen(false)}>
        {formErr && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formErr}</div>
        )}
        <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">First Name *</label>
            <input
              required
              value={form.first_name}
              onChange={(e) => setForm({ ...form, first_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Last Name *</label>
            <input
              required
              value={form.last_name}
              onChange={(e) => setForm({ ...form, last_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
            <input
              required
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Phone *</label>
            <input
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Street Address *</label>
            <input
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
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
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Property Type</label>
            <select
              value={form.property_type}
              onChange={(e) =>
                setForm({
                  ...form,
                  property_type: e.target.value as 'RESIDENTIAL' | 'COMMERCIAL' | 'STRATA' | 'RURAL',
                })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="RESIDENTIAL">Residential</option>
              <option value="COMMERCIAL">Commercial</option>
              <option value="STRATA">Strata</option>
              <option value="RURAL">Rural</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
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
              {busy ? 'Saving...' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Archive Customer"
        description={`Soft-delete ${deleteTarget?.first_name} ${deleteTarget?.last_name}? This action is logged in the audit trail.`}
        confirmLabel="Archive Customer"
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
      />
    </div>
  );
};

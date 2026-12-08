import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Pencil, Plus, Search, Trash2, Upload, Users } from 'lucide-react';
import { apiFetch, exportToCsv, getListCache, setListCache } from '../lib/api.ts';
import { applyCustomerCreate, applyCustomerDelete, applyCustomerUpdate } from '../lib/customerList.ts';
import type { Customer } from '../shared/types.ts';
import { formatAddressLine } from '../shared/format.ts';
import { customerSchema } from '../shared/validators.ts';
import {
  customerCsvTemplate,
  validateCustomerCsv,
  type CsvImportResult,
  type CsvPreview,
  type CustomerImportData,
} from '../shared/csvImport.ts';
import { ConfirmModal, EmptyState, ErrorState, Modal, PageHeader, TableSkeleton, formatStatusLabel } from '../components/UI.tsx';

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
  const [editTarget, setEditTarget] = useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [busy, setBusy] = useState(false);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importCsv, setImportCsv] = useState('');
  const [importFileName, setImportFileName] = useState('');
  const [importPreview, setImportPreview] = useState<CsvPreview<CustomerImportData> | null>(null);
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importErr, setImportErr] = useState<string | null>(null);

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

  const resetForm = () => {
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
  };

  const closeForm = () => {
    setCreateOpen(false);
    setEditTarget(null);
    setFormErr(null);
    resetForm();
  };

  // Customer detail / edit (round 3, bug 9): clicking a name used to do
  // nothing — there was no detail view at all, only Archive. The name now
  // opens this edit form prefilled with the stored record, so details
  // (including addresses mangled by the old input bug) can be corrected.
  const openEdit = (c: Customer) => {
    setForm({
      first_name: c.first_name,
      last_name: c.last_name,
      email: c.email,
      phone: c.phone,
      address: c.address,
      suburb: c.suburb,
      state: c.state as (typeof AU_STATES)[number],
      postcode: c.postcode,
      property_type: c.property_type as 'RESIDENTIAL' | 'COMMERCIAL' | 'STRATA' | 'RURAL',
      notes: c.notes || '',
    });
    setFormErr(null);
    setEditTarget(c);
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setFormErr(null);
    const parsed = customerSchema.safeParse(form);
    if (!parsed.success) {
      setFormErr(parsed.error.issues[0]?.message || 'Check required fields.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ customer: Customer }>(`/customers/${editTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify(parsed.data),
      });
      // Optimistic (round 4, bug 2): show the saved record immediately
      // instead of waiting seconds for the refetch — the returned record
      // is the server's own truth, and the background load reconciles.
      const updated = res.customer ?? { ...editTarget, ...parsed.data };
      const next = applyCustomerUpdate(customers, updated);
      setCustomers(next);
      setListCache('customers:list', next);
      closeForm();
      await load();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Failed to update customer.');
    } finally {
      setBusy(false);
    }
  };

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
      const res = await apiFetch<{ customer: Customer }>('/customers', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      // Optimistic (round 4, bug 2): the new customer is usable at once.
      if (res.customer) {
        const next = applyCustomerCreate(customers, res.customer);
        setCustomers(next);
        setListCache('customers:list', next);
      }
      closeForm();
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
      // Optimistic (round 4, bug 2): drop the row at once.
      const next = applyCustomerDelete(customers, deleteTarget.id);
      setCustomers(next);
      setListCache('customers:list', next);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to archive customer.');
    } finally {
      setBusy(false);
    }
  };

  const downloadCustomerTemplate = () => {
    const blob = new Blob([customerCsvTemplate()], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'solarops-customers-template.csv';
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
      // Preview only: nothing is created until Import is clicked, and the
      // server re-validates the same CSV text before inserting.
      setImportPreview(validateCustomerCsv(text, { existingEmails: customers.map((c) => c.email) }));
    } catch {
      setImportErr('Could not read that file. Choose a .csv file and try again.');
    }
  };

  const handleImportCommit = async () => {
    if (!importCsv || !importPreview || importPreview.valid.length === 0) return;
    setImportBusy(true);
    setImportErr(null);
    try {
      const result = await apiFetch<CsvImportResult>('/import/customers', {
        method: 'POST',
        body: JSON.stringify({ csv: importCsv }),
      });
      setImportResult(result);
      await load();
    } catch (err) {
      setImportErr(err instanceof Error ? err.message : 'Customer import failed. Nothing was imported by this request.');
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
              onClick={() => setImportOpen(true)}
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
          <input aria-label="Filter by name, email, suburb, or postcode"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, email, suburb, or postcode..."
            className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
          />
        </div>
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
        <>
          {/* Phone layout (round 6): stacked cards instead of a table whose
              Contact/Actions columns fell off the right edge and needed
              sideways scrolling. Name, contact details, Edit and Archive
              all stay inside the viewport at 375px and 540px. */}
          <div className="space-y-3 md:hidden">
            {filtered.map((c) => (
              <article key={c.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      title="View / edit customer"
                      className="text-left font-semibold text-[#0B1F3A] underline decoration-slate-300 underline-offset-2 cursor-pointer hover:decoration-[#0B1F3A] break-words"
                    >
                      {c.first_name} {c.last_name}
                    </button>
                    <p className="mt-1 text-xs text-slate-500 break-words">
                      {formatAddressLine({
                        address: c.address,
                        suburb: c.suburb,
                        state: c.state,
                        postcode: c.postcode,
                      })}
                    </p>
                    <p className="mt-2 text-sm text-slate-700 [overflow-wrap:anywhere]">{c.email}</p>
                    <p className="text-xs text-slate-500 font-mono tabular-nums break-all">{c.phone}</p>
                    <p className="mt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      {formatStatusLabel(c.property_type)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      title="View / edit customer"
                      className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(c)}
                      title="Archive customer"
                      className="inline-flex items-center justify-center gap-1 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Archive
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <div className="hidden rounded-lg border border-slate-200 bg-white overflow-x-auto md:block">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Name</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4 hidden md:table-cell">Address</th>
                  <th className="py-3 px-4 hidden lg:table-cell">Property Type</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="py-3 px-4 font-semibold text-slate-900">
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        title="View / edit customer"
                        className="text-left font-semibold text-[#0B1F3A] underline decoration-slate-300 underline-offset-2 cursor-pointer hover:decoration-[#0B1F3A] break-words"
                      >
                        {c.first_name} {c.last_name}
                      </button>
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      <div className="[overflow-wrap:anywhere]">{c.email}</div>
                      <div className="text-xs text-slate-500 font-mono tabular-nums">{c.phone}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600 hidden md:table-cell">
                      {formatAddressLine({
                        address: c.address,
                        suburb: c.suburb,
                        state: c.state,
                        postcode: c.postcode,
                      })}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 hidden lg:table-cell">{formatStatusLabel(c.property_type)}</td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(c)}
                        title="Archive customer"
                        aria-label={`Archive customer ${c.first_name} ${c.last_name}`}
                        className="flex min-h-11 min-w-11 items-center justify-center rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Modal
        open={createOpen || editTarget !== null}
        title={editTarget ? 'Edit Customer' : 'Add Customer'}
        onClose={closeForm}
      >
        {formErr && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{formErr}</div>
        )}
        <form onSubmit={editTarget ? handleUpdate : handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="cust-first-name" className="block text-xs font-semibold text-slate-700 mb-1">First Name *</label>
            <input
              id="cust-first-name"
              required
              value={form.first_name}
              onChange={(e) => setForm({ ...form, first_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="cust-last-name" className="block text-xs font-semibold text-slate-700 mb-1">Last Name *</label>
            <input
              id="cust-last-name"
              required
              value={form.last_name}
              onChange={(e) => setForm({ ...form, last_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="cust-email" className="block text-xs font-semibold text-slate-700 mb-1">Email *</label>
            <input
              id="cust-email"
              required
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="cust-phone" className="block text-xs font-semibold text-slate-700 mb-1">Phone *</label>
            <input
              id="cust-phone"
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cust-address" className="block text-xs font-semibold text-slate-700 mb-1">Street Address *</label>
            <input
              id="cust-address"
              required
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="cust-suburb" className="block text-xs font-semibold text-slate-700 mb-1">Suburb *</label>
            <input
              id="cust-suburb"
              required
              value={form.suburb}
              onChange={(e) => setForm({ ...form, suburb: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="cust-state" className="block text-xs font-semibold text-slate-700 mb-1">State *</label>
              <select
              id="cust-state"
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
              <label htmlFor="cust-postcode" className="block text-xs font-semibold text-slate-700 mb-1">Postcode *</label>
              <input
              id="cust-postcode"
                required
                maxLength={4}
                value={form.postcode}
                onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="cust-property-type" className="block text-xs font-semibold text-slate-700 mb-1">Property Type</label>
            <select
              id="cust-property-type"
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
            <label htmlFor="cust-notes" className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <textarea
              id="cust-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeForm}
              className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
            >
              {busy ? 'Saving...' : editTarget ? 'Save Changes' : 'Save Customer'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} title="Import Customers from CSV" onClose={closeImport}>
        <div className="space-y-4 text-sm text-slate-700">
          <p>
            Download the template, or use a Pylon/OpenSolar-style export — common headers (full name, contact email/phone, installation address, city, postal code) are mapped automatically. Choose the file to preview it.
            Nothing is created until you click Import. Rows with errors, and rows whose email already
            exists in your company or earlier in the file, are skipped and reported — existing
            customers are never overwritten.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={downloadCustomerTemplate} className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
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
                    <thead><tr className="bg-slate-50"><th className="px-3 py-2">Row</th><th className="px-3 py-2">Name</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Suburb</th></tr></thead>
                    <tbody>
                      {importPreview.valid.slice(0, 20).map(({ row, data }) => (
                        <tr key={row} className="border-t border-slate-100"><td className="px-3 py-1.5">{row}</td><td className="px-3 py-1.5">{data.first_name} {data.last_name}</td><td className="px-3 py-1.5">{data.email}</td><td className="px-3 py-1.5">{data.suburb} {data.state} {data.postcode}</td></tr>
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
              <p>Import finished: {importResult.created} created, {importResult.skippedDuplicates} duplicate(s) skipped, {importResult.rejected} row(s) rejected, out of {importResult.totalRows}.</p>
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
                {importBusy ? 'Importing...' : `Import ${importPreview?.valid.length ?? 0} customer(s)`}
              </button>
            )}
          </div>
        </div>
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

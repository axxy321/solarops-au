import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';
import { AuDateTimeInput } from '../components/AuDateInput.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatAud } from '../lib/api.ts';
import { ErrorState, PageHeader, TableSkeleton } from '../components/UI.tsx';

type Row = Record<string, any>;
type Payload = {
  migrationRequired?: boolean;
  tasks: Row[]; communications: Row[]; scheduleEvents: Row[]; inventory: Row[]; reservations: Row[];
  deadlines: Row[]; reports: Record<string, any>; designChecks: Row[];
};

const empty: Payload = { tasks: [], communications: [], scheduleEvents: [], inventory: [], reservations: [], deadlines: [], reports: {}, designChecks: [] };
const input = 'w-full rounded-md border border-slate-300 px-3 py-2 text-sm';
const btn = 'rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';

export const OperationsPage: React.FC = () => {
  const [data, setData] = useState<Payload>(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [task, setTask] = useState({ title: '', due_at: '', notes: '' });
  const [comm, setComm] = useState({ channel: 'NOTE', subject: '', body: '', recipient: '' });
  const [event, setEvent] = useState({ title: '', starts_at: '', ends_at: '', location: '' });
  const [item, setItem] = useState({ name: '', sku: '', quantity_on_hand: 0, unit_cost_aud: 0, supplier: '' });

  const load = useCallback(async () => {
    setError(null);
    try { setData({ ...empty, ...(await apiFetch<Payload>('/operations')) }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Failed to load operations.'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (path: string, body: unknown, msg: string) => {
    setError(null); setNotice(null);
    try { await apiFetch(path, { method: 'POST', body: JSON.stringify(body) }); setNotice(msg); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Save failed.'); }
  };

  if (loading) return <><PageHeader title="Operations" subtitle="Tasks, schedule, inventory, deadlines and reporting." /><TableSkeleton /></>;
  return (
    <div>
      <PageHeader title="Operations" subtitle="Lead follow-ups, communications, crew schedule, inventory, compliance deadlines and reporting." />
      {error && <ErrorState message={error} onRetry={load} />}
      {notice && <div className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
      {data.migrationRequired && <div className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Database migration 002 is required before tasks, communications, scheduling and inventory can be saved. Existing job data remains available.</div>}

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Open tasks', data.reports.openTasks ?? data.tasks.filter((t) => t.status === 'OPEN').length],
          ['Receivables', formatAud(data.reports.receivablesAud ?? 0)],
          ['Overdue invoices', data.reports.overdueInvoices ?? 0],
          ['STC ageing value', formatAud(data.reports.stcAgeingValueAud ?? 0)],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold text-[#0B1F3A]">{value}</p></div>)}
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Lead tasks & follow-ups</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('/operations/tasks', { ...task, due_at: new Date(task.due_at).toISOString() }, 'Task saved.'); }}>
            <input required className={input} placeholder="Follow up quote / call customer" value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} />
            <AuDateTimeInput required value={task.due_at} onChange={(v) => setTask({ ...task, due_at: v })} className={input} />
            <textarea className={input} placeholder="Notes" value={task.notes} onChange={(e) => setTask({ ...task, notes: e.target.value })} />
            <button className={btn}>Add task</button>
          </form>
          <ul className="mt-5 space-y-2 text-sm">{data.tasks.map((t) => <li key={t.id} className="flex justify-between gap-3 border-t border-slate-100 pt-2"><span>{t.title}</span><span className="text-slate-500">{t.status} · {formatDateTimeAU(t.due_at)}</span></li>)}</ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Communication log</h2>
          <p className="mt-1 text-xs text-slate-500">Records contact history. SMS sending is not connected; do not treat a logged SMS as sent.</p>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('/operations/communications', comm, 'Communication logged.'); }}>
            <select className={input} value={comm.channel} onChange={(e) => setComm({ ...comm, channel: e.target.value })}>{['NOTE','PHONE','EMAIL','SMS','PORTAL'].map((c) => <option key={c}>{c}</option>)}</select>
            <input className={input} placeholder="Subject" value={comm.subject} onChange={(e) => setComm({ ...comm, subject: e.target.value })} />
            <input className={input} placeholder="Recipient" value={comm.recipient} onChange={(e) => setComm({ ...comm, recipient: e.target.value })} />
            <textarea required className={input} placeholder="What was discussed?" value={comm.body} onChange={(e) => setComm({ ...comm, body: e.target.value })} />
            <button className={btn}>Log communication</button>
          </form>
          <ul className="mt-5 space-y-2 text-sm">{data.communications.slice(0, 10).map((c) => <li key={c.id} className="border-t border-slate-100 pt-2"><strong>{c.channel}</strong> {c.subject} — {c.body}</li>)}</ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Calendar & crew schedule</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('/operations/schedule-events', { ...event, starts_at: new Date(event.starts_at).toISOString(), ends_at: new Date(event.ends_at).toISOString(), crew_user_ids: [] }, 'Schedule event saved.'); }}>
            <input required className={input} placeholder="Install / site visit" value={event.title} onChange={(e) => setEvent({ ...event, title: e.target.value })} />
            <div className="grid gap-3 sm:grid-cols-2"><AuDateTimeInput required value={event.starts_at} onChange={(v) => setEvent({ ...event, starts_at: v })} className={input} /><AuDateTimeInput required value={event.ends_at} onChange={(v) => setEvent({ ...event, ends_at: v })} className={input} /></div>
            <input className={input} placeholder="Location" value={event.location} onChange={(e) => setEvent({ ...event, location: e.target.value })} />
            <button className={btn}>Add event</button>
          </form>
          <ul className="mt-5 space-y-2 text-sm">{data.scheduleEvents.map((e) => <li key={e.id} className="border-t border-slate-100 pt-2">{e.title} · {formatDateTimeAU(e.starts_at)}</li>)}</ul>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Inventory</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('/operations/inventory', { ...item, quantity_on_hand: Number(item.quantity_on_hand), unit_cost_aud: Number(item.unit_cost_aud) }, 'Inventory item saved.'); }}>
            <input required className={input} placeholder="Item name" value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} />
            <div className="grid gap-3 sm:grid-cols-3"><input className={input} placeholder="SKU" value={item.sku} onChange={(e) => setItem({ ...item, sku: e.target.value })} /><input type="number" min="0" className={input} aria-label="Quantity on hand" value={item.quantity_on_hand} onChange={(e) => setItem({ ...item, quantity_on_hand: Number(e.target.value) })} /><input type="number" min="0" step="0.01" className={input} aria-label="Unit cost AUD" value={item.unit_cost_aud} onChange={(e) => setItem({ ...item, unit_cost_aud: Number(e.target.value) })} /></div>
            <input className={input} placeholder="Supplier" value={item.supplier} onChange={(e) => setItem({ ...item, supplier: e.target.value })} />
            <button className={btn}>Add inventory</button>
          </form>
          <ul className="mt-5 space-y-2 text-sm">{data.inventory.map((i) => <li key={i.id} className="flex justify-between border-t border-slate-100 pt-2"><span>{i.name}</span><span>{Number(i.quantity_on_hand) - Number(i.quantity_reserved || 0)} available · {formatAud(i.unit_cost_aud)}</span></li>)}</ul>
        </section>
      </div>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-[#0B1F3A]">DNSP / STC / scheme deadline queue</h2>
        {data.deadlines.length === 0 ? <p className="mt-3 text-sm text-slate-600">No open deadline items.</p> : <ul className="mt-4 space-y-2 text-sm">{data.deadlines.map((d, i) => <li key={`${d.type}-${d.jobId}-${i}`} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2"><span><strong>{d.type}</strong> {d.jobNumber} — {d.label}</span><span className="text-slate-500">{d.dueDate ? formatDateAU(d.dueDate) : 'No date'} · {d.status}</span></li>)}</ul>}
      </section>
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-[#0B1F3A]">Design checks needing attention</h2>
        {data.designChecks.length === 0 ? <p className="mt-3 text-sm text-slate-600">No design warnings from recorded data.</p> : <ul className="mt-4 space-y-2 text-sm">{data.designChecks.map((d, i) => <li key={i} className="border-t border-slate-100 pt-2">{d.jobNumber}: {d.message}</li>)}</ul>}
      </section>
    </div>
  );
};

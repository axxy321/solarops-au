import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';
import { AuDateTimeInput } from '../components/AuDateInput.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch, formatAud } from '../lib/api.ts';
import { ErrorState, formatStatusLabel, PageHeader, TableSkeleton } from '../components/UI.tsx';

type Row = Record<string, any>;
type Payload = {
  migrationRequired?: boolean;
  tasks: Row[]; communications: Row[]; scheduleEvents: Row[]; inventory: Row[]; reservations: Row[];
  deadlines: Row[]; reports: Record<string, any>; designChecks: Row[];
};

const empty: Payload = { tasks: [], communications: [], scheduleEvents: [], inventory: [], reservations: [], deadlines: [], reports: {}, designChecks: [] };
const input = 'min-h-11 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#0B1F3A] focus:outline-none focus:ring-2 focus:ring-[#0B1F3A]/20';
const btn = 'inline-flex min-h-11 items-center justify-center rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:cursor-not-allowed disabled:opacity-50';
const labelCls = 'block text-xs font-semibold text-slate-700';
const emptyCls = 'mt-5 border-t border-slate-100 pt-4 text-sm text-slate-500';

const Field: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block">
    <span className={labelCls}>{label}</span>
    <span className="mt-1 block">{children}</span>
  </label>
);

function toIsoOrNull(value: string): string | null {
  const d = new Date(value);
  return value && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}

export const OperationsPage: React.FC = () => {
  const [data, setData] = useState<Payload>(empty);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyForm, setBusyForm] = useState<string | null>(null);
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

  const post = async (form: string, path: string, body: unknown, msg: string, reset: () => void) => {
    if (busyForm) return;
    setError(null); setNotice(null); setBusyForm(form);
    try {
      await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
      reset();
      setNotice(msg);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Save failed. Please try again.'); }
    finally { setBusyForm(null); }
  };

  if (loading) return <><PageHeader title="Operations" subtitle="Tasks, schedule, inventory, deadlines and reporting." /><TableSkeleton /></>;
  return (
    <div>
      <PageHeader title="Operations" subtitle="Lead follow-ups, communications, crew schedule, inventory, compliance deadlines and reporting." />
      {error && <div className="mb-5"><ErrorState message={error} onRetry={load} /></div>}
      {notice && <div role="status" className="mb-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
      {data.migrationRequired && <div role="status" className="mb-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Tasks, communications, scheduling and inventory are not available yet on this workspace. Existing job data remains available — please contact SolarOps AU support.</div>}

      <section aria-label="Operations summary" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Open tasks', data.reports.openTasks ?? data.tasks.filter((t) => t.status === 'OPEN').length],
          ['Receivables', formatAud(data.reports.receivablesAud ?? 0)],
          ['Overdue invoices', data.reports.overdueInvoices ?? 0],
          ['STC ageing value', formatAud(data.reports.stcAgeingValueAud ?? 0)],
        ].map(([label, value]) => <div key={String(label)} className="rounded-xl border border-slate-200 bg-white p-5"><p className="text-xs font-semibold text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold tabular-nums text-[#0B1F3A]">{value}</p></div>)}
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Lead tasks &amp; follow-ups</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); const due = toIsoOrNull(task.due_at); if (!due) { setError('Enter a valid due date and time for the task.'); return; } void post('task', '/operations/tasks', { ...task, due_at: due }, 'Task saved.', () => setTask({ title: '', due_at: '', notes: '' })); }}>
            <Field label="Task"><input required className={input} placeholder="Follow up quote / call customer" value={task.title} onChange={(e) => setTask({ ...task, title: e.target.value })} /></Field>
            <Field label="Due date and time"><AuDateTimeInput required aria-label="Task due date and time" value={task.due_at} onChange={(v) => setTask({ ...task, due_at: v })} className={input} /></Field>
            <Field label="Notes (optional)"><textarea className={input} rows={2} value={task.notes} onChange={(e) => setTask({ ...task, notes: e.target.value })} /></Field>
            <button type="submit" disabled={busyForm !== null} className={btn}>{busyForm === 'task' ? 'Saving…' : 'Add task'}</button>
          </form>
          {data.tasks.length === 0 ? <p className={emptyCls}>No tasks yet. Add a follow-up above.</p> : <ul className="mt-5 space-y-2 text-sm">{data.tasks.map((t) => <li key={t.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2"><span className="min-w-0 break-words">{t.title}</span><span className="text-slate-500">{formatStatusLabel(String(t.status ?? ''))} · {formatDateTimeAU(t.due_at)}</span></li>)}</ul>}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Communication log</h2>
          <p className="mt-1 text-xs text-slate-500">Records contact history. SMS sending is not connected; do not treat a logged SMS as sent.</p>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('comm', '/operations/communications', comm, 'Communication logged.', () => setComm({ channel: 'NOTE', subject: '', body: '', recipient: '' })); }}>
            <Field label="Channel"><select className={input} value={comm.channel} onChange={(e) => setComm({ ...comm, channel: e.target.value })}>{['NOTE','PHONE','EMAIL','SMS','PORTAL'].map((c) => <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>)}</select></Field>
            <Field label="Subject (optional)"><input className={input} value={comm.subject} onChange={(e) => setComm({ ...comm, subject: e.target.value })} /></Field>
            <Field label="Recipient (optional)"><input className={input} autoComplete="off" value={comm.recipient} onChange={(e) => setComm({ ...comm, recipient: e.target.value })} /></Field>
            <Field label="What was discussed?"><textarea required className={input} rows={3} value={comm.body} onChange={(e) => setComm({ ...comm, body: e.target.value })} /></Field>
            <button type="submit" disabled={busyForm !== null} className={btn}>{busyForm === 'comm' ? 'Saving…' : 'Log communication'}</button>
          </form>
          {data.communications.length === 0 ? <p className={emptyCls}>No communications logged yet.</p> : <ul className="mt-5 space-y-2 text-sm">{data.communications.slice(0, 10).map((c) => <li key={c.id} className="break-words border-t border-slate-100 pt-2"><strong>{formatStatusLabel(String(c.channel ?? ''))}</strong>{c.subject ? ` ${c.subject}` : ''} — {c.body}</li>)}</ul>}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Calendar &amp; crew schedule</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); const starts = toIsoOrNull(event.starts_at); const ends = toIsoOrNull(event.ends_at); if (!starts || !ends) { setError('Enter valid start and end dates and times for the event.'); return; } if (new Date(ends) <= new Date(starts)) { setError('Event end must be after its start.'); return; } void post('event', '/operations/schedule-events', { ...event, starts_at: starts, ends_at: ends, crew_user_ids: [] }, 'Schedule event saved.', () => setEvent({ title: '', starts_at: '', ends_at: '', location: '' })); }}>
            <Field label="Event"><input required className={input} placeholder="Install / site visit" value={event.title} onChange={(e) => setEvent({ ...event, title: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Starts"><AuDateTimeInput required aria-label="Event start date and time" value={event.starts_at} onChange={(v) => setEvent({ ...event, starts_at: v })} className={input} /></Field>
              <Field label="Ends"><AuDateTimeInput required aria-label="Event end date and time" value={event.ends_at} onChange={(v) => setEvent({ ...event, ends_at: v })} className={input} /></Field>
            </div>
            <Field label="Location (optional)"><input className={input} value={event.location} onChange={(e) => setEvent({ ...event, location: e.target.value })} /></Field>
            <button type="submit" disabled={busyForm !== null} className={btn}>{busyForm === 'event' ? 'Saving…' : 'Add event'}</button>
          </form>
          {data.scheduleEvents.length === 0 ? <p className={emptyCls}>No schedule events yet.</p> : <ul className="mt-5 space-y-2 text-sm">{data.scheduleEvents.map((e) => <li key={e.id} className="break-words border-t border-slate-100 pt-2">{e.title} · {formatDateTimeAU(e.starts_at)}{e.location ? ` · ${e.location}` : ''}</li>)}</ul>}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold text-[#0B1F3A]">Inventory</h2>
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); void post('item', '/operations/inventory', { ...item, quantity_on_hand: Number(item.quantity_on_hand), unit_cost_aud: Number(item.unit_cost_aud) }, 'Inventory item saved.', () => setItem({ name: '', sku: '', quantity_on_hand: 0, unit_cost_aud: 0, supplier: '' })); }}>
            <Field label="Item name"><input required className={input} value={item.name} onChange={(e) => setItem({ ...item, name: e.target.value })} /></Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="SKU (optional)"><input className={input} value={item.sku} onChange={(e) => setItem({ ...item, sku: e.target.value })} /></Field>
              <Field label="Quantity on hand"><input type="number" min="0" step="1" inputMode="numeric" className={input} value={item.quantity_on_hand} onChange={(e) => setItem({ ...item, quantity_on_hand: Number(e.target.value) })} /></Field>
              <Field label="Unit cost (AUD)"><input type="number" min="0" step="0.01" inputMode="decimal" className={input} value={item.unit_cost_aud} onChange={(e) => setItem({ ...item, unit_cost_aud: Number(e.target.value) })} /></Field>
            </div>
            <Field label="Supplier (optional)"><input className={input} value={item.supplier} onChange={(e) => setItem({ ...item, supplier: e.target.value })} /></Field>
            <button type="submit" disabled={busyForm !== null} className={btn}>{busyForm === 'item' ? 'Saving…' : 'Add inventory'}</button>
          </form>
          {data.inventory.length === 0 ? <p className={emptyCls}>No inventory items yet.</p> : <ul className="mt-5 space-y-2 text-sm">{data.inventory.map((i) => <li key={i.id} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2"><span className="min-w-0 break-words">{i.name}</span><span className="tabular-nums">{Number(i.quantity_on_hand) - Number(i.quantity_reserved || 0)} available · {formatAud(i.unit_cost_aud)}</span></li>)}</ul>}
        </section>
      </div>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-[#0B1F3A]">DNSP / STC / scheme deadline queue</h2>
        {data.deadlines.length === 0 ? <p className="mt-3 text-sm text-slate-600">No open deadline items.</p> : <ul className="mt-4 space-y-2 text-sm">{data.deadlines.map((d, i) => <li key={`${d.type}-${d.jobId}-${i}`} className="flex flex-wrap justify-between gap-2 border-t border-slate-100 pt-2"><span className="min-w-0 break-words"><strong>{formatStatusLabel(String(d.type))}</strong> {d.jobNumber} — {d.label}</span><span className="text-slate-500">{d.dueDate ? formatDateAU(d.dueDate) : 'No date'} · {formatStatusLabel(String(d.status ?? ''))}</span></li>)}</ul>}
      </section>
      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold text-[#0B1F3A]">Design checks needing attention</h2>
        {data.designChecks.length === 0 ? <p className="mt-3 text-sm text-slate-600">No design warnings from recorded data.</p> : <ul className="mt-4 space-y-2 text-sm">{data.designChecks.map((d, i) => <li key={i} className="break-words border-t border-slate-100 pt-2">{d.jobNumber}: {d.message}</li>)}</ul>}
      </section>
    </div>
  );
};

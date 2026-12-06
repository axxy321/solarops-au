import { formatDateTimeAU } from '../lib/formatDate.ts';
import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

type AcceptancePayload = {
  purpose: 'QUOTE' | 'CONTRACT';
  companyName: string;
  jobNumber: string;
  customerName: string;
  snapshot: Record<string, unknown>;
  snapshotHash: string;
  expiresAt: string;
  alreadyAccepted?: boolean;
};

export const AcceptancePage: React.FC = () => {
  const { token } = useParams();
  const [data, setData] = useState<AcceptancePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ signer_name: '', signer_email: '', consent_checked: false });

  useEffect(() => {
    fetch(`/api/public/accept/${encodeURIComponent(token || '')}`)
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'This acceptance link is not available.');
        setData(json);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'This acceptance link is not available.'));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/accept/${encodeURIComponent(token || '')}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Acceptance could not be recorded.');
      setNotice('Thank you. Your acceptance has been recorded with the exact document snapshot shown below.');
      setData((prev) => (prev ? { ...prev, alreadyAccepted: true } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Acceptance could not be recorded.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">SolarOps AU customer acceptance</p>
        <h1 className="mt-2 text-2xl font-bold text-[#0B1F3A]">Review and accept</h1>
        {error && <div role="alert" className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</div>}
        {notice && <div role="status" className="mt-5 rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">{notice}</div>}
        {!data && !error && <p role="status" className="mt-5 text-sm text-slate-600">Loading your document…</p>}
        {data && (
          <>
            <dl className="mt-6 grid gap-3 text-sm sm:grid-cols-2">
              <div><dt className="font-semibold text-slate-500">Company</dt><dd>{data.companyName}</dd></div>
              <div><dt className="font-semibold text-slate-500">Job</dt><dd>{data.jobNumber}</dd></div>
              <div><dt className="font-semibold text-slate-500">Document</dt><dd>{data.purpose === 'QUOTE' ? 'Quote' : 'Contract'}</dd></div>
              <div><dt className="font-semibold text-slate-500">Link expires</dt><dd>{formatDateTimeAU(data.expiresAt)}</dd></div>
            </dl>
            <section className="mt-6 rounded-xl bg-slate-50 p-4">
              <h2 className="text-sm font-bold text-[#0B1F3A]">Exact snapshot you are accepting</h2>
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700">{JSON.stringify(data.snapshot, null, 2)}</pre>
              <p className="mt-3 break-all text-xs text-slate-500">Snapshot SHA-256: {data.snapshotHash}</p>
            </section>
            {data.alreadyAccepted ? (
              <p className="mt-6 text-sm font-semibold text-emerald-700">This document has already been accepted.</p>
            ) : (
              <form onSubmit={submit} className="mt-6 space-y-4">
                <label className="block text-sm font-semibold">Full legal name
                  <input required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" value={form.signer_name} onChange={(e) => setForm({ ...form, signer_name: e.target.value })} />
                </label>
                <label className="block text-sm font-semibold">Email
                  <input required type="email" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" value={form.signer_email} onChange={(e) => setForm({ ...form, signer_email: e.target.value })} />
                </label>
                <label className="flex gap-3 text-sm text-slate-700">
                  <input required type="checkbox" checked={form.consent_checked} onChange={(e) => setForm({ ...form, consent_checked: e.target.checked })} />
                  <span>I have reviewed the exact snapshot above and accept it. I understand my name, email, time, IP address and browser details will be recorded as acceptance evidence.</span>
                </label>
                <button disabled={busy} className="rounded-md bg-[#0B1F3A] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                  {busy ? 'Recording…' : 'Accept document'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </main>
  );
};

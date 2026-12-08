import { formatDateTimeAU } from '../lib/formatDate.ts';
import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { SkipLink, useSkipLinkProvided } from '../components/SkipLink.tsx';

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

const snapObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const snapStr = (o: Record<string, unknown> | null, key: string): string | null =>
  o && typeof o[key] === 'string' && (o[key] as string).trim() ? (o[key] as string) : null;
const snapNum = (o: Record<string, unknown> | null, key: string): number | null =>
  o && typeof o[key] === 'number' && Number.isFinite(o[key] as number) ? (o[key] as number) : null;
const aud = (n: number | null): string | null =>
  n === null ? null : new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(n);

/**
 * Human-readable rows for the acceptance snapshot. The raw JSON below is
 * still the exact document that was hashed — this summary only restates
 * its key figures in plain language so a customer does not have to read
 * raw JSON to know what they are accepting. Only fields present in the
 * snapshot are shown (quote and contract snapshots differ).
 */
export function snapshotSummaryRows(snapshot: Record<string, unknown>): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [];
  const company = snapObj(snapshot.company);
  const job = snapObj(snapshot.job);
  const customer = snapObj(snapshot.customer);
  const quote = snapObj(snapshot.quote);
  const contract = snapObj(snapshot.contract);
  const companyName = snapStr(company, 'name');
  const companyAbn = snapStr(company, 'abn');
  if (companyName) rows.push({ label: 'Company', value: companyAbn ? `${companyName} (ABN ${companyAbn})` : companyName });
  const siteParts = [snapStr(job, 'siteAddress'), snapStr(job, 'suburb'), snapStr(job, 'state'), snapStr(job, 'postcode')].filter(Boolean);
  if (siteParts.length > 0) rows.push({ label: 'Site', value: siteParts.join(', ') });
  const customerName = snapStr(customer, 'name');
  const customerEmail = snapStr(customer, 'email');
  if (customerName) rows.push({ label: 'Customer', value: customerEmail ? `${customerName} (${customerEmail})` : customerName });
  const systemKw = snapNum(quote, 'systemKw');
  if (systemKw !== null) rows.push({ label: 'System size', value: `${systemKw} kW` });
  const totalPayable = aud(snapNum(quote, 'totalPayableAud'));
  if (totalPayable) rows.push({ label: 'Total payable', value: totalPayable });
  const stcCount = snapNum(quote, 'stcCount');
  const batteryStcCount = snapNum(quote, 'batteryStcCount');
  if (stcCount !== null) {
    rows.push({
      label: 'STCs',
      value: batteryStcCount !== null ? `${stcCount} solar + ${batteryStcCount} battery` : `${stcCount}`,
    });
  }
  const validUntil = snapStr(quote, 'validUntil');
  if (validUntil) rows.push({ label: 'Quote valid until', value: validUntil });
  const deposit = aud(snapNum(contract, 'depositAmountAud'));
  if (deposit) rows.push({ label: 'Deposit', value: deposit });
  const termsVersion = snapStr(contract, 'termsVersion');
  if (termsVersion) rows.push({ label: 'Terms version', value: termsVersion });
  return rows;
}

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

  // Round 19: this page renders standalone on the signed-out route AND
  // inside AppLayout when signed in. Inside the layout the shell already
  // provides the skip link and the main-content target, so render a
  // plain div there (and the page-level SkipLink suppresses itself)
  // instead of duplicating the link and the target.
  const inAppLayout = useSkipLinkProvided();
  const Main = inAppLayout ? 'div' : 'main';

  return (
    <>
      <SkipLink />
      <Main id={inAppLayout ? undefined : 'main-content'} tabIndex={inAppLayout ? undefined : -1} className="min-h-screen bg-slate-50 px-4 py-10 text-slate-900">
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
              <h2 className="text-sm font-bold text-[#0B1F3A]">What you are accepting</h2>
              {snapshotSummaryRows(data.snapshot).length > 0 ? (
                <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                  {snapshotSummaryRows(data.snapshot).map((row) => (
                    <div key={row.label}>
                      <dt className="font-semibold text-slate-500">{row.label}</dt>
                      <dd className="text-slate-800">{row.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="mt-2 text-sm text-slate-600">
                  The exact document is shown below as it was recorded.
                </p>
              )}
              <p className="mt-3 text-xs leading-relaxed text-slate-500">
                Check the figures above against the quote or contract you received. If anything
                differs, do not accept — contact the installer first.
              </p>
            </section>
            <details open className="mt-6 rounded-xl bg-slate-50 p-4">
              <summary className="cursor-pointer text-sm font-bold text-[#0B1F3A]">
                Exact snapshot you are accepting (JSON)
              </summary>
              <p className="mt-2 text-xs leading-relaxed text-slate-500">
                This is the exact document that was hashed when the link was created. Your
                acceptance is recorded against the hash below, so the document cannot be
                changed after you accept without the hash changing.
              </p>
              <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs leading-relaxed text-slate-700">{JSON.stringify(data.snapshot, null, 2)}</pre>
              <p className="mt-3 text-xs text-slate-500">
                Snapshot SHA-256: <code className="break-all font-mono text-slate-700">{data.snapshotHash}</code>
              </p>
            </details>
            {data.alreadyAccepted ? (
              <p className="mt-6 text-sm font-semibold text-emerald-700">This document has already been accepted.</p>
            ) : (
              <form onSubmit={submit} className="mt-6 space-y-4">
                <label htmlFor="accept-signer-name" className="block text-sm font-semibold">Full legal name
                  <input id="accept-signer-name" required className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" value={form.signer_name} onChange={(e) => setForm({ ...form, signer_name: e.target.value })} />
                </label>
                <label htmlFor="accept-signer-email" className="block text-sm font-semibold">Email
                  <input id="accept-signer-email" required type="email" className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2" value={form.signer_email} onChange={(e) => setForm({ ...form, signer_email: e.target.value })} />
                </label>
                <label htmlFor="accept-consent" className="flex gap-3 text-sm text-slate-700">
                  <input id="accept-consent" required type="checkbox" checked={form.consent_checked} onChange={(e) => setForm({ ...form, consent_checked: e.target.checked })} />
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
      </Main>
    </>
  );
};

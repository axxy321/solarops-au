import { formatDateTimeAU } from '../../lib/formatDate.ts';
import React, { useMemo, useState } from 'react';
import { AlertTriangle, Download, ExternalLink, FileSignature, Zap } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, formatAud } from '../../lib/api.ts';
import { evaluateDnspExportLimit } from '../../shared/compliance.ts';
import type { JobBundle, ReferenceDnsp } from '../../shared/types.ts';
import { dnspSchema, signContractSchema } from '../../shared/validators.ts';
import { StatusText } from '../UI.tsx';

export const JobContractDnspTab: React.FC<{
  bundle: JobBundle;
  referenceDnsps: ReferenceDnsp[];
  onSaved: () => Promise<void>;
}> = ({ bundle, referenceDnsps, onSaved }) => {
  const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED') || bundle.quotes[0];
  const c = bundle.contract;
  const dnsp = bundle.dnsp;

  const [contractForm, setContractForm] = useState({
    quote_id: c?.quote_id || acceptedQuote?.id || '',
    signer_name:
      c?.signer_name || (bundle.customer ? `${bundle.customer.first_name} ${bundle.customer.last_name}` : ''),
    signer_email: c?.signer_email || bundle.customer?.email || '',
    consent_checked: c?.consent_checked ?? false,
    deposit_amount: c?.deposit_amount ?? (acceptedQuote ? Math.round(Number(acceptedQuote.total_payable) * 0.1) : 0),
    terms_version: c?.terms_version || 'v1.0-AU-NETCC',
  });

  const [depositForm, setDepositForm] = useState({
    deposit_paid: c?.deposit_paid ?? false,
    deposit_waived: c?.deposit_waived ?? false,
    deposit_waived_reason: c?.deposit_waived_reason || '',
  });

  const [dnspForm, setDnspForm] = useState({
    dnsps_name: dnsp?.dnsps_name || bundle.job.dnsps_name || '',
    application_ref: dnsp?.application_ref || '',
    status: (dnsp?.status || 'NOT_STARTED') as
      | 'NOT_STARTED'
      | 'SUBMITTED'
      | 'WAITING_INFO'
      | 'APPROVED'
      | 'REJECTED'
      | 'NOT_REQUIRED',
    not_required_reason: dnsp?.not_required_reason || '',
    export_limit_requested_kw: dnsp?.export_limit_requested_kw ?? bundle.design?.export_limit_kw ?? 5,
    export_limit_approved_kw: dnsp?.export_limit_approved_kw ?? null,
    required_docs_checked_json: (dnsp?.required_docs_checked_json || {}) as Record<string, boolean>,
    notes: dnsp?.notes || '',
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedDnspRef = useMemo(
    () => referenceDnsps.find((r) => r.dnsps_name === dnspForm.dnsps_name) ?? null,
    [referenceDnsps, dnspForm.dnsps_name]
  );

  const exportEval = useMemo(
    () =>
      evaluateDnspExportLimit(
        Number(dnspForm.export_limit_requested_kw || 0),
        bundle.job.phase_type,
        selectedDnspRef
      ),
    [dnspForm.export_limit_requested_kw, bundle.job.phase_type, selectedDnspRef]
  );

  const handleSignContract = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = signContractSchema.safeParse({
      ...contractForm,
      deposit_amount: Number(contractForm.deposit_amount),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check contract signature fields.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/contract/sign`, {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      setNotice('Contract recorded as staff-recorded acceptance with an immutable snapshot. Use the customer acceptance link for customer-signed evidence.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign contract.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptanceLink = async () => {
    setError(null); setNotice(null); setBusy(true);
    try {
      const res = await apiFetch<{ acceptUrl: string; emailResult: { sent: boolean } | null }>(
        `/jobs/${bundle.job.id}/acceptance-links`,
        { method: 'POST', body: JSON.stringify({ purpose: 'CONTRACT', quote_id: contractForm.quote_id || undefined }) }
      );
      setNotice(
        res.emailResult?.sent
          ? 'Customer contract acceptance link emailed. It expires in 14 days and can be used once.'
          : `Contract acceptance link created (email not sent): ${res.acceptUrl}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create acceptance link.');
    } finally { setBusy(false); }
  };

  const handleUpdateDeposit = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/contract/deposit`, {
        method: 'PATCH',
        body: JSON.stringify(depositForm),
      });
      setNotice('Deposit status updated and audited.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update deposit.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDnsp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = dnspSchema.safeParse({
      ...dnspForm,
      export_limit_requested_kw: Number(dnspForm.export_limit_requested_kw),
      export_limit_approved_kw:
        dnspForm.export_limit_approved_kw !== null && String(dnspForm.export_limit_approved_kw) !== ''
          ? Number(dnspForm.export_limit_approved_kw)
          : null,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check DNSP application fields.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/dnsp`, {
        method: 'PUT',
        body: JSON.stringify(parsed.data),
      });
      setNotice('DNSP application record updated.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save DNSP application.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* MODULE 5: Contract & Deposit */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <FileSignature className="h-4 w-4 text-amber-600" />
              Contract &amp; Deposit
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Required before DNSP: Accepted Quote + Customer Signed Contract + Deposit Paid (or Waived with reason).
            </p>
          </div>
          {c && (
            <button
              type="button"
              onClick={() => downloadProtectedPdf(`/jobs/${bundle.job.id}/contract/pdf`, `Contract-${bundle.job.job_number}.pdf`)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Contract PDF
            </button>
          )}
        </div>

        {!acceptedQuote ? (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-4">
            Create and accept a Quote in the Design &amp; Quote tab before executing a Contract.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleSignContract} className="space-y-3">
              <p className="text-xs font-bold text-slate-700">Contract Acceptance</p>
              <div>
                <label htmlFor="contract-customer-full-legal-name" className="block text-xs font-semibold text-slate-700 mb-1">Customer Full Legal Name *</label>
                <input id="contract-customer-full-legal-name"
                  required
                  value={contractForm.signer_name}
                  onChange={(e) => setContractForm({ ...contractForm, signer_name: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="contract-customer-signer-email" className="block text-xs font-semibold text-slate-700 mb-1">Customer Signer Email *</label>
                <input id="contract-customer-signer-email"
                  type="email"
                  required
                  value={contractForm.signer_email}
                  onChange={(e) => setContractForm({ ...contractForm, signer_email: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="contract-deposit-amount-aud" className="block text-xs font-semibold text-slate-700 mb-1">Deposit Amount (AUD)</label>
                <input id="contract-deposit-amount-aud"
                  type="number"
                  min={0}
                  step="0.01"
                  value={contractForm.deposit_amount}
                  onChange={(e) => setContractForm({ ...contractForm, deposit_amount: Number(e.target.value) })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={contractForm.consent_checked}
                  onChange={(e) => setContractForm({ ...contractForm, consent_checked: e.target.checked })}
                  className="mt-0.5 h-4 w-4 accent-[#0B1F3A]"
                />
                <span>
                  Customer confirms acceptance of Quote v{acceptedQuote.version} ({formatAud(acceptedQuote.total_payable)}),
                  Australian Consumer Law cooling-off terms, and electronic execution.
                </span>
              </label>

              {c?.signed_at && (
                <p className="text-xs font-mono text-emerald-700">
                  Signed by {c.signer_name} at {formatDateTimeAU(c.signed_at)}
                  {c.accepted_via
                    ? ` · ${c.accepted_via === 'CUSTOMER_LINK' ? 'Customer link' : 'Staff-recorded'}`
                    : ''}
                  {c.snapshot_hash ? ` · Snapshot ${String(c.snapshot_hash).slice(0, 12)}…` : ''}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {!c?.signed_at && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleAcceptanceLink}
                    className="rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                  >
                    Send Customer Acceptance Link
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
                >
                  {c?.signed_at ? 'Update Staff Record' : 'Record Staff Acceptance'}
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Staff-recorded acceptance is labelled as such. The customer link records the
                customer&apos;s name, time, IP and browser against the exact snapshot.
              </p>
            </form>

            <div className="space-y-3 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-6">
              <p className="text-xs font-bold text-slate-700">Deposit Tracking</p>
              {!c ? (
                <p className="text-xs text-slate-500">Sign the contract first to track or waive deposit.</p>
              ) : (
                <>
                  <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depositForm.deposit_paid}
                      onChange={(e) =>
                        setDepositForm({
                          ...depositForm,
                          deposit_paid: e.target.checked,
                          deposit_waived: e.target.checked ? false : depositForm.deposit_waived,
                        })
                      }
                      className="h-4 w-4 accent-emerald-700"
                    />
                    Deposit Paid ({formatAud(c.deposit_amount)})
                  </label>

                  <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={depositForm.deposit_waived}
                      onChange={(e) =>
                        setDepositForm({
                          ...depositForm,
                          deposit_waived: e.target.checked,
                          deposit_paid: e.target.checked ? false : depositForm.deposit_paid,
                        })
                      }
                      className="h-4 w-4 accent-amber-600"
                    />
                    Waive Deposit (requires logged reason)
                  </label>

                  {depositForm.deposit_waived && (
                    <div>
                      <label htmlFor="contract-waiver-reason" className="block text-xs font-semibold text-slate-700 mb-1">Waiver Reason *</label>
                      <input id="contract-waiver-reason"
                        value={depositForm.deposit_waived_reason}
                        onChange={(e) => setDepositForm({ ...depositForm, deposit_waived_reason: e.target.value })}
                        placeholder="Reason for waiving deposit"
                        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleUpdateDeposit}
                    className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    Save Deposit Status
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODULE 6: DNSP Application Manager */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <Zap className="h-4 w-4 text-amber-600" />
              DNSP Connection Application
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Standard export limits &amp; required docs loaded from Reference Data ({bundle.job.state} · {bundle.job.phase_type} Phase).
            </p>
          </div>
          {dnsp && <StatusText status={dnsp.status} />}
        </div>

        {exportEval.requiresAssessment && exportEval.warning && (
          <div className="mb-5 flex items-start gap-2.5 rounded-md border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">{exportEval.warning}</p>
              <p className="mt-0.5">
                Requested export ({dnspForm.export_limit_requested_kw} kW) exceeds {dnspForm.dnsps_name} standard{' '}
                {bundle.job.phase_type.toLowerCase()}-phase limit ({exportEval.standardLimitKw} kW).
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSaveDnsp} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="contract-dnsp-network" className="block text-xs font-semibold text-slate-700 mb-1">DNSP Network *</label>
            <select id="contract-dnsp-network"
              required
              value={dnspForm.dnsps_name}
              onChange={(e) => setDnspForm({ ...dnspForm, dnsps_name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Select DNSP...</option>
              {referenceDnsps.map((r) => (
                <option key={r.id} value={r.dnsps_name}>
                  {r.dnsps_name} ({r.state}) — Std {r.standard_export_limit_single_kw}kW 1ph / {r.standard_export_limit_three_kw}kW 3ph
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="contract-application-status" className="block text-xs font-semibold text-slate-700 mb-1">Application Status *</label>
            <select id="contract-application-status"
              value={dnspForm.status}
              onChange={(e) =>
                setDnspForm({
                  ...dnspForm,
                  status: e.target.value as typeof dnspForm.status,
                })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="NOT_STARTED">Not Started</option>
              <option value="SUBMITTED">Submitted</option>
              <option value="WAITING_INFO">Waiting Info</option>
              <option value="APPROVED">Approved</option>
              <option value="REJECTED">Rejected</option>
              <option value="NOT_REQUIRED">Not Required (log reason)</option>
            </select>
          </div>

          <div>
            <label htmlFor="contract-dnsp-portal-reference" className="block text-xs font-semibold text-slate-700 mb-1">DNSP Portal Reference #</label>
            <input id="contract-dnsp-portal-reference"
              value={dnspForm.application_ref}
              onChange={(e) => setDnspForm({ ...dnspForm, application_ref: e.target.value })}
              placeholder="DNSP application reference"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="contract-requested-export-kw" className="block text-xs font-semibold text-slate-700 mb-1">Requested Export (kW)</label>
              <input id="contract-requested-export-kw"
                type="number"
                step="0.5"
                min={0}
                value={dnspForm.export_limit_requested_kw}
                onChange={(e) => setDnspForm({ ...dnspForm, export_limit_requested_kw: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="contract-approved-export-kw" className="block text-xs font-semibold text-slate-700 mb-1">Approved Export (kW)</label>
              <input id="contract-approved-export-kw"
                type="number"
                step="0.5"
                min={0}
                value={dnspForm.export_limit_approved_kw ?? ''}
                onChange={(e) =>
                  setDnspForm({
                    ...dnspForm,
                    export_limit_approved_kw: e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          {dnspForm.status === 'NOT_REQUIRED' && (
            <div className="sm:col-span-2">
              <label htmlFor="contract-not-required-reason" className="block text-xs font-semibold text-slate-700 mb-1">Not Required Reason *</label>
              <input id="contract-not-required-reason"
                required
                value={dnspForm.not_required_reason}
                onChange={(e) => setDnspForm({ ...dnspForm, not_required_reason: e.target.value })}
                placeholder="Reason DNSP approval is not required"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          )}

          {/* Auto-filled DNSP Pack Summary + Required Docs Checklist */}
          {selectedDnspRef && (
            <div className="sm:col-span-2 rounded-md border border-slate-200 bg-slate-50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#0B1F3A]">
                  Required Documents for {selectedDnspRef.dnsps_name} (Typical {selectedDnspRef.typical_days_min}–{selectedDnspRef.typical_days_max} business days)
                </span>
                {selectedDnspRef.portal_url && (
                  <a
                    href={selectedDnspRef.portal_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#0B1F3A] hover:underline"
                  >
                    Open DNSP Portal
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {(selectedDnspRef.required_docs_json || []).map((doc) => (
                  <label key={doc} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(dnspForm.required_docs_checked_json[doc])}
                      onChange={(e) =>
                        setDnspForm({
                          ...dnspForm,
                          required_docs_checked_json: {
                            ...dnspForm.required_docs_checked_json,
                            [doc]: e.target.checked,
                          },
                        })
                      }
                      className="h-4 w-4 accent-[#0B1F3A]"
                    />
                    {doc}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="sm:col-span-2">
            <label htmlFor="contract-dnsp-notes" className="block text-xs font-semibold text-slate-700 mb-1">DNSP Notes</label>
            <textarea id="contract-dnsp-notes"
              rows={2}
              value={dnspForm.notes}
              onChange={(e) => setDnspForm({ ...dnspForm, notes: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
            >
              {busy ? 'Saving...' : 'Save DNSP Application'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

import React, { useState } from 'react';
import { CheckCircle2, Download, FileCheck2, Landmark, Mail, Receipt } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, formatAud } from '../../lib/api.ts';
import { useAuth } from '../../lib/authContext.tsx';
import type { JobBundle, ReferenceStateScheme } from '../../shared/types.ts';
import { StatusText } from '../UI.tsx';

export const JobSchemesHandoverInvoiceTab: React.FC<{
  bundle: JobBundle;
  referenceSchemes: ReferenceStateScheme[];
  onSaved: () => Promise<void>;
}> = ({ bundle, referenceSchemes, onSaved }) => {
  const { activeCompany } = useAuth();
  const h = bundle.handover;

  const [selectedScheme, setSelectedScheme] = useState(
    referenceSchemes.find((s) => s.state === bundle.job.state)?.scheme_name || referenceSchemes[0]?.scheme_name || 'NSW_PDRS'
  );
  const [schemeAmount, setSchemeAmount] = useState(0);
  const [schemeStatus, setSchemeStatus] = useState('NOT_STARTED');
  const [schemeRef, setSchemeRef] = useState('');
  const [schemeNotes, setSchemeNotes] = useState('');
  const [vppEnrolled, setVppEnrolled] = useState(false);
  const [bessActivity, setBessActivity] = useState('BESS1_INSTALL');
  const [vicIncomeEligible, setVicIncomeEligible] = useState(false);

  const [handoverForm, setHandoverForm] = useState({
    warranty_years: h?.warranty_years ?? 10,
    monitoring_login_details: h?.monitoring_login_details || '',
    service_contact: h?.service_contact || `${activeCompany?.phone || ''} · ${activeCompany?.email || ''}`,
    next_service_due:
      h?.next_service_due || new Date(Date.now() + 365 * 86400_000).toISOString().slice(0, 10),
    manuals_text: (h?.manuals_list_json || []).join('\n'),
  });

  const [invoiceDue, setInvoiceDue] = useState(new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10));
  const [payMethod, setPayMethod] = useState('EFT / Bank Transfer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refScheme = referenceSchemes.find((s) => s.scheme_name === selectedScheme);
  const schemeEligibility = (() => {
    if (!refScheme) return { eligible: false, reason: 'Scheme not found in Reference Data.' };
    if (!refScheme.is_active) return { eligible: false, reason: `${refScheme.scheme_name} is marked inactive in Reference Data.` };
    if (refScheme.state !== bundle.job.state) {
      return { eligible: false, reason: `Not eligible for this job: job is in ${bundle.job.state}, scheme requires ${refScheme.state}.` };
    }
    if (refScheme.scheme_name === 'NSW_PDRS' && (!bundle.design || Number(bundle.design.battery_kwh) < 2)) {
      return { eligible: false, reason: 'Not eligible for this job: NSW PDRS requires a battery installation (min 2 kWh).' };
    }
    if (refScheme.scheme_name === 'VIC_SOLAR_HOMES' && !vicIncomeEligible) {
      return { eligible: false, reason: 'Confirm Solar Victoria household income & property eligibility criteria.' };
    }
    return { eligible: true, reason: '' };
  })();

  const handleSaveScheme = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/state-schemes`, {
        method: 'POST',
        body: JSON.stringify({
          scheme_name: selectedScheme,
          eligible: schemeEligibility.eligible,
          ineligible_reason: schemeEligibility.reason,
          amount: schemeEligibility.eligible ? Number(schemeAmount) : 0,
          status: schemeEligibility.eligible ? schemeStatus : 'NOT_APPLICABLE',
          application_ref: schemeRef,
          scheme_details_json:
            selectedScheme === 'NSW_PDRS'
              ? { battery_kwh: bundle.design?.battery_kwh ?? 0, vpp_enrolled: vppEnrolled, bess_activity: bessActivity }
              : { vic_income_eligible: vicIncomeEligible },
          notes: schemeNotes,
        }),
      });
      setNotice('State scheme assessment saved.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save state scheme.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/handover`, {
        method: 'PUT',
        body: JSON.stringify({
          warranty_years: Number(handoverForm.warranty_years),
          monitoring_login_details: handoverForm.monitoring_login_details,
          service_contact: handoverForm.service_contact,
          next_service_due: handoverForm.next_service_due || null,
          manuals_list_json: handoverForm.manuals_text
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean),
        }),
      });
      setNotice('Handover Pack generated and logged.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate handover pack.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailHandover = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ emailResult: { sent: boolean; reason?: string } }>(
        `/jobs/${bundle.job.id}/handover/send`,
        { method: 'POST' }
      );
      if (res.emailResult.sent) {
        setNotice('Handover Pack emailed to customer.');
        await onSaved();
      } else {
        setError(res.emailResult.reason || 'Email not sent.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to email handover.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkHandoverDelivered = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/handover/mark-sent`, { method: 'POST' });
      setNotice('Handover Pack marked delivered manually (PDF provided to customer) and audited.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update handover status.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/invoices`, {
        method: 'POST',
        body: JSON.stringify({ due_date: invoiceDue }),
      });
      setNotice('Tax invoice created from accepted quote with 10% GST breakdown.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleEmailInvoice = async (invoiceId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ emailResult: { sent: boolean; reason?: string } }>(
        `/invoices/${invoiceId}/send`,
        { method: 'POST' }
      );
      if (res.emailResult.sent) {
        setNotice('Tax invoice emailed to customer.');
        await onSaved();
      } else {
        setError(res.emailResult.reason || 'Could not email invoice.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to email invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleMarkPaid = async (invoiceId: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/invoices/${invoiceId}/pay`, {
        method: 'PATCH',
        body: JSON.stringify({
          payment_method: payMethod,
          paid_at: new Date().toISOString(),
        }),
      });
      setNotice('Invoice marked paid and recorded in audit log.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to mark invoice paid.');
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

      {/* MODULE 9: State Schemes */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="border-b border-slate-200 pb-4 mb-5">
          <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
            <Landmark className="h-4 w-4 text-amber-600" />
            State Schemes (NSW PDRS / VIC Solar Homes)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Eligibility is evaluated automatically from current state scheme rules.
          </p>
        </div>

        <form onSubmit={handleSaveScheme} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">State Scheme</label>
            <select
              value={selectedScheme}
              onChange={(e) => setSelectedScheme(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {referenceSchemes.map((s) => (
                <option key={s.id} value={s.scheme_name}>
                  {s.scheme_name} ({s.state}) {s.is_active ? '' : '— Inactive'}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-end">
            <div
              className={`w-full rounded-md border px-3 py-2 text-xs font-semibold ${
                schemeEligibility.eligible
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {schemeEligibility.eligible ? 'Eligible based on current reference rules' : schemeEligibility.reason}
            </div>
          </div>

          {selectedScheme === 'NSW_PDRS' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">NSW BESS Activity Type</label>
                <select
                  value={bessActivity}
                  onChange={(e) => setBessActivity(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="BESS1_INSTALL">BESS1 — Battery Installation</option>
                  <option value="BESS2_VPP_CONNECT">BESS2 — VPP Connection</option>
                </select>
              </div>
              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={vppEnrolled}
                    onChange={(e) => setVppEnrolled(e.target.checked)}
                    className="h-4 w-4 accent-[#0B1F3A]"
                  />
                  Customer enrolling battery into approved VPP
                </label>
              </div>
            </>
          )}

          {selectedScheme === 'VIC_SOLAR_HOMES' && (
            <div className="sm:col-span-2">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={vicIncomeEligible}
                  onChange={(e) => setVicIncomeEligible(e.target.checked)}
                  className="h-4 w-4 accent-[#0B1F3A]"
                />
                Confirmed Solar Victoria income, property value, and rebate/loan eligibility
              </label>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Verified Scheme Amount (AUD)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              disabled={!schemeEligibility.eligible}
              value={schemeEligibility.eligible ? schemeAmount : 0}
              onChange={(e) => setSchemeAmount(Number(e.target.value))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Application Ref / Status</label>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={schemeRef}
                onChange={(e) => setSchemeRef(e.target.value)}
                placeholder="ACP / Portal Ref"
                className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
              <select
                value={schemeStatus}
                onChange={(e) => setSchemeStatus(e.target.value)}
                className="rounded-md border border-slate-300 px-2 py-2 text-sm bg-white"
              >
                <option value="NOT_STARTED">Not Started</option>
                <option value="APPLIED">Applied</option>
                <option value="APPROVED">Approved</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
            <input
              value={schemeNotes}
              onChange={(e) => setSchemeNotes(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="sm:col-span-2 flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132C4E]"
            >
              Save Scheme Assessment
            </button>
          </div>
        </form>

        {bundle.stateSchemes.length > 0 && (
          <div className="mt-4 border-t border-slate-200 pt-3 divide-y divide-slate-100 text-xs">
            {bundle.stateSchemes.map((sc) => (
              <div key={sc.id} className="py-2 flex items-center justify-between">
                <span>
                  <strong>{sc.scheme_name}</strong> · {sc.eligible ? formatAud(sc.amount) : sc.ineligible_reason || 'Not eligible'}
                </span>
                <StatusText status={sc.status} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* MODULE 10: Handover Pack */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <FileCheck2 className="h-4 w-4 text-amber-600" />
              Customer Handover Pack
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Required before job can move to INVOICED. Compiles specs, serials, warranties, and monitoring login.
            </p>
          </div>
          {h?.generated_at && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  downloadProtectedPdf(
                    `/jobs/${bundle.job.id}/handover/pack.pdf`,
                    `Handover-Pack-${bundle.job.job_number}.pdf`
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download Handover PDF
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleMarkHandoverDelivered}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {h.sent_at ? 'Delivered' : 'Mark Delivered Manually'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleEmailHandover}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                <Mail className="h-3.5 w-3.5" />
                Email Handover Pack
              </button>
            </div>
          )}
        </div>

        <form onSubmit={handleSaveHandover} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Workmanship Warranty (Years)</label>
            <input
              type="number"
              min={1}
              max={30}
              value={handoverForm.warranty_years}
              onChange={(e) => setHandoverForm({ ...handoverForm, warranty_years: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Next Service Due Date</label>
            <input
              type="date"
              value={handoverForm.next_service_due}
              onChange={(e) => setHandoverForm({ ...handoverForm, next_service_due: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Monitoring Portal Login Details</label>
            <input
              value={handoverForm.monitoring_login_details}
              onChange={(e) => setHandoverForm({ ...handoverForm, monitoring_login_details: e.target.value })}
              placeholder="Portal URL & customer login instructions"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Service Contact *</label>
            <input
              required
              value={handoverForm.service_contact}
              onChange={(e) => setHandoverForm({ ...handoverForm, service_contact: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Included Manuals (one per line)</label>
            <textarea
              rows={2}
              value={handoverForm.manuals_text}
              onChange={(e) => setHandoverForm({ ...handoverForm, manuals_text: e.target.value })}
              placeholder="Inverter User Manual&#10;Solar Module Datasheet & Warranty&#10;Emergency Shutdown Procedure"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2 flex items-center justify-between pt-2">
            <span className="text-xs text-slate-500 font-mono">
              {h?.generated_at ? `Generated ${h.generated_at.slice(0, 16).replace('T', ' ')}` : 'Not generated yet'}
              {h?.sent_at ? ` · Sent ${h.sent_at.slice(0, 10)}` : ''}
            </span>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-5 py-2 text-xs font-semibold text-white hover:bg-[#132C4E]"
            >
              Generate Handover Pack
            </button>
          </div>
        </form>
      </div>

      {/* MODULE 11: Invoicing */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <Receipt className="h-4 w-4 text-amber-600" />
              Tax Invoicing &amp; Xero
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Auto-creates from accepted quote with 10% Australian GST once Handover Pack is generated.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600">
            Xero: {activeCompany?.xero_connected ? 'Connected' : 'Not connected'}
          </span>
        </div>

        <form onSubmit={handleCreateInvoice} className="flex flex-wrap items-end gap-3 mb-5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Invoice Due Date</label>
            <input
              type="date"
              required
              value={invoiceDue}
              onChange={(e) => setInvoiceDue(e.target.value)}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !bundle.handover?.generated_at}
            className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
          >
            Create Invoice from Accepted Quote
          </button>
          {!bundle.handover?.generated_at && (
            <span className="text-xs text-amber-700">Generate Handover Pack first to unlock invoicing.</span>
          )}
        </form>

        {bundle.invoices.length > 0 && (
          <div className="space-y-3">
            {bundle.invoices.map((inv) => (
              <div
                key={inv.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-200 p-4"
              >
                <div className="text-sm">
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono font-bold text-[#0B1F3A]">{inv.invoice_number}</span>
                    <span className="text-slate-300">·</span>
                    <StatusText status={inv.status} />
                    <span className="text-slate-300">·</span>
                    <span className="font-mono font-bold tabular-nums">{formatAud(inv.total)}</span>
                  </div>
                  <p className="text-xs text-slate-500 font-mono mt-1">
                    Ex GST {formatAud(inv.amount)} + GST {formatAud(inv.gst)} · Due {inv.due_date || '—'} ·{' '}
                    {inv.xero_invoice_id ? `Xero #${inv.xero_invoice_id}` : 'Xero not connected'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => downloadProtectedPdf(`/invoices/${inv.id}/pdf`, `${inv.invoice_number}.pdf`)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Tax Invoice PDF
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleEmailInvoice(inv.id)}
                    className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    Email Invoice
                  </button>
                  {inv.status !== 'PAID' && (
                    <>
                      <input
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.target.value)}
                        aria-label="Payment method"
                        className="w-36 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleMarkPaid(inv.id)}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Mark Paid
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

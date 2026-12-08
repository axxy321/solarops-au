import { formatDateAU, formatDateTimeAU } from '../../lib/formatDate.ts';
import { AuDateInput } from '../AuDateInput.tsx';
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Download, HardHat, ShieldCheck, Smartphone, Sparkles, XCircle } from 'lucide-react';
import { apiFetch, downloadProtectedPdf as downloadProtectedFile, formatAud } from '../../lib/api.ts';
import { getAccreditationExpiryStatus } from '../../shared/compliance.ts';
import { evaluateEvidenceReadiness, photoEvidenceStatus } from '../../shared/evidence.ts';
import type { PreLodgementResult } from '../../shared/preLodgement.ts';
import { PreLodgementPanel } from './PreLodgementPanel.tsx';
import { buildStcHandoffDraft, stcHandoffMailto } from '../../shared/stcHandoff.ts';
import type { Accreditation, JobBundle, StcValidationItem } from '../../shared/types.ts';
import { StatusText, formatStatusLabel } from '../UI.tsx';

export const JobInstallStcTab: React.FC<{
  bundle: JobBundle;
  stcValidation: StcValidationItem[];
  preLodgement: PreLodgementResult | null;
  accreditations: Accreditation[];
  onSaved: () => Promise<void>;
}> = ({ bundle, stcValidation, preLodgement, accreditations, onSaved }) => {
  const installers = accreditations.filter((a) => ['INSTALL', 'BATTERY', 'DESIGN_INSTALL'].includes(a.accreditation_type));
  const [schedInstallerId, setSchedInstallerId] = useState(bundle.job.assigned_installer_id || '');
  const [schedDate, setSchedDate] = useState(bundle.job.scheduled_date || new Date().toISOString().slice(0, 10));

  const [stcForm, setStcForm] = useState({
    claim_type: (bundle.stcClaim?.claim_type || ((bundle.design?.battery_kwh ?? 0) > 0 ? 'BOTH' : 'SOLAR')) as
      | 'SOLAR'
      | 'BATTERY'
      | 'BOTH',
    rec_registry_ref: bundle.stcClaim?.rec_registry_ref || '',
    claim_status: (bundle.stcClaim?.claim_status || 'NOT_READY') as
      | 'NOT_READY'
      | 'READY'
      | 'SUBMITTED'
      | 'APPROVED'
      | 'FAILED',
    failure_reason: bundle.stcClaim?.failure_reason || '',
  });

  const [docs, setDocs] = useState({
    designer_installer_statement: Boolean(bundle.install?.stc_documents_json?.designer_installer_statement),
    retailer_statement: Boolean(bundle.install?.stc_documents_json?.retailer_statement),
    electrical_safety_certificate: Boolean(bundle.install?.stc_documents_json?.electrical_safety_certificate),
    wa_notice_of_completion: Boolean(bundle.install?.stc_documents_json?.wa_notice_of_completion),
    assignment_form_or_owner_rights: Boolean(bundle.install?.stc_documents_json?.assignment_form_or_owner_rights),
  });
  const [busy, setBusy] = useState(false);
  const [aiQc, setAiQc] = useState<Record<string, { verdict: string; reasons: string[]; disclaimer: string }>>({});
  const [aiQcBusy, setAiQcBusy] = useState<string | null>(null);
  const [aiQcError, setAiQcError] = useState<string | null>(null);

  const handleAiQc = async (photoId: string) => {
    setAiQcBusy(photoId);
    setAiQcError(null);
    try {
      const res = await apiFetch<{ qc: { verdict: string; reasons: string[]; disclaimer: string } }>(
        `/jobs/${bundle.job.id}/photos/${photoId}/ai-qc`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setAiQc((prev) => ({ ...prev, [photoId]: res.qc }));
    } catch (err) {
      setAiQcError(err instanceof Error ? err.message : 'AI QC failed.');
    } finally {
      setAiQcBusy(null);
    }
  };
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const failedChecks = stcValidation.filter((v) => v.status === 'FAIL');
  const [signoffTicked, setSignoffTicked] = useState(false);
  // Ready / Submitted / Approved also need the human pre-lodgement
  // sign-off (ticked here, or recorded earlier on this job).
  const canMarkReady =
    failedChecks.length === 0 && (signoffTicked || Boolean(preLodgement?.signoff));
  const evidence = evaluateEvidenceReadiness({
    photos: bundle.photos,
    equipment: bundle.equipment,
    design: bundle.design,
    install: bundle.install,
  });

  const [handoffCopied, setHandoffCopied] = useState(false);
  const handoffDraft = buildStcHandoffDraft({
    jobNumber: bundle.job.job_number,
    customerName: bundle.customer ? `${bundle.customer.first_name} ${bundle.customer.last_name}`.trim() : '',
    siteAddress: bundle.job.site_address, suburb: bundle.job.suburb, state: bundle.job.state, postcode: bundle.job.postcode,
    claimType: stcForm.claim_type, claimStatus: stcForm.claim_status, recRegistryRef: stcForm.rec_registry_ref,
    blockers: [...failedChecks.map((v) => `${v.label}: ${v.detail}`), ...evidence.blockers],
    warnings: evidence.warnings,
  });
  const copyHandoff = async () => {
    try { await navigator.clipboard.writeText(`Subject: ${handoffDraft.subject}\n\n${handoffDraft.body}`); setHandoffCopied(true); }
    catch { setError('Could not copy the handoff draft. Select the text and copy it manually.'); }
  };
  const downloadHandoff = () => {
    const blob = new Blob([`Subject: ${handoffDraft.subject}\n\n${handoffDraft.body}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `STC-Agent-Handoff-${bundle.job.job_number}.txt`; a.click(); URL.revokeObjectURL(url);
  };

  const handleDownload = async (path: string, filename: string) => {
    setError(null);
    try {
      await downloadProtectedFile(path, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/schedule`, {
        method: 'POST',
        body: JSON.stringify({
          assigned_installer_id: schedInstallerId,
          scheduled_date: schedDate,
        }),
      });
      setNotice('Accredited installer assigned and install date scheduled.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to schedule installer.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDocs = async () => {
    setBusy(true); setError(null);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/install`, { method: 'PUT', body: JSON.stringify({
        commissioning_notes: bundle.install?.commissioning_notes || '',
        commissioning_checklist_json: bundle.install?.commissioning_checklist_json || { isolators:false, labels:false, earthing:false, testing:false, monitoring:false },
        installer_signature_name: bundle.install?.installer_signature_name || '',
        installer_signature_data: bundle.install?.installer_signature_data || '',
        stc_documents_json: docs,
      })});
      setNotice('CER documents checklist saved.'); await onSaved();
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to save documents checklist.'); }
    finally { setBusy(false); }
  };

  const handleSaveStc = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/stc`, {
        method: 'PUT',
        body: JSON.stringify({ ...stcForm, pre_lodgement_signoff: signoffTicked }),
      });
      setNotice('STC claim tracker updated.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update STC claim.');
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

      {/* Install Scheduling & Field Evidence Summary */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <HardHat className="h-4 w-4 text-amber-600" />
              Install Schedule &amp; Field Evidence
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Expired SAA accreditations are automatically blocked. Capture photos and serials in the Field App.
            </p>
          </div>
          <Link
            to={`/installs?jobId=${bundle.job.id}`}
            className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
          >
            <Smartphone className="h-3.5 w-3.5" />
            Open in Field App
          </Link>
        </div>

        <form onSubmit={handleSchedule} className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
          <div>
            <label htmlFor="install-assign-accredited-installer" className="block text-xs font-semibold text-slate-700 mb-1">Assign Accredited Installer *</label>
            <select id="install-assign-accredited-installer"
              required
              value={schedInstallerId}
              onChange={(e) => setSchedInstallerId(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Select installer from Settings...</option>
              {installers.map((inst) => {
                const exp = getAccreditationExpiryStatus(inst.expiry_date);
                return (
                  <option key={inst.id} value={inst.id} disabled={exp.status === 'EXPIRED'}>
                    {inst.full_name} (SAA {inst.saa_accreditation_no}) —{' '}
                    {exp.status === 'EXPIRED' ? `EXPIRED ${formatDateAU(inst.expiry_date)}` : `Exp ${formatDateAU(inst.expiry_date)}`}
                  </option>
                );
              })}
            </select>
          </div>
          <div>
            <label htmlFor="install-scheduled-install-date" className="block text-xs font-semibold text-slate-700 mb-1">Scheduled Install Date *</label>
            <AuDateInput id="install-scheduled-install-date" required value={schedDate} onChange={(v) => setSchedDate(v)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>
          <button
            type="submit"
            disabled={busy || installers.length === 0}
            className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
          >
            Schedule Install
          </button>
        </form>

        {/* Evidence Photos & Serials Summary */}
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-slate-200 pt-5">
          <div>
            <h4 className="text-xs font-bold text-slate-700 mb-2">
              Uploaded Site Photos ({bundle.photos.length})
            </h4>
            {aiQcError && (
              <p className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">{aiQcError}</p>
            )}
            {bundle.photos.length === 0 ? (
              <p className="text-xs text-slate-500">No photos uploaded yet. Capture site photos in the Field App.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {bundle.photos.map((p) => (
                  <div key={p.id} className="rounded-md border border-slate-200 overflow-hidden bg-slate-50">
                    {p.signed_url ? (
                      <img
                        src={p.signed_url}
                        alt={p.category}
                        referrerPolicy="no-referrer"
                        className="h-24 w-full object-cover"
                      />
                    ) : (
                      <div className="h-24 flex items-center justify-center text-xs text-slate-400">Stored</div>
                    )}
                    <div className="p-2 text-[11px]">
                      <p className="font-semibold text-slate-800">{formatStatusLabel(p.category)}</p>
                      {(() => {
                        const status = photoEvidenceStatus(p);
                        return (
                          <>
                            <p className={status.hasTimestamp ? 'text-emerald-700' : 'text-amber-700 font-semibold'}>
                              {status.hasTimestamp
                                ? `Timestamp: ${formatDateTimeAU(p.taken_at)}`
                                : 'Timestamp missing'}
                            </p>
                            <p className={status.hasGeotag ? 'text-emerald-700 font-mono' : 'text-amber-700 font-semibold'}>
                              {status.hasGeotag
                                ? `Geotag: ${p.gps_lat?.toFixed(4)}, ${p.gps_lng?.toFixed(4)}`
                                : 'Geotag missing'}
                            </p>
                          </>
                        );
                      })()}
                      <button
                        type="button"
                        disabled={aiQcBusy === p.id}
                        onClick={() => handleAiQc(p.id)}
                        className="mt-2 inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                      >
                        <Sparkles className="h-3 w-3 text-amber-600" />
                        {aiQcBusy === p.id ? 'Checking…' : 'AI QC check'}
                      </button>
                      {aiQc[p.id] && (
                        <div className="mt-2 rounded border border-slate-200 bg-white px-2 py-1.5">
                          <p
                            className={
                              aiQc[p.id].verdict === 'pass'
                                ? 'font-bold text-emerald-700'
                                : aiQc[p.id].verdict === 'fail'
                                  ? 'font-bold text-red-700'
                                  : 'font-bold text-amber-700'
                            }
                          >
                            AI QC: {aiQc[p.id].verdict.toUpperCase()}
                          </p>
                          {aiQc[p.id].reasons.map((r) => (
                            <p key={r} className="text-slate-600">{r}</p>
                          ))}
                          <p className="mt-1 text-[10px] text-slate-500">{aiQc[p.id].disclaimer}</p>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <h4 className="text-xs font-bold text-slate-700 mb-2">
              Captured Serial Numbers ({bundle.equipment.length})
            </h4>
            {bundle.equipment.length === 0 ? (
              <p className="text-xs text-slate-500">No equipment serials captured yet.</p>
            ) : (
              <div className="rounded-md border border-slate-200 divide-y divide-slate-100 max-h-64 overflow-y-auto text-xs">
                {bundle.equipment.map((eq) => (
                  <div key={eq.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-800">{formatStatusLabel(eq.type)}</span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span className="text-slate-600">{eq.brand} {eq.model}</span>
                    </div>
                    <span className="font-mono font-semibold text-[#0B1F3A]">{eq.serial_number}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-3 space-y-1 text-xs">
              {evidence.serialCoverage.map((row) => (
                <p key={row.type} className={row.ok ? 'text-emerald-700' : 'text-red-700 font-semibold'}>
                  {formatStatusLabel(row.type)} serials: {row.captured}/{row.expected} expected
                </p>
              ))}
              <p className={evidence.serialLabelPhotos > 0 ? 'text-slate-600' : 'text-amber-700 font-semibold'}>
                Serial-label photos: {evidence.serialLabelPhotos} for {evidence.totalSerials} serial number(s)
              </p>
            </div>
          </div>
        </div>

        {/* Missing-evidence blockers / warnings before handover or STC pack */}
        <div className="mt-6 border-t border-slate-200 pt-5">
          <h4 className="text-xs font-bold text-slate-700 mb-2">
            Evidence Readiness — Before Handover / STC Pack
          </h4>
          {evidence.blockers.length === 0 ? (
            <p className="text-xs text-emerald-700 font-semibold">
              No missing-evidence blockers. Handover pack: {bundle.handover?.generated_at ? 'generated' : 'not generated yet'}.
            </p>
          ) : (
            <ul className="rounded-md border border-red-200 bg-red-50 px-4 py-3 space-y-1">
              {evidence.blockers.map((blocker) => (
                <li key={blocker} className="text-xs text-red-800 flex items-start gap-1.5">
                  <XCircle className="h-3.5 w-3.5 shrink-0 mt-px" />
                  {blocker}
                </li>
              ))}
            </ul>
          )}
          {evidence.warnings.length > 0 && (
            <ul className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 space-y-1">
              {evidence.warnings.map((warning) => (
                <li key={warning} className="text-xs text-amber-800">
                  Warning (does not block): {warning}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* MODULE 8: Pre-lodgement 26-check panel + STC Evidence Pack + Claim Tracker */}
      <PreLodgementPanel
        preLodgement={preLodgement}
        signoffTicked={signoffTicked}
        onSignoffChange={setSignoffTicked}
      />
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A] flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-amber-600" />
              STC Evidence Pack &amp; REC Registry Claim
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Every compliance check must PASS before STC claim can be marked Ready or Submitted.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() =>
                handleDownload(
                  `/jobs/${bundle.job.id}/stc/pack.pdf`,
                  `STC-Evidence-Pack-${bundle.job.job_number}.pdf`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Download STC Pack PDF
            </button>
            <button
              type="button"
              onClick={() =>
                handleDownload(
                  `/jobs/${bundle.job.id}/stc/pack.zip`,
                  `STC-Agent-Pack-${bundle.job.job_number}.zip`
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#132C4E]"
            >
              <Download className="h-3.5 w-3.5" />
              Download STC Agent Pack (ZIP)
            </button>
          </div>
        </div>

        {/* Validation Checklist */}
        <div className="divide-y divide-slate-100 rounded-md border border-slate-200 mb-6">
          {stcValidation.map((item) => (
            <div key={item.key} className="px-4 py-3 flex items-start justify-between gap-4 text-sm">
              <div className="flex items-start gap-2.5">
                {item.status === 'PASS' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-semibold text-slate-900 text-xs">{item.label}</p>
                  <p className="text-xs text-slate-600 mt-0.5">{item.detail}</p>
                </div>
              </div>
              <span
                className={`font-mono text-xs font-bold shrink-0 ${
                  item.status === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {item.status}
              </span>
            </div>
          ))}
        </div>

        <div className="mb-6 rounded-md border border-slate-200 p-4">
          <h4 className="text-xs font-bold text-slate-700 mb-1">STC agent handoff email draft</h4>
          <p className="text-xs text-slate-500 mb-3">Draft only — SolarOps does not send this. Download the pack ZIP/PDF above, attach {handoffDraft.packZipFilename} and {handoffDraft.packPdfFilename}, review the draft, then send it yourself.{handoffDraft.ready ? '' : ' Outstanding blockers are listed in the draft — fix them before submission.'}</p>
          <label htmlFor="install-subject" className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
          <input id="install-subject" readOnly value={handoffDraft.subject} className="mb-3 w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs" />
          <label htmlFor="install-email-draft" className="block text-xs font-semibold text-slate-700 mb-1">Email draft</label>
          <textarea id="install-email-draft" readOnly rows={10} value={handoffDraft.body} className="w-full rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-xs leading-relaxed" />
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void copyHandoff()} className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">{handoffCopied ? 'Copied' : 'Copy draft'}</button>
            <a href={stcHandoffMailto(handoffDraft)} className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">Open in my email app</a>
            <button type="button" onClick={downloadHandoff} className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50">Download draft (.txt)</button>
          </div>
        </div>
        <div className="mb-6 rounded-md border border-slate-200 p-4">
          <h4 className="text-xs font-bold text-slate-700 mb-2">CER documents signed/held before creating STCs</h4>
          {([['designer_installer_statement','Designer + installer compliance statement'],['retailer_statement','Retailer statement'],['electrical_safety_certificate','Certificate of electrical safety'],['wa_notice_of_completion','WA Notice of Completion (WA only)'],['assignment_form_or_owner_rights','STC assignment form / owner rights confirmed']] as const).map(([k,label]) => (
            <label key={k} className="flex items-center gap-2 text-sm py-1"><input type="checkbox" checked={docs[k]} onChange={(e)=>setDocs({...docs,[k]:e.target.checked})} />{label}</label>
          ))}
          <button type="button" disabled={busy} onClick={handleSaveDocs} className="mt-3 rounded-md border border-slate-300 px-4 py-2 text-xs font-semibold">Save Documents Checklist</button>
          <p className="mt-2 text-xs text-slate-500">SolarOps records that documents are held; submission is manual in REC Registry / via your STC agent. Keep documents available for CER request for 5 years.</p>
        </div>
        <form onSubmit={handleSaveStc} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="install-claim-type" className="block text-xs font-semibold text-slate-700 mb-1">Claim Type</label>
            <select id="install-claim-type"
              value={stcForm.claim_type}
              onChange={(e) => setStcForm({ ...stcForm, claim_type: e.target.value as 'SOLAR' | 'BATTERY' | 'BOTH' })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="SOLAR">Solar PV Only</option>
              <option value="BATTERY">Battery Only</option>
              <option value="BOTH">Solar + Battery</option>
            </select>
          </div>

          <div>
            <label htmlFor="install-stc-claim-status" className="block text-xs font-semibold text-slate-700 mb-1">STC Claim Status</label>
            <select id="install-stc-claim-status"
              value={stcForm.claim_status}
              onChange={(e) =>
                setStcForm({ ...stcForm, claim_status: e.target.value as typeof stcForm.claim_status })
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="NOT_READY">Not Ready</option>
              <option value="READY" disabled={!canMarkReady}>
                Ready {failedChecks.length > 0 ? '(Blocked: failed checks)' : !canMarkReady ? '(Requires pre-lodgement sign-off)' : ''}
              </option>
              <option value="SUBMITTED" disabled={!canMarkReady}>
                Submitted {failedChecks.length > 0 ? '(Blocked: failed checks)' : !canMarkReady ? '(Requires pre-lodgement sign-off)' : ''}
              </option>
              <option value="APPROVED" disabled={!canMarkReady}>
                Approved {!canMarkReady ? '(Requires pre-lodgement sign-off)' : ''}
              </option>
              <option value="FAILED">Failed / Audited</option>
            </select>
          </div>

          <div>
            <label htmlFor="install-rec-registry-reference-real-manual-entry" className="block text-xs font-semibold text-slate-700 mb-1">
              REC Registry Reference (Real Manual Entry)
            </label>
            <input id="install-rec-registry-reference-real-manual-entry"
              value={stcForm.rec_registry_ref}
              onChange={(e) => setStcForm({ ...stcForm, rec_registry_ref: e.target.value })}
              placeholder="Required when submitting to REC Registry"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="install-failure-audit-reason-if-failed" className="block text-xs font-semibold text-slate-700 mb-1">Failure / Audit Reason (if Failed)</label>
            <input id="install-failure-audit-reason-if-failed"
              value={stcForm.failure_reason}
              onChange={(e) => setStcForm({ ...stcForm, failure_reason: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
            <div className="text-xs text-slate-600 font-mono">
              {bundle.stcClaim ? (
                <>
                  {bundle.stcClaim.stc_count} STCs · Value:{' '}
                  {bundle.stcClaim.stc_price_used !== null ? formatAud(bundle.stcClaim.stc_value) : 'STC price not set'} ·{' '}
                  <StatusText status={bundle.stcClaim.claim_status} />
                </>
              ) : (
                'Save STC claim record after reviewing checklist.'
              )}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
            >
              Save STC Claim
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

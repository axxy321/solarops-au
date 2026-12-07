import React from 'react';
import { AlertTriangle, CheckCircle2, HelpCircle, PenLine, XCircle } from 'lucide-react';
import type { PreLodgementCheck, PreLodgementResult } from '../../shared/preLodgement.ts';
import { formatDateTimeAU } from '../../lib/formatDate.ts';

const STATUS_ORDER: Array<PreLodgementCheck['status']> = ['FAIL', 'NOT_CHECKED', 'WARN', 'PASS'];

function statusIcon(status: PreLodgementCheck['status']) {
  if (status === 'PASS') return <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />;
  if (status === 'FAIL') return <XCircle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />;
  if (status === 'WARN') return <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />;
  return <HelpCircle className="h-4 w-4 text-slate-500 shrink-0 mt-0.5" />;
}

function statusBadge(status: PreLodgementCheck['status']) {
  const classes =
    status === 'PASS'
      ? 'text-emerald-700'
      : status === 'FAIL'
        ? 'text-red-700'
        : status === 'WARN'
          ? 'text-amber-700'
          : 'text-slate-600';
  return <span className={`font-mono text-xs font-bold shrink-0 ${classes}`}>{status.replace('_', ' ')}</span>;
}

/**
 * Pre-lodgement 26-check panel. Failures first, then not-checked, then
 * warnings, then passes. A human sign-off is required before an STC claim
 * can be marked Ready, Submitted or Approved — the sign-off covers the
 * NOT_CHECKED items, which must be verified outside SolarOps. Passing
 * these checks does not guarantee CER approval.
 */
export const PreLodgementPanel: React.FC<{
  preLodgement: PreLodgementResult | null;
  signoffTicked: boolean;
  onSignoffChange: (signed: boolean) => void;
}> = ({ preLodgement, signoffTicked, onSignoffChange }) => {
  if (!preLodgement) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <h3 className="text-base font-bold text-[#0B1F3A]">Pre-lodgement checks</h3>
        <p className="mt-1 text-xs text-slate-500">
          The 26 pre-lodgement checks could not be loaded for this job. Verify every item manually in
          REC Registry before lodging.
        </p>
      </div>
    );
  }
  const { checks, passed, failed, notChecked, warnings, total } = preLodgement;
  const ordered = [...checks].sort(
    (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  );
  const canSignOff = failed === 0;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 mb-5">
        <div>
          <h3 className="text-base font-bold text-[#0B1F3A]">Pre-lodgement checks — {passed}/{total} passed</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {failed > 0 && `${failed} failed · `}
            {notChecked > 0 && `${notChecked} not checked · `}
            {warnings > 0 && `${warnings} warning${warnings === 1 ? '' : 's'} · `}
            {failed === 0 && notChecked === 0 && warnings === 0
              ? 'All 26 checks pass.'
              : 'Failures are listed first. Nothing is marked as passed unless the evidence is in the system.'}
          </p>
        </div>
        <span className="rounded-md bg-slate-100 px-3 py-1.5 font-mono text-sm font-bold text-[#0B1F3A]">
          {passed}/{total}
        </span>
      </div>

      <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
        Passing these checks does not guarantee CER approval. Verify the current CER rules and the
        12-month creation window in REC Registry before lodging.
      </p>

      <div className="divide-y divide-slate-100 rounded-md border border-slate-200 mb-5">
        {ordered.map((check) => (
          <div key={check.key} className="px-4 py-3 flex items-start justify-between gap-4 text-sm">
            <div className="flex items-start gap-2.5">
              {statusIcon(check.status)}
              <div>
                <p className="font-semibold text-slate-900 text-xs">{check.label}</p>
                <p className="text-xs text-slate-600 mt-0.5">{check.detail}</p>
              </div>
            </div>
            {statusBadge(check.status)}
          </div>
        ))}
      </div>

      <div className="rounded-md border border-slate-200 p-4">
        <h4 className="text-xs font-bold text-slate-700 mb-1 flex items-center gap-1.5">
          <PenLine className="h-3.5 w-3.5 text-amber-600" />
          Human sign-off — required before marking the claim Ready, Submitted or Approved
        </h4>
        {preLodgement.signoff && (
          <p className="text-xs text-emerald-700 mb-2">
            Signed off by {preLodgement.signoff.signedBy} on {formatDateTimeAU(preLodgement.signoff.signedAt)} (
            {preLodgement.signoff.passed} passed, {preLodgement.signoff.failed} failed at sign-off).
          </p>
        )}
        <label className="flex items-start gap-2 text-sm py-1">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={signoffTicked}
            disabled={!canSignOff}
            onChange={(e) => onSignoffChange(e.target.checked)}
          />
          <span>
            I have reviewed all 26 checks above, verified every item marked “not checked” outside SolarOps,
            and I accept that passing these checks does not guarantee CER approval.
          </span>
        </label>
        {!canSignOff && (
          <p className="mt-1 text-xs text-red-700">
            Fix the {failed} failed check{failed === 1 ? '' : 's'} above before signing off.
          </p>
        )}
      </div>
    </div>
  );
};

import React from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { jan2027DeadlineAtRisk } from '../shared/batteryStc.ts';
import { formatDateAU } from '../lib/formatDate.ts';

/**
 * January 2027 battery STC step-down banner.
 *
 * Shows only when the install/certification date is blank (not confirmed
 * yet) or falls in December 2026, and the job has a battery. The STC
 * figures come from the existing CER factor schedule — this banner never
 * changes a price, it only reports the STCs at risk and asks the installer
 * to confirm the install date in writing.
 */
export const Jan2027DeadlineBanner: React.FC<{
  batteryKwh: number;
  /** Install/certification date (YYYY-MM-DD), or null when not confirmed. undefined = not loaded — renders nothing. */
  installDate: string | null | undefined;
  /** 'scheduled' when the date passed in is the planned date, not a confirmed install date. */
  dateKind?: 'install' | 'scheduled';
  jobId?: string;
  jobNumber?: string;
}> = ({ batteryKwh, installDate, dateKind = 'install', jobId, jobNumber }) => {
  if (installDate === undefined) return null;
  const risk = jan2027DeadlineAtRisk(batteryKwh, installDate);
  if (!risk) return null;
  const dateLine =
    risk.installDateStatus === 'blank'
      ? 'No install date is confirmed yet for this job.'
      : dateKind === 'scheduled'
        ? `Scheduled install date is ${formatDateAU(risk.installDate!)}, in December 2026.`
        : `Install/certification date is ${formatDateAU(risk.installDate!)}, in December 2026.`;
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
      <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
        <AlertTriangle className="h-4 w-4 text-amber-700" />
        Battery STCs drop on 1 January 2027{jobNumber ? ` — ${jobNumber}` : ''}
      </div>
      <p className="mt-1.5 text-sm leading-relaxed text-amber-950">
        {dateLine} Battery STC factor drops {risk.currentFactor} to {risk.nextFactor} on 1 January 2027.
        This {risk.batteryKwh} kWh battery is {risk.currentStcs} STCs if installed and certified in
        December 2026, and {risk.nextStcs} STCs from 1 January 2027 — {risk.stcsAtRisk} STCs at risk.
      </p>
      <p className="mt-1.5 text-sm text-amber-950">
        Confirm the install date in writing with the customer. Quoted prices are not changed automatically.
      </p>
      {jobId && (
        <Link to={`/jobs/${jobId}`} className="mt-2 inline-block text-xs font-semibold text-[#0B1F3A] hover:underline">
          Open job →
        </Link>
      )}
    </div>
  );
};

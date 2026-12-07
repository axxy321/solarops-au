import { formatDateAU } from '../lib/formatDate.ts';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowUpRight, Briefcase, Plus } from 'lucide-react';
import { apiFetch, formatAud, getListCache, setListCache } from '../lib/api.ts';
import type { Accreditation, Job } from '../shared/types.ts';
import { formatAddressLine } from '../shared/format.ts';
import { EmptyState, ErrorState, PageHeader, StatusText, TableSkeleton, formatStatusLabel } from '../components/UI.tsx';
import { Jan2027DeadlineBanner } from '../components/Jan2027DeadlineBanner.tsx';

interface DashboardData {
  kpis: {
    jobsThisMonth: number;
    totalActiveJobs: number;
    jobsAwaitingDnsp: number;
    jobsAwaitingEvidence: number;
    stcValueReady: number;
    stcPriceConfigured: boolean;
    overdueInvoices: number;
    accreditationsExpiringSoon: number;
    openComplaints: number;
  };
  expiringAccreditations: Array<
    Accreditation & { expiryInfo: { status: 'EXPIRED' | 'EXPIRING_SOON' | 'VALID'; daysUntilChange: number } }
  >;
  recentJobs: Job[];
  rebateAlerts?: Array<{
    jobId: string;
    jobNumber: string;
    customerName: string;
    changeDate: string;
    currentFactor: number;
    nextFactor: number;
    batteryKwh: number;
    currentStcs: number;
    nextStcs: number;
    stcsAtRisk: number;
    valueAtRiskAud: number | null;
    daysUntilChange: number;
    severity: string;
    /** Install record date, or null when not installed/recorded. */
    installDate?: string | null;
  }>;
}

export const DashboardPage: React.FC = () => {
  const navigate = useNavigate();
  // Seed from the short-lived list cache so revisits render instantly
  // instead of flashing a skeleton on every navigation (round 2, bug 8).
  const [data, setData] = useState<DashboardData | null>(() => getListCache<DashboardData>('dashboard'));
  const [loading, setLoading] = useState(() => getListCache<DashboardData>('dashboard') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<DashboardData>('/dashboard');
      setData(res);
      setListCache('dashboard', res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="Operations Dashboard"
        subtitle="Overview of active jobs, DNSP approvals, STC claims, and invoicing."
        actions={
          <button
            type="button"
            onClick={() => navigate('/jobs?create=1')}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] whitespace-nowrap transition-colors"
          >
            <Plus className="h-4 w-4" />
            Create Job
          </button>
        }
      />

      {error && <ErrorState message={error} onRetry={load} />}

      {loading && !data ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 rounded-xl border border-slate-200 bg-white overflow-hidden">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-28 p-5 border-b sm:border-r border-slate-100 animate-pulse" />
            ))}
          </div>
          <TableSkeleton rows={5} cols={6} />
        </div>
      ) : data ? (
        <div className="space-y-8">
          {/* Unified Architectural KPI Grid — Real DB Figures Only */}
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            <Link
              to="/jobs"
              className="group p-6 border-b border-slate-200 sm:border-r hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">Jobs This Month</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p className="mt-2.5 text-3xl font-bold font-mono tabular-nums text-[#0B1F3A]">
                {data.kpis.jobsThisMonth}
              </p>
              <p className="mt-1 text-xs text-slate-500 tabular-nums">
                {data.kpis.totalActiveJobs} active total
              </p>
            </Link>

            <Link
              to="/jobs?status=DNSP_PENDING"
              className="group p-6 border-b border-slate-200 lg:border-r hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">Jobs Awaiting DNSP</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p className="mt-2.5 text-3xl font-bold font-mono tabular-nums text-amber-700">
                {data.kpis.jobsAwaitingDnsp}
              </p>
              <p className="mt-1 text-xs text-slate-500">Network connection approvals pending</p>
            </Link>

            <Link
              to="/jobs?status=EVIDENCE_REVIEW"
              className="group p-6 border-b border-slate-200 sm:border-r lg:border-r-0 hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">Jobs Awaiting Evidence</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p className="mt-2.5 text-3xl font-bold font-mono tabular-nums text-[#0B1F3A]">
                {data.kpis.jobsAwaitingEvidence}
              </p>
              <p className="mt-1 text-xs text-slate-500">Installing or pending photo/serial review</p>
            </Link>

            <Link
              to="/stc"
              className="group p-6 border-b sm:border-b-0 border-slate-200 lg:border-r hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">STC Value Ready</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p className="mt-2.5 text-3xl font-bold font-mono tabular-nums text-emerald-700">
                {data.kpis.stcPriceConfigured ? formatAud(data.kpis.stcValueReady) : 'Not set'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {data.kpis.stcPriceConfigured
                  ? 'Passed compliance packs ready to lodge'
                  : 'Set your STC price in Settings'}
              </p>
            </Link>

            <Link
              to="/invoices"
              className="group p-6 border-b sm:border-b-0 border-slate-200 sm:border-r hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">Overdue Invoices</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p
                className={`mt-2.5 text-3xl font-bold font-mono tabular-nums ${
                  data.kpis.overdueInvoices > 0 ? 'text-red-700' : 'text-[#0B1F3A]'
                }`}
              >
                {data.kpis.overdueInvoices}
              </p>
              <p className="mt-1 text-xs text-slate-500">Past due date and unpaid</p>
            </Link>

            <Link
              to="/settings?tab=accreditations"
              className="group p-6 hover:bg-slate-50/80 transition-colors"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-500">Accreditations Expiring (30d)</p>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 group-hover:text-[#0B1F3A] transition-colors" />
              </div>
              <p
                className={`mt-2.5 text-3xl font-bold font-mono tabular-nums ${
                  data.kpis.accreditationsExpiringSoon > 0 ? 'text-red-700' : 'text-[#0B1F3A]'
                }`}
              >
                {data.kpis.accreditationsExpiringSoon}
              </p>
              <p className="mt-1 text-xs text-slate-500">Expired installers are blocked from scheduling</p>
            </Link>
          </div>

          {/* Accreditation Alerts (Only if real alerts exist) */}
          {data.expiringAccreditations.length > 0 && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-5">
              <div className="flex items-center gap-2 text-red-900 font-semibold text-sm">
                <AlertTriangle className="h-4 w-4 text-red-700" />
                SAA Accreditation Alerts
              </div>
              <div className="mt-3 divide-y divide-red-200/70 text-sm">
                {data.expiringAccreditations.map((acc) => (
                  <div key={acc.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-red-950">
                      {acc.full_name} · SAA {acc.saa_accreditation_no} · {formatStatusLabel(acc.accreditation_type)}
                    </span>
                    <span className="font-mono text-xs font-semibold text-red-800 tabular-nums">
                      {acc.expiryInfo.status === 'EXPIRED'
                        ? `EXPIRED (${formatDateAU(acc.expiry_date)})`
                        : `Expires in ${acc.expiryInfo.daysUntilChange} days (${formatDateAU(acc.expiry_date)})`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Battery rebate step-down alerts (only when the API sends them) */}
          {data.rebateAlerts && data.rebateAlerts.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-amber-900 font-semibold text-sm">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Battery Rebate Step-Down Alerts
                </div>
                <Link to="/growth" className="text-xs font-semibold text-[#0B1F3A] hover:underline">
                  View Growth
                </Link>
              </div>
              <div className="mt-3 divide-y divide-amber-200/70 text-sm">
                {data.rebateAlerts.map((alert) => (
                  <div key={alert.jobId}>
                    {alert.changeDate === '2027-01-01' && (
                      <div className="py-2">
                        <Jan2027DeadlineBanner
                          batteryKwh={alert.batteryKwh}
                          installDate={alert.installDate}
                          jobId={alert.jobId}
                          jobNumber={alert.jobNumber}
                        />
                      </div>
                    )}
                    <Link
                      to={`/jobs/${alert.jobId}`}
                      className="py-2 flex flex-wrap items-center justify-between gap-2 hover:underline"
                    >
                    <span className="font-medium text-amber-950">
                      {alert.jobNumber} · {alert.customerName} · {alert.batteryKwh} kWh battery
                    </span>
                    <span className="font-mono text-xs font-semibold text-amber-800 tabular-nums">
                      Factor {alert.currentFactor} → {alert.nextFactor} on {formatDateAU(alert.changeDate)} (
                      {alert.daysUntilChange} {alert.daysUntilChange === 1 ? 'day' : 'days'}) · {alert.stcsAtRisk} STCs
                      at risk
                      {alert.valueAtRiskAud != null ? ` · ${formatAud(alert.valueAtRiskAud)}` : ''}
                    </span>
                    </Link>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Jobs or Real Empty State */}
          <section>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-bold text-[#0B1F3A]">Recent Jobs</h2>
              {data.recentJobs.length > 0 && (
                <Link to="/jobs" className="text-xs font-semibold text-[#0B1F3A] hover:underline">
                  View all jobs
                </Link>
              )}
            </div>

            {data.recentJobs.length === 0 ? (
              <EmptyState
                icon={<Briefcase className="h-6 w-6" />}
                title="No jobs yet"
                description="Create your first job to start site survey, quote, DNSP approval, install evidence, and STC submission in one place."
                actionLabel="Create Your First Job"
                onAction={() => navigate('/jobs?create=1')}
              />
            ) : (
              <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">Job #</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4 hidden md:table-cell">Site Address</th>
                      <th className="py-3 px-4 hidden lg:table-cell">DNSP</th>
                      <th className="py-3 px-4">Stage</th>
                      <th className="py-3 px-4 text-right hidden lg:table-cell">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.recentJobs.map((job) => (
                      <tr
                        key={job.id}
                        onClick={() => navigate(`/jobs/${job.id}`)}
                        className="hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A] tabular-nums whitespace-nowrap">
                          {job.job_number}
                        </td>
                        <td className="py-3 px-4 font-medium text-slate-900 whitespace-nowrap">
                          {job.customer ? `${job.customer.first_name} ${job.customer.last_name}` : '—'}
                          {/* Mobile: address under the name so the table
                              fits 375px without horizontal scrolling. */}
                          <span className="block md:hidden mt-0.5 text-xs font-normal text-slate-500 whitespace-normal">
                            {formatAddressLine({
                              address: job.site_address,
                              suburb: job.suburb,
                              state: job.state,
                              postcode: job.postcode,
                            })}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-600 hidden md:table-cell">
                          {formatAddressLine({
                            address: job.site_address,
                            suburb: job.suburb,
                            state: job.state,
                            postcode: job.postcode,
                          })}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap hidden lg:table-cell">
                          {job.dnsps_name || 'Unassigned'}
                        </td>
                        <td className="py-3 px-4">
                          <StatusText status={job.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap hidden lg:table-cell">
                          {formatDateAU(job.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
};

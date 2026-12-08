import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { Logo } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';

interface CompanyRow {
  id: string;
  name: string;
  abn: string | null;
  email: string | null;
  state: string | null;
  postcode: string | null;
  memberCount: number;
  activeMemberCount: number;
  jobCount: number;
  subscriptionPlan: string;
  subscriptionStatus: string;
  hasPaddleSubscription: boolean;
  trialEndsAt: string | null;
  subscriptionCurrentPeriodEnd: string | null;
  xeroConnected: boolean;
  hasXeroToken: boolean;
  hasXeroAccountCodes: boolean;
  xeroSyncReady: boolean;
  createdAt: string | null;
}

interface UserRow {
  id: string;
  companyName: string;
  fullName: string;
  email: string;
  role: string;
  isActive: boolean;
  createdAt: string | null;
}

interface JobRow {
  id: string;
  companyName: string;
  jobNumber: string;
  status: string;
  state: string | null;
  postcode: string | null;
  dnspName: string | null;
  scheduledDate: string | null;
  createdAt: string | null;
}

interface SubscriptionRow {
  companyId: string;
  companyName: string;
  plan: string;
  status: string;
  hasPaddleSubscription: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  cancelAt: string | null;
  pastDueSince: string | null;
  billingGraceUntil: string | null;
  createdAt: string | null;
}

interface PlatformOverview {
  generatedAt: string;
  readOnly: true;
  totals: Record<string, number>;
  breakdowns: Record<string, Record<string, number>>;
  integrationReadiness: {
    paddleConfigured: boolean;
    paddleEnvironment: string;
    companiesWithPaddleSubscription: number;
    resendConfigured: boolean;
    smtpConfigured?: boolean;
    emailConfigured?: boolean;
    customerEmailReady: boolean;
    xeroConfigured: boolean;
    xeroConnectedCompanies: number;
    xeroTokenCompanies: number;
    xeroAccountCodeCompanies: number;
    xeroSyncReadyCompanies: number;
  };
  companies: CompanyRow[];
  users: UserRow[];
  jobs: JobRow[];
  subscriptions: SubscriptionRow[];
  recentSignups: CompanyRow[];
  recentUsers: UserRow[];
  recentJobs: JobRow[];
  listLimit: number;
  warnings: string[];
}

const yesNo = (value: boolean) => (value ? 'Yes' : 'No');

function Breakdown({ title, values }: { title: string; values: Record<string, number> }) {
  const entries = Object.entries(values).sort((a, b) => b[1] - a[1]);
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-sm font-bold text-[#0B1F3A]">{title}</h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No records yet.</p>
      ) : (
        <dl className="mt-3 space-y-1.5 text-sm">
          {entries.map(([label, count]) => (
            <div key={label} className="flex items-center justify-between gap-4">
              <dt className="text-slate-600">{label}</dt>
              <dd className="font-semibold tabular-nums text-slate-900">{count}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function TableSection({
  title,
  headers,
  children,
}: {
  title: string;
  headers: string[];
  children: React.ReactNode;
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-slate-200 bg-white">
      <h2 className="border-b border-slate-200 px-4 py-3 text-sm font-bold text-[#0B1F3A]">
        {title}
      </h2>
      <div className="overflow-x-auto">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              {headers.map((header) => (
                <th key={header} className="whitespace-nowrap px-4 py-2.5 font-semibold">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </section>
  );
}

const cellClass = 'whitespace-nowrap px-4 py-2.5 text-slate-700';

export const PlatformAdminPage: React.FC = () => {
  const { activeCompany, signOut } = useAuth();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setOverview(await apiFetch<PlatformOverview>('/admin/overview'));
    } catch (err) {
      setOverview(null);
      setError(err instanceof Error ? err.message : 'Could not load platform admin.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const totals = overview
    ? [
        ['Companies', overview.totals.companies],
        ['Users', overview.totals.users],
        ['Active users', overview.totals.activeUsers],
        ['Jobs', overview.totals.jobs],
        ['Customers', overview.totals.customers],
        ['Paddle subscriptions', overview.totals.subscriptions],
        ['Active subscriptions', overview.totals.activeSubscriptions],
        ['Trialing', overview.totals.trialingSubscriptions],
        ['Past due', overview.totals.pastDueSubscriptions],
        ['Signups · 7 days', overview.totals.signupsLast7Days],
        ['Signups · 30 days', overview.totals.signupsLast30Days],
        ['Jobs · 30 days', overview.totals.jobsLast30Days],
      ]
    : [];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <SkipLink />
      <header className="border-b border-slate-200 bg-[#0B1F3A] text-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
          <div>
            <Logo tone="light" markClassName="h-9 w-9" textClassName="text-base" />
            <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-amber-400">
              <ShieldCheck className="h-4 w-4" /> Platform admin · read-only
            </p>
            <h1 className="mt-1 text-xl font-bold">SolarOps AU overview</h1>
            <p className="mt-0.5 text-sm text-slate-300">
              Companies, users, jobs, billing and integration readiness.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {activeCompany && (
              <Link
                to="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/15"
              >
                <ArrowLeft className="h-4 w-4" /> Workspace
              </Link>
            )}
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-md bg-amber-500 px-3 py-2 text-sm font-semibold text-[#0B1F3A] disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex items-center gap-1.5 rounded-md bg-white/10 px-3 py-2 text-sm font-semibold hover:bg-white/15"
            >
              <LogOut className="h-4 w-4" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {loading && !overview && <p className="text-sm text-slate-600">Loading platform overview…</p>}
        {error && (
          <div className="rounded-lg border border-red-200 bg-white p-5">
            <h2 className="font-bold text-red-800">Could not load platform admin</h2>
            <p className="mt-1 text-sm text-red-700">{error}</p>
          </div>
        )}

        {overview && (
          <>
            <p className="text-xs text-slate-500">
              Generated {formatDateTimeAU(overview.generatedAt)} · Lists show the newest{' '}
              {overview.listLimit} records · No passwords, tokens or payment identifiers are shown.
            </p>
            {overview.warnings.map((warning) => (
              <p key={warning} className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {warning}
              </p>
            ))}

            <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
              {totals.map(([label, value]) => (
                <div key={label} className="rounded-lg border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold text-slate-500">{label}</p>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-[#0B1F3A]">{value}</p>
                </div>
              ))}
            </section>

            <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
              <Breakdown title="Subscription plans" values={overview.breakdowns.subscriptionPlans} />
              <Breakdown title="Subscription statuses" values={overview.breakdowns.subscriptionStatuses} />
              <Breakdown title="User roles" values={overview.breakdowns.userRoles} />
              <Breakdown title="Job statuses" values={overview.breakdowns.jobStatuses} />
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-4">
              <h2 className="text-sm font-bold text-[#0B1F3A]">Integration readiness</h2>
              <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
                <div>Paddle configured: <strong>{yesNo(overview.integrationReadiness.paddleConfigured)}</strong> ({overview.integrationReadiness.paddleEnvironment})</div>
                <div>Companies with Paddle subscription: <strong>{overview.integrationReadiness.companiesWithPaddleSubscription}</strong></div>
                <div>Email configured: <strong>{yesNo(overview.integrationReadiness.emailConfigured ?? overview.integrationReadiness.resendConfigured)}</strong> (SMTP: {yesNo(Boolean(overview.integrationReadiness.smtpConfigured))})</div>
                <div>Customer email ready: <strong>{yesNo(overview.integrationReadiness.customerEmailReady)}</strong></div>
                <div>Xero configured: <strong>{yesNo(overview.integrationReadiness.xeroConfigured)}</strong></div>
                <div>Xero connected companies: <strong>{overview.integrationReadiness.xeroConnectedCompanies}</strong></div>
                <div>Xero token companies: <strong>{overview.integrationReadiness.xeroTokenCompanies}</strong></div>
                <div>Xero account-code companies: <strong>{overview.integrationReadiness.xeroAccountCodeCompanies}</strong></div>
                <div>Xero sync-ready companies: <strong>{overview.integrationReadiness.xeroSyncReadyCompanies}</strong></div>
              </dl>
            </section>

            <TableSection
              title="Recent signups"
              headers={['Company', 'Email', 'State', 'Members', 'Jobs', 'Plan', 'Status', 'Created']}
            >
              {overview.recentSignups.map((company) => (
                <tr key={company.id}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{company.name}</td>
                  <td className={cellClass}>{company.email || '—'}</td>
                  <td className={cellClass}>{company.state || '—'} {company.postcode || ''}</td>
                  <td className={cellClass}>{company.activeMemberCount}/{company.memberCount}</td>
                  <td className={cellClass}>{company.jobCount}</td>
                  <td className={cellClass}>{company.subscriptionPlan}</td>
                  <td className={cellClass}>{company.subscriptionStatus}</td>
                  <td className={cellClass}>{formatDateAU(company.createdAt)}</td>
                </tr>
              ))}
            </TableSection>

            <TableSection
              title="Companies / workspaces"
              headers={['Company', 'ABN', 'Email', 'Members', 'Jobs', 'Billing', 'Xero', 'Created']}
            >
              {overview.companies.map((company) => (
                <tr key={company.id}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{company.name}</td>
                  <td className={cellClass}>{company.abn || '—'}</td>
                  <td className={cellClass}>{company.email || '—'}</td>
                  <td className={cellClass}>{company.activeMemberCount}/{company.memberCount}</td>
                  <td className={cellClass}>{company.jobCount}</td>
                  <td className={cellClass}>{company.subscriptionPlan} · {company.subscriptionStatus}</td>
                  <td className={cellClass}>{company.xeroSyncReady ? 'Sync ready' : company.xeroConnected ? 'Connected' : 'Not connected'}</td>
                  <td className={cellClass}>{formatDateAU(company.createdAt)}</td>
                </tr>
              ))}
            </TableSection>

            <TableSection
              title="Users / members"
              headers={['Name', 'Email', 'Company', 'Role', 'Active', 'Created']}
            >
              {overview.users.map((user) => (
                <tr key={user.id}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{user.fullName}</td>
                  <td className={cellClass}>{user.email}</td>
                  <td className={cellClass}>{user.companyName || '—'}</td>
                  <td className={cellClass}>{user.role}</td>
                  <td className={cellClass}>{yesNo(user.isActive)}</td>
                  <td className={cellClass}>{formatDateAU(user.createdAt)}</td>
                </tr>
              ))}
            </TableSection>

            <TableSection
              title="Subscriptions / billing"
              headers={['Company', 'Plan', 'Status', 'Paddle linked', 'Trial ends', 'Period ends', 'Cancel at', 'Past due since']}
            >
              {overview.subscriptions.map((subscription) => (
                <tr key={subscription.companyId}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{subscription.companyName}</td>
                  <td className={cellClass}>{subscription.plan}</td>
                  <td className={cellClass}>{subscription.status}</td>
                  <td className={cellClass}>{yesNo(subscription.hasPaddleSubscription)}</td>
                  <td className={cellClass}>{formatDateAU(subscription.trialEndsAt)}</td>
                  <td className={cellClass}>{formatDateAU(subscription.currentPeriodEnd)}</td>
                  <td className={cellClass}>{formatDateAU(subscription.cancelAt)}</td>
                  <td className={cellClass}>{formatDateAU(subscription.pastDueSince)}</td>
                </tr>
              ))}
            </TableSection>

            <TableSection
              title="Recent jobs"
              headers={['Job', 'Company', 'Status', 'State', 'DNSP', 'Scheduled', 'Created']}
            >
              {overview.recentJobs.map((job) => (
                <tr key={job.id}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{job.jobNumber}</td>
                  <td className={cellClass}>{job.companyName || '—'}</td>
                  <td className={cellClass}>{job.status}</td>
                  <td className={cellClass}>{job.state || '—'} {job.postcode || ''}</td>
                  <td className={cellClass}>{job.dnspName || '—'}</td>
                  <td className={cellClass}>{formatDateAU(job.scheduledDate)}</td>
                  <td className={cellClass}>{formatDateAU(job.createdAt)}</td>
                </tr>
              ))}
            </TableSection>

            <TableSection
              title="Jobs"
              headers={['Job', 'Company', 'Status', 'State', 'DNSP', 'Scheduled', 'Created']}
            >
              {overview.jobs.map((job) => (
                <tr key={job.id}>
                  <td className={`${cellClass} font-semibold text-slate-900`}>{job.jobNumber}</td>
                  <td className={cellClass}>{job.companyName || '—'}</td>
                  <td className={cellClass}>{job.status}</td>
                  <td className={cellClass}>{job.state || '—'} {job.postcode || ''}</td>
                  <td className={cellClass}>{job.dnspName || '—'}</td>
                  <td className={cellClass}>{formatDateAU(job.scheduledDate)}</td>
                  <td className={cellClass}>{formatDateAU(job.createdAt)}</td>
                </tr>
              ))}
            </TableSection>
          </>
        )}
      </main>
    </div>
  );
};

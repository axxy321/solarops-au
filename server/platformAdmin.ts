import type { Router } from 'express';
import { requireAuth, requirePlatformAdmin, type AuthedRequest } from './middleware.ts';
import { formatDbError, getAdminClient, getPublicAppConfig } from './supabase.ts';
import { isMissingSchemaError } from './gapClosure.ts';

type Row = Record<string, unknown>;

export interface PlatformIntegrationConfig {
  paddleConfigured: boolean;
  paddleEnvironment: string;
  resendConfigured: boolean;
  smtpConfigured?: boolean;
  emailConfigured?: boolean;
  customerEmailReady: boolean;
  xeroConfigured: boolean;
}

export interface PlatformAdminRows {
  companies: Row[];
  users: Row[];
  jobs: Row[];
  customersTotal: number;
  integrationTokens: Row[];
  warnings?: string[];
}

const LIST_LIMIT = 100;
const PAGE_SIZE = 1000;

function text(value: unknown): string {
  return typeof value === 'string' ? value : value == null ? '' : String(value);
}

function nullableText(value: unknown): string | null {
  const valueText = text(value).trim();
  return valueText || null;
}

function countBy(rows: Row[], field: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    const key = text(row[field]).trim().toUpperCase() || 'UNKNOWN';
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function recentCount(rows: Row[], days: number, now: Date): number {
  const cutoff = now.getTime() - days * 86_400_000;
  return rows.filter((row) => {
    const created = Date.parse(text(row.created_at));
    return Number.isFinite(created) && created >= cutoff && created <= now.getTime();
  }).length;
}

function byNewest(rows: Row[]): Row[] {
  return [...rows].sort(
    (a, b) => Date.parse(text(b.created_at)) - Date.parse(text(a.created_at)),
  );
}

function companyNameById(companies: Row[]): Map<string, string> {
  return new Map(companies.map((company) => [text(company.id), text(company.name)]));
}

/**
 * Build the read-only platform overview from explicitly whitelisted
 * fields. Database rows may contain billing identifiers, bank details,
 * tenant identifiers, addresses and other operational data; none of
 * those fields are copied into this response.
 */
export function buildPlatformAdminOverview(
  rows: PlatformAdminRows,
  integrationConfig: PlatformIntegrationConfig,
  now = new Date(),
) {
  const companies = byNewest(rows.companies);
  const users = byNewest(rows.users);
  const jobs = byNewest(rows.jobs);
  const companyNames = companyNameById(companies);
  const memberCounts = new Map<string, number>();
  const activeMemberCounts = new Map<string, number>();
  const jobCounts = new Map<string, number>();

  for (const user of users) {
    const companyId = text(user.company_id);
    memberCounts.set(companyId, (memberCounts.get(companyId) || 0) + 1);
    if (user.is_active !== false) {
      activeMemberCounts.set(companyId, (activeMemberCounts.get(companyId) || 0) + 1);
    }
  }
  for (const job of jobs) {
    const companyId = text(job.company_id);
    jobCounts.set(companyId, (jobCounts.get(companyId) || 0) + 1);
  }

  const xeroTokenCompanyIds = new Set(
    rows.integrationTokens
      .filter((token) => text(token.provider).toUpperCase() === 'XERO')
      .map((token) => text(token.company_id)),
  );

  const companyList = companies.slice(0, LIST_LIMIT).map((company) => {
    const id = text(company.id);
    const hasXeroAccountCodes = Boolean(
      nullableText(company.xero_sales_account_code) &&
        nullableText(company.xero_bank_account_code),
    );
    const xeroConnected = company.xero_connected === true;
    const hasXeroToken = xeroTokenCompanyIds.has(id);
    return {
      id,
      name: text(company.name),
      abn: nullableText(company.abn),
      email: nullableText(company.email),
      state: nullableText(company.state),
      postcode: nullableText(company.postcode),
      memberCount: memberCounts.get(id) || 0,
      activeMemberCount: activeMemberCounts.get(id) || 0,
      jobCount: jobCounts.get(id) || 0,
      subscriptionPlan: text(company.subscription_plan) || 'UNKNOWN',
      subscriptionStatus: text(company.subscription_status) || 'UNKNOWN',
      hasPaddleSubscription: Boolean(nullableText(company.paddle_subscription_id)),
      trialStartedAt: nullableText(company.trial_started_at),
      trialEndsAt: nullableText(company.trial_ends_at),
      subscriptionCurrentPeriodEnd: nullableText(company.subscription_current_period_end),
      subscriptionCancelAt: nullableText(company.subscription_cancel_at),
      subscriptionPastDueSince: nullableText(company.subscription_past_due_since),
      billingGraceUntil: nullableText(company.billing_grace_until),
      xeroConnected,
      hasXeroToken,
      hasXeroAccountCodes,
      xeroSyncReady:
        integrationConfig.xeroConfigured && xeroConnected && hasXeroToken && hasXeroAccountCodes,
      createdAt: nullableText(company.created_at),
      updatedAt: nullableText(company.updated_at),
    };
  });

  const subscriptions = companyList.map((company) => ({
    companyId: company.id,
    companyName: company.name,
    plan: company.subscriptionPlan,
    status: company.subscriptionStatus,
    hasPaddleSubscription: company.hasPaddleSubscription,
    trialEndsAt: company.trialEndsAt,
    currentPeriodEnd: company.subscriptionCurrentPeriodEnd,
    cancelAt: company.subscriptionCancelAt,
    pastDueSince: company.subscriptionPastDueSince,
    billingGraceUntil: company.billingGraceUntil,
    createdAt: company.createdAt,
  }));

  const userList = users.slice(0, LIST_LIMIT).map((user) => ({
    id: text(user.id),
    companyId: text(user.company_id),
    companyName: companyNames.get(text(user.company_id)) || '',
    fullName: text(user.full_name),
    email: text(user.email),
    role: text(user.role) || 'UNKNOWN',
    isActive: user.is_active !== false,
    createdAt: nullableText(user.created_at),
  }));

  const jobList = jobs.slice(0, LIST_LIMIT).map((job) => ({
    id: text(job.id),
    companyId: text(job.company_id),
    companyName: companyNames.get(text(job.company_id)) || '',
    jobNumber: text(job.job_number),
    status: text(job.status) || 'UNKNOWN',
    state: nullableText(job.state),
    postcode: nullableText(job.postcode),
    dnspName: nullableText(job.dnsps_name),
    scheduledDate: nullableText(job.scheduled_date),
    archivedAt: nullableText(job.archived_at),
    createdAt: nullableText(job.created_at),
  }));

  const subscriptionStatusCounts = countBy(companies, 'subscription_status');
  const xeroConnectedCompanies = companies.filter(
    (company) => company.xero_connected === true,
  ).length;
  const xeroAccountCodeCompanies = companies.filter(
    (company) =>
      nullableText(company.xero_sales_account_code) &&
      nullableText(company.xero_bank_account_code),
  ).length;
  const xeroSyncReadyCompanies = companies.filter((company) => {
    const id = text(company.id);
    return (
      integrationConfig.xeroConfigured &&
      company.xero_connected === true &&
      xeroTokenCompanyIds.has(id) &&
      nullableText(company.xero_sales_account_code) &&
      nullableText(company.xero_bank_account_code)
    );
  }).length;

  return {
    generatedAt: now.toISOString(),
    readOnly: true,
    totals: {
      companies: companies.length,
      users: users.length,
      activeUsers: users.filter((user) => user.is_active !== false).length,
      jobs: jobs.length,
      customers: rows.customersTotal,
      subscriptions: companies.filter((company) =>
        Boolean(nullableText(company.paddle_subscription_id)),
      ).length,
      activeSubscriptions: subscriptionStatusCounts.ACTIVE || 0,
      trialingSubscriptions: subscriptionStatusCounts.TRIALING || 0,
      pastDueSubscriptions: subscriptionStatusCounts.PAST_DUE || 0,
      signupsLast7Days: recentCount(companies, 7, now),
      signupsLast30Days: recentCount(companies, 30, now),
      usersLast7Days: recentCount(users, 7, now),
      usersLast30Days: recentCount(users, 30, now),
      jobsLast7Days: recentCount(jobs, 7, now),
      jobsLast30Days: recentCount(jobs, 30, now),
    },
    breakdowns: {
      subscriptionPlans: countBy(companies, 'subscription_plan'),
      subscriptionStatuses: subscriptionStatusCounts,
      userRoles: countBy(users, 'role'),
      jobStatuses: countBy(jobs, 'status'),
    },
    integrationReadiness: {
      paddleConfigured: integrationConfig.paddleConfigured,
      paddleEnvironment: integrationConfig.paddleEnvironment,
      companiesWithPaddleSubscription: companies.filter((company) =>
        Boolean(nullableText(company.paddle_subscription_id)),
      ).length,
      resendConfigured: integrationConfig.resendConfigured,
      smtpConfigured: Boolean(integrationConfig.smtpConfigured),
      emailConfigured: Boolean(integrationConfig.emailConfigured ?? integrationConfig.resendConfigured),
      customerEmailReady: integrationConfig.customerEmailReady,
      xeroConfigured: integrationConfig.xeroConfigured,
      xeroConnectedCompanies,
      xeroTokenCompanies: xeroTokenCompanyIds.size,
      xeroAccountCodeCompanies,
      xeroSyncReadyCompanies,
    },
    companies: companyList,
    users: userList,
    jobs: jobList,
    subscriptions,
    recentSignups: companyList.slice(0, 20),
    recentUsers: userList.slice(0, 20),
    recentJobs: jobList.slice(0, 20),
    listLimit: LIST_LIMIT,
    warnings: rows.warnings || [],
  };
}

async function fetchAllRows(
  admin: ReturnType<typeof getAdminClient>,
  table: string,
  select: string,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await admin
      .from(table)
      .select(select)
      .order('created_at', { ascending: false })
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    const page = (data || []) as unknown as Row[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

async function fetchCompanies(admin: ReturnType<typeof getAdminClient>): Promise<Row[]> {
  const fullSelect = [
    'id',
    'name',
    'abn',
    'email',
    'state',
    'postcode',
    'paddle_subscription_id',
    'subscription_plan',
    'subscription_status',
    'trial_started_at',
    'trial_ends_at',
    'subscription_current_period_end',
    'subscription_cancel_at',
    'subscription_past_due_since',
    'billing_grace_until',
    'xero_connected',
    'xero_sales_account_code',
    'xero_bank_account_code',
    'created_at',
    'updated_at',
  ].join(',');
  try {
    return await fetchAllRows(admin, 'companies', fullSelect);
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    // Older deployments may not have migration 002/003 billing and Xero
    // columns yet. The overview remains useful with the core fields.
    return fetchAllRows(
      admin,
      'companies',
      'id,name,abn,email,state,postcode,paddle_subscription_id,subscription_plan,subscription_status,xero_connected,created_at,updated_at',
    );
  }
}

async function fetchIntegrationTokens(
  admin: ReturnType<typeof getAdminClient>,
  warnings: string[],
): Promise<Row[]> {
  try {
    // Deliberately excludes tenant_id and encrypted_payload.
    return await fetchAllRows(
      admin,
      'integration_tokens',
      'company_id,provider,expires_at,created_at,updated_at',
    );
  } catch (error) {
    if (!isMissingSchemaError(error)) throw error;
    warnings.push('Integration token table is not available yet; Xero token counts are shown as zero.');
    return [];
  }
}

export function registerPlatformAdminRoutes(router: Router): void {
  router.get(
    '/admin/overview',
    requireAuth,
    requirePlatformAdmin,
    async (_req: AuthedRequest, res) => {
      try {
        const admin = getAdminClient();
        const warnings: string[] = [];
        const [companies, users, jobs, customersResult, integrationTokens] = await Promise.all([
          fetchCompanies(admin),
          fetchAllRows(
            admin,
            'users',
            'id,company_id,full_name,email,role,is_active,created_at',
          ),
          fetchAllRows(
            admin,
            'jobs',
            'id,company_id,job_number,status,state,postcode,dnsps_name,scheduled_date,archived_at,created_at',
          ),
          admin.from('customers').select('id', { count: 'exact', head: true }),
          fetchIntegrationTokens(admin, warnings),
        ]);
        if (customersResult.error) throw customersResult.error;

        const config = getPublicAppConfig();
        return res.json(
          buildPlatformAdminOverview(
            {
              companies,
              users,
              jobs,
              customersTotal: customersResult.count || 0,
              integrationTokens,
              warnings,
            },
            {
              paddleConfigured: config.paddleConfigured,
              paddleEnvironment: config.paddleEnvironment,
              resendConfigured: config.resendConfigured,
              smtpConfigured: config.smtpConfigured,
              emailConfigured: config.emailConfigured,
              customerEmailReady: config.email.customerEmailReady,
              xeroConfigured: config.xeroConfigured,
            },
          ),
        );
      } catch (error) {
        const mapped = formatDbError(error);
        return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
      }
    },
  );
}

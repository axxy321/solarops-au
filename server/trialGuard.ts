import { normalizeAbn } from '../src/shared/validators.ts';

/**
 * 14-day trial anti-misuse decisions.
 *
 * One free trial per normalized ABN and per owner auth account/email.
 * A repeat workspace is still created (so the owner can buy a plan and
 * keep data read-only/exportable), but with no trial: subscription
 * FREE_TRIAL/INACTIVE and no trial dates, which the billing blocker
 * turns into the buy-plan popup for post-cutoff workspaces.
 *
 * A duplicate ABN on an existing company is different: that ABN is
 * already registered to a workspace, so creation/update is refused
 * with 409 instead of silently creating a second workspace for it.
 */

export interface TrialCompanyRow {
  id?: string | null;
  abn?: string | null;
  email?: string | null;
}

export interface TrialOwnerRow {
  company_id?: string | null;
  auth_id?: string | null;
  email?: string | null;
  role?: string | null;
}

export interface TrialClaimRow {
  normalized_abn?: string | null;
  owner_auth_id?: string | null;
  owner_email?: string | null;
  business_email?: string | null;
}

export function normalizeTrialEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

/** Existing company (other than `excludeCompanyId`) with the same normalized ABN. */
export function findDuplicateAbnCompany<T extends TrialCompanyRow>(
  companies: T[],
  abn: string,
  excludeCompanyId?: string | null
): T | null {
  const normalized = normalizeAbn(abn);
  if (!normalized) return null;
  return (
    companies.find(
      (company) =>
        normalizeAbn(company.abn) === normalized &&
        String(company.id ?? '') !== String(excludeCompanyId ?? '')
    ) ?? null
  );
}

export interface TrialEligibilityInput {
  abn: string;
  ownerAuthId: string;
  /** Auth account email plus submitted business email (any may match a prior claim). */
  emails: string[];
  /** Existing companies matching the ABN or either email. */
  priorCompanies?: TrialCompanyRow[];
  /** Existing OWNER memberships matching the auth id or either email. */
  priorOwners?: TrialOwnerRow[];
  /** Persistent trial_claims rows matching ABN/auth/email (migration 005). */
  priorClaims?: TrialClaimRow[];
}

export interface TrialEligibility {
  eligible: boolean;
  code: 'TRIAL_ELIGIBLE' | 'TRIAL_ALREADY_USED_ABN' | 'TRIAL_ALREADY_USED_OWNER';
  reason: string;
}

export const TRIAL_ALREADY_USED_MESSAGE =
  'The 14-day free trial has already been used for this ABN or owner account/email, so this workspace starts without a trial. Buy a plan to make changes; existing data stays readable and exportable.';

export function trialEligibility(input: TrialEligibilityInput): TrialEligibility {
  const normalizedAbn = normalizeAbn(input.abn);
  const emails = new Set(input.emails.map(normalizeTrialEmail).filter(Boolean));

  const abnClaimed =
    (input.priorClaims ?? []).some(
      (claim) => normalizeAbn(claim.normalized_abn) === normalizedAbn
    ) ||
    (input.priorCompanies ?? []).some(
      (company) => normalizeAbn(company.abn) === normalizedAbn
    );
  if (abnClaimed) {
    return {
      eligible: false,
      code: 'TRIAL_ALREADY_USED_ABN',
      reason: TRIAL_ALREADY_USED_MESSAGE,
    };
  }

  const ownerClaimed =
    (input.priorClaims ?? []).some(
      (claim) =>
        String(claim.owner_auth_id ?? '') === input.ownerAuthId ||
        emails.has(normalizeTrialEmail(claim.owner_email)) ||
        emails.has(normalizeTrialEmail(claim.business_email))
    ) ||
    (input.priorOwners ?? []).some(
      (owner) =>
        String(owner.role ?? '').toUpperCase() === 'OWNER' &&
        (String(owner.auth_id ?? '') === input.ownerAuthId ||
          emails.has(normalizeTrialEmail(owner.email)))
    ) ||
    (input.priorCompanies ?? []).some((company) =>
      emails.has(normalizeTrialEmail(company.email))
    );
  if (ownerClaimed) {
    return {
      eligible: false,
      code: 'TRIAL_ALREADY_USED_OWNER',
      reason: TRIAL_ALREADY_USED_MESSAGE,
    };
  }

  return {
    eligible: true,
    code: 'TRIAL_ELIGIBLE',
    reason: 'First workspace for this ABN and owner account/email: 14-day trial granted.',
  };
}

export const ABN_ALREADY_REGISTERED_MESSAGE =
  'This ABN is already registered to an existing SolarOps AU workspace. Sign in to that workspace, or contact support if you believe this is an error. One workspace and one 14-day trial are allowed per ABN.';

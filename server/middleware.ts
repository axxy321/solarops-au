import type { NextFunction, Request, Response } from 'express';
import { getAdminClient, verifySupabaseToken, formatDbError } from './supabase.ts';
import { hasPermission, PermissionAction } from '../src/shared/compliance.ts';
import type { Company, CompanyUser } from '../src/shared/types.ts';
import { billingAccessForCompany, type Row } from './gapClosure.ts';

export interface AuthedRequest extends Request {
  authUser?: { authId: string; email: string; aal?: string };
  companyUser?: CompanyUser;
  company?: Company;
  companyId?: string;
}

// Simple sliding-window in-memory rate limiter for sensitive endpoints
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${req.path}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    if (bucket.count >= maxRequests) {
      return res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    }
    bucket.count += 1;
    return next();
  };
}

// --- MFA (AAL2) enforcement -------------------------------------------------
// A password/email-code sign-in yields an AAL1 token even when the account
// has a verified TOTP factor. The client gates the UI on the challenge,
// but the API must not trust that: an AAL1 token belonging to an account
// with a verified TOTP factor is rejected here until the client completes
// challengeAndVerify and presents an AAL2 token.
//
// Factor presence is cached per user for 60 s so AAL1 (no-factor) users do
// not pay an Auth-admin round-trip on every request. Trade-off: a newly
// verified factor can take up to 60 s to start being enforced server-side
// (the client gate applies immediately), and a removed factor can take up
// to 60 s to stop being enforced.
//
// If factor status cannot be determined (Auth admin API unreachable), the
// request is allowed: locking out every no-factor user during an Auth
// outage would be worse, and the client challenge gate still applies.
// This is a deliberate, documented fail-open on *unknown* status only —
// a confirmed verified factor + AAL1 token is always rejected.
const MFA_FACTOR_CACHE_TTL_MS = 60_000;
const mfaFactorCache = new Map<string, { hasVerifiedTotp: boolean; expiresAt: number }>();

export function clearMfaFactorCache(): void {
  mfaFactorCache.clear();
}

async function hasVerifiedTotpFactor(authId: string): Promise<boolean | null> {
  const cached = mfaFactorCache.get(authId);
  if (cached && cached.expiresAt > Date.now()) return cached.hasVerifiedTotp;
  try {
    const admin = getAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(authId);
    if (error || !data?.user) return null;
    const factors = (data.user as { factors?: Array<{ factor_type?: string; status?: string }> }).factors ?? [];
    const hasVerifiedTotp = factors.some((f) => f.factor_type === 'totp' && f.status === 'verified');
    mfaFactorCache.set(authId, { hasVerifiedTotp, expiresAt: Date.now() + MFA_FACTOR_CACHE_TTL_MS });
    return hasVerifiedTotp;
  } catch {
    return null;
  }
}

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    return res.status(401).json({ code: 'UNAUTHORIZED', error: 'Sign in required.' });
  }
  const verified = await verifySupabaseToken(token);
  if (!verified) {
    return res.status(401).json({ code: 'INVALID_TOKEN', error: 'Session expired or invalid. Please sign in again.' });
  }
  if (verified.aal === 'aal1') {
    const hasFactor = await hasVerifiedTotpFactor(verified.authId);
    if (hasFactor === true) {
      return res.status(403).json({
        code: 'MFA_REQUIRED',
        error: 'Two-factor verification required. Enter the code from your authenticator app to continue.',
      });
    }
  }
  req.authUser = verified;
  return next();
}

export async function requireCompany(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.authUser) {
    return res.status(401).json({ code: 'UNAUTHORIZED', error: 'Sign in required.' });
  }
  try {
    const admin = getAdminClient();
    const requestedCompanyId = (req.headers['x-company-id'] as string | undefined)?.trim();

    // One query, not two: the company is embedded in the membership row
    // (PostgREST many-to-one join) instead of a second sequential lookup.
    // Every authenticated request used to pay for two sequential Supabase
    // round-trips here before the handler's own queries even started
    // (round 4, bug 1) — this halves that middleware cost.
    let query = admin
      .from('users')
      .select('*, company:companies(*)')
      .eq('auth_id', req.authUser.authId)
      .eq('is_active', true);

    if (requestedCompanyId) {
      query = query.eq('company_id', requestedCompanyId);
    }

    const { data: memberships, error } = await query.order('created_at', { ascending: true });
    if (error) {
      const mapped = formatDbError(error);
      return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
    }

    const member = (memberships as Array<CompanyUser & { company?: Company | null }> | null)?.[0];
    if (!member) {
      return res.status(403).json({
        code: 'NO_COMPANY',
        error: 'No active company membership found. Complete company onboarding first.',
      });
    }

    const company = member.company ?? null;
    if (!company) {
      return res.status(403).json({ code: 'NO_COMPANY', error: 'Company record not found.' });
    }

    req.companyUser = member;
    req.company = company as Company;
    req.companyId = member.company_id;

    // Billing blocker: a workspace with no bought plan (trial expired,
    // inactive, paused/canceled, or past-due grace expired) is read-only.
    // Reads, PDFs and data export (GET) stay available; buying a plan,
    // data requests, company settings and platform reference edits are
    // exempt so the workspace can always recover or leave.
    const method = (req.method || 'GET').toUpperCase();
    const path = req.path || '';
    const billingExempt =
      method === 'GET' ||
      method === 'HEAD' ||
      method === 'OPTIONS' ||
      path === '/billing/paddle/checkout' ||
      path === '/settings/data-requests' ||
      path === '/settings/company' ||
      path.startsWith('/reference/') ||
      path === '/setup/seed-reference';
    if (!billingExempt) {
      const billing = billingAccessForCompany(company as unknown as Row);
      if (!billing.allowed) {
        return res.status(402).json({
          code: 'BILLING_REQUIRED',
          billingCode: billing.code,
          error: `${billing.reason} Buy a plan to continue making changes. Your existing data stays readable and exportable.`,
          billing,
        });
      }
    }
    return next();
  } catch (err) {
    const mapped = formatDbError(err);
    return res.status(mapped.status).json({ code: mapped.code, error: mapped.message });
  }
}

export function requirePerm(action: PermissionAction) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.companyUser) {
      return res.status(403).json({ error: 'Company context missing.' });
    }
    if (!hasPermission(req.companyUser.role, action)) {
      return res.status(403).json({
        error: `Your role (${req.companyUser.role}) does not have permission for this action.`,
      });
    }
    return next();
  };
}


function envAllowlist(name: string): Set<string> {
  return new Set(
    (process.env[name] || '')
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Global CER/DNSP/state-scheme reference data is platform-owned, not
 * tenant-owned. A tenant OWNER/ADMIN role therefore grants no reference
 * write access. Only an explicitly allowlisted platform operator may
 * edit it. Auth IDs are preferred; emails are supported for operators
 * who have not yet recorded their Supabase auth UUID. With neither env
 * var set, nobody can edit global reference data through the API.
 */
export function isPlatformAdmin(authUser?: { authId: string; email: string }): boolean {
  if (!authUser) return false;
  const authIds = envAllowlist('PLATFORM_ADMIN_AUTH_IDS');
  const emails = envAllowlist('PLATFORM_ADMIN_EMAILS');
  return (
    authIds.has(authUser.authId.trim().toLowerCase()) ||
    emails.has(authUser.email.trim().toLowerCase())
  );
}

export function requirePlatformAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isPlatformAdmin(req.authUser)) {
    return res.status(403).json({
      code: 'PLATFORM_ADMIN_REQUIRED',
      error: 'Platform administrator access is required.',
    });
  }
  return next();
}

export async function writeAuditLog(params: {
  companyId: string;
  jobId?: string | null;
  userId?: string | null;
  userName: string;
  action: string;
  oldValue?: unknown;
  newValue?: unknown;
}) {
  try {
    const admin = getAdminClient();
    await admin.from('audit_logs').insert({
      company_id: params.companyId,
      job_id: params.jobId ?? null,
      user_id: params.userId ?? null,
      user_name: params.userName,
      action: params.action,
      old_value_json: params.oldValue ?? null,
      new_value_json: params.newValue ?? null,
    });
  } catch {
    // Audit insert error should not leak internals
  }
}

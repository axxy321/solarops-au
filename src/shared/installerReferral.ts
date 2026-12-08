// SolarOps AU installer (workspace) referral program — pure logic only
// (no DB, no env, no I/O).
import { getPricingPlan } from './pricing.ts';
//
// This is NOT the end-customer referral in src/shared/growth.ts
// (referralCodeForCustomer, SOLAR-XXXXXX codes for a workspace's own
// customers). This module is workspace-to-workspace: one installer
// company referring another installer company to SolarOps AU.
//
// Storage model — no migration, no new DB column:
//   * The code is deterministic from the company id (FNV-1a, same
//     approach as the customer code but a different seed and a different
//     prefix), so it needs no storage and is stable across renames.
//   * A referred signup is RECORDED at account creation: POST
//     /auth/register accepts an optional, validated referralCode and
//     stores it in the new Supabase user's user_metadata as
//     `referred_by_installer_code`; AuthPage also keeps a copy in
//     localStorage (solarops:installer-referral-code) as a fallback.
//     There is NO companies.referral_code column in any migration
//     (001–005 checked) and none is invented here.
//   * There is no automatic billing credit. SolarOps AU has no Paddle
//     credit API call for this, and none is faked: the reward is a
//     recorded referral that is honoured MANUALLY by the operator once
//     the referred workspace has made its first Paddle payment. The UI
//     copy in this file states that plainly, and every surface that
//     mentions the reward must use this copy.
//
// Reward (honest wording — do not strengthen it elsewhere):
//   The referrer gets ONE free Pay-Per-Job credit (one Pay-Per-Job
//   credit, valued at the live Pay Per Job price from
//   src/shared/pricing.ts) when a workspace they referred completes
//   its first paid job / first Paddle payment. The referred workspace
//   gets no free job from this program — so never write "you both get
//   your next job free" or any variant.

export const INSTALLER_REFERRAL_SITE_URL = 'https://www.ausolarops.website';

/** Prefix for workspace referral codes. Customer codes use SOLAR-. */
export const INSTALLER_REFERRAL_CODE_PREFIX = 'SO-';

/** Full code format: SO- followed by 6 uppercase base36 characters. */
export const INSTALLER_REFERRAL_CODE_PATTERN = /^SO-[A-Z0-9]{6}$/;

/**
 * Reward value in AUD — one Pay-Per-Job credit. Read from the shared
 * pricing module (Round 34): the reward IS the Pay Per Job price, so a
 * price edit moves the reward with it instead of silently leaving a
 * stale literal behind in this file (the last price copy outside
 * pricing.ts after Round 33 unified the other five surfaces).
 */
export const INSTALLER_REFERRAL_REWARD_AUD = getPricingPlan('PAY_PER_JOB')!.priceAud;

/** Number of free Pay-Per-Job credits the referrer earns per qualifier. */
export const INSTALLER_REFERRAL_FREE_JOB_CREDITS = 1;

/** localStorage key holding a referral code captured on the signup page. */
export const INSTALLER_REFERRAL_STORAGE_KEY = 'solarops:installer-referral-code';

/** Supabase user_metadata key set by POST /auth/register. */
export const INSTALLER_REFERRAL_USER_METADATA_KEY = 'referred_by_installer_code';

/** Contact for claiming a qualified referral credit. */
export const INSTALLER_REFERRAL_CLAIM_EMAIL = 'sales@ausolarops.website';

/** Short reward line — the only reward promise any surface may make. */
export const INSTALLER_REFERRAL_REWARD_TEXT =
  `When a workspace you refer completes its first paid job, you get one free Pay-Per-Job credit — a $${INSTALLER_REFERRAL_REWARD_AUD} value.`;

/**
 * The manual-honouring note. This must appear wherever the reward is
 * shown: the credit is NOT applied automatically and there is no
 * automatic Paddle credit.
 */
export const INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE =
  'The credit is not applied automatically — SolarOps AU does not issue automatic Paddle credits. ' +
  'Once the referred workspace has made its first Paddle payment, email sales@ausolarops.website ' +
  'with your referral code and the referred workspace name, and the free job will be honoured manually.';

/** The three "how it works" steps shown on the Growth page and landing. */
export const INSTALLER_REFERRAL_HOW_IT_WORKS: readonly string[] = [
  'Share your referral link with another Australian solar or battery installer.',
  'They sign up with your code and create their workspace.',
  'When their workspace completes its first paid job, you get one free Pay-Per-Job credit ' +
    `($${INSTALLER_REFERRAL_REWARD_AUD} value), honoured manually — see the note below.`,
] as const;

/** When a referral counts as qualified for the reward. */
export const INSTALLER_REFERRAL_QUALIFIES_WHEN =
  'first paid job / first Paddle payment by the referred workspace';

/**
 * Deterministic installer referral code for a company: derived only from
 * the company id (FNV-1a over an installer-namespaced seed, then a
 * second mixing pass), so it is stable across renames and needs no
 * storage. Format: SO-XXXXXX (uppercase base36). The seed differs from
 * referralCodeForCustomer, so a company id never produces the same
 * suffix as its customer code, and the SO- prefix never collides with
 * the SOLAR- customer prefix.
 */
export function installerReferralCodeForCompany(companyId: string): string {
  const seed = `installer-referral:${String(companyId || '').trim().toLowerCase()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  let second = hash;
  for (let i = 0; i < 4; i += 1) {
    second = Math.imul(second ^ (second >>> 13), 0x5bd1e995) >>> 0;
  }
  const combined = (BigInt(hash) << 32n) | BigInt(second);
  const code = combined.toString(36).toUpperCase().padStart(12, '0').slice(-6);
  return `${INSTALLER_REFERRAL_CODE_PREFIX}${code}`;
}

/**
 * Validate/normalise a raw referral code from a URL (?ref=), form field
 * or stored value. Returns the uppercase SO-XXXXXX code, or null for
 * anything else — including customer SOLAR- codes, which are a different
 * program and are never accepted here.
 */
export function parseInstallerReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return INSTALLER_REFERRAL_CODE_PATTERN.test(code) ? code : null;
}

export function isValidInstallerReferralCode(raw: unknown): boolean {
  return parseInstallerReferralCode(raw) !== null;
}

/**
 * Signup link for a referral code. Signup lives at /login?mode=signup —
 * there is NO /signup route in the app (App.tsx), so a /signup link
 * would 404. Returns null for an invalid code rather than a broken link.
 */
export function installerReferralSignupLink(
  code: string,
  baseUrl: string = INSTALLER_REFERRAL_SITE_URL
): string | null {
  const valid = parseInstallerReferralCode(code);
  if (!valid) return null;
  const base = String(baseUrl || '').replace(/\/$/, '');
  if (!base) return null;
  return `${base}/login?mode=signup&ref=${valid}`;
}

// ---------------------------------------------------------------------------
// Referral record (what "recorded" means — no automatic credit)
// ---------------------------------------------------------------------------

export type InstallerReferralStatus = 'RECORDED' | 'QUALIFIED' | 'HONOURED';

export interface InstallerReferralRecord {
  /** Referrer's SO-XXXXXX code. */
  referrerCode: string;
  /** Email the referred workspace signed up with, when known. */
  referredEmail: string | null;
  status: InstallerReferralStatus;
  /** ISO timestamp the referral was recorded (at referred signup). */
  recordedAt: string;
  /** What must happen before the reward is owed. */
  qualifiesWhen: string;
  /** Reward owed on qualification: 1 free Pay-Per-Job credit (valued at the live Pay Per Job price). */
  rewardAud: number;
  freeJobCredits: number;
  /** Always true: no automatic Paddle credit is ever issued. */
  honouredManually: true;
}

/**
 * Build the recorded-referral record created when a referred workspace
 * signs up. This is a record, not a credit: status starts RECORDED and
 * only becomes QUALIFIED once the referred workspace has made its first
 * Paddle payment, and HONOURED once the operator has manually applied
 * the free job. Nothing here touches Paddle or billing.
 */
export function buildInstallerReferralRecord(input: {
  referrerCode: string;
  referredEmail?: string | null;
  recordedAt?: Date | string;
}): InstallerReferralRecord | null {
  const referrerCode = parseInstallerReferralCode(input.referrerCode);
  if (!referrerCode) return null;
  const recorded = input.recordedAt ? new Date(input.recordedAt) : new Date();
  if (Number.isNaN(recorded.getTime())) return null;
  const email = typeof input.referredEmail === 'string' ? input.referredEmail.trim().toLowerCase() : '';
  return {
    referrerCode,
    referredEmail: email || null,
    status: 'RECORDED',
    recordedAt: recorded.toISOString(),
    qualifiesWhen: INSTALLER_REFERRAL_QUALIFIES_WHEN,
    rewardAud: INSTALLER_REFERRAL_REWARD_AUD,
    freeJobCredits: INSTALLER_REFERRAL_FREE_JOB_CREDITS,
    honouredManually: true,
  };
}

// ---------------------------------------------------------------------------
// GET /api/referral/me response (read-only, derived from the company id)
// ---------------------------------------------------------------------------

export interface InstallerReferralMeResponse {
  companyId: string;
  companyName: string | null;
  code: string;
  signupLink: string;
  rewardAud: number;
  freeJobCredits: number;
  rewardText: string;
  manualCreditNote: string;
  howItWorks: string[];
  honouredManually: true;
}

export function buildInstallerReferralMe(input: {
  companyId: string;
  companyName?: string | null;
}): InstallerReferralMeResponse | null {
  const companyId = String(input.companyId || '').trim();
  if (!companyId) return null;
  const code = installerReferralCodeForCompany(companyId);
  const signupLink = installerReferralSignupLink(code);
  if (!signupLink) return null;
  return {
    companyId,
    companyName: input.companyName?.trim() ? input.companyName.trim() : null,
    code,
    signupLink,
    rewardAud: INSTALLER_REFERRAL_REWARD_AUD,
    freeJobCredits: INSTALLER_REFERRAL_FREE_JOB_CREDITS,
    rewardText: INSTALLER_REFERRAL_REWARD_TEXT,
    manualCreditNote: INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE,
    howItWorks: [...INSTALLER_REFERRAL_HOW_IT_WORKS],
    honouredManually: true,
  };
}

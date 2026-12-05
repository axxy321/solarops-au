import crypto from 'crypto';

export type OtpPurpose = 'login' | 'reset';

interface StoredOtp {
  hash: string;
  expiresAt: number;
  issuedAt: number;
  attempts: number;
  maxAttempts: number;
  userId?: string;
}

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const OTP_RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds between requests per email+purpose
const OTP_MAX_ATTEMPTS = 5;

const otpHmacSecret =
  (process.env.OTP_HMAC_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');

const otpStore = new Map<string, StoredOtp>();

function makeKey(purpose: OtpPurpose, email: string): string {
  return `${purpose}:${email.trim().toLowerCase()}`;
}

function hashOtp(purpose: OtpPurpose, email: string, code: string): string {
  return crypto
    .createHmac('sha256', otpHmacSecret)
    .update(`${purpose}:${email.trim().toLowerCase()}:${code.trim()}`)
    .digest('hex');
}

function pruneExpired(now: number): void {
  for (const [k, v] of otpStore.entries()) {
    if (v.expiresAt <= now) {
      otpStore.delete(k);
    }
  }
}

export function issueOtp(
  purpose: OtpPurpose,
  email: string,
  options?: { userId?: string; now?: number }
): { ok: true; code: string; expiresMinutes: number } | { ok: false; retryAfterSeconds: number } {
  const now = options?.now ?? Date.now();
  pruneExpired(now);

  const key = makeKey(purpose, email);
  const existing = otpStore.get(key);
  if (existing && now - existing.issuedAt < OTP_RESEND_COOLDOWN_MS) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existing.issuedAt)) / 1000)
    );
    return { ok: false, retryAfterSeconds };
  }

  const code = String(crypto.randomInt(100000, 1000000));
  otpStore.set(key, {
    hash: hashOtp(purpose, email, code),
    expiresAt: now + OTP_TTL_MS,
    issuedAt: now,
    attempts: 0,
    maxAttempts: OTP_MAX_ATTEMPTS,
    userId: options?.userId,
  });

  return { ok: true, code, expiresMinutes: Math.round(OTP_TTL_MS / 60_000) };
}

export function verifyOtp(
  purpose: OtpPurpose,
  email: string,
  code: string,
  now = Date.now()
): { valid: true; userId?: string } | { valid: false; reason: string } {
  const normalizedCode = code.trim();
  if (!/^\d{6}$/.test(normalizedCode)) {
    return { valid: false, reason: 'Enter the 6-digit verification code.' };
  }

  const key = makeKey(purpose, email);
  const record = otpStore.get(key);
  if (!record) {
    return { valid: false, reason: 'Verification code is invalid or has expired. Request a new code.' };
  }

  if (record.expiresAt <= now) {
    otpStore.delete(key);
    return { valid: false, reason: 'Verification code has expired. Request a new code.' };
  }

  if (record.attempts >= record.maxAttempts) {
    otpStore.delete(key);
    return { valid: false, reason: 'Too many incorrect attempts. Request a new verification code.' };
  }

  const candidateHash = hashOtp(purpose, email, normalizedCode);
  const expectedBuf = Buffer.from(record.hash, 'hex');
  const candidateBuf = Buffer.from(candidateHash, 'hex');
  const matches =
    expectedBuf.length === candidateBuf.length && crypto.timingSafeEqual(expectedBuf, candidateBuf);

  if (!matches) {
    record.attempts += 1;
    if (record.attempts >= record.maxAttempts) {
      otpStore.delete(key);
      return { valid: false, reason: 'Too many incorrect attempts. Request a new verification code.' };
    }
    const remaining = record.maxAttempts - record.attempts;
    return {
      valid: false,
      reason: `Incorrect verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  // Single-use: consume immediately
  otpStore.delete(key);
  return { valid: true, userId: record.userId };
}

export function clearOtp(purpose: OtpPurpose, email: string): void {
  otpStore.delete(makeKey(purpose, email));
}

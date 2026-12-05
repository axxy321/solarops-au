import { describe, expect, it } from 'vitest';
import { clearOtp, getOtpHmacSecret, issueOtp, verifyOtp } from '../server/authOtp.ts';
import {
  buildInvoiceEmail,
  buildOtpLoginEmail,
  buildPasswordResetEmail,
  buildQuoteEmail,
  buildTeamInviteEmail,
  escapeHtml,
} from '../server/emailTemplates.ts';

describe('Resend Auth OTP Service', () => {
  it('issues a 6-digit OTP, verifies once, and prevents replay', () => {
    const email = 'ops.test.1@example.com';
    clearOtp('login', email);
    const t0 = 1_700_000_000_000;

    const issued = issueOtp('login', email, { now: t0 });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.code).toMatch(/^\d{6}$/);

    // First verification succeeds
    const first = verifyOtp('login', email, issued.code, t0 + 1000);
    expect(first.valid).toBe(true);

    // Replay must fail (single-use)
    const replay = verifyOtp('login', email, issued.code, t0 + 2000);
    expect(replay.valid).toBe(false);
  });

  it('enforces resend cooldown and locks out after 5 failed attempts', () => {
    const email = 'ops.test.2@example.com';
    clearOtp('reset', email);
    const t0 = 1_700_000_100_000;

    const issued = issueOtp('reset', email, { userId: 'usr-123', now: t0 });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    // Cooldown prevents immediate re-issue
    const tooSoon = issueOtp('reset', email, { userId: 'usr-123', now: t0 + 5_000 });
    expect(tooSoon.ok).toBe(false);

    const wrongCode = issued.code === '000000' ? '999999' : '000000';
    for (let i = 0; i < 5; i++) {
      const attempt = verifyOtp('reset', email, wrongCode, t0 + 1000 + i * 100);
      expect(attempt.valid).toBe(false);
    }

    // Even the real code must fail after lockout
    const afterLockout = verifyOtp('reset', email, issued.code, t0 + 2000);
    expect(afterLockout.valid).toBe(false);
  });

  it('expires codes after 10 minutes and isolates login vs reset purposes', () => {
    const email = 'ops.test.3@example.com';
    clearOtp('login', email);
    clearOtp('reset', email);
    const t0 = 1_700_000_200_000;

    const issued = issueOtp('login', email, { now: t0 });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    // Cross-purpose check must fail
    const wrongPurpose = verifyOtp('reset', email, issued.code, t0 + 1000);
    expect(wrongPurpose.valid).toBe(false);

    // Expired check must fail
    const expired = verifyOtp('login', email, issued.code, t0 + 11 * 60_000);
    expect(expired.valid).toBe(false);
  });
});

describe('OTP HMAC secret (B1: must be stable, never random per process)', () => {
  it('returns the configured secret verbatim', () => {
    const prevSecret = process.env.OTP_HMAC_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.OTP_HMAC_SECRET = 'test-secret-value';
    try {
      expect(getOtpHmacSecret()).toBe('test-secret-value');
      // OTPs issued under one secret value verify under the same value
      const email = 'ops.test.secret@example.com';
      clearOtp('login', email);
      const issued = issueOtp('login', email, { now: 1_700_000_300_000 });
      expect(issued.ok).toBe(true);
      if (!issued.ok) return;
      expect(verifyOtp('login', email, issued.code, 1_700_000_301_000).valid).toBe(true);
    } finally {
      if (prevSecret === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prevSecret;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('throws in production when no secret is configured', () => {
    const prevSecret = process.env.OTP_HMAC_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.OTP_HMAC_SECRET;
    process.env.NODE_ENV = 'production';
    try {
      expect(() => getOtpHmacSecret()).toThrow('OTP_HMAC_SECRET is required in production');
    } finally {
      if (prevSecret === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prevSecret;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('uses a fixed development-only secret outside production', () => {
    const prevSecret = process.env.OTP_HMAC_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.OTP_HMAC_SECRET;
    process.env.NODE_ENV = 'test';
    try {
      const first = getOtpHmacSecret();
      const second = getOtpHmacSecret();
      expect(first).toBe(second);
      expect(first).toContain('dev-only');
    } finally {
      if (prevSecret === undefined) delete process.env.OTP_HMAC_SECRET;
      else process.env.OTP_HMAC_SECRET = prevSecret;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});

describe('Resend Email Templates HTML Safety', () => {
  it('escapes HTML special characters and rejects unsafe URL schemes', () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe(
      '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'
    );

    const invite = buildTeamInviteEmail({
      companyName: '<b>Evil Solar</b>',
      role: 'ADMIN',
      appUrl: 'javascript:alert(1)',
    });
    expect(invite.html).not.toContain('<b>Evil Solar</b>');
    expect(invite.html).toContain('&lt;b&gt;Evil Solar&lt;/b&gt;');
    expect(invite.html).not.toContain('javascript:');

    const otpEmail = buildOtpLoginEmail({ code: '482910', expiresMinutes: 10 });
    expect(otpEmail.subject).toContain('482910');
    expect(otpEmail.html).toContain('482910');

    const resetEmail = buildPasswordResetEmail({ code: '193847', expiresMinutes: 10 });
    expect(resetEmail.subject).toContain('193847');
    expect(resetEmail.html).toContain('193847');

    const quoteEmail = buildQuoteEmail({
      customerFirstName: 'Sam',
      jobNumber: 'SOL-2026-0001',
      siteAddress: '10 George St',
      suburb: 'Sydney',
      companyName: 'Solar Co',
      quoteVersion: 1,
      totalPayableLabel: '$8,500.00',
      validUntil: '2026-05-01',
    });
    expect(quoteEmail.html).toContain('SOL-2026-0001');
    expect(quoteEmail.html).toContain('$8,500.00');

    const invEmail = buildInvoiceEmail({
      customerFirstName: 'Sam',
      invoiceNumber: 'INV-1001',
      jobNumber: 'SOL-2026-0001',
      totalLabel: '$8,500.00',
      gstLabel: '$772.73',
      dueDate: '2026-05-15',
      companyName: 'Solar Co',
    });
    expect(invEmail.html).toContain('INV-1001');
  });
});

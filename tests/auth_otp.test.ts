import { describe, expect, it } from 'vitest';
import { clearOtp, issueOtp, verifyOtp } from '../server/authOtp.ts';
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

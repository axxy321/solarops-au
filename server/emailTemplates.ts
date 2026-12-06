/**
 * Branded HTML email templates for SolarOps AU transactional & authentication emails.
 * All dynamic fields are HTML-escaped to prevent injection.
 */

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHref(url: string): string {
  const trimmed = (url || '').trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return escapeHtml(trimmed);
  }
  return '';
}

function renderEmailLayout(params: {
  title: string;
  preheader?: string;
  bodyHtml: string;
  footerNote?: string;
}): string {
  const title = escapeHtml(params.title);
  const preheader = params.preheader ? escapeHtml(params.preheader) : '';
  const footer = escapeHtml(
    params.footerNote || 'SolarOps AU · Australian Solar & Battery Operations'
  );

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
  </head>
  <body style="margin:0;padding:0;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>` : ''}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f8fafc;padding:28px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
            <tr>
              <td style="background-color:#0B1F3A;padding:20px 28px;border-bottom:3px solid #D97706;">
                <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;color:#ffffff;">SolarOps AU</div>
                <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${title}</div>
              </td>
            </tr>
            <tr>
              <td style="padding:28px;font-size:14px;line-height:1.6;color:#334155;">
                ${params.bodyHtml}
              </td>
            </tr>
            <tr>
              <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:16px 28px;font-size:12px;color:#64748b;">
                ${footer}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildOtpLoginEmail(params: { code: string; expiresMinutes: number }): {
  subject: string;
  html: string;
} {
  const code = escapeHtml(params.code);
  const mins = Number(params.expiresMinutes) || 10;
  return {
    subject: `${code} is your SolarOps AU sign-in code`,
    html: renderEmailLayout({
      title: 'One-Time Sign-In Code',
      preheader: `Use code ${code} to sign in to SolarOps AU.`,
      bodyHtml: `
        <p style="margin:0 0 16px;">Use the verification code below to sign in to your SolarOps AU account:</p>
        <div style="margin:20px 0;padding:18px 20px;background-color:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;text-align:center;">
          <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0B1F3A;">${code}</span>
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:#475569;">
          This code expires in <strong>${mins} minutes</strong> and can only be used once.
        </p>
        <p style="margin:0;font-size:12px;color:#64748b;">
          If you did not request this sign-in code, you can safely ignore this email.
        </p>
      `,
    }),
  };
}

export function buildPasswordResetEmail(params: { code: string; expiresMinutes: number }): {
  subject: string;
  html: string;
} {
  const code = escapeHtml(params.code);
  const mins = Number(params.expiresMinutes) || 10;
  return {
    subject: `${code} is your SolarOps AU password reset code`,
    html: renderEmailLayout({
      title: 'Password Reset Request',
      preheader: `Use code ${code} to reset your SolarOps AU password.`,
      bodyHtml: `
        <p style="margin:0 0 16px;">We received a request to reset your SolarOps AU password. Enter this verification code along with your new password:</p>
        <div style="margin:20px 0;padding:18px 20px;background-color:#fffbeb;border:1px solid #fcd34d;border-radius:8px;text-align:center;">
          <span style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0B1F3A;">${code}</span>
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:#475569;">
          This reset code expires in <strong>${mins} minutes</strong> and can only be used once.
        </p>
        <p style="margin:0;font-size:12px;color:#64748b;">
          If you did not request a password reset, no changes have been made to your account.
        </p>
      `,
    }),
  };
}

export function buildWelcomeEmail(params: { appUrl?: string }): {
  subject: string;
  html: string;
} {
  const href = safeHref(params.appUrl || '');
  return {
    subject: 'Welcome to SolarOps AU',
    html: renderEmailLayout({
      title: 'Account Created',
      preheader: 'Your SolarOps AU account is ready.',
      bodyHtml: `
        <p style="margin:0 0 14px;">Your SolarOps AU account has been created.</p>
        <p style="margin:0 0 18px;">Complete your company profile to start managing solar and battery jobs, DNSP applications, on-site install evidence, STC packs, handovers, and invoices.</p>
        ${
          href
            ? `<p style="margin:20px 0;"><a href="${href}" style="display:inline-block;background-color:#0B1F3A;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:6px;">Open SolarOps AU</a></p>`
            : ''
        }
      `,
    }),
  };
}

export function buildTeamInviteEmail(params: {
  companyName: string;
  role: string;
  appUrl?: string;
}): { subject: string; html: string } {
  const company = escapeHtml(params.companyName);
  const role = escapeHtml(params.role);
  const href = safeHref(params.appUrl || '');
  return {
    subject: `You are invited to ${params.companyName} on SolarOps AU`,
    html: renderEmailLayout({
      title: 'Team Invitation',
      preheader: `Join ${params.companyName} on SolarOps AU.`,
      bodyHtml: `
        <p style="margin:0 0 14px;">You have been invited to join <strong>${company}</strong> on SolarOps AU as <strong>${role}</strong>.</p>
        <p style="margin:0 0 18px;">Sign in or create an account using this email address to accept your invitation automatically.</p>
        ${
          href
            ? `<p style="margin:20px 0;"><a href="${href}" style="display:inline-block;background-color:#0B1F3A;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:6px;">Accept Invitation</a></p>`
            : ''
        }
      `,
    }),
  };
}

export function buildQuoteEmail(params: {
  customerFirstName: string;
  jobNumber: string;
  siteAddress: string;
  suburb: string;
  companyName: string;
  quoteVersion: number;
  totalPayableLabel: string;
  validUntil?: string | null;
}): { subject: string; html: string } {
  const firstName = escapeHtml(params.customerFirstName);
  const jobNumber = escapeHtml(params.jobNumber);
  const address = escapeHtml(`${params.siteAddress}, ${params.suburb}`);
  const company = escapeHtml(params.companyName);
  const total = escapeHtml(params.totalPayableLabel);
  const validUntil = params.validUntil ? escapeHtml(params.validUntil) : null;

  return {
    subject: `Solar & Battery Quote ${params.jobNumber} (v${params.quoteVersion}) — ${params.companyName}`,
    html: renderEmailLayout({
      title: `Quote ${jobNumber} · Version v${params.quoteVersion}`,
      preheader: `Your solar and battery quote from ${params.companyName} is attached.`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Hi ${firstName},</p>
        <p style="margin:0 0 14px;">Please find attached your Solar &amp; Battery Quote (<strong>v${params.quoteVersion}</strong>) for <strong>${address}</strong>.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">
          <tr>
            <td style="padding:12px 16px;font-size:13px;color:#475569;">Job Reference</td>
            <td style="padding:12px 16px;font-size:13px;font-weight:600;color:#0B1F3A;text-align:right;">${jobNumber}</td>
          </tr>
          <tr>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;color:#475569;">Total Payable (incl. GST)</td>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:14px;font-weight:700;color:#0B1F3A;text-align:right;">${total}</td>
          </tr>
          ${
            validUntil
              ? `<tr>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;color:#475569;">Valid Until</td>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;font-weight:600;color:#0B1F3A;text-align:right;">${validUntil}</td>
          </tr>`
              : ''
          }
        </table>
        <p style="margin:0;">Regards,<br/><strong>${company}</strong></p>
      `,
      footerNote: `Sent on behalf of ${params.companyName} via SolarOps AU`,
    }),
  };
}

export function buildHandoverEmail(params: {
  customerFirstName: string;
  jobNumber: string;
  siteAddress: string;
  suburb: string;
  companyName: string;
}): { subject: string; html: string } {
  const firstName = escapeHtml(params.customerFirstName);
  const jobNumber = escapeHtml(params.jobNumber);
  const address = escapeHtml(`${params.siteAddress}, ${params.suburb}`);
  const company = escapeHtml(params.companyName);

  return {
    subject: `Your Solar & Battery Handover Pack — ${params.jobNumber} (${params.companyName})`,
    html: renderEmailLayout({
      title: `Customer Handover Pack · ${jobNumber}`,
      preheader: `Your completed Solar & Battery Handover Pack is attached.`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Hi ${firstName},</p>
        <p style="margin:0 0 14px;">Attached is your complete Solar &amp; Battery Handover Pack for <strong>${address}</strong> (Job <strong>${jobNumber}</strong>).</p>
        <p style="margin:0 0 14px;">This pack includes your system summary, commissioning details, safety &amp; shutdown guide, warranty references, and monitoring instructions for your records.</p>
        <p style="margin:0;">Regards,<br/><strong>${company}</strong></p>
      `,
      footerNote: `Sent on behalf of ${params.companyName} via SolarOps AU`,
    }),
  };
}

export function buildInvoiceEmail(params: {
  customerFirstName: string;
  invoiceNumber: string;
  jobNumber: string;
  totalLabel: string;
  gstLabel: string;
  dueDate?: string | null;
  companyName: string;
  paymentLines?: string[];
}): { subject: string; html: string } {
  const firstName = escapeHtml(params.customerFirstName);
  const invoiceNumber = escapeHtml(params.invoiceNumber);
  const jobNumber = escapeHtml(params.jobNumber);
  const total = escapeHtml(params.totalLabel);
  const gst = escapeHtml(params.gstLabel);
  const dueDate = params.dueDate ? escapeHtml(params.dueDate) : 'On receipt';
  const company = escapeHtml(params.companyName);

  return {
    subject: `Tax Invoice ${params.invoiceNumber} — ${params.companyName}`,
    html: renderEmailLayout({
      title: `Tax Invoice ${invoiceNumber}`,
      preheader: `Tax Invoice ${params.invoiceNumber} from ${params.companyName} is attached.`,
      bodyHtml: `
        <p style="margin:0 0 14px;">Hi ${firstName},</p>
        <p style="margin:0 0 14px;">Please find attached Tax Invoice <strong>${invoiceNumber}</strong> for Job <strong>${jobNumber}</strong>.</p>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;">
          <tr>
            <td style="padding:12px 16px;font-size:13px;color:#475569;">Invoice Number</td>
            <td style="padding:12px 16px;font-size:13px;font-weight:600;color:#0B1F3A;text-align:right;">${invoiceNumber}</td>
          </tr>
          <tr>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;color:#475569;">Total Due (incl. ${gst} GST)</td>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:14px;font-weight:700;color:#0B1F3A;text-align:right;">${total}</td>
          </tr>
          <tr>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;color:#475569;">Due Date</td>
            <td style="padding:12px 16px;border-top:1px solid #e2e8f0;font-size:13px;font-weight:600;color:#0B1F3A;text-align:right;">${dueDate}</td>
          </tr>
        </table>
        ${
          params.paymentLines && params.paymentLines.length > 0
            ? `<p style="margin:0 0 14px;"><strong>Payment details</strong><br/>${params.paymentLines
                .map((line) => escapeHtml(line))
                .join('<br/>')}</p>`
            : ''
        }
        <p style="margin:0;">Regards,<br/><strong>${company}</strong></p>
      `,
      footerNote: `Sent on behalf of ${params.companyName} via SolarOps AU`,
    }),
  };
}

export function buildTestEmail(params: { companyName: string; recipientEmail: string }): {
  subject: string;
  html: string;
} {
  const company = escapeHtml(params.companyName);
  const recipient = escapeHtml(params.recipientEmail);
  return {
    subject: `SolarOps AU Email Delivery Test — ${params.companyName}`,
    html: renderEmailLayout({
      title: 'Email Delivery Verified',
      preheader: 'Resend transactional email is active for your SolarOps AU workspace.',
      bodyHtml: `
        <p style="margin:0 0 14px;">Transactional email delivery is active for <strong>${company}</strong>.</p>
        <p style="margin:0 0 14px;">This test email was delivered to <strong>${recipient}</strong>. You can now send OTP sign-in codes, password resets, quotes, handover packs, tax invoices, and team invitations directly from SolarOps AU.</p>
      `,
    }),
  };
}

import type { Request, Response, Router } from 'express';
import { isAuthorizedCronRequest } from './cronBackup.ts';
import { sendTransactionalEmail } from './integrations.ts';
import { emailSenderStatus } from '../src/shared/readiness.ts';

export const OPT_OUT_LINE = 'Not relevant? Reply “unsubscribe” and I won’t contact you again.';
export const MARKETING_SIGNATURE_HTML = `<table cellpadding="0" cellspacing="0" border="0" width="520" style="font-family:Arial,Helvetica,sans-serif;background:#ffffff;color:#0b1f3a;width:520px;max-width:520px"><tr><td width="86" style="width:86px;padding:12px;vertical-align:top;background:#ffffff"><a href="https://www.ausolarops.website"><img src="https://www.ausolarops.website/email/logo-animated.gif" width="72" height="72" alt="SolarOps AU" style="width:72px;height:72px;border-radius:14px;display:block"></a></td><td style="vertical-align:top;border-left:3px solid #f5a623;padding:12px 12px 12px 14px;background:#ffffff"><div style="font-size:18px;font-weight:800;color:#0b1f3a">SolarOps <span style="color:#f5a623">AU</span></div><div style="font-size:13px;color:#475569;margin:2px 0 8px">Battery-job compliance evidence packs, without chasing photos.</div><div style="font-size:13px;line-height:1.6"><a href="mailto:sales@ausolarops.website" style="color:#2563eb;text-decoration:none">sales@ausolarops.website</a><br><a href="https://www.ausolarops.website" style="color:#2563eb;text-decoration:none">www.ausolarops.website</a> &nbsp;·&nbsp; <a href="https://www.ausolarops.website/manual" style="color:#2563eb;text-decoration:none">How it works</a></div><div style="font-size:11px;color:#64748b;margin-top:8px">Built and operated from India for Australian solar &amp; battery installers.</div></td></tr></table>`;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export function escapeHtml(s: string): string {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
export function buildMarketingEmail(text: string): { text: string; html: string } {
  const trimmed = text.trim();
  const withOptOut = /unsubscribe/i.test(trimmed) ? trimmed : `${trimmed}\n\n${OPT_OUT_LINE}`;
  const paragraphs = withOptOut.split(/\n{2,}/).map(p =>
    `<p style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#0b1f3a;margin:0 0 14px">${escapeHtml(p).replace(/\n/g,'<br>')}</p>`).join('');
  return { text: withOptOut, html: `<div style="background:#ffffff;padding:8px">${paragraphs}<br>${MARKETING_SIGNATURE_HTML}</div>` };
}

type Sender = typeof sendTransactionalEmail;
export function createMarketingSendHandler(deps: { send?: Sender; env?: NodeJS.ProcessEnv } = {}) {
  const send = deps.send ?? sendTransactionalEmail;
  return async (req: Request, res: Response) => {
    const env = deps.env ?? process.env;
    if (!(env.CRON_SECRET || '').trim()) return res.status(503).json({ ok:false, error:'Marketing send is not configured.' });
    if (!isAuthorizedCronRequest(req.headers.authorization, env.CRON_SECRET))
      return res.status(401).json({ ok:false, error:'Unauthorized.' });
    const { to, subject, text } = (req.body ?? {}) as Record<string, unknown>;
    if (typeof to !== 'string' || to.length > 254 || !EMAIL_RE.test(to.trim()))
      return res.status(422).json({ ok:false, error:'Valid recipient email required.' });
    if (typeof subject !== 'string' || !subject.trim() || subject.trim().length > 200 || /[\r\n]/.test(subject))
      return res.status(422).json({ ok:false, error:'Subject required (max 200 chars, no newlines).' });
    if (typeof text !== 'string' || !text.trim() || text.length > 20000)
      return res.status(422).json({ ok:false, error:'Text required (max 20000 chars).' });
    if (emailSenderStatus(env).provider !== 'smtp')
      return res.status(503).json({ ok:false, error:'SMTP email is not configured.' });
    const built = buildMarketingEmail(text);
    const result = await send({ to: to.trim(), subject: subject.trim(), html: built.html, text: built.text });
    if (!result.sent) return res.status(502).json({ ok:false, error: result.reason || 'Failed to send email via SMTP.' });
    return res.json({ ok:true, messageId: result.id ?? null, provider:'smtp' });
  };
}
export function registerMarketingSendRoute(router: Router) {
  router.post('/cron/marketing-send', createMarketingSendHandler());
}

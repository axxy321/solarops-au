import type { Response, Router } from 'express';
import {
  createAcceptanceSnapshot,
  issueAcceptanceToken,
  validateAcceptanceToken,
  hashAcceptanceToken,
} from './acceptance.ts';
import {
  decryptTokenPayload,
  encryptTokenPayload,
  parseEncryptedTokenPayload,
  serializeEncryptedTokenPayload,
  syncXeroInvoice,
  syncXeroPayment,
  type FetchLike,
} from './integrationLifecycle.ts';
import { refreshXeroTokens, sendTransactionalEmail } from './integrations.ts';
import {
  AuthedRequest,
  rateLimit,
  requireAuth,
  requireCompany,
  requirePerm,
  writeAuditLog,
} from './middleware.ts';
import { getAdminClient } from './supabase.ts';
import {
  acceptanceLinkSchema,
  communicationLogSchema,
  dataRequestSchema,
  inventoryItemSchema,
  inventoryReservationSchema,
  invoiceCreditSchema,
  leadTaskSchema,
  memberUpdateSchema,
  publicAcceptanceSchema,
  scheduleEventSchema,
} from '../src/shared/validators.ts';
import { audToCents, planCredit, planRefund, MoneyError } from '../src/shared/money.ts';
import { resolveXeroAccountCodes } from '../src/shared/readiness.ts';
import {
  checkCrewAssignment,
  evaluateMemberAction,
  evaluateReservation,
  type CrewAssignment,
  type MemberPolicySubject,
} from '../src/shared/operations.ts';
import type { JobBundle, UserRole } from '../src/shared/types.ts';
import {
  EXPORT_TABLES,
  MIGRATION_REQUIRED_MESSAGE,
  billingAccessForCompany,
  clientIp,
  contractSnapshot,
  deadlineQueueForPage,
  deriveInvoiceState,
  designChecksForPage,
  encryptionKeyMaterial,
  isMissingSchemaError,
  ledgerFromRows,
  operationsReports,
  quoteSnapshot,
  roundAud,
  sanitizeExportRows,
  seatDecisionForCompany,
  summarizeJobMoney,
  xeroConfiguration,
  type Row,
  type XeroTokenPayload,
} from './gapClosure.ts';

export interface GapRouteDeps {
  requireAccessibleJob: (
    req: AuthedRequest,
    res: Response,
    jobId: string
  ) => Promise<Row | null>;
  loadAuthorizedJobBundle: (
    req: AuthedRequest,
    res: Response,
    jobId: string
  ) => Promise<JobBundle | null>;
}

function migrationRequired(res: Response) {
  return res.status(503).json({ code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE });
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function optionalRows(
  query: PromiseLike<{ data: unknown; error: unknown }>
): Promise<{ rows: Row[]; migrationRequired: boolean }> {
  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) return { rows: [], migrationRequired: true };
    return { rows: [], migrationRequired: false };
  }
  return { rows: (data as Row[]) || [], migrationRequired: false };
}

async function loadMoneyRows(companyId: string, jobId: string) {
  const admin = getAdminClient();
  const [invRes, payRes, credRes] = await Promise.all([
    admin.from('invoices').select('*').eq('company_id', companyId).eq('job_id', jobId),
    optionalRows(
      admin.from('invoice_payments').select('*').eq('company_id', companyId).eq('job_id', jobId)
    ),
    optionalRows(
      admin.from('invoice_credits').select('*').eq('company_id', companyId).eq('job_id', jobId)
    ),
  ]);
  return {
    invoices: (invRes.data as Row[]) || [],
    payments: payRes.rows,
    credits: credRes.rows,
    migrationRequired: payRes.migrationRequired || credRes.migrationRequired,
  };
}

function acceptedQuote(bundle: JobBundle): Row | null {
  return (bundle.quotes.find((q) => q.status === 'ACCEPTED') as Row) || null;
}

export function registerGapRoutes(router: Router, deps: GapRouteDeps): void {
  const { requireAccessibleJob, loadAuthorizedJobBundle } = deps;

  // =========================================================================
  // Customer acceptance links (staff creates, customer accepts without login)
  // =========================================================================
  router.post(
    '/jobs/:id/acceptance-links',
    requireAuth,
    requireCompany,
    requirePerm('quotes:edit'),
    rateLimit(20, 60_000),
    async (req: AuthedRequest, res) => {
      const parsed = acceptanceLinkSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0]?.message });
      }
      const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
      if (!bundle) return;
      const quote = (parsed.data.quote_id
        ? bundle.quotes.find((q) => q.id === parsed.data.quote_id)
        : bundle.quotes[0]) as Row | undefined;
      if (!quote) return res.status(404).json({ error: 'Quote not found for this job.' });
      if (quote.status === 'ACCEPTED' && parsed.data.purpose === 'QUOTE') {
        return res.status(409).json({ error: 'This quote has already been accepted.' });
      }
      if (parsed.data.purpose === 'CONTRACT' && bundle.contract?.signed_at) {
        return res.status(409).json({ error: 'This contract has already been signed.' });
      }
      const snapshotValue =
        parsed.data.purpose === 'QUOTE'
          ? quoteSnapshot(req.company as Row, bundle.job as Row, bundle.customer as Row, quote)
          : contractSnapshot(
              req.company as Row,
              bundle.job as Row,
              bundle.customer as Row,
              quote,
              {
                depositAmountAud: Number(bundle.contract?.deposit_amount || 0),
                termsVersion: String(bundle.contract?.terms_version || 'v1.0-AU-NETCC'),
              }
            );
      const snapshot = createAcceptanceSnapshot(snapshotValue);
      const issued = issueAcceptanceToken({
        ttlMs: parsed.data.expires_in_days * 86_400_000,
        snapshot,
      });
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('acceptance_links')
        .insert({
          company_id: req.companyId!,
          job_id: req.params.id,
          quote_id: quote.id,
          contract_id: bundle.contract?.id ?? null,
          purpose: parsed.data.purpose,
          token_hash: issued.record.tokenHash,
          snapshot_json: snapshotValue,
          snapshot_hash: snapshot.sha256,
          snapshot_version: `v${snapshot.version}`,
          recipient_email: parsed.data.recipient_email || bundle.customer?.email || '',
          expires_at: issued.record.expiresAt,
          created_by: req.companyUser!.id,
        })
        .select('id, purpose, expires_at, recipient_email, snapshot_hash')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
      const acceptUrl = `${appUrl}/accept/${issued.token}`;
      let emailResult: unknown = null;
      const recipient = parsed.data.recipient_email || bundle.customer?.email;
      if (recipient && appUrl) {
        emailResult = await sendTransactionalEmail({
          to: recipient,
          replyTo: req.company!.email || undefined,
          subject: `${req.company!.name}: please review and accept your ${
            parsed.data.purpose === 'QUOTE' ? 'quote' : 'contract'
          } (${bundle.job.job_number})`,
          html: `<p>Hello ${escapeHtml(bundle.customer?.first_name || '')},</p>
<p>${escapeHtml(req.company!.name)} has prepared a ${
            parsed.data.purpose === 'QUOTE' ? 'quote' : 'contract'
          } for job ${escapeHtml(bundle.job.job_number)}.</p>
<p><a href="${escapeHtml(acceptUrl)}">Review and accept</a></p>
<p>This link expires on ${escapeHtml(new Date(issued.record.expiresAt).toLocaleDateString('en-AU'))} and can be used once.</p>`,
        });
      }
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: req.params.id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'ACCEPTANCE_LINK_CREATED',
        newValue: {
          purpose: parsed.data.purpose,
          quote_version: quote.version,
          snapshot_hash: snapshot.sha256,
          expires_at: issued.record.expiresAt,
        },
      });
      return res.status(201).json({
        link: data,
        // Raw token returned once to the staff member who created it; only
        // its hash is stored.
        acceptUrl,
        emailResult,
      });
    }
  );

  async function loadAcceptanceLink(token: string) {
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('acceptance_links')
      .select('*')
      .eq('token_hash', hashAcceptanceToken(token))
      .maybeSingle();
    return { link: data as Row | null, error };
  }

  router.get('/public/accept/:token', rateLimit(30, 60_000), async (req, res) => {
    try {
      const { link, error } = await loadAcceptanceLink(req.params.token);
      if (error && isMissingSchemaError(error)) return migrationRequired(res);
      if (!link) return res.status(404).json({ error: 'This acceptance link is not available.' });
      const validation = validateAcceptanceToken({
        token: req.params.token,
        record: {
          tokenHash: link.token_hash,
          expiresAt: link.expires_at,
          usedAt: link.used_at,
          revokedAt: link.revoked_at,
          snapshotHash: link.snapshot_hash,
        },
        expectedSnapshotHash: link.snapshot_hash,
      });
      const alreadyAccepted = Boolean(link.used_at);
      if (!validation.valid && !alreadyAccepted) {
        const message =
          validation.reason === 'expired'
            ? 'This acceptance link has expired. Ask the installer to send a new one.'
            : 'This acceptance link is not available.';
        return res.status(410).json({ error: message, code: validation.reason });
      }
      const admin = getAdminClient();
      const [{ data: company }, { data: job }] = await Promise.all([
        admin.from('companies').select('name').eq('id', link.company_id).maybeSingle(),
        admin
          .from('jobs')
          .select('job_number, customer:customers(first_name, last_name)')
          .eq('id', link.job_id)
          .maybeSingle(),
      ]);
      const customer = (job as Row | null)?.customer as Row | undefined;
      return res.json({
        purpose: link.purpose,
        companyName: company?.name || '',
        jobNumber: (job as Row | null)?.job_number || '',
        customerName: customer
          ? `${customer.first_name || ''} ${customer.last_name || ''}`.trim()
          : '',
        snapshot: link.snapshot_json,
        snapshotHash: link.snapshot_hash,
        expiresAt: link.expires_at,
        alreadyAccepted,
      });
    } catch {
      return res.status(404).json({ error: 'This acceptance link is not available.' });
    }
  });

  router.post('/public/accept/:token', rateLimit(15, 60_000), async (req, res) => {
    const parsed = publicAcceptanceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: parsed.error.issues[0]?.message });
    }
    try {
      const { link, error } = await loadAcceptanceLink(req.params.token);
      if (error && isMissingSchemaError(error)) return migrationRequired(res);
      if (!link) return res.status(404).json({ error: 'This acceptance link is not available.' });
      const validation = validateAcceptanceToken({
        token: req.params.token,
        record: {
          tokenHash: link.token_hash,
          expiresAt: link.expires_at,
          usedAt: link.used_at,
          revokedAt: link.revoked_at,
          snapshotHash: link.snapshot_hash,
        },
        expectedSnapshotHash: link.snapshot_hash,
      });
      if (!validation.valid) {
        return res.status(410).json({
          error:
            validation.reason === 'already_used'
              ? 'This document has already been accepted.'
              : validation.reason === 'expired'
                ? 'This acceptance link has expired. Ask the installer to send a new one.'
                : 'This acceptance link is not available.',
          code: validation.reason,
        });
      }
      const admin = getAdminClient();
      const { data: billingCompany } = await admin.from('companies').select('*').eq('id', link.company_id).maybeSingle();
      if (!billingCompany || !billingAccessForCompany(billingCompany as Row).allowed) {
        return res.status(402).json({ code: 'BILLING_REQUIRED', error: 'This installer workspace needs an active plan before acceptance can be recorded. Please contact the installer.' });
      }
      const nowIso = new Date().toISOString();
      const ip = clientIp(req as any);
      const userAgent = String(req.headers['user-agent'] || '').slice(0, 512);
      // Atomic single-use consume: only the request that flips used_at from
      // NULL proceeds to record acceptance.
      const { data: consumed, error: consumeErr } = await admin
        .from('acceptance_links')
        .update({
          used_at: nowIso,
          accepted_by_name: parsed.data.signer_name,
          accepted_ip: ip,
          accepted_user_agent: userAgent,
        })
        .eq('id', link.id)
        .is('used_at', null)
        .is('revoked_at', null)
        .select('*')
        .maybeSingle();
      if (consumeErr) return res.status(500).json({ error: 'Acceptance could not be recorded.' });
      if (!consumed) {
        return res.status(410).json({ error: 'This document has already been accepted.' });
      }

      if (link.purpose === 'QUOTE' && link.quote_id) {
        // Prevent two accepted quote versions on one job.
        const { data: others } = await admin
          .from('quotes')
          .select('id')
          .eq('company_id', link.company_id)
          .eq('job_id', link.job_id)
          .eq('status', 'ACCEPTED')
          .neq('id', link.quote_id);
        if (others && others.length > 0) {
          return res.status(409).json({
            error:
              'Another quote version on this job was already accepted. Contact the installer; your acceptance attempt was recorded on the link but the quote was not changed.',
          });
        }
        const patch: Row = {
          status: 'ACCEPTED',
          accepted_at: nowIso,
          snapshot_json: link.snapshot_json,
          snapshot_hash: link.snapshot_hash,
          snapshot_version: link.snapshot_version,
          accepted_via: 'CUSTOMER_LINK',
          accepted_by_name: parsed.data.signer_name,
          accepted_ip: ip,
          accepted_user_agent: userAgent,
        };
        let { error: quoteErr } = await admin
          .from('quotes')
          .update(patch)
          .eq('company_id', link.company_id)
          .eq('id', link.quote_id);
        if (quoteErr && isMissingSchemaError(quoteErr)) {
          ({ error: quoteErr } = await admin
            .from('quotes')
            .update({ status: 'ACCEPTED', accepted_at: nowIso })
            .eq('company_id', link.company_id)
            .eq('id', link.quote_id));
        }
        if (quoteErr) return res.status(500).json({ error: 'Acceptance could not be recorded.' });
      }

      if (link.purpose === 'CONTRACT') {
        const snapshot = (link.snapshot_json || {}) as Row;
        const contractTerms = (snapshot.contract || {}) as Row;
        const row: Row = {
          company_id: link.company_id,
          job_id: link.job_id,
          quote_id: link.quote_id,
          signer_name: parsed.data.signer_name,
          signer_email: parsed.data.signer_email,
          consent_checked: true,
          signed_at: nowIso,
          deposit_amount: Number(contractTerms.depositAmountAud || 0),
          terms_version: String(contractTerms.termsVersion || 'v1.0-AU-NETCC'),
          snapshot_json: link.snapshot_json,
          snapshot_hash: link.snapshot_hash,
          snapshot_version: link.snapshot_version,
          accepted_via: 'CUSTOMER_LINK',
          accepted_ip: ip,
          accepted_user_agent: userAgent,
        };
        let { error: contractErr } = await admin
          .from('contracts')
          .upsert(row, { onConflict: 'job_id' });
        if (contractErr && isMissingSchemaError(contractErr)) {
          const {
            snapshot_json: _sj,
            snapshot_hash: _sh,
            snapshot_version: _sv,
            accepted_via: _av,
            accepted_ip: _ip,
            accepted_user_agent: _ua,
            ...legacy
          } = row;
          ({ error: contractErr } = await admin
            .from('contracts')
            .upsert(legacy, { onConflict: 'job_id' }));
        }
        if (contractErr) return res.status(500).json({ error: 'Acceptance could not be recorded.' });
        // Accepting the contract also accepts its quote if not already done.
        if (link.quote_id) {
          await admin
            .from('quotes')
            .update({ status: 'ACCEPTED', accepted_at: nowIso })
            .eq('company_id', link.company_id)
            .eq('id', link.quote_id)
            .neq('status', 'ACCEPTED');
        }
      }

      await writeAuditLog({
        companyId: link.company_id,
        jobId: link.job_id,
        userId: null,
        userName: parsed.data.signer_name,
        action: link.purpose === 'QUOTE' ? 'QUOTE_ACCEPTED_CUSTOMER_LINK' : 'CONTRACT_ACCEPTED_CUSTOMER_LINK',
        newValue: {
          accepted_via: 'CUSTOMER_LINK',
          signer_email: parsed.data.signer_email,
          snapshot_hash: link.snapshot_hash,
          accepted_at: nowIso,
          ip,
        },
      });
      return res.json({
        ok: true,
        purpose: link.purpose,
        acceptedAt: nowIso,
        snapshotHash: link.snapshot_hash,
      });
    } catch {
      return res.status(404).json({ error: 'This acceptance link is not available.' });
    }
  });

  // =========================================================================
  // Money: summary, credits/refunds, reminders, Xero sync
  // =========================================================================
  router.get(
    '/jobs/:id/money',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
      if (!bundle) return;
      const quote = acceptedQuote(bundle);
      const money = await loadMoneyRows(req.companyId!, req.params.id);
      const summary = quote
        ? summarizeJobMoney({
            contractTotalAud: Number(quote.total_payable),
            depositAud: Number(bundle.contract?.deposit_amount || 0),
            invoices: money.invoices,
            payments: money.payments,
            credits: money.credits,
          })
        : null;
      return res.json({
        summary,
        acceptedQuoteId: quote?.id ?? null,
        deposit: bundle.contract
          ? {
              amountAud: Number(bundle.contract.deposit_amount || 0),
              paid: Boolean(bundle.contract.deposit_paid),
              paidAt: bundle.contract.deposit_paid_at ?? null,
              waived: Boolean(bundle.contract.deposit_waived),
            }
          : null,
        invoices: money.invoices.map((inv) => ({
          ...inv,
          derived: deriveInvoiceState(inv, money.payments, money.credits),
        })),
        payments: money.payments,
        credits: money.credits,
        paymentDetails: {
          bankName: req.company?.payment_bank_name || '',
          accountName: req.company?.payment_account_name || '',
          bsb: req.company?.payment_bsb || '',
          accountNumber: req.company?.payment_account_number || '',
          referencePrefix: req.company?.payment_reference_prefix || '',
          paymentLinkUrl: req.company?.payment_link_url || '',
        },
        migrationRequired: money.migrationRequired,
      });
    }
  );

  router.post(
    '/jobs/:id/credits',
    requireAuth,
    requireCompany,
    requirePerm('invoices:manage'),
    async (req: AuthedRequest, res) => {
      const parsed = invoiceCreditSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const bundle = await loadAuthorizedJobBundle(req, res, req.params.id);
      if (!bundle) return;
      const quote = acceptedQuote(bundle);
      if (!quote) return res.status(422).json({ error: 'An accepted quote is required first.' });
      const money = await loadMoneyRows(req.companyId!, req.params.id);
      if (money.migrationRequired) return migrationRequired(res);
      if (parsed.data.invoice_id && !money.invoices.some((i) => i.id === parsed.data.invoice_id)) {
        return res.status(404).json({ error: 'Invoice not found for this job.' });
      }
      const ledger = ledgerFromRows({
        contractTotalAud: Number(quote.total_payable),
        depositAud: Number(bundle.contract?.deposit_amount || 0),
        invoices: money.invoices,
        payments: money.payments,
        credits: money.credits,
      });
      try {
        const amountCents = audToCents(roundAud(parsed.data.amount));
        if (parsed.data.kind === 'CREDIT') {
          planCredit({ ...ledger, amountCents, invoiceId: parsed.data.invoice_id ?? null });
        } else {
          planRefund({ ...ledger, amountCents });
        }
      } catch (err) {
        if (err instanceof MoneyError) {
          return res.status(422).json({ code: err.code, error: err.message });
        }
        throw err;
      }
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('invoice_credits')
        .insert({
          company_id: req.companyId!,
          job_id: req.params.id,
          invoice_id: parsed.data.invoice_id ?? null,
          kind: parsed.data.kind,
          amount: roundAud(parsed.data.amount),
          reason: parsed.data.reason,
          reference: parsed.data.reference,
          recorded_by: req.companyUser!.id,
        })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: req.params.id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: parsed.data.kind === 'CREDIT' ? 'INVOICE_CREDIT_RECORDED' : 'INVOICE_REFUND_RECORDED',
        newValue: { amount: parsed.data.amount, reason: parsed.data.reason },
      });
      return res.status(201).json({ credit: data });
    }
  );

  router.post(
    '/invoices/:invoiceId/remind',
    requireAuth,
    requireCompany,
    requirePerm('invoices:manage'),
    rateLimit(20, 60_000),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const { data: invoice } = await admin
        .from('invoices')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', req.params.invoiceId)
        .maybeSingle();
      if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
      const bundle = await loadAuthorizedJobBundle(req, res, invoice.job_id);
      if (!bundle) return;
      const money = await loadMoneyRows(req.companyId!, invoice.job_id);
      const derived = deriveInvoiceState(invoice, money.payments, money.credits);
      if (!derived.reminderReady) {
        return res.status(422).json({
          error: 'This invoice has no balance due to remind about.',
          derived,
        });
      }
      if (!bundle.customer?.email) {
        return res.status(422).json({ error: 'Customer email is required for a reminder.', derived });
      }
      const paymentLines = [
        req.company?.payment_account_name ? `Account name: ${req.company.payment_account_name}` : '',
        req.company?.payment_bsb ? `BSB: ${req.company.payment_bsb}` : '',
        req.company?.payment_account_number
          ? `Account number: ${req.company.payment_account_number}`
          : '',
        req.company?.payment_link_url ? `Pay online: ${req.company.payment_link_url}` : '',
      ].filter(Boolean);
      const emailResult = await sendTransactionalEmail({
        to: bundle.customer.email,
        replyTo: req.company!.email || undefined,
        subject: `Reminder: invoice ${invoice.invoice_number} balance $${derived.balanceDueAud.toFixed(2)}`,
        html: `<p>Hello ${escapeHtml(bundle.customer.first_name || '')},</p>
<p>This is a reminder that invoice <strong>${escapeHtml(invoice.invoice_number)}</strong> for job ${escapeHtml(bundle.job.job_number)} has a balance due of <strong>$${derived.balanceDueAud.toFixed(2)}</strong>${
          invoice.due_date ? ` (due ${escapeHtml(String(invoice.due_date))})` : ''
        }.</p>
${paymentLines.length ? `<p>${paymentLines.map(escapeHtml).join('<br>')}</p>` : ''}
<p>Please use reference ${escapeHtml(
          `${req.company?.payment_reference_prefix || ''}${invoice.invoice_number}`
        )}.</p>
<p>${escapeHtml(req.company!.name)}</p>`,
      });
      let updated = invoice;
      if (emailResult.sent) {
        const { data: saved, error } = await admin
          .from('invoices')
          .update({
            reminder_count: Number(invoice.reminder_count || 0) + 1,
            last_reminder_at: new Date().toISOString(),
            status: derived.isOverdue ? 'OVERDUE' : invoice.status,
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', req.companyId!)
          .eq('id', invoice.id)
          .select('*')
          .single();
        if (!error && saved) updated = saved;
        await writeAuditLog({
          companyId: req.companyId!,
          jobId: invoice.job_id,
          userId: req.companyUser!.id,
          userName: req.companyUser!.full_name,
          action: 'INVOICE_REMINDER_SENT',
          newValue: { invoice_number: invoice.invoice_number, balance_due: derived.balanceDueAud },
        });
      }
      return res.json({ emailResult, invoice: updated, derived });
    }
  );

  async function loadXeroToken(companyId: string): Promise<
    | { ok: true; token: XeroTokenPayload }
    | { ok: false; status: number; code: string; error: string }
  > {
    const config = xeroConfiguration(process.env);
    const key = encryptionKeyMaterial(process.env);
    if (!config.readyToConnect || !key) {
      return {
        ok: false,
        status: 503,
        code: 'XERO_NOT_CONFIGURED',
        error:
          'Xero is not connected. Connect Xero in Settings before syncing. Nothing was sent.',
      };
    }
    const admin = getAdminClient();
    const { data, error } = await admin
      .from('integration_tokens')
      .select('*')
      .eq('company_id', companyId)
      .eq('provider', 'XERO')
      .maybeSingle();
    if (error && isMissingSchemaError(error)) {
      return { ok: false, status: 503, code: 'MIGRATION_REQUIRED', error: MIGRATION_REQUIRED_MESSAGE };
    }
    if (!data) {
      return {
        ok: false,
        status: 503,
        code: 'XERO_NOT_CONNECTED',
        error: 'Xero is not connected for this company. Connect it in Settings first. Nothing was sent.',
      };
    }
    let token: XeroTokenPayload;
    try {
      token = decryptTokenPayload<XeroTokenPayload>(
        parseEncryptedTokenPayload(data.encrypted_payload),
        key,
        { aad: `xero:${companyId}` }
      );
    } catch {
      return {
        ok: false,
        status: 503,
        code: 'XERO_TOKEN_UNREADABLE',
        error: 'Stored Xero tokens could not be decrypted. Reconnect Xero in Settings.',
      };
    }
    const expiresSoon =
      token.expiresAt && Date.parse(token.expiresAt) < Date.now() + 60_000;
    if (expiresSoon && token.refreshToken) {
      const refreshed = await refreshXeroTokens(token.refreshToken);
      if (!refreshed.ok) {
        return { ok: false, status: 502, code: 'XERO_REFRESH_FAILED', error: refreshed.reason };
      }
      token = {
        ...token,
        accessToken: refreshed.accessToken,
        refreshToken: refreshed.refreshToken,
        expiresAt: refreshed.expiresAt,
      };
      await admin
        .from('integration_tokens')
        .update({
          encrypted_payload: serializeEncryptedTokenPayload(
            encryptTokenPayload(token, key, { aad: `xero:${companyId}` })
          ),
          expires_at: token.expiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq('company_id', companyId)
        .eq('provider', 'XERO');
    }
    return { ok: true, token };
  }

  router.post(
    '/invoices/:invoiceId/xero-sync',
    requireAuth,
    requireCompany,
    requirePerm('invoices:manage'),
    rateLimit(20, 60_000),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const { data: invoice } = await admin
        .from('invoices')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', req.params.invoiceId)
        .maybeSingle();
      if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
      const bundle = await loadAuthorizedJobBundle(req, res, invoice.job_id);
      if (!bundle) return;
      // Company codes (Settings) first, env vars only as fallback.
      const accountCodes = resolveXeroAccountCodes(process.env, req.company);
      const salesAccount = accountCodes.salesAccountCode || '';
      if (!salesAccount) {
        return res.status(503).json({
          code: 'XERO_ACCOUNT_NOT_CONFIGURED',
          error:
            'No Xero sales account code is set for this company, so the invoice was not sent to Xero. Add the sales account code from your own Xero chart of accounts in Settings > Integrations.',
        });
      }
      const loaded = await loadXeroToken(req.companyId!);
      if (!loaded.ok) return res.status(loaded.status).json({ code: loaded.code, error: loaded.error });
      const fetchFn = globalThis.fetch as unknown as FetchLike;
      let xeroInvoiceId = invoice.xero_invoice_id as string | null;
      let invoiceResult: unknown = null;
      if (!xeroInvoiceId) {
        const result = await syncXeroInvoice({
          fetchFn,
          accessToken: loaded.token.accessToken,
          tenantId: loaded.token.tenantId,
          idempotencyKey: `solarops-invoice-${invoice.id}`,
          invoice: {
            contactName: bundle.customer
              ? `${bundle.customer.first_name} ${bundle.customer.last_name}`.trim()
              : 'Customer',
            invoiceNumber: invoice.invoice_number,
            date: String(invoice.created_at || new Date().toISOString()).slice(0, 10),
            dueDate: invoice.due_date ?? undefined,
            reference: bundle.job.job_number,
            currencyCode: 'AUD',
            status: 'AUTHORISED',
            lineAmountTypes: 'Exclusive',
            lineItems: [
              {
                description: `Solar installation ${bundle.job.job_number} (${invoice.invoice_kind || 'FINAL'})`,
                quantity: 1,
                unitAmount: Number(invoice.amount),
                accountCode: salesAccount,
                taxType: 'OUTPUT',
              },
            ],
          },
        });
        invoiceResult = result;
        if (!result.ok) {
          await admin
            .from('invoices')
            .update({
              xero_sync_status: 'FAILED',
              xero_sync_error: result.reason,
              updated_at: new Date().toISOString(),
            })
            .eq('company_id', req.companyId!)
            .eq('id', invoice.id);
          return res.status(502).json({ code: result.code, error: result.reason, result });
        }
        xeroInvoiceId = result.xeroId;
        await admin
          .from('invoices')
          .update({
            xero_invoice_id: xeroInvoiceId,
            xero_sync_status: 'SYNCED',
            xero_synced_at: new Date().toISOString(),
            xero_sync_error: '',
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', req.companyId!)
          .eq('id', invoice.id);
      }
      // Sync any recorded payments that have no Xero payment id yet.
      const paymentResults: unknown[] = [];
      const bankAccount = accountCodes.bankAccountCode || '';
      const money = await loadMoneyRows(req.companyId!, invoice.job_id);
      const unsynced = money.payments.filter(
        (p) => p.invoice_id === invoice.id && !p.xero_payment_id
      );
      if (unsynced.length > 0 && !bankAccount) {
        paymentResults.push({
          ok: false,
          code: 'XERO_ACCOUNT_NOT_CONFIGURED',
          reason:
            'No Xero bank account code is set for this company, so payments were not sent to Xero. Add the bank account code from your own Xero chart of accounts in Settings > Integrations.',
        });
      } else {
        for (const payment of unsynced) {
          const result = await syncXeroPayment({
            fetchFn,
            accessToken: loaded.token.accessToken,
            tenantId: loaded.token.tenantId,
            idempotencyKey: `solarops-payment-${payment.id}`,
            payment: {
              xeroInvoiceId: xeroInvoiceId!,
              accountCode: bankAccount,
              date: String(payment.paid_at || new Date().toISOString()).slice(0, 10),
              amount: Number(payment.amount),
              reference: payment.reference || invoice.invoice_number,
            },
          });
          paymentResults.push(result);
          if (result.ok) {
            await admin
              .from('invoice_payments')
              .update({ xero_payment_id: result.xeroId })
              .eq('company_id', req.companyId!)
              .eq('id', payment.id);
          }
        }
      }
      await writeAuditLog({
        companyId: req.companyId!,
        jobId: invoice.job_id,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'INVOICE_XERO_SYNCED',
        newValue: { invoice_number: invoice.invoice_number, xero_invoice_id: xeroInvoiceId },
      });
      return res.json({ ok: true, xeroInvoiceId, invoiceResult, paymentResults });
    }
  );

  // =========================================================================
  // Operations: tasks, communications, schedule, inventory, reports
  // =========================================================================
  router.get(
    '/operations',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const cid = req.companyId!;
      const [
        tasks,
        communications,
        scheduleEvents,
        inventory,
        reservations,
        jobsRes,
        quotesRes,
        invoicesRes,
        payments,
        credits,
        stcRes,
        dnspRes,
        schemesRes,
        designsRes,
        servicesRes,
      ] = await Promise.all([
        optionalRows(admin.from('lead_tasks').select('*').eq('company_id', cid).order('due_at')),
        optionalRows(
          admin
            .from('communication_logs')
            .select('*')
            .eq('company_id', cid)
            .order('created_at', { ascending: false })
            .limit(100)
        ),
        optionalRows(
          admin.from('schedule_events').select('*').eq('company_id', cid).order('starts_at')
        ),
        optionalRows(admin.from('inventory_items').select('*').eq('company_id', cid).order('name')),
        optionalRows(admin.from('inventory_reservations').select('*').eq('company_id', cid)),
        admin.from('jobs').select('*').eq('company_id', cid).is('archived_at', null),
        admin.from('quotes').select('*').eq('company_id', cid),
        admin.from('invoices').select('*').eq('company_id', cid),
        optionalRows(admin.from('invoice_payments').select('*').eq('company_id', cid)),
        optionalRows(admin.from('invoice_credits').select('*').eq('company_id', cid)),
        admin.from('stc_claims').select('*').eq('company_id', cid),
        admin.from('dnsps_applications').select('*').eq('company_id', cid),
        admin.from('state_schemes').select('*').eq('company_id', cid),
        admin.from('designs').select('*').eq('company_id', cid),
        admin.from('services').select('*').eq('company_id', cid),
      ]);
      const jobs = (jobsRes.data as Row[]) || [];
      const migrationRequired =
        tasks.migrationRequired ||
        communications.migrationRequired ||
        scheduleEvents.migrationRequired ||
        inventory.migrationRequired;
      return res.json({
        migrationRequired,
        tasks: tasks.rows,
        communications: communications.rows.filter((row) => !String(row.subject || '').startsWith('[growth:')),
        scheduleEvents: scheduleEvents.rows,
        inventory: inventory.rows,
        reservations: reservations.rows,
        deadlines: deadlineQueueForPage({
          dnsp: (dnspRes.data as Row[]) || [],
          stc: (stcRes.data as Row[]) || [],
          schemes: (schemesRes.data as Row[]) || [],
          jobs,
        }),
        designChecks: designChecksForPage({
          jobs,
          designs: (designsRes.data as Row[]) || [],
        }),
        reports: operationsReports({
          jobs,
          quotes: (quotesRes.data as Row[]) || [],
          invoices: (invoicesRes.data as Row[]) || [],
          payments: payments.rows,
          credits: credits.rows,
          stcClaims: (stcRes.data as Row[]) || [],
          tasks: tasks.rows,
          inventory: inventory.rows,
          services: (servicesRes.data as Row[]) || [],
        }),
        billing: billingAccessForCompany(req.company as Row),
      });
    }
  );

  async function validateOptionalLinks(
    req: AuthedRequest,
    res: Response,
    links: { customer_id?: string | null; job_id?: string | null; assigned_user_id?: string | null }
  ): Promise<boolean> {
    const admin = getAdminClient();
    if (links.job_id && !(await requireAccessibleJob(req, res, links.job_id))) return false;
    if (links.customer_id) {
      const { data } = await admin
        .from('customers')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('id', links.customer_id)
        .maybeSingle();
      if (!data) {
        res.status(404).json({ error: 'Customer not found in your company.' });
        return false;
      }
    }
    if (links.assigned_user_id) {
      const { data } = await admin
        .from('users')
        .select('id')
        .eq('company_id', req.companyId!)
        .eq('id', links.assigned_user_id)
        .eq('is_active', true)
        .maybeSingle();
      if (!data) {
        res.status(404).json({ error: 'Assigned user not found in your company.' });
        return false;
      }
    }
    return true;
  }

  router.post(
    '/operations/tasks',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      if (req.companyUser!.role === 'VIEWER') {
        return res.status(403).json({ error: 'Viewer role cannot create tasks.' });
      }
      const parsed = leadTaskSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      if (!(await validateOptionalLinks(req, res, parsed.data))) return;
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('lead_tasks')
        .insert({ ...parsed.data, company_id: req.companyId!, status: 'OPEN' })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      return res.status(201).json({ task: data });
    }
  );

  router.patch(
    '/operations/tasks/:id',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      if (req.companyUser!.role === 'VIEWER') {
        return res.status(403).json({ error: 'Viewer role cannot update tasks.' });
      }
      const status = String(req.body?.status || '');
      if (!['OPEN', 'DONE', 'CANCELLED'].includes(status)) {
        return res.status(400).json({ error: 'Invalid task status.' });
      }
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('lead_tasks')
        .update({
          status,
          completed_at: status === 'DONE' ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        })
        .eq('company_id', req.companyId!)
        .eq('id', req.params.id)
        .select('*')
        .maybeSingle();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      if (!data) return res.status(404).json({ error: 'Task not found.' });
      return res.json({ task: data });
    }
  );

  router.post(
    '/operations/communications',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      if (req.companyUser!.role === 'VIEWER') {
        return res.status(403).json({ error: 'Viewer role cannot log communications.' });
      }
      const parsed = communicationLogSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      if (!(await validateOptionalLinks(req, res, parsed.data))) return;
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('communication_logs')
        .insert({
          ...parsed.data,
          company_id: req.companyId!,
          // Logged only. No SMS/email is sent by this endpoint.
          status: 'LOGGED',
          created_by: req.companyUser!.id,
        })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      return res.status(201).json({ communication: data });
    }
  );

  router.post(
    '/operations/schedule-events',
    requireAuth,
    requireCompany,
    requirePerm('jobs:status_to_install'),
    async (req: AuthedRequest, res) => {
      const parsed = scheduleEventSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      if (Date.parse(parsed.data.ends_at) <= Date.parse(parsed.data.starts_at)) {
        return res.status(400).json({ error: 'Event end must be after its start.' });
      }
      if (!(await validateOptionalLinks(req, res, { job_id: parsed.data.job_id }))) return;
      const admin = getAdminClient();
      // Crew members must belong to this company.
      if (parsed.data.crew_user_ids.length > 0) {
        const { data: crew } = await admin
          .from('users')
          .select('id')
          .eq('company_id', req.companyId!)
          .in('id', parsed.data.crew_user_ids);
        if (!crew || crew.length !== new Set(parsed.data.crew_user_ids).size) {
          return res.status(404).json({ error: 'A crew member was not found in your company.' });
        }
        const existing = await optionalRows(
          admin.from('schedule_events').select('*').eq('company_id', req.companyId!)
        );
        if (existing.migrationRequired) return migrationRequired(res);
        const assignments: CrewAssignment[] = existing.rows.flatMap((event) =>
          (Array.isArray(event.crew_user_ids) ? event.crew_user_ids : []).map(
            (memberId: string) => ({
              id: String(event.id),
              memberId: String(memberId),
              jobId: String(event.job_id || 'none'),
              startsAt: event.starts_at,
              endsAt: event.ends_at,
            })
          )
        );
        for (const memberId of parsed.data.crew_user_ids) {
          const check = checkCrewAssignment(
            {
              id: 'candidate',
              memberId,
              jobId: parsed.data.job_id || 'none',
              startsAt: parsed.data.starts_at,
              endsAt: parsed.data.ends_at,
            },
            assignments
          );
          if (!check.available) {
            return res.status(409).json({
              code: 'CREW_CONFLICT',
              error: 'A crew member is already scheduled during this time.',
              conflicts: check.conflicts,
            });
          }
        }
      }
      const { data, error } = await admin
        .from('schedule_events')
        .insert({ ...parsed.data, company_id: req.companyId! })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      return res.status(201).json({ event: data });
    }
  );

  router.post(
    '/operations/inventory',
    requireAuth,
    requireCompany,
    requirePerm('settings:edit'),
    async (req: AuthedRequest, res) => {
      const parsed = inventoryItemSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const admin = getAdminClient();
      if (parsed.data.equipment_library_id) {
        const { data } = await admin
          .from('equipment_library')
          .select('id')
          .eq('company_id', req.companyId!)
          .eq('id', parsed.data.equipment_library_id)
          .maybeSingle();
        if (!data) return res.status(404).json({ error: 'Equipment library item not found.' });
      }
      const { data, error } = await admin
        .from('inventory_items')
        .insert({ ...parsed.data, company_id: req.companyId!, quantity_reserved: 0 })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      return res.status(201).json({ item: data });
    }
  );

  router.post(
    '/operations/inventory/reservations',
    requireAuth,
    requireCompany,
    requirePerm('settings:edit'),
    async (req: AuthedRequest, res) => {
      const parsed = inventoryReservationSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      if (!(await requireAccessibleJob(req, res, parsed.data.job_id))) return;
      const admin = getAdminClient();
      const { data: item, error: itemErr } = await admin
        .from('inventory_items')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', parsed.data.inventory_item_id)
        .maybeSingle();
      if (itemErr && isMissingSchemaError(itemErr)) return migrationRequired(res);
      if (!item) return res.status(404).json({ error: 'Inventory item not found.' });
      const evaluation = evaluateReservation(
        {
          id: item.id,
          onHand: Number(item.quantity_on_hand),
          reserved: Number(item.quantity_reserved),
          unitCostAud: Number(item.unit_cost_aud),
        },
        parsed.data.quantity
      );
      if (!evaluation.ok) {
        return res.status(422).json({
          code: 'INSUFFICIENT_STOCK',
          error: `Only ${evaluation.available} available; ${evaluation.shortfall} short.`,
          evaluation,
        });
      }
      const { data: reservation, error } = await admin
        .from('inventory_reservations')
        .insert({ ...parsed.data, company_id: req.companyId!, status: 'RESERVED' })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      await admin
        .from('inventory_items')
        .update({
          quantity_reserved: evaluation.resultingReserved,
          updated_at: new Date().toISOString(),
        })
        .eq('company_id', req.companyId!)
        .eq('id', item.id);
      return res.status(201).json({ reservation });
    }
  );

  router.patch(
    '/operations/inventory/reservations/:id',
    requireAuth,
    requireCompany,
    requirePerm('settings:edit'),
    async (req: AuthedRequest, res) => {
      const status = String(req.body?.status || '');
      if (!['RELEASED', 'CONSUMED'].includes(status)) {
        return res.status(400).json({ error: 'Reservation status must be RELEASED or CONSUMED.' });
      }
      const admin = getAdminClient();
      const { data: reservation, error } = await admin
        .from('inventory_reservations')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', req.params.id)
        .maybeSingle();
      if (error && isMissingSchemaError(error)) return migrationRequired(res);
      if (!reservation) return res.status(404).json({ error: 'Reservation not found.' });
      if (reservation.status !== 'RESERVED') {
        return res.status(409).json({ error: 'Reservation is no longer active.' });
      }
      const { data: item } = await admin
        .from('inventory_items')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', reservation.inventory_item_id)
        .maybeSingle();
      if (item) {
        const qty = Number(reservation.quantity);
        await admin
          .from('inventory_items')
          .update({
            quantity_reserved: Math.max(0, Number(item.quantity_reserved) - qty),
            quantity_on_hand:
              status === 'CONSUMED'
                ? Math.max(0, Number(item.quantity_on_hand) - qty)
                : Number(item.quantity_on_hand),
            updated_at: new Date().toISOString(),
          })
          .eq('company_id', req.companyId!)
          .eq('id', item.id);
      }
      const { data, error: updateErr } = await admin
        .from('inventory_reservations')
        .update({ status, updated_at: new Date().toISOString() })
        .eq('company_id', req.companyId!)
        .eq('id', reservation.id)
        .select('*')
        .single();
      if (updateErr) return res.status(500).json({ error: updateErr.message });
      return res.json({ reservation: data });
    }
  );

  // =========================================================================
  // Member management, data export / delete requests, service updates
  // =========================================================================
  async function loadMembers(companyId: string): Promise<Row[]> {
    const admin = getAdminClient();
    const { data } = await admin.from('users').select('*').eq('company_id', companyId);
    return (data as Row[]) || [];
  }

  function toSubject(row: Row): MemberPolicySubject {
    return {
      id: String(row.id),
      companyId: String(row.company_id),
      role: row.role as UserRole,
      isActive: Boolean(row.is_active),
    };
  }

  router.patch(
    '/settings/members/:id',
    requireAuth,
    requireCompany,
    requirePerm('users:manage'),
    async (req: AuthedRequest, res) => {
      const parsed = memberUpdateSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      if (parsed.data.role === undefined && parsed.data.is_active === undefined) {
        return res.status(400).json({ error: 'Provide a role or is_active change.' });
      }
      const members = await loadMembers(req.companyId!);
      const target = members.find((m) => m.id === req.params.id);
      if (!target) return res.status(404).json({ error: 'Member not found in your company.' });
      const actor = toSubject(req.companyUser as Row);
      const subjects = members.map(toSubject);
      const admin = getAdminClient();

      if (parsed.data.role !== undefined && parsed.data.role !== target.role) {
        const decision = evaluateMemberAction(actor, toSubject(target), 'CHANGE_ROLE', subjects, {
          newRole: parsed.data.role as UserRole,
        });
        if (!decision.allowed) {
          return res.status(403).json({ error: decision.reasons[0]?.message, reasons: decision.reasons });
        }
      }
      if (parsed.data.is_active !== undefined && parsed.data.is_active !== target.is_active) {
        const action = parsed.data.is_active ? 'REACTIVATE' : 'DEACTIVATE';
        const decision = evaluateMemberAction(actor, toSubject(target), action, subjects);
        if (!decision.allowed) {
          return res.status(403).json({ error: decision.reasons[0]?.message, reasons: decision.reasons });
        }
        if (parsed.data.is_active) {
          const seatsUsed = members.filter((m) => m.is_active).length;
          const seat = seatDecisionForCompany(req.company as Row, seatsUsed);
          if (!seat.allowed) return res.status(403).json({ code: seat.code, error: seat.reason });
        }
      }
      const patch: Row = {};
      if (parsed.data.role !== undefined) patch.role = parsed.data.role;
      if (parsed.data.is_active !== undefined) patch.is_active = parsed.data.is_active;
      const { data, error } = await admin
        .from('users')
        .update(patch)
        .eq('company_id', req.companyId!)
        .eq('id', target.id)
        .select('*')
        .single();
      if (error) return res.status(500).json({ error: error.message });
      await writeAuditLog({
        companyId: req.companyId!,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'MEMBER_UPDATED',
        oldValue: { member_id: target.id, role: target.role, is_active: target.is_active },
        newValue: patch,
      });
      return res.json({ member: data });
    }
  );

  router.delete(
    '/settings/members/:id',
    requireAuth,
    requireCompany,
    requirePerm('users:manage'),
    async (req: AuthedRequest, res) => {
      const members = await loadMembers(req.companyId!);
      const target = members.find((m) => m.id === req.params.id);
      if (!target) return res.status(404).json({ error: 'Member not found in your company.' });
      const decision = evaluateMemberAction(
        toSubject(req.companyUser as Row),
        toSubject(target),
        'REMOVE',
        members.map(toSubject)
      );
      if (!decision.allowed) {
        return res.status(403).json({ error: decision.reasons[0]?.message, reasons: decision.reasons });
      }
      const admin = getAdminClient();
      const { error } = await admin
        .from('users')
        .delete()
        .eq('company_id', req.companyId!)
        .eq('id', target.id);
      if (error) return res.status(500).json({ error: error.message });
      await writeAuditLog({
        companyId: req.companyId!,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'MEMBER_REMOVED',
        oldValue: { member_id: target.id, email: target.email, role: target.role },
      });
      return res.json({ ok: true });
    }
  );

  router.get(
    '/settings/data-export',
    requireAuth,
    requireCompany,
    async (req: AuthedRequest, res) => {
      if (req.companyUser!.role !== 'OWNER') {
        return res.status(403).json({ error: 'Only the company owner can export all tenant data.' });
      }
      const admin = getAdminClient();
      const tables: Record<string, Row[]> = {};
      const unavailable: string[] = [];
      for (const table of EXPORT_TABLES) {
        const { rows, migrationRequired } = await optionalRows(
          admin.from(table).select('*').eq('company_id', req.companyId!)
        );
        if (migrationRequired) unavailable.push(table);
        tables[table] = sanitizeExportRows(table, rows);
      }
      const payload = {
        exportFormat: 'solarops-tenant-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        company: sanitizeExportRows('companies', [req.company as Row])[0],
        tables,
        tableCounts: Object.fromEntries(
          Object.entries(tables).map(([table, rows]) => [table, rows.length])
        ),
        unavailableTables: unavailable,
        note:
          unavailable.length > 0
            ? 'Some tables require migration 002 and are not included yet.'
            : 'Complete tenant export. Integration tokens and invite/acceptance secrets are never exported.',
      };
      await writeAuditLog({
        companyId: req.companyId!,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: 'TENANT_DATA_EXPORTED',
        newValue: { tables: Object.keys(tables).length, unavailable },
      });
      res.setHeader('Content-Type', 'application/json');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="solarops-export-${new Date().toISOString().slice(0, 10)}.json"`
      );
      return res.send(JSON.stringify(payload, null, 2));
    }
  );

  router.post(
    '/settings/data-requests',
    requireAuth,
    requireCompany,
    async (req: AuthedRequest, res) => {
      if (req.companyUser!.role !== 'OWNER') {
        return res.status(403).json({
          error: 'Only the company owner can request a data export or deletion.',
        });
      }
      const parsed = dataRequestSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });
      const admin = getAdminClient();
      const { data, error } = await admin
        .from('data_requests')
        .insert({
          company_id: req.companyId!,
          requested_by: req.companyUser!.id,
          kind: parsed.data.kind,
          status: 'REQUESTED',
          notes: parsed.data.notes,
        })
        .select('*')
        .single();
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      await writeAuditLog({
        companyId: req.companyId!,
        userId: req.companyUser!.id,
        userName: req.companyUser!.full_name,
        action: parsed.data.kind === 'DELETE' ? 'DATA_DELETE_REQUESTED' : 'DATA_EXPORT_REQUESTED',
        newValue: { request_id: data.id },
      });
      return res.status(201).json({
        request: data,
        message:
          parsed.data.kind === 'DELETE'
            ? 'Deletion request recorded. Data is not deleted immediately; the operator verifies identity/authority and retention obligations first.'
            : 'Export request recorded. The owner can also download an immediate export from Settings.',
      });
    }
  );

  router.get(
    '/settings/data-requests',
    requireAuth,
    requireCompany,
    requirePerm('read:all'),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const { rows, migrationRequired } = await optionalRows(
        admin
          .from('data_requests')
          .select('*')
          .eq('company_id', req.companyId!)
          .order('created_at', { ascending: false })
      );
      return res.json({ requests: rows, migrationRequired });
    }
  );

  router.patch(
    '/services/:id',
    requireAuth,
    requireCompany,
    requirePerm('service:manage'),
    async (req: AuthedRequest, res) => {
      const admin = getAdminClient();
      const { data: existing } = await admin
        .from('services')
        .select('*')
        .eq('company_id', req.companyId!)
        .eq('id', req.params.id)
        .maybeSingle();
      if (!existing) return res.status(404).json({ error: 'Service not found.' });
      if (!(await requireAccessibleJob(req, res, existing.job_id))) return;
      const body = (req.body || {}) as Row;
      const patch: Row = {};
      if (body.status !== undefined) {
        if (!['OPEN', 'SCHEDULED', 'IN_PROGRESS', 'DONE', 'CANCELLED'].includes(body.status)) {
          return res.status(400).json({ error: 'Invalid service status.' });
        }
        patch.status = body.status;
        patch.completed_at = body.status === 'DONE' ? new Date().toISOString() : null;
      }
      if (body.assigned_user_id !== undefined) {
        if (body.assigned_user_id) {
          const { data: user } = await admin
            .from('users')
            .select('id')
            .eq('company_id', req.companyId!)
            .eq('id', body.assigned_user_id)
            .eq('is_active', true)
            .maybeSingle();
          if (!user) return res.status(404).json({ error: 'Assigned user not found.' });
        }
        patch.assigned_user_id = body.assigned_user_id;
      }
      if (body.scheduled_at !== undefined) patch.scheduled_at = body.scheduled_at;
      if (body.estimated_cost_aud !== undefined) {
        patch.estimated_cost_aud = Math.max(0, Number(body.estimated_cost_aud) || 0);
      }
      if (body.actual_cost_aud !== undefined) {
        patch.actual_cost_aud = Math.max(0, Number(body.actual_cost_aud) || 0);
      }
      if (body.warranty_claim_ref !== undefined) {
        patch.warranty_claim_ref = String(body.warranty_claim_ref).slice(0, 120);
      }
      if (body.notes !== undefined) patch.notes = String(body.notes);
      if (body.due_date !== undefined) patch.due_date = body.due_date;
      if (Object.keys(patch).length === 0) {
        return res.status(400).json({ error: 'Nothing to update.' });
      }
      let { data, error } = await admin
        .from('services')
        .update(patch)
        .eq('company_id', req.companyId!)
        .eq('id', existing.id)
        .select('*')
        .single();
      let migrationRequiredFlag = false;
      if (error && isMissingSchemaError(error)) {
        const legacyPatch: Row = {};
        for (const key of ['status', 'completed_at', 'notes', 'due_date']) {
          if (patch[key] !== undefined && ['OPEN', 'DONE'].includes(String(patch.status || 'OPEN'))) {
            legacyPatch[key] = patch[key];
          }
        }
        if (Object.keys(legacyPatch).length > 0) {
          ({ data, error } = await admin
            .from('services')
            .update(legacyPatch)
            .eq('company_id', req.companyId!)
            .eq('id', existing.id)
            .select('*')
            .single());
          migrationRequiredFlag = true;
        }
      }
      if (error) {
        if (isMissingSchemaError(error)) return migrationRequired(res);
        return res.status(500).json({ error: error.message });
      }
      return res.json({ service: data, migrationRequired: migrationRequiredFlag });
    }
  );
}

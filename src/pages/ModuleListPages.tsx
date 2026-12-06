import { formatDateAU } from '../lib/formatDate.ts';
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileCheck2, FileSpreadsheet, Receipt, ShieldCheck, Zap } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, exportToCsv, formatAud, getListCache, setListCache } from '../lib/api.ts';
import { EmptyState, ErrorState, PageHeader, StatusText, TableSkeleton } from '../components/UI.tsx';

interface JobRef {
  id: string;
  job_number: string;
  site_address: string;
  suburb: string;
  state?: string;
  customer?: { first_name: string; last_name: string; email?: string };
}

export const QuotesPage: React.FC = () => {
  const navigate = useNavigate();
  type QuoteRow = Record<string, unknown> & { id: string; job?: JobRef };
  // Seed from the list cache so revisits render instantly (round 4, bug 1).
  const [rows, setRows] = useState<QuoteRow[]>(() => getListCache<QuoteRow[]>('quotes:list') ?? []);
  const [loading, setLoading] = useState(() => getListCache<QuoteRow[]>('quotes:list') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ quotes: QuoteRow[] }>('/quotes');
      setRows(res.quotes);
      setListCache('quotes:list', res.quotes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load quotes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="Quotes"
        subtitle="Versioned solar and battery quotes with transparent CER STC calculations."
        actions={
          rows.length > 0 ? (
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'solarops-quotes.csv',
                  rows.map((r) => ({
                    job_number: r.job?.job_number || '',
                    version: r.version,
                    system_kw: r.system_kw,
                    stc_count: r.stc_count,
                    total_payable: r.total_payable,
                    status: r.status,
                    valid_until: r.valid_until || '',
                  }))
                )
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export CSV
            </button>
          ) : undefined
        }
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileSpreadsheet className="h-6 w-6" />}
          title="No quotes yet"
          description="Open a job and complete the site survey and system design to create versioned CER-compliant quotes."
          actionLabel="Go to Jobs"
          onAction={() => navigate('/jobs')}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Version / Size</th>
                <th className="py-3 px-4">STCs</th>
                <th className="py-3 px-4">Total Payable</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                    <Link to={`/jobs/${q.job?.id}`} className="hover:underline">
                      {q.job?.job_number}
                    </Link>
                  </td>
                  <td className="py-3 px-4">
                    {q.job?.customer ? `${q.job.customer.first_name} ${q.job.customer.last_name}` : '—'}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">
                    v{String(q.version)} · {String(q.system_kw)} kW
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{String(q.stc_count)} STCs</td>
                  <td className="py-3 px-4 font-mono font-semibold tabular-nums">
                    {formatAud(Number(q.total_payable))}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText status={String(q.status)} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedPdf(`/quotes/${q.id}/pdf`, `Quote-${q.job?.job_number}-v${q.version}.pdf`)
                      }
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline"
                    >
                      Download PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const DnspListPage: React.FC = () => {
  const navigate = useNavigate();
  type DnspRow = Record<string, unknown> & { id: string; job?: JobRef };
  // Seed from the list cache so revisits render instantly (round 4, bug 1).
  const [rows, setRows] = useState<DnspRow[]>(() => getListCache<DnspRow[]>('dnsps:list') ?? []);
  const [loading, setLoading] = useState(() => getListCache<DnspRow[]>('dnsps:list') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ applications: DnspRow[] }>('/dnsps');
      setRows(res.applications);
      setListCache('dnsps:list', res.applications);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load DNSP applications.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="DNSP Applications"
        subtitle="Track network connection approvals and export limits across Australian DNSPs."
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Zap className="h-6 w-6" />}
          title="No DNSP applications yet"
          description="Once a job has an accepted quote, signed contract, and deposit, manage its Ausgrid, Endeavour, Energex, or VIC DNSP submission from the job workspace."
          actionLabel="Open Jobs"
          onAction={() => navigate('/jobs')}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">DNSP</th>
                <th className="py-3 px-4">Ref #</th>
                <th className="py-3 px-4">Requested Export</th>
                <th className="py-3 px-4">Approved Export</th>
                <th className="py-3 px-4">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                    <Link to={`/jobs/${a.job?.id}`} className="hover:underline">
                      {a.job?.job_number}
                    </Link>
                  </td>
                  <td className="py-3 px-4 font-medium">{String(a.dnsps_name)}</td>
                  <td className="py-3 px-4 font-mono text-xs">{String(a.application_ref || '—')}</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{String(a.export_limit_requested_kw)} kW</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">
                    {a.export_limit_approved_kw !== null ? `${a.export_limit_approved_kw} kW` : '—'}
                  </td>
                  <td className="py-3 px-4">
                    <StatusText status={String(a.status)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const StcListPage: React.FC = () => {
  const navigate = useNavigate();
  type StcRow = Record<string, unknown> & { id: string; job?: JobRef };
  // Seed from the list cache so revisits render instantly (round 4, bug 1).
  const [rows, setRows] = useState<StcRow[]>(() => getListCache<StcRow[]>('stc:list') ?? []);
  const [loading, setLoading] = useState(() => getListCache<StcRow[]>('stc:list') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ claims: StcRow[] }>('/stc');
      setRows(res.claims);
      setListCache('stc:list', res.claims);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load STC claims.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="STC Claims & Evidence Packs"
        subtitle="Audit compliance checklists, download CER Evidence Packs, and track REC Registry references."
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={6} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6" />}
          title="No STC claims yet"
          description="STC claims are compiled from completed installation evidence, GPS photos, serial registers, and SAA accreditations inside each job."
          actionLabel="View Jobs"
          onAction={() => navigate('/jobs')}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Type</th>
                <th className="py-3 px-4">STCs</th>
                <th className="py-3 px-4">Value</th>
                <th className="py-3 px-4">REC Ref</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Pack PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                    <Link to={`/jobs/${c.job?.id}`} className="hover:underline">
                      {c.job?.job_number}
                    </Link>
                  </td>
                  <td className="py-3 px-4 text-xs">{String(c.claim_type)}</td>
                  <td className="py-3 px-4 font-mono tabular-nums">{String(c.stc_count)}</td>
                  <td className="py-3 px-4 font-mono tabular-nums">
                    {c.stc_price_used !== null ? formatAud(Number(c.stc_value)) : 'Not set'}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs">{String(c.rec_registry_ref || '—')}</td>
                  <td className="py-3 px-4">
                    <StatusText status={String(c.claim_status)} />
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedPdf(`/jobs/${c.job?.id}/stc/pack.pdf`, `STC-Pack-${c.job?.job_number}.pdf`)
                      }
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline"
                    >
                      Download Pack
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const HandoversListPage: React.FC = () => {
  const navigate = useNavigate();
  type HandoverRow = Record<string, unknown> & { id: string; job?: JobRef };
  // Seed from the list cache so revisits render instantly (round 4, bug 1).
  const [rows, setRows] = useState<HandoverRow[]>(() => getListCache<HandoverRow[]>('handovers:list') ?? []);
  const [loading, setLoading] = useState(() => getListCache<HandoverRow[]>('handovers:list') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ handovers: HandoverRow[] }>('/handovers');
      setRows(res.handovers);
      setListCache('handovers:list', res.handovers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load handover packs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="Handover Packs"
        subtitle="Customer handover PDFs including as-built specs, serials, warranties, and non-secret monitoring portal details."
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={5} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<FileCheck2 className="h-6 w-6" />}
          title="No handover packs yet"
          description="Generate a customer handover pack inside any job to unlock final invoicing and customer email delivery."
          actionLabel="View Jobs"
          onAction={() => navigate('/jobs')}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Warranty</th>
                <th className="py-3 px-4">Generated / Sent</th>
                <th className="py-3 px-4 text-right">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((h) => (
                <tr key={h.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-semibold text-[#0B1F3A]">
                    <Link to={`/jobs/${h.job?.id}`} className="hover:underline">
                      {h.job?.job_number}
                    </Link>
                  </td>
                  <td className="py-3 px-4">
                    {h.job?.customer ? `${h.job.customer.first_name} ${h.job.customer.last_name}` : '—'}
                  </td>
                  <td className="py-3 px-4 font-mono text-xs">{String(h.warranty_years)} Years</td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-600">
                    {formatDateAU(h.generated_at ? String(h.generated_at) : null)} ·{' '}
                    {h.sent_at ? `Sent ${formatDateAU(String(h.sent_at))}` : 'Not emailed'}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedPdf(
                          `/jobs/${h.job?.id}/handover/pack.pdf`,
                          `Handover-${h.job?.job_number}.pdf`
                        )
                      }
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline"
                    >
                      Download PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export const InvoicesListPage: React.FC = () => {
  const navigate = useNavigate();
  type InvoiceRow = Record<string, unknown> & { id: string; job?: JobRef };
  interface InvoicesPayload {
    invoices: InvoiceRow[];
    xeroConnected: boolean;
  }
  // Seed from the list cache so revisits render instantly (round 4,
  // bug 1) — the whole payload is cached so xeroConnected seeds too.
  const [rows, setRows] = useState<InvoiceRow[]>(
    () => getListCache<InvoicesPayload>('invoices:list')?.invoices ?? []
  );
  const [xeroConnected, setXeroConnected] = useState(
    () => getListCache<InvoicesPayload>('invoices:list')?.xeroConnected ?? false
  );
  const [loading, setLoading] = useState(() => getListCache<InvoicesPayload>('invoices:list') === null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<InvoicesPayload>('/invoices');
      setRows(res.invoices);
      setXeroConnected(res.xeroConnected);
      setListCache('invoices:list', res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load invoices.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle={`Australian GST tax invoices generated from accepted quotes after handover. Xero status: ${
          xeroConnected ? 'Connected' : 'Not connected'
        }.`}
        actions={
          <Link
            to="/settings"
            className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {xeroConnected ? 'Xero Settings' : 'Connect Xero'}
          </Link>
        }
      />
      {error && <ErrorState message={error} onRetry={load} />}
      {loading ? (
        <TableSkeleton rows={5} cols={7} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Receipt className="h-6 w-6" />}
          title="No invoices yet"
          description="Invoices are auto-created from accepted quotes inside each job once the customer Handover Pack has been generated."
          actionLabel="Go to Jobs"
          onAction={() => navigate('/jobs')}
        />
      ) : (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <th className="py-3 px-4">Invoice #</th>
                <th className="py-3 px-4">Job #</th>
                <th className="py-3 px-4">Ex GST</th>
                <th className="py-3 px-4">GST (10%)</th>
                <th className="py-3 px-4">Total AUD</th>
                <th className="py-3 px-4">Status / Xero</th>
                <th className="py-3 px-4 text-right">PDF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4 font-mono font-bold text-[#0B1F3A]">{String(inv.invoice_number)}</td>
                  <td className="py-3 px-4 font-mono">
                    <Link to={`/jobs/${inv.job?.id}`} className="hover:underline">
                      {inv.job?.job_number}
                    </Link>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{formatAud(Number(inv.amount))}</td>
                  <td className="py-3 px-4 font-mono text-xs tabular-nums">{formatAud(Number(inv.gst))}</td>
                  <td className="py-3 px-4 font-mono font-bold tabular-nums">{formatAud(Number(inv.total))}</td>
                  <td className="py-3 px-4">
                    <StatusText status={String(inv.status)} />
                    <span className="text-xs text-slate-400 ml-2">
                      {inv.xero_invoice_id ? `Xero ${inv.xero_invoice_id}` : 'Xero not connected'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => downloadProtectedPdf(`/invoices/${inv.id}/pdf`, `${inv.invoice_number}.pdf`)}
                      className="text-xs font-semibold text-[#0B1F3A] hover:underline"
                    >
                      Download PDF
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

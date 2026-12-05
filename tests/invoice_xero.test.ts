import { describe, expect, it } from 'vitest';
import type { InvoiceStore } from '../server/routes.ts';
import { insertInvoiceWithRetry } from '../server/routes.ts';
import { exchangeXeroCodeForTenant } from '../server/integrations.ts';

function makeStore(collideTimes: number, failCode?: string) {
  let seq = 1001;
  let inserts = 0;
  const inserted: Array<Record<string, unknown>> = [];
  const store: InvoiceStore = {
    async getNextInvoiceSeq() {
      return seq;
    },
    async bumpInvoiceSeq(_companyId: string, nextSeq: number) {
      seq = nextSeq;
    },
    async insertInvoice(row: Record<string, unknown>) {
      inserts += 1;
      if (inserts <= collideTimes) {
        return {
          data: null,
          error: {
            code: failCode ?? '23505',
            message: 'duplicate key value violates unique constraint "invoices_company_id_invoice_number_key"',
          },
        };
      }
      inserted.push(row);
      return { data: { ...row, id: 'inv-1' }, error: null };
    },
  };
  return { store, inserted, attempts: () => inserts };
}

describe('Invoice number allocation (B5: concurrent creates must not duplicate)', () => {
  it('retries once after a unique-violation collision and returns the next number', async () => {
    const { store, inserted, attempts } = makeStore(1);
    const result = await insertInvoiceWithRetry(store, 'company-1', {
      job_id: 'job-1',
      amount: 100,
      gst: 10,
      total: 110,
      status: 'DRAFT',
    });
    expect(result.invoiceNumber).toBe('INV-1002');
    expect(attempts()).toBe(2);
    expect(inserted).toHaveLength(1);
    expect(inserted[0].invoice_number).toBe('INV-1002');
    expect(inserted[0].company_id).toBe('company-1');
  });

  it('gives up after 5 collisions and throws', async () => {
    const { store, attempts } = makeStore(10);
    await expect(
      insertInvoiceWithRetry(store, 'company-1', { job_id: 'job-1', total: 110 })
    ).rejects.toThrow('duplicate key');
    expect(attempts()).toBe(5);
  });

  it('does not retry non-unique errors', async () => {
    const { store, attempts } = makeStore(1, '23503');
    await expect(
      insertInvoiceWithRetry(store, 'company-1', { job_id: 'job-1', total: 110 })
    ).rejects.toThrow('duplicate key');
    expect(attempts()).toBe(1);
  });
});

describe('Xero OAuth code exchange (B6: callback must complete the link)', () => {
  it('exchanges the code and returns the verified tenant id', async () => {
    const prevEnv = {
      id: process.env.XERO_CLIENT_ID,
      secret: process.env.XERO_CLIENT_SECRET,
      redirect: process.env.XERO_REDIRECT_URI,
    };
    const prevFetch = globalThis.fetch;
    process.env.XERO_CLIENT_ID = 'xero-client-id';
    process.env.XERO_CLIENT_SECRET = 'xero-client-secret';
    process.env.XERO_REDIRECT_URI = 'https://solarops-au.vercel.app/api/integrations/xero/callback';
    const seen: string[] = [];
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      seen.push(u);
      if (u.includes('identity.xero.com/connect/token')) {
        return new Response(JSON.stringify({ access_token: 'tok-123' }), { status: 200 });
      }
      if (u.includes('api.xero.com/connections')) {
        return new Response(JSON.stringify([{ tenantId: 'tenant-abc', tenantName: 'Test Org' }]), {
          status: 200,
        });
      }
      throw new Error(`unexpected fetch ${u}`);
    }) as typeof fetch;
    try {
      const result = await exchangeXeroCodeForTenant('auth-code-123');
      expect(result).toEqual({ ok: true, tenantId: 'tenant-abc' });
      expect(seen).toHaveLength(2);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevEnv.id === undefined) delete process.env.XERO_CLIENT_ID;
      else process.env.XERO_CLIENT_ID = prevEnv.id;
      if (prevEnv.secret === undefined) delete process.env.XERO_CLIENT_SECRET;
      else process.env.XERO_CLIENT_SECRET = prevEnv.secret;
      if (prevEnv.redirect === undefined) delete process.env.XERO_REDIRECT_URI;
      else process.env.XERO_REDIRECT_URI = prevEnv.redirect;
    }
  });

  it('returns a failure (never throws) when the token exchange is rejected', async () => {
    const prevEnv = {
      id: process.env.XERO_CLIENT_ID,
      secret: process.env.XERO_CLIENT_SECRET,
      redirect: process.env.XERO_REDIRECT_URI,
    };
    const prevFetch = globalThis.fetch;
    process.env.XERO_CLIENT_ID = 'xero-client-id';
    process.env.XERO_CLIENT_SECRET = 'xero-client-secret';
    process.env.XERO_REDIRECT_URI = 'https://solarops-au.vercel.app/api/integrations/xero/callback';
    globalThis.fetch = (async () => new Response('bad code', { status: 400 })) as typeof fetch;
    try {
      const result = await exchangeXeroCodeForTenant('bad-code');
      expect(result.ok).toBe(false);
    } finally {
      globalThis.fetch = prevFetch;
      if (prevEnv.id === undefined) delete process.env.XERO_CLIENT_ID;
      else process.env.XERO_CLIENT_ID = prevEnv.id;
      if (prevEnv.secret === undefined) delete process.env.XERO_CLIENT_SECRET;
      else process.env.XERO_CLIENT_SECRET = prevEnv.secret;
      if (prevEnv.redirect === undefined) delete process.env.XERO_REDIRECT_URI;
      else process.env.XERO_REDIRECT_URI = prevEnv.redirect;
    }
  });
});

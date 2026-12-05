import http from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiRouter } from '../server/routes.ts';

describe('SolarOps AU End-to-End HTTP API & Security Suite', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    const app = express();
    app.use((req, res, next) => {
      if (req.path === '/api/webhooks/paddle') return next();
      return express.json({ limit: '4mb' })(req, res, next);
    });
    app.use('/api', createApiRouter());

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('serves health, public config, setup SQL, and security headers without exposing server secrets', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    // No Supabase env is configured in the test process, so health must
    // truthfully report degraded/not_configured instead of a fake ok.
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');

    const body = (await res.json()) as {
      ok: boolean;
      status: string;
      db: string;
      service: string;
      time: string;
      config: Record<string, unknown>;
    };
    expect(body.ok).toBe(false);
    expect(body.status).toBe('degraded');
    expect(body.db).toBe('not_configured');
    expect(body.service).toBe('SolarOps AU');
    expect(typeof body.time).toBe('string');

    // Never leak secret keys in public config
    const serialized = JSON.stringify(body.config);
    expect(serialized).not.toContain('secretKey');
    expect(serialized).not.toContain('resendApiKey');
    expect(serialized).not.toContain('paddleApiKey');

    const sqlRes = await fetch(`${baseUrl}/api/setup/sql`);
    expect(sqlRes.status).toBe(200);
    const sqlJson = (await sqlRes.json()) as { schemaSql: string; seedSql: string; combinedSql: string };
    expect(sqlJson.schemaSql).toContain('CREATE TABLE');
    expect(sqlJson.seedSql).toContain('reference_zone_ratings');
    expect(sqlJson.combinedSql.length).toBeGreaterThan(sqlJson.schemaSql.length);
  });

  it('enforces strict input validation on registration, OTP sign-in, and password reset endpoints', async () => {
    const badReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'not-an-email', password: '123' }),
    });
    expect(badReg.status).toBe(400);

    const badOtpReq = await fetch(`${baseUrl}/api/auth/otp/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'invalid' }),
    });
    expect(badOtpReq.status).toBe(400);

    const badOtpVerify = await fetch(`${baseUrl}/api/auth/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ops@example.com', code: '123456' }),
    });
    expect(badOtpVerify.status).toBe(400);

    const badResetConfirm = await fetch(`${baseUrl}/api/auth/password-reset/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'ops@example.com', code: '123456', newPassword: 'short' }),
    });
    expect(badResetConfirm.status).toBe(400);
  });

  it('blocks unauthenticated access on all protected business, document, and email routes', async () => {
    const protectedRequests: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/me' },
      { method: 'GET', path: '/api/dashboard' },
      { method: 'GET', path: '/api/customers' },
      { method: 'GET', path: '/api/jobs' },
      { method: 'POST', path: '/api/jobs', body: {} },
      { method: 'GET', path: '/api/settings/company' },
      { method: 'POST', path: '/api/settings/email/test', body: {} },
      { method: 'POST', path: '/api/quotes/00000000-0000-0000-0000-000000000000/send' },
      { method: 'POST', path: '/api/invoices/00000000-0000-0000-0000-000000000000/send' },
      { method: 'POST', path: '/api/jobs/00000000-0000-0000-0000-000000000000/handover/send' },
    ];

    for (const reqSpec of protectedRequests) {
      const res = await fetch(`${baseUrl}${reqSpec.path}`, {
        method: reqSpec.method,
        headers: reqSpec.body ? { 'Content-Type': 'application/json' } : undefined,
        body: reqSpec.body ? JSON.stringify(reqSpec.body) : undefined,
      });
      expect(res.status, `${reqSpec.method} ${reqSpec.path} should require auth`).toBe(401);
    }
  });

  it('rejects Paddle webhooks with missing or invalid HMAC signatures', async () => {
    const res = await fetch(`${baseUrl}/api/webhooks/paddle`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'paddle-signature': 'ts=1700000000;h1=deadbeef',
      },
      body: JSON.stringify({ event_type: 'subscription.activated', data: {} }),
    });
    expect(res.status).toBe(401);
  });
});

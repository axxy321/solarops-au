import http from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { seoForPath } from '../src/lib/seo.ts';
import { isKnownSpaRoute } from '../src/shared/spaRoutes.ts';
import { GUIDES } from '../src/shared/guides.ts';
import { snapshotSummaryRows } from '../src/pages/AcceptancePage.tsx';
import { createApiRouter } from '../server/routes.ts';

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const guideBodyWords = (slug: string) => {
  const g = GUIDES.find((x) => x.slug === slug)!;
  return [g.intro, ...g.sections.flatMap((s) => [s.heading, ...s.points])]
    .join(' ')
    .split(/\s+/)
    .filter(Boolean).length;
};

describe('round 12: home title fits search results (<=60 chars)', () => {
  it('home title is <=60 chars everywhere it is defined', () => {
    const html = read('index.html');
    const title = html.match(/<title>([^<]*)<\/title>/)![1];
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title).toBe('SolarOps AU — Battery-Job Evidence Packs for Installers');
    const og = html.match(/<meta property="og:title" content="([^"]*)" \/>/)![1];
    const twitter = html.match(/<meta name="twitter:title" content="([^"]*)" \/>/)![1];
    expect(og).toBe(title);
    expect(twitter).toBe(title);
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1]);
    const wp = ld['@graph'].find((n: any) => n['@type'] === 'WebPage');
    expect(wp.name).toBe(title);
    expect(seoForPath('/').title).toBe(title);
    expect(seoForPath('/').title.length).toBeLessThanOrEqual(60);
    const prerender = read('scripts/prerender-public.mjs');
    expect(prerender).toContain(`route: '/', title: '${title}'`);
    expect(prerender).not.toContain('Battery-Job Compliance Evidence Packs for Australian Installers');
    expect(html).not.toContain('Battery-Job Compliance Evidence Packs for Australian Installers');
  });
});

describe('round 12: unknown URLs get a real 404, not a soft-404 home shell', () => {
  it('isKnownSpaRoute accepts every client route and rejects unknown URLs', () => {
    for (const p of [
      '/', '/login', '/admin', '/admin/login', '/admin/reference', '/onboarding',
      '/dashboard', '/jobs', '/customers', '/quotes', '/dnsps', '/installs', '/stc',
      '/handovers', '/invoices', '/service', '/complaints', '/operations', '/growth',
      '/settings', '/calculator', '/manual', '/stc-trust', '/privacy', '/terms', '/guides',
      '/jobs/00000000-0000-0000-0000-000000000000',
      '/accept/abc123token', '/portal/abc123token',
      '/guides/battery-stc-evidence-checklist',
      '/guides/stc-agent-handoff-deep-dive',
      '/dashboard/',
    ]) expect(isKnownSpaRoute(p), p).toBe(true);
    for (const p of [
      '/nope', '/unknown-page', '/guides/not-a-guide',
      '/admin/unknown', '/jobs/a/b', '/accept', '/portal', '/api/health',
      '/dashboard/extra', '/sitemap.xml',
    ]) expect(isKnownSpaRoute(p), p).toBe(false);
  });

  it('vercel.json has no catch-all rewrite to /index.html; known SPA routes are explicit', () => {
    const cfg = JSON.parse(read('vercel.json'));
    const rewrites = cfg.rewrites as Array<{ source: string; destination: string }>;
    expect(rewrites.some((r) => r.source === '/(.*)' && r.destination === '/index.html')).toBe(false);
    const sources = rewrites.map((r) => r.source);
    for (const s of ['/login', '/dashboard', '/jobs', '/jobs/:id', '/settings', '/accept/:token', '/portal/:token', '/onboarding']) {
      expect(sources).toContain(s);
      expect(rewrites.find((r) => r.source === s)?.destination).toBe('/index.html');
    }
    // Prerendered public pages keep their own rewrites.
    expect(sources).toContain('/manual');
    expect(sources).toContain('/guides/:slug');
  });

  it('production server returns 404 status for unknown paths (server.ts)', () => {
    const server = read('server.ts');
    expect(server).toContain('isKnownSpaRoute');
    expect(server).toContain('res.status(404)');
  });
});

describe('round 12: thinnest guides expanded (no thin ~170-word pages)', () => {
  it('every guide body is at least 500 words', () => {
    for (const g of GUIDES) {
      expect(guideBodyWords(g.slug), g.slug).toBeGreaterThanOrEqual(500);
    }
  });

  it('the two thinnest guides gained a real section each', async () => {
    const photo = GUIDES.find((g) => g.slug === 'cer-photo-labelling-guide')!;
    expect(photo.sections).toHaveLength(5);
    expect(photo.sections.map((s) => s.heading)).toContain('Check the set on the job record before sign-off');
    const dnsp = GUIDES.find((g) => g.slug === 'dnsp-tracking-guide')!;
    expect(dnsp.sections).toHaveLength(5);
    expect(dnsp.sections.map((s) => s.heading)).toContain('When the DNSP asks for more information');
    // Prerendered static copy carries the new sections too (crawlers read
    // it). Round 27: guide bodies are generated from guides.ts, so assert
    // on the generated pages, not the script source.
    const { PRERENDER_PAGES } = await import('../scripts/prerender-public.mjs');
    const pages = PRERENDER_PAGES as Array<{ route: string; body: string }>;
    const body = (slug: string) => pages.find((x) => x.route === `/guides/${slug}`)!.body;
    expect(body('cer-photo-labelling-guide')).toContain('Check the set on the job record before sign-off');
    expect(body('dnsp-tracking-guide')).toContain('When the DNSP asks for more information');
  });
});

describe('round 12: onboarding SQL screen and label association', () => {
  it('onboarding setup-SQL failure is surfaced, not silent', () => {
    const page = read('src/pages/OnboardingPage.tsx');
    expect(page).toContain('sqlError');
    expect(page).toContain('sqlLoading');
    expect(page).toContain('Could not load the setup SQL');
    expect(page).toContain('Loading the setup SQL');
    expect(page).toContain('role="alert"');
  });

  it('every onboarding form label is associated with its field (htmlFor + id)', () => {
    const page = read('src/pages/OnboardingPage.tsx');
    const fors = [...page.matchAll(/htmlFor="([^"]+)"/g)].map((m) => m[1]);
    expect(fors.length).toBeGreaterThanOrEqual(12);
    for (const id of fors) {
      expect(page, `missing id for ${id}`).toContain(`id="${id}"`);
    }
  });

  it('acceptance form labels are associated with their fields', () => {
    const page = read('src/pages/AcceptancePage.tsx');
    for (const id of ['accept-signer-name', 'accept-signer-email', 'accept-consent']) {
      expect(page).toContain(`htmlFor="${id}"`);
      expect(page).toContain(`id="${id}"`);
    }
  });
});

describe('round 12: acceptance snapshot is readable, not raw JSON only', () => {
  const quoteSnapshot = {
    document: 'QUOTE',
    company: { name: 'Test Solar Co', abn: '12345678901', email: 'ops@test.example' },
    job: { jobNumber: 'SO-1001', siteAddress: '1 Sun St', suburb: 'Geelong', state: 'VIC', postcode: '3220' },
    customer: { name: 'Jane Citizen', email: 'jane@example.com' },
    quote: { systemKw: 6.6, totalPayableAud: 12000, stcCount: 45, batteryStcCount: 91, validUntil: '2026-12-31' },
  };

  it('snapshotSummaryRows restates a quote snapshot in plain language', () => {
    const rows = snapshotSummaryRows(quoteSnapshot);
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Company']).toBe('Test Solar Co (ABN 12345678901)');
    expect(byLabel['Site']).toBe('1 Sun St, Geelong, VIC, 3220');
    expect(byLabel['Customer']).toBe('Jane Citizen (jane@example.com)');
    expect(byLabel['System size']).toBe('6.6 kW');
    expect(byLabel['Total payable']).toContain('12,000');
    expect(byLabel['STCs']).toBe('45 solar + 91 battery');
    expect(byLabel['Quote valid until']).toBe('2026-12-31');
  });

  it('snapshotSummaryRows handles a contract snapshot and an empty snapshot', () => {
    const rows = snapshotSummaryRows({
      company: { name: 'Test Solar Co' },
      contract: { depositAmountAud: 1000, termsVersion: 'v3' },
    });
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(byLabel['Deposit']).toContain('1,000');
    expect(byLabel['Terms version']).toBe('v3');
    expect(snapshotSummaryRows({})).toEqual([]);
  });

  it('page shows the summary first and keeps the exact JSON + hash visible', () => {
    const page = read('src/pages/AcceptancePage.tsx');
    expect(page).toContain('What you are accepting');
    expect(page).toContain('snapshotSummaryRows(data.snapshot)');
    expect(page).toContain('<details open');
    expect(page).toContain('Exact snapshot you are accepting (JSON)');
    expect(page).toContain('Snapshot SHA-256');
    expect(page).toContain('{data.snapshotHash}');
  });
});

describe('round 12: /api/health reports integration readiness explicitly', () => {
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
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('health includes an integrations object of booleans and no secret keys', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      ok: boolean;
      integrations: Record<string, unknown>;
      config: Record<string, unknown>;
    };
    expect(body.ok).toBe(false);
    for (const key of ['supabase', 'paddle', 'email', 'smtp', 'resend', 'xero', 'ai']) {
      expect(typeof body.integrations[key], key).toBe('boolean');
    }
    expect(body.integrations.supabase).toBe(false);
    const serialized = JSON.stringify(body);
    expect(serialized).not.toContain('secretKey');
    expect(serialized).not.toContain('paddleApiKey');
    expect(serialized).not.toContain('resendApiKey');
  });
});

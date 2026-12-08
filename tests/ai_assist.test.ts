import { describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  AI_DISCLAIMER,
  AiNotConfiguredError,
  aiConfigured,
  buildPhotoQcRequest,
  followUpPrompt,
  interpretPhotoQc,
  mercuryChat,
  nextActionsPrompt,
  runPhotoQc,
} from '../server/ai.ts';

const env = { INCEPTION_API_KEY: 'test-key-not-real' } as NodeJS.ProcessEnv;

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

describe('AI configuration', () => {
  it('reports configured boolean only from env', () => {
    expect(aiConfigured({} as NodeJS.ProcessEnv)).toBe(false);
    expect(aiConfigured(env)).toBe(true);
  });

  it('throws not-configured without a key and never calls fetch', async () => {
    const fetchFn = vi.fn();
    await expect(
      mercuryChat('s', 'u', {} as NodeJS.ProcessEnv, fetchFn as never)
    ).rejects.toBeInstanceOf(AiNotConfiguredError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('Mercury-3 chat (mocked fetch)', () => {
  it('posts to chat completions with mercury-3 and bearer key', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: '  Draft text  ' } }] })
    );
    const out = await mercuryChat('sys', 'hello', env, fetchFn as never);
    expect(out).toBe('Draft text');
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.inceptionlabs.ai/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key-not-real');
    expect(JSON.parse(String(init.body)).model).toBe('mercury-3');
  });

  it('maps upstream failure to a clean error without leaking body', async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ error: 'secret detail' }, false, 500));
    await expect(mercuryChat('s', 'u', env, fetchFn as never)).rejects.toThrow(
      'AI provider request failed'
    );
  });
});

describe('Mercury Decide photo QC (mocked fetch)', () => {
  it('builds decisions request with base64 image_url part in state', () => {
    const req = buildPhotoQcRequest('SERIAL_LABEL', 'image/jpeg', 'QUJD');
    expect(req.model).toBe('mercury-decide');
    const state = req.state as Array<Record<string, unknown>>;
    expect(state[1]).toEqual({
      type: 'image_url',
      image_url: { url: 'data:image/jpeg;base64,QUJD' },
    });
    expect(Object.keys(req.questions)).toContain('verdict');
  });

  it('posts to /v1/decisions and returns structured pass with human sign-off', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({
        model: 'mercury-decide',
        answers: {
          verdict: { type: 'choice', choice: 'pass', confidence: 0.92 },
          category_match: { type: 'noul', noul: 0.95 },
          labelling_visible: { type: 'noul', noul: 0.9 },
          serial_legible: { type: 'noul', noul: 0.93 },
          image_quality: { type: 'score', score: 1.9 },
        },
      })
    );
    const qc = await runPhotoQc('SERIAL_LABEL', 'image/jpeg', Buffer.from('abc'), env, fetchFn as never);
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe(
      'https://api.inceptionlabs.ai/v1/decisions'
    );
    expect(qc.verdict).toBe('pass');
    expect(qc.humanSignOffRequired).toBe(true);
    expect(qc.autoApproved).toBe(false);
    expect(qc.disclaimer).toBe(AI_DISCLAIMER);
  });

  it('downgrades illegible serial label to fail with reason', () => {
    const qc = interpretPhotoQc('SERIAL_LABEL', {
      answers: {
        verdict: { choice: 'pass', confidence: 0.8 },
        category_match: { noul: 0.9 },
        labelling_visible: { noul: 0.9 },
        serial_legible: { noul: 0.2 },
        image_quality: { score: 1.8 },
      },
    });
    expect(qc.verdict).toBe('fail');
    expect(qc.reasons.join(' ')).toMatch(/legible/);
  });

  it('downgrades category mismatch to fail', () => {
    const qc = interpretPhotoQc('ROOF', {
      answers: {
        verdict: { choice: 'pass' },
        category_match: { noul: 0.1 },
        labelling_visible: { noul: 0.1 },
        serial_legible: { noul: 0.1 },
        image_quality: { score: 2 },
      },
    });
    expect(qc.verdict).toBe('fail');
  });
});

describe('prompts stay honest and minimal', () => {
  it('follow-up prompt forbids invented facts and auto-send framing', () => {
    const p = followUpPrompt('payment', { balanceDueAud: 100 });
    expect(p).toMatch(/no invented prices/);
    expect(p).toMatch(/review and edit before sending/);
  });
  it('next-actions prompt forbids invented approvals', () => {
    expect(nextActionsPrompt({ status: 'LEAD' })).toMatch(/No invented dates, amounts or approvals/);
  });
});

describe('routes and copy wiring', () => {
  const routes = fs.readFileSync(path.resolve(process.cwd(), 'server/routes.ts'), 'utf-8');
  it('AI endpoints are authenticated, company-scoped, permissioned and rate limited', () => {
    for (const route of ['/jobs/:id/photos/:photoId/ai-qc', '/jobs/:id/ai/follow-up-draft', '/jobs/:id/ai/next-actions']) {
      const idx = routes.indexOf(route);
      expect(idx).toBeGreaterThan(-1);
      const slice = routes.slice(idx, idx + 400);
      expect(slice).toContain('requireAuth');
      expect(slice).toContain('requireCompany');
      expect(slice).toContain('requirePerm');
      expect(slice).toContain('rateLimit');
    }
    // Tenant guard on photo + job bundle paths.
    expect(routes).toContain("eq('company_id', req.companyId!)");
    expect(routes).toContain('loadAuthorizedJobBundle(req, res, req.params.id)');
    expect(routes).toContain('autoSent: false');
  });

  it('landing and manual describe AI assist honestly', () => {
    const landing = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf-8');
    // Round 27: manual section copy lives in src/shared/manualSections.ts
    // (ManualPage.tsx renders it); check both files.
    const manual = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/ManualPage.tsx'), 'utf-8')
      + fs.readFileSync(path.resolve(process.cwd(), 'src/shared/manualSections.ts'), 'utf-8');
    expect(landing).toContain('AI evidence-photo QC assist');
    expect(landing).toContain('never auto-approves STC claims');
    expect(manual).toContain('AI assist');
    expect(manual).toContain('not an STC/CER approval');
    expect(manual).toContain('never auto-sent');
  });

  it('public config exposes aiConfigured boolean only', () => {
    const supabase = fs.readFileSync(path.resolve(process.cwd(), 'server/supabase.ts'), 'utf-8');
    expect(supabase).toContain('aiConfigured: aiConfigured(process.env)');
    expect(supabase).not.toContain('INCEPTION_API_KEY');
  });
});

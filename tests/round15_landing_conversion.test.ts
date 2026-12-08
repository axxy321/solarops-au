import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Round 15 — landing conversion improvements (honest only):
 * above-fold $5/job + 14-day trial CTA, free calculator CTA with the
 * concrete 13.5 kWh 91 -> 76 STCs Jan 2027 example, a 5-step
 * "What you get in your first job" checklist, tighter hero copy that
 * keeps the manual-DNSP/STC and no-CER-guarantee limits. No fake
 * claims, testimonials or numbers. `?plan=` is NOT supported: new
 * workspaces start on FREE_TRIAL and pick a plan in Settings/billing,
 * so no signup link may pretend to carry a plan.
 *
 * NOTE (round 16): that last sentence is superseded — ?plan= IS now
 * supported end to end (pricing card -> signup -> onboarding -> billing
 * highlight). See tests/round16_plan_intent.test.ts. The ?plan= test
 * below was updated in round 16 to assert the new behaviour instead.
 */

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const read = (rel: string) => readFile(path.join(root, rel), 'utf8');

describe('round 15: above-fold $5/job + 14-day trial CTA', () => {
  it('hero CTA names both the trial and the $5/job price', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('Start your 14-day free trial — $5/job');
    expect(landing).toContain('One 14-day free trial per ABN and owner account');
    expect(landing).toContain('After the trial, Pay Per Job\n                  is $5 AUD per active job');
    expect(landing).toContain('no monthly subscription to start');
  });

  it('hero keeps the transparent limits (manual submissions, no CER guarantee)', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('DNSP and STC submissions stay manual');
    expect(landing).toContain('no software can guarantee CER acceptance');
    expect(landing).toContain('the installer or retailer remains responsible for them');
  });

  it('pricing cards carry ?plan= and AuthPage honours it (round 16 supersedes the old "not supported" state)', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    // Every pricing card links to signup with its plan id; generic CTAs
    // (hero, refer section, conversion band) stay plain signup.
    expect(landing).toContain('to={`/login?mode=signup&plan=${plan.id}`}');
    // Round 32: the plan ids live in the shared pricing module now
    // (LandingPage + PricingPage render from it); the card link above
    // is still the landing page's own wiring.
    const pricing = await read('src/shared/pricing.ts');
    expect(pricing).toContain("id: 'PAY_PER_JOB'");
    expect(pricing).toContain("id: 'SOLO'");
    expect(pricing).toContain("id: 'TEAM'");
    expect(pricing).toContain("id: 'BUSINESS'");
    // And the codebase now has plan-param handling to honour one.
    const auth = await read('src/pages/AuthPage.tsx');
    expect(auth).toContain("searchParams.get('plan')");
  });
});

describe('round 15: free battery STC calculator CTA', () => {
  it('links /calculator with the concrete 13.5 kWh 91 -> 76 example', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('Try the free battery STC calculator');
    expect(landing).toContain('Free battery STC calculator — no sign-up');
    expect(landing).toContain('13.5 kWh usable battery is 91 STCs in December 2026 and 76 STCs in January');
    expect(landing).toContain('15 STCs at risk');
    expect(landing).toContain('steps down from 6.8 to 5.7');
    expect(landing).toContain('Estimate only — verify the current CER factor');
    // Independent arithmetic, not just trusting the copy.
    expect(Math.floor(13.5 * 6.8)).toBe(91);
    expect(Math.floor(13.5 * 5.7)).toBe(76);
    expect(91 - 76).toBe(15);
  });

  it('calculator is a public signed-out route, so "no sign-up" is true', async () => {
    const app = await read('src/App.tsx');
    expect(app).toContain('<Route path="/calculator" element={<CalculatorPage />} />');
  });
});

describe('round 15: what you get in your first job', () => {
  it('lists exactly 5 steps in order, matching the manual flow', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).toContain('What you get in your first job');
    const steps = [
      '1. Create your workspace',
      '2. Add the job from the accepted quote',
      '3. Record contract, deposit and DNSP status',
      '4. Capture evidence on site',
      '5. Download the STC pack and handover',
    ];
    let last = -1;
    for (const step of steps) {
      const idx = landing.indexOf(step);
      expect(idx, step).toBeGreaterThan(last);
      last = idx;
    }
    expect(landing).toContain('one 14-day free trial per ABN and owner account');
    expect(landing).toContain('You submit in the DNSP portal yourself');
    expect(landing).toContain('Missing timestamp or geolocation metadata blocks STC readiness');
    expect(landing).toContain('a passed check is not a CER guarantee');
    expect(landing).toContain('Start your first job — 14-day free trial');
  });
});

describe('round 15: prerender + FAQ stay in sync with the new sections', () => {
  it('prerendered home body carries the calculator example and first-job steps', async () => {
    const prerender = await read('scripts/prerender-public.mjs');
    expect(prerender).toContain('13.5 kWh usable battery: 91 STCs in December 2026, 76 STCs in January 2027');
    expect(prerender).toContain('What you get in your first job');
    expect(prerender).toContain('Start with a 14-day free trial, then $5 AUD per active job');
  });

  it('FAQ cost answer names the trial in the page and in the JSON-LD', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    const html = await read('index.html');
    const answer =
      'Eligible new workspaces get one 14-day free trial per ABN and owner account. After the trial, the founding pilot is $5 AUD per active job.';
    expect(landing).toContain(answer);
    expect(html).toContain(answer);
  });
});

describe('round 15: no fake social proof or invented claims', () => {
  it('landing adds no testimonials, trust counts or guarantees', async () => {
    const landing = await read('src/pages/LandingPage.tsx');
    expect(landing).not.toMatch(/testimonial/i);
    expect(landing).not.toMatch(/trusted by/i);
    expect(landing).not.toMatch(/5-star|five-star/i);
    expect(landing).not.toMatch(/customers love/i);
    expect(landing).not.toMatch(/guaranteed CER/i);
    expect(landing).not.toMatch(/we guarantee/i);
    expect(landing).not.toMatch(/audit-ready/i);
    expect(landing).not.toMatch(/join (hundreds|thousands)/i);
  });
});

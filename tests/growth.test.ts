import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildGrowthDraft,
  buildPortalTimeline,
  computeFollowUpQueue,
  computeRebateAlerts,
  computeRetrofitCandidates,
  followUpSchedule,
  followUpTaskSpecs,
  parseCustomerGrowthProfile,
  portalLinkStatus,
  rebateAlertForBattery,
  referralCodeForCustomer,
} from '../src/shared/growth.ts';
import { sanitizeExportRows } from '../server/gapClosure.ts';

const NOW = '2026-12-06T00:00:00.000Z';

describe('rebate deadline / repricing engine', () => {
  it('warns 6.8 -> 5.7 step-down on 2027-01-01 with STCs and value at risk', () => {
    const alert = rebateAlertForBattery({ batteryKwh: 13.5, stcPriceAud: 38, now: NOW });
    expect(alert).not.toBeNull();
    expect(alert!.currentFactor).toBe(6.8);
    expect(alert!.nextFactor).toBe(5.7);
    expect(alert!.changeDate).toBe('2027-01-01');
    expect(alert!.currentStcs).toBe(91);
    expect(alert!.nextStcs).toBe(76);
    expect(alert!.stcsAtRisk).toBe(15);
    expect(alert!.valueAtRiskAud).toBe(570);
    expect(alert!.daysUntilChange).toBe(26);
    expect(alert!.severity).toBe('high');
  });

  it('alerts only open battery jobs, skips installed/declined/no-battery', () => {
    const jobs = [
      { id: 'j1', customer_id: 'c1', job_number: 'SO-1', status: 'QUOTE', suburb: 'Sydney', state: 'NSW' },
      { id: 'j2', customer_id: 'c2', job_number: 'SO-2', status: 'HANDOVER_DONE', suburb: 'Sydney', state: 'NSW' },
      { id: 'j3', customer_id: 'c3', job_number: 'SO-3', status: 'QUOTE', suburb: 'Sydney', state: 'NSW' },
      { id: 'j4', customer_id: 'c4', job_number: 'SO-4', status: 'LEAD', suburb: 'Sydney', state: 'NSW' },
    ];
    const designs = [
      { job_id: 'j1', battery_kwh: 13.5 },
      { job_id: 'j2', battery_kwh: 13.5 },
      { job_id: 'j3', battery_kwh: 13.5 },
      { job_id: 'j4', battery_kwh: 0 },
    ];
    const quotes = [{ id: 'q3', job_id: 'j3', version: 1, status: 'DECLINED' }];
    const customers = [{ id: 'c1', first_name: 'Demo', last_name: 'Customer' }];
    const alerts = computeRebateAlerts({ jobs, designs, quotes, customers, stcPriceAud: 38, now: NOW });
    expect(alerts).toHaveLength(1);
    expect(alerts[0].jobId).toBe('j1');
    expect(alerts[0].customerName).toBe('Demo Customer');
    expect(alerts[0].message).toContain('6.8 to 5.7');
  });

  it('no alert beyond horizon or without battery', () => {
    expect(rebateAlertForBattery({ batteryKwh: 0, now: NOW })).toBeNull();
    expect(rebateAlertForBattery({ batteryKwh: 13.5, now: '2026-01-15T00:00:00Z', horizonDays: 30 })).toBeNull();
  });
});

describe('review + referral', () => {
  it('referral code is deterministic and distinct per customer', () => {
    expect(referralCodeForCustomer('cust-1')).toBe(referralCodeForCustomer('cust-1'));
    expect(referralCodeForCustomer('cust-1')).toMatch(/^SOLAR-[A-Z0-9]{6}$/);
    expect(referralCodeForCustomer('cust-2')).not.toBe(referralCodeForCustomer('cust-1'));
  });

  it('review/referral drafts include link/code and are never auto-sent', () => {
    const review = buildGrowthDraft('review', {
      customerFirstName: 'Sam', companyName: 'Acme Solar', googleReviewUrl: 'https://g.page/r/example',
    });
    expect(review.body).toContain('https://g.page/r/example');
    expect(review.autoSent).toBe(false);
    const referral = buildGrowthDraft('referral', {
      customerFirstName: 'Sam', companyName: 'Acme Solar', referralCode: 'SOLAR-ABC123',
    });
    expect(referral.body).toContain('SOLAR-ABC123');
    expect(referral.autoSent).toBe(false);
  });

  it('profile parsing defaults safely and keeps opt-out', () => {
    expect(parseCustomerGrowthProfile('not json').optOut).toBe(false);
    const p = parseCustomerGrowthProfile(JSON.stringify({ optOut: true, reviewStatus: 'ASKED', referralStatus: 'BOGUS' }));
    expect(p.optOut).toBe(true);
    expect(p.reviewStatus).toBe('ASKED');
    expect(p.referralStatus).toBe('NONE');
  });
});

describe('customer status portal', () => {
  it('timeline shows stages without sensitive fields', () => {
    const timeline = buildPortalTimeline({
      jobStatus: 'DNSP_PENDING', createdAt: NOW, quoteStatus: 'ACCEPTED',
      contractSignedAt: NOW, dnspStatus: 'SUBMITTED',
    });
    expect(timeline.map((s) => s.key)).toEqual(
      ['enquiry', 'quote', 'contract', 'dnsp', 'scheduled', 'installation', 'handover']
    );
    expect(timeline.find((s) => s.key === 'quote')!.status).toBe('DONE');
    expect(timeline.find((s) => s.key === 'dnsp')!.status).toBe('CURRENT');
    const text = JSON.stringify(timeline).toLowerCase();
    for (const banned of ['email', 'phone', 'price', 'serial', 'street']) {
      expect(text).not.toContain(banned);
    }
  });

  it('portal link status honours expiry and revocation', () => {
    expect(portalLinkStatus({ expiresAt: '2027-03-01T00:00:00Z', revokedAt: null }, NOW)).toBe('ACTIVE');
    expect(portalLinkStatus({ expiresAt: '2026-01-01T00:00:00Z', revokedAt: null }, NOW)).toBe('EXPIRED');
    expect(portalLinkStatus({ expiresAt: '2027-03-01T00:00:00Z', revokedAt: NOW }, NOW)).toBe('REVOKED');
  });
});

describe('speed-to-lead / quote follow-up queue', () => {
  it('day 1/3/7 schedule from anchor', () => {
    const schedule = followUpSchedule('2026-12-01T00:00:00Z', NOW);
    expect(schedule.map((s) => s.dayOffset)).toEqual([1, 3, 7]);
    expect(schedule[0].status).toBe('DUE');
    expect(schedule[2].status).toBe('UPCOMING');
  });

  it('queue picks latest due touch, quote supersedes lead, opt-out excluded', () => {
    const jobs = [
      { id: 'j1', customer_id: 'c1', job_number: 'SO-1', status: 'LEAD', created_at: '2026-12-01T00:00:00Z' },
      { id: 'j2', customer_id: 'c2', job_number: 'SO-2', status: 'QUOTE', created_at: '2026-11-20T00:00:00Z' },
      { id: 'j3', customer_id: 'c3', job_number: 'SO-3', status: 'LEAD', created_at: '2026-12-01T00:00:00Z' },
    ];
    const quotes = [{ id: 'q2', job_id: 'j2', version: 1, status: 'SENT', sent_at: '2026-12-04T00:00:00Z' }];
    const profiles = {
      c3: { referralSource: null, referralStatus: 'NONE' as const, reviewStatus: 'NOT_ASKED' as const, optOut: true, retrofitStatus: 'UNKNOWN' as const },
    };
    const queue = computeFollowUpQueue({ jobs, quotes, profilesByCustomerId: profiles, now: NOW });
    expect(queue).toHaveLength(2);
    expect(queue.find((q) => q.jobId === 'j1')!.dayOffset).toBe(3);
    const quoteItem = queue.find((q) => q.jobId === 'j2')!;
    expect(quoteItem.kind).toBe('QUOTE');
    expect(quoteItem.dayOffset).toBe(1);
  });

  it('task specs cover all touches with dedupe markers and opt-out flags', () => {
    const jobs = [{ id: 'j1', customer_id: 'c1', job_number: 'SO-1', status: 'LEAD', created_at: NOW }];
    const specs = followUpTaskSpecs({ jobs, now: NOW });
    expect(specs.map((s) => s.dayOffset)).toEqual([1, 3, 7]);
    expect(specs[0].marker).toContain('[growth:follow-up:lead:j1:day1]');
  });
});

describe('battery retrofit reactivation', () => {
  it('lists past solar without battery, excludes battery owners and opt-outs', () => {
    const jobs = [
      { id: 'j1', customer_id: 'c1', job_number: 'SO-1', status: 'HANDOVER_DONE', suburb: 'Parramatta', state: 'NSW', existing_system_kw: 0, created_at: '2025-06-01T00:00:00Z' },
      { id: 'j2', customer_id: 'c2', job_number: 'SO-2', status: 'HANDOVER_DONE', suburb: 'Parramatta', state: 'NSW', existing_system_kw: 0, created_at: '2025-06-01T00:00:00Z' },
      { id: 'j3', customer_id: 'c3', job_number: 'SO-3', status: 'LEAD', suburb: 'Parramatta', state: 'NSW', existing_system_kw: 6.6, created_at: NOW },
    ];
    const designs = [
      { job_id: 'j1', system_kw: 6.6, battery_kwh: 0 },
      { job_id: 'j2', system_kw: 6.6, battery_kwh: 13.5 },
    ];
    const profiles = {
      c3: { referralSource: null, referralStatus: 'NONE' as const, reviewStatus: 'NOT_ASKED' as const, optOut: true, retrofitStatus: 'UNKNOWN' as const },
    };
    const candidates = computeRetrofitCandidates({ jobs, designs, profilesByCustomerId: profiles });
    expect(candidates.map((c) => c.customerId)).toEqual(['c1']);
    expect(candidates[0].referralCode).toMatch(/^SOLAR-/);
    const draft = buildGrowthDraft('retrofit', { customerFirstName: 'Sam', companyName: 'Acme', systemKw: 6.6 });
    expect(draft.body).toContain('6.6 kW');
    expect(draft.autoSent).toBe(false);
  });
});

describe('growth storage safety', () => {
  it('export strips growth JSON bodies (portal token hashes)', () => {
    const rows = sanitizeExportRows('communication_logs', [
      { id: '1', subject: '[growth:portal-link]', body: '{"tokenHash":"abc"}' },
      { id: '2', subject: 'Hello', body: 'normal note' },
    ]);
    expect(rows[0]).not.toHaveProperty('body');
    expect(rows[1].body).toBe('normal note');
  });

  it('routes are registered with RBAC and public portal is rate limited', () => {
    const routes = fs.readFileSync(path.join(process.cwd(), 'server/routes.ts'), 'utf8');
    const growth = fs.readFileSync(path.join(process.cwd(), 'server/growthRoutes.ts'), 'utf8');
    expect(routes).toContain('registerGrowthRoutes');
    expect(growth).toContain("requirePerm('read:all')");
    expect(growth).toContain("requirePerm('settings:edit')");
    expect(growth).toContain("'/public/portal/:token', rateLimit(30, 60_000)");
    expect(growth).toContain('CUSTOMER_OPTED_OUT');
    expect(growth).toContain('autoSent: false');
  });

  it('UI routes and landing/manual mention growth features honestly', () => {
    const app = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    const landing = fs.readFileSync(path.join(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');
    // Round 27: manual section copy lives in src/shared/manualSections.ts.
    const manual = fs.readFileSync(path.join(process.cwd(), 'src/pages/ManualPage.tsx'), 'utf8')
      + fs.readFileSync(path.join(process.cwd(), 'src/shared/manualSections.ts'), 'utf8');
    expect(app).toContain('path="/growth"');
    expect(app).toContain('path="/portal/:token"');
    expect(landing).toContain('Rebate deadline and repricing alerts');
    expect(landing).toContain('Battery retrofit reactivation');
    expect(manual).toContain('never auto-sent');
  });
});

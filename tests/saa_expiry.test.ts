import { describe, expect, it } from 'vitest';
import { getAccreditationExpiryStatus } from '../src/shared/compliance.ts';

describe('SAA accreditation expiry status', () => {
  it('reports VALID well before expiry', () => {
    const r = getAccreditationExpiryStatus('2026-12-31', new Date('2026-12-01T12:00:00Z'));
    expect(r.status).toBe('VALID');
    expect(r.daysRemaining).toBe(31);
  });

  it('reports EXPIRING_SOON within 30 days', () => {
    const r = getAccreditationExpiryStatus('2026-12-30', new Date('2026-12-01T12:00:00Z'));
    expect(r.status).toBe('EXPIRING_SOON');
    expect(r.daysRemaining).toBe(30);
  });

  it('reports EXPIRED on the expiry date itself after end of day', () => {
    // Expiry 2026-11-30 means valid until 23:59:59 that day.
    const r = getAccreditationExpiryStatus('2026-11-30', new Date('2026-12-01T00:00:01Z'));
    expect(r.status).toBe('EXPIRED');
  });

  it('reports EXPIRED (not EXPIRING_SOON) for an accreditation that lapsed yesterday', () => {
    // Regression: Math.ceil(-0.5) is -0, which is NOT < 0, so the old code
    // reported a yesterday-expired accreditation as EXPIRING_SOON.
    const r = getAccreditationExpiryStatus('2026-11-30', new Date('2026-12-01T12:00:00Z'));
    expect(r.status).toBe('EXPIRED');
    expect(r.daysRemaining).toBe(-1);
  });

  it('reports EXPIRING_SOON on the last valid day', () => {
    const r = getAccreditationExpiryStatus('2026-12-01', new Date('2026-12-01T08:00:00Z'));
    expect(r.status).toBe('EXPIRING_SOON');
    expect(r.daysRemaining).toBe(1);
  });
});

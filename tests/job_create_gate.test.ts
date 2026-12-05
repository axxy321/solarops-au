import { describe, expect, it } from 'vitest';
import { getCreateJobGate } from '../src/pages/JobsPage.tsx';

/**
 * Round 2, bug 2 — right after creating a customer, the Create Job modal
 * said "You need at least one real customer before creating a job" even
 * though the customer was just saved. Root cause: the modal read
 * `customers.length === 0` without distinguishing "still loading" from
 * "genuinely empty", and the list was stale after a customer was created
 * elsewhere. The modal now refreshes the customer list on open and shows
 * a loading state instead of the false error while that fetch is in flight.
 */
describe('getCreateJobGate (round 2, bug 2)', () => {
  it('shows a loading state — never the false error — while customers load', () => {
    expect(getCreateJobGate(true, 0)).toBe('loading');
  });

  it('shows the empty state only once loading has finished with no customers', () => {
    expect(getCreateJobGate(false, 0)).toBe('empty');
  });

  it('is ready as soon as one customer exists, even while a refresh is in flight', () => {
    expect(getCreateJobGate(false, 1)).toBe('ready');
    expect(getCreateJobGate(true, 1)).toBe('ready');
  });
});

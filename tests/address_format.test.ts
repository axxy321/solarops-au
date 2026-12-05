import { describe, expect, it } from 'vitest';
import { createCompanySchema, createJobSchema, customerSchema } from '../src/shared/validators.ts';
import { formatAddressLine, formatDnspPhase, formatPhaseLabel } from '../src/shared/format.ts';

/**
 * Round 2, bug 1 — addresses must keep their internal spaces.
 * Live report (5 Dec 2026): "2 Test Avenue" was displayed as "2TestAvenue".
 * The validators only trim edges (ABN is the one field that strips all
 * whitespace, by design); these tests pin that behaviour, and pin the
 * joined display string so it always carries its separators.
 */
describe('Address space preservation (round 2, bug 1)', () => {
  it('customerSchema keeps internal spaces in the street address', () => {
    const parsed = customerSchema.safeParse({
      first_name: 'Test',
      last_name: 'Customer',
      email: 'test.customer@example.com',
      phone: '0400000001',
      address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
      property_type: 'RESIDENTIAL',
      notes: '',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.address).toBe('2 Test Avenue');
      expect(parsed.data.suburb).toBe('Sydney');
    }
  });

  it('createJobSchema keeps internal spaces in the site address', () => {
    const parsed = createJobSchema.safeParse({
      customer_id: '123e4567-e89b-12d3-a456-426614174000',
      site_address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.site_address).toBe('2 Test Avenue');
  });

  it('company address keeps spaces while ABN still strips them', () => {
    const parsed = createCompanySchema.safeParse({
      full_name: 'Test Owner',
      name: 'Test Solar Co',
      abn: '12 345 678 012',
      phone: '0400000000',
      email: 'a@b.com',
      address: '1 Test Street',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.address).toBe('1 Test Street');
      expect(parsed.data.abn).toBe('12345678012');
    }
  });

  it('formatAddressLine joins with ", " and spaces, never bare concatenation', () => {
    expect(
      formatAddressLine({ address: '2 Test Avenue', suburb: 'Sydney', state: 'NSW', postcode: '2000' })
    ).toBe('2 Test Avenue, Sydney NSW 2000');
  });

  it('formatAddressLine skips empty parts instead of leaving double separators', () => {
    expect(formatAddressLine({ address: '2 Test Avenue', suburb: '', state: '', postcode: '' })).toBe(
      '2 Test Avenue'
    );
    expect(formatAddressLine({ address: '', suburb: 'Sydney', state: 'NSW', postcode: '2000' })).toBe(
      'Sydney NSW 2000'
    );
  });

  it('formatPhaseLabel never renders the raw enum token', () => {
    expect(formatPhaseLabel('SINGLE')).toBe('Single Phase');
    expect(formatPhaseLabel('THREE')).toBe('Three Phase');
  });

  it('formatDnspPhase keeps spaces around the separator', () => {
    expect(formatDnspPhase('Essential Energy', 'SINGLE')).toBe('Essential Energy · Single Phase');
    expect(formatDnspPhase('', 'THREE')).toBe('Unset · Three Phase');
  });
});

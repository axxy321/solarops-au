import { describe, expect, it } from 'vitest';
import {
  createCompanySchema,
  createJobSchema,
  customerSchema,
  updateCustomerSchema,
} from '../src/shared/validators.ts';
import { formatYears, pluralize } from '../src/shared/format.ts';
import { readLoginCredentials } from '../src/lib/authForm.ts';

/**
 * Round 3 regressions.
 *
 * Item 1 — the every-tab test found round 2's address fix did NOT work:
 * typing "5 Test Road" displayed "5TestRoad". The root cause was never in
 * the schemas (they only ever .trim() edges), so these tests pin the
 * schema contract AND the e2e spec (tests/e2e/address-spaces.spec.ts)
 * types into the real forms and asserts spaces survive end to end.
 * Item 2 — ABN: the stored value is 12345678012; "12345678901" appears
 * nowhere in the app or DB, so this pins that the ABN input transform
 * only strips whitespace and never changes digits.
 * Item 7 — login credentials are read from the submitted form first
 * (autofill race), falling back to React state.
 * Item 8 — "1 years" typo: pluralize.
 * Item 9 — customer edit schema.
 */
describe('round 3 — address fields keep internal spaces (bug 1)', () => {
  it('customer schema preserves spaces in address, suburb and names', () => {
    const parsed = customerSchema.parse({
      first_name: 'Playwright',
      last_name: 'Test Person',
      email: 'pw-test@example.com',
      phone: '0400000000',
      address: '9 Playwright Way',
      suburb: 'Test Suburb',
      state: 'NSW',
      postcode: '2000',
      property_type: 'RESIDENTIAL',
      notes: '',
    });
    expect(parsed.address).toBe('9 Playwright Way');
    expect(parsed.suburb).toBe('Test Suburb');
    expect(parsed.first_name).toBe('Playwright');
    expect(parsed.last_name).toBe('Test Person');
  });

  it('job schema preserves spaces in the site address', () => {
    const parsed = createJobSchema.parse({
      customer_id: '00000000-0000-0000-0000-000000000000',
      site_address: '7 Job Test Lane',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.site_address).toBe('7 Job Test Lane');
  });

  it('company schema preserves spaces in the street address', () => {
    const parsed = createCompanySchema.parse({
      full_name: 'Test Owner',
      name: 'Test Solar Co',
      abn: '12345678012',
      phone: '0400000000',
      email: 'owner@test-solar.example',
      address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.address).toBe('2 Test Avenue');
  });

  it('trims only the edges — leading/trailing whitespace is removed, internal kept', () => {
    const parsed = customerSchema.parse({
      first_name: '  Jane  ',
      last_name: 'Doe',
      email: 'jane@example.com',
      phone: '0400000000',
      address: '  5 Test Road  ',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.first_name).toBe('Jane');
    expect(parsed.address).toBe('5 Test Road');
  });
});

describe('round 3 — ABN input does not mangle digits (bug 2)', () => {
  it('stores the onboarding ABN verbatim: 12345678012', () => {
    const parsed = createCompanySchema.parse({
      full_name: 'Test Owner',
      name: 'Test Solar Co',
      abn: '12345678012',
      phone: '0400000000',
      email: 'owner@test-solar.example',
      address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.abn).toBe('12345678012');
  });

  it('strips whitespace only — "123 4567 8012" becomes the same 11 digits', () => {
    const parsed = createCompanySchema.parse({
      full_name: 'Test Owner',
      name: 'Test Solar Co',
      abn: '123 4567 8012',
      phone: '0400000000',
      email: 'owner@test-solar.example',
      address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    });
    expect(parsed.abn).toBe('12345678012');
  });

  it('rejects a wrong digit count instead of silently mangling it', () => {
    // A 10-digit ABN is not rewritten into an 11-digit one — it fails.
    expect(() =>
      createCompanySchema.parse({
        full_name: 'Test Owner',
        name: 'Test Solar Co',
        abn: '1234567890',
        phone: '0400000000',
        email: 'owner@test-solar.example',
        address: '2 Test Avenue',
        suburb: 'Sydney',
        state: 'NSW',
        postcode: '2000',
      }),
    ).toThrow();
  });
});

describe('round 3 — login credentials read from the form first (bug 7)', () => {
  it('prefers the submitted form values over stale React state', () => {
    const fd = new FormData();
    fd.set('email', 'Autofilled@Example.com');
    fd.set('password', 'RealPassword123');
    expect(
      readLoginCredentials(fd, { email: '', password: '' }),
    ).toEqual({ email: 'autofilled@example.com', password: 'RealPassword123' });
  });

  it('falls back to state when the form has nothing (programmatic submit)', () => {
    expect(
      readLoginCredentials(new FormData(), {
        email: '  Typed@Example.com ',
        password: 'TypedPass123',
      }),
    ).toEqual({ email: 'typed@example.com', password: 'TypedPass123' });
  });

  it('falls back to state when there is no form at all', () => {
    expect(
      readLoginCredentials(null, { email: 'user@example.com', password: 'Pass12345' }),
    ).toEqual({ email: 'user@example.com', password: 'Pass12345' });
  });

  it('prefers a non-empty form password but falls back on an empty one', () => {
    const fd = new FormData();
    fd.set('email', 'user@example.com');
    fd.set('password', '');
    expect(
      readLoginCredentials(fd, { email: 'user@example.com', password: 'StatePass123' }),
    ).toEqual({ email: 'user@example.com', password: 'StatePass123' });
  });
});

describe('round 3 — pluralize / deeming years (bug 8)', () => {
  it('1 year, N years', () => {
    expect(pluralize(1, 'year')).toBe('year');
    expect(pluralize(0, 'year')).toBe('years');
    expect(pluralize(2, 'year')).toBe('years');
    expect(pluralize(5, 'year')).toBe('years');
    expect(formatYears(1)).toBe('1 year');
    expect(formatYears(5)).toBe('5 years');
    expect(formatYears(15)).toBe('15 years');
  });
});

describe('round 3 — customer update schema (bug 9)', () => {
  it('accepts a partial update with only the address — and nothing else', () => {
    const parsed = updateCustomerSchema.parse({ address: '5 Test Road' });
    expect(parsed).toEqual({ address: '5 Test Road' });
    // No create-time defaults may leak in: a partial edit must never
    // reset property_type to RESIDENTIAL or wipe notes.
    expect(parsed).not.toHaveProperty('property_type');
    expect(parsed).not.toHaveProperty('notes');
  });

  it('accepts a full customer payload and preserves spaces', () => {
    const parsed = updateCustomerSchema.parse({
      first_name: 'Test',
      last_name: 'Customer',
      email: 'test@example.com',
      phone: '0400000000',
      address: '2 Test Avenue',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
      property_type: 'RESIDENTIAL',
      notes: '',
    });
    expect(parsed.address).toBe('2 Test Avenue');
  });

  it('still rejects an invalid postcode on update', () => {
    expect(() => updateCustomerSchema.parse({ postcode: '200' })).toThrow();
  });
});

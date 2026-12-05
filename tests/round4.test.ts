import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import {
  clearAuthSnapshot,
  readOptimisticAuth,
  readStoredSession,
  writeAuthSnapshot,
  type MembershipWithCompany,
} from '../src/lib/authSnapshot.ts';
import { ROUTE_PREFETCH_MAP } from '../src/lib/api.ts';
import {
  applyCustomerCreate,
  applyCustomerDelete,
  applyCustomerUpdate,
} from '../src/lib/customerList.ts';
import type { Customer } from '../src/shared/types.ts';
import { profileFormFromPayload } from '../src/pages/SettingsPage.tsx';

// --- Minimal localStorage stub (vitest runs in node, no DOM) ---------------
function installLocalStorage() {
  const store = new Map<string, string>();
  const stub = {
    get length() {
      return store.size;
    },
    key: (i: number) => [...store.keys()][i] ?? null,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal('localStorage', stub);
  return store;
}

const SESSION_KEY = 'sb-cogwrcwhgfugnexbfdnm-auth-token';

function fakeSession(expiresInS = 3600) {
  return {
    access_token: 'tok-123',
    refresh_token: 'ref-123',
    token_type: 'bearer',
    expires_in: expiresInS,
    expires_at: Math.floor(Date.now() / 1000) + expiresInS,
    user: { id: 'u1', email: 'owner@test.test' },
  };
}

function fakeMemberships(): MembershipWithCompany[] {
  return [
    {
      id: 'm1',
      company_id: 'company-a',
      auth_id: 'auth-a',
      full_name: 'Test Owner',
      email: 'owner@test.test',
      role: 'OWNER',
      phone: '',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
      company: {
        id: 'company-a',
        name: 'Test Solar Co',
        abn: '12345678012',
        phone: '0400000000',
        email: 'owner@test.test',
        address: '1 Test Street',
        suburb: 'Sydney',
        state: 'NSW',
        postcode: '2000',
        saa_cec_details: '',
        netcc_number: '',
        netcc_status: 'NOT_REGISTERED',
        stc_price_aud: null,
        paddle_customer_id: null,
        paddle_subscription_id: null,
        subscription_plan: 'FREE_TRIAL',
        subscription_status: 'INACTIVE',
        xero_connected: false,
        xero_tenant_id: null,
        logo_url: null,
        next_job_seq: 1001,
        next_invoice_seq: 1001,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    },
  ];
}

describe('round 4 — optimistic auth snapshot', () => {
  let store: Map<string, string>;

  beforeEach(() => {
    store = installLocalStorage();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns the stored session while it is unexpired', () => {
    store.set(SESSION_KEY, JSON.stringify(fakeSession()));
    const s = readStoredSession();
    expect(s?.access_token).toBe('tok-123');
  });

  it('ignores an expired stored session', () => {
    store.set(SESSION_KEY, JSON.stringify(fakeSession(-3600)));
    expect(readStoredSession()).toBeNull();
  });

  it('ignores a malformed stored session', () => {
    store.set(SESSION_KEY, 'not json{');
    expect(readStoredSession()).toBeNull();
    store.set(SESSION_KEY, JSON.stringify({ access_token: '' }));
    expect(readStoredSession()).toBeNull();
  });

  it('returns null with no stored session', () => {
    expect(readStoredSession()).toBeNull();
  });

  it('returns the optimistic state only when session + fresh snapshot exist', () => {
    store.set(SESSION_KEY, JSON.stringify(fakeSession()));
    expect(readOptimisticAuth()).toBeNull(); // no snapshot yet
    writeAuthSnapshot(fakeMemberships(), 'company-a');
    const opt = readOptimisticAuth();
    expect(opt?.session.access_token).toBe('tok-123');
    expect(opt?.activeCompanyId).toBe('company-a');
    expect(opt?.memberships[0].company.name).toBe('Test Solar Co');
  });

  it('ignores a snapshot older than 24h', () => {
    store.set(SESSION_KEY, JSON.stringify(fakeSession()));
    const stale = {
      memberships: fakeMemberships(),
      activeCompanyId: 'company-a',
      at: Date.now() - 25 * 60 * 60 * 1000,
    };
    store.set('solarops:auth-snapshot', JSON.stringify(stale));
    expect(readOptimisticAuth()).toBeNull();
  });

  it('clearAuthSnapshot removes the snapshot but not the session', () => {
    store.set(SESSION_KEY, JSON.stringify(fakeSession()));
    writeAuthSnapshot(fakeMemberships(), 'company-a');
    clearAuthSnapshot();
    expect(readOptimisticAuth()).toBeNull();
    expect(readStoredSession()?.access_token).toBe('tok-123');
  });
});

describe('round 4 — optimistic customer list updates', () => {
  const base: Customer[] = [
    {
      id: 'c1', company_id: 'co', first_name: 'Test', last_name: 'Customer',
      email: 'a@test.test', phone: '0400000001', address: '2 Test Avenue',
      suburb: 'Sydney', state: 'NSW', postcode: '2000', property_type: 'RESIDENTIAL',
      notes: '', deleted_at: null, created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'c2', company_id: 'co', first_name: 'Second', last_name: 'Customer',
      email: 'b@test.test', phone: '0400000002', address: '5 Test Road',
      suburb: 'Sydney', state: 'NSW', postcode: '2000', property_type: 'RESIDENTIAL',
      notes: '', deleted_at: null, created_at: '2026-01-01T00:00:00Z',
    },
  ];

  it('update replaces only the edited row, in place', () => {
    const updated = { ...base[0], address: '2 Test Avenue Fixed' };
    const next = applyCustomerUpdate(base, updated);
    expect(next[0].address).toBe('2 Test Avenue Fixed');
    expect(next[1]).toBe(base[1]);
    expect(next).toHaveLength(2);
  });

  it('update of an unknown id leaves the list untouched', () => {
    const next = applyCustomerUpdate(base, { ...base[0], id: 'nope', address: 'X' });
    expect(next).toEqual(base);
  });

  it('create prepends the new customer and dedupes by id', () => {
    const created = { ...base[0], id: 'c3', first_name: 'New' };
    const next = applyCustomerCreate(base, created);
    expect(next[0].id).toBe('c3');
    expect(next).toHaveLength(3);
    expect(applyCustomerCreate(next, created)).toHaveLength(3);
  });

  it('delete removes only the archived row', () => {
    const next = applyCustomerDelete(base, 'c1');
    expect(next.map((c) => c.id)).toEqual(['c2']);
  });
});

describe('round 4 — route prefetch map', () => {
  it('covers every sidebar route with the page’s own cache key', () => {
    expect(Object.keys(ROUTE_PREFETCH_MAP).sort()).toEqual(
      [
        '/admin/reference', '/customers', '/dashboard', '/dnsps', '/handovers',
        '/invoices', '/jobs', '/quotes', '/settings', '/stc',
      ].sort()
    );
    expect(ROUTE_PREFETCH_MAP['/jobs'].key).toBe('jobs:list');
    expect(ROUTE_PREFETCH_MAP['/customers'].key).toBe('customers:list');
    expect(ROUTE_PREFETCH_MAP['/dashboard'].key).toBe('dashboard');
    expect(ROUTE_PREFETCH_MAP['/admin/reference'].key).toBe('reference:list');
    expect(ROUTE_PREFETCH_MAP['/settings'].key).toBe('settings:company');
  });

  it('each select extracts exactly what the page caches', () => {
    const jobs = [{ id: 'j1' }];
    const customers = [{ id: 'c1' }];
    expect(ROUTE_PREFETCH_MAP['/jobs'].select({ jobs })).toEqual(jobs);
    expect(ROUTE_PREFETCH_MAP['/customers'].select({ customers })).toEqual(customers);
    expect(ROUTE_PREFETCH_MAP['/quotes'].select({ quotes: [1] })).toEqual([1]);
    expect(ROUTE_PREFETCH_MAP['/dnsps'].select({ applications: [2] })).toEqual([2]);
    expect(ROUTE_PREFETCH_MAP['/stc'].select({ claims: [3] })).toEqual([3]);
    expect(ROUTE_PREFETCH_MAP['/handovers'].select({ handovers: [4] })).toEqual([4]);
    expect(ROUTE_PREFETCH_MAP['/invoices'].select({ invoices: [5], xeroConnected: true })).toEqual({
      invoices: [5],
      xeroConnected: true,
    });
    expect(ROUTE_PREFETCH_MAP['/dashboard'].select({ kpis: {} })).toEqual({ kpis: {} });
    expect(ROUTE_PREFETCH_MAP['/admin/reference'].select({ dnsps: [] })).toEqual({ dnsps: [] });
    expect(ROUTE_PREFETCH_MAP['/settings'].select({ company: { id: 'x' } })).toEqual({ company: { id: 'x' } });
  });
});

describe('round 4 — settings form seeding', () => {
  it('maps the cached company payload onto the profile form', () => {
    const form = profileFormFromPayload({
      company: {
        name: 'Test Solar Co',
        abn: '12345678012',
        phone: '0400000000',
        email: 'owner@test.test',
        address: '1 Test Street',
        suburb: 'Sydney',
        state: 'NSW',
        postcode: '2000',
        netcc_number: 'NETCC-1',
        netcc_status: 'REGISTERED',
        stc_price_aud: 38.5,
      },
      team: [],
      invites: [],
      accreditations: [],
      equipmentLibrary: [],
      priceBook: [],
      billingUsage: { seatsUsed: 1, jobsThisMonth: 0, plans: [] },
      integrations: {
        xero: { connected: false, oauth: { configured: false } },
        paddle: { configured: false, environment: 'sandbox' },
        resend: { configured: false },
      },
    } as never);
    expect(form.name).toBe('Test Solar Co');
    expect(form.abn).toBe('12345678012');
    expect(form.stc_price_aud).toBe('38.5');
    expect(form.netcc_status).toBe('REGISTERED');
  });

  it('renders an unset STC price as an empty field, not "null"', () => {
    const form = profileFormFromPayload({
      company: {
        name: 'X', abn: '1', phone: '', email: '', address: '', suburb: '',
        state: 'NSW', postcode: '2000', netcc_number: '', netcc_status: '',
        stc_price_aud: null,
      },
      team: [], invites: [], accreditations: [], equipmentLibrary: [], priceBook: [],
      billingUsage: { seatsUsed: 0, jobsThisMonth: 0, plans: [] },
      integrations: {
        xero: { connected: false, oauth: { configured: false } },
        paddle: { configured: false, environment: 'sandbox' },
        resend: { configured: false },
      },
    } as never);
    expect(form.stc_price_aud).toBe('');
    expect(form.netcc_status).toBe('NOT_REGISTERED');
  });
});

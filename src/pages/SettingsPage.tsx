import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, formatAud, getListCache, setListCache } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { getAccreditationExpiryStatus } from '../shared/compliance.ts';
import type {
  Accreditation,
  Company,
  CompanyUser,
  EquipmentLibraryItem,
  PriceBookItem,
  TeamInvite,
} from '../shared/types.ts';
import { ErrorState, PageHeader, TableSkeleton } from '../components/UI.tsx';

interface SettingsPayload {
  company: Company;
  team: CompanyUser[];
  invites: TeamInvite[];
  accreditations: Accreditation[];
  equipmentLibrary: EquipmentLibraryItem[];
  priceBook: PriceBookItem[];
  billingUsage: {
    seatsUsed: number;
    jobsThisMonth: number;
    plans: Array<{
      id: 'SOLO' | 'TEAM' | 'BUSINESS' | 'PAY_PER_JOB';
      name: string;
      audience: string;
      priceLabel: string;
      cadence: string;
      seatsIncluded: string;
      jobsIncluded: string;
      priceId: string | null;
    }>;
  };
  billing?: { allowed: boolean; code: string; reason: string; accessUntil: string | null };
  integrations: {
    xero: {
      connected: boolean;
      reason?: string;
      missing?: string[];
      invalid?: string[];
      readiness?: {
        readyToConnect: boolean;
        syncReady: boolean;
        missing: string[];
        invalid: string[];
        accountCodesConfigured: boolean;
        companyAccountCodesConfigured?: boolean;
        salesAccountCode?: string | null;
        bankAccountCode?: string | null;
        salesAccountCodeSource?: 'company' | 'environment' | null;
        bankAccountCodeSource?: 'company' | 'environment' | null;
        redirectUri: string | null;
        redirectUriToRegister: string;
      };
      oauth: { configured: boolean; url?: string; reason?: string };
    };
    paddle: { configured: boolean; environment: string };
    resend: {
      configured: boolean;
      email?: {
        configured: boolean;
        sender: string;
        senderDomain: string | null;
        validSender: boolean;
        ownerOnly: boolean;
        customerEmailReady: boolean;
        warning: string | null;
      };
    };
    operator?: {
      configured: boolean;
      missing: string[];
      builtAndOperatedFrom: string;
      builtFor: string;
      supportLocation: string;
      pricingCurrency: string;
    };
  };
}

type SettingsTab = 'profile' | 'team' | 'accreditations' | 'equipment' | 'pricebook' | 'integrations' | 'billing';

// The profile form mirrors the company record; factored out so the form
// can be seeded from the cached settings payload on revisit (round 4,
// bug 1) instead of rendering empty until the fetch returns. Exported for
// the round-4 regression tests.
export function profileFormFromPayload(res: SettingsPayload) {
  return {
    name: res.company.name,
    abn: res.company.abn,
    phone: res.company.phone,
    email: res.company.email,
    address: res.company.address,
    suburb: res.company.suburb,
    state: res.company.state,
    postcode: res.company.postcode,
    netcc_number: res.company.netcc_number || '',
    netcc_status: res.company.netcc_status || 'NOT_REGISTERED',
    stc_price_aud:
      res.company.stc_price_aud !== null && res.company.stc_price_aud !== undefined
        ? String(res.company.stc_price_aud)
        : '',
    payment_bank_name: res.company.payment_bank_name || '',
    payment_account_name: res.company.payment_account_name || '',
    payment_bsb: res.company.payment_bsb || '',
    payment_account_number: res.company.payment_account_number || '',
    payment_reference_prefix: res.company.payment_reference_prefix || '',
    payment_link_url: res.company.payment_link_url || '',
  };
}

export function xeroCodesFormFromPayload(res: SettingsPayload) {
  return {
    xero_sales_account_code: res.company.xero_sales_account_code || '',
    xero_bank_account_code: res.company.xero_bank_account_code || '',
  };
}

export const SettingsPage: React.FC = () => {
  const { refreshProfile } = useAuth();
  const [tab, setTab] = useState<SettingsTab>('profile');
  // Seed from the list cache so revisits render the last-known settings
  // instantly instead of a skeleton (round 4, bug 1) — same pattern as
  // Dashboard/Customers. The background load revalidates.
  const [data, setData] = useState<SettingsPayload | null>(() => getListCache<SettingsPayload>('settings:company'));
  const [loading, setLoading] = useState(() => getListCache<SettingsPayload>('settings:company') === null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Forms
  const [profileForm, setProfileForm] = useState(() => {
    const cached = getListCache<SettingsPayload>('settings:company');
    return cached
      ? profileFormFromPayload(cached)
      : {
          name: '',
          abn: '',
          phone: '',
          email: '',
          address: '',
          suburb: '',
          state: 'NSW',
          postcode: '',
          netcc_number: '',
          netcc_status: 'NOT_REGISTERED',
          stc_price_aud: '',
          payment_bank_name: '',
          payment_account_name: '',
          payment_bsb: '',
          payment_account_number: '',
          payment_reference_prefix: '',
          payment_link_url: '',
        };
  });
  const [xeroCodesForm, setXeroCodesForm] = useState(() => {
    const cached = getListCache<SettingsPayload>('settings:company');
    return cached
      ? xeroCodesFormFromPayload(cached)
      : { xero_sales_account_code: '', xero_bank_account_code: '' };
  });
  const [inviteForm, setInviteForm] = useState({ email: '', role: 'INSTALLER' });
  const [accForm, setAccForm] = useState({
    full_name: '',
    saa_accreditation_no: '',
    accreditation_type: 'INSTALL',
    expiry_date: '',
    licence_number: '',
  });
  const [eqForm, setEqForm] = useState({
    type: 'PANEL',
    brand: '',
    model: '',
    capacity_value: 0.44,
    cec_approved: true,
    cec_listing_ref: '',
    unit_cost_aud: 0,
    warranty_years: 25,
  });
  const [priceForm, setPriceForm] = useState({
    category: 'LABOUR',
    name: '',
    unit: 'job',
    unit_price_aud: 0,
    gst_applicable: true,
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SettingsPayload>('/settings/company');
      setData(res);
      setListCache('settings:company', res);
      setProfileForm(profileFormFromPayload(res));
      setXeroCodesForm(xeroCodesFormFromPayload(res));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Surface the Xero OAuth callback result (?xero=connected|denied|error)
  // and clear the query string so a refresh does not repeat the notice.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get('xero');
    if (!result) return;
    if (result === 'connected') setNotice('Xero organisation connected.');
    else if (result === 'denied') setNotice('Xero connection was cancelled.');
    else if (result === 'error')
      setNotice(`Xero connection failed: ${params.get('reason') || 'unknown error'}.`);
    else return;
    setTab('integrations');
    window.history.replaceState({}, '', '/settings');
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ migrationRequired?: boolean }>('/settings/company', {
        method: 'PATCH',
        body: JSON.stringify({
          ...profileForm,
          stc_price_aud: profileForm.stc_price_aud.trim() === '' ? null : Number(profileForm.stc_price_aud),
        }),
      });
      await refreshProfile();
      await load();
      setNotice(
        res.migrationRequired
          ? 'Company profile saved. Payment details need database migration 002 before they can be stored.'
          : 'Company profile, STC price & payment details saved.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveXeroCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ migrationRequired?: boolean }>('/settings/company', {
        method: 'PATCH',
        body: JSON.stringify(xeroCodesForm),
      });
      await load();
      setNotice(
        res.migrationRequired
          ? 'Xero account codes need database migration 003 before they can be stored for your company. Nothing was saved for these fields.'
          : 'Xero account codes saved for your company.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save Xero account codes.');
    } finally {
      setBusy(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ emailResult: { sent: boolean; reason?: string } }>('/settings/invites', {
        method: 'POST',
        body: JSON.stringify(inviteForm),
      });
      setInviteForm({ email: '', role: 'INSTALLER' });
      await load();
      setNotice(
        res.emailResult.sent
          ? 'Team invitation sent by email.'
          : 'Invitation saved. Share the sign-up link with your team member (email delivery is not connected yet).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invite.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendTestEmail = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ emailResult: { sent: boolean; reason?: string }; recipient: string }>(
        '/settings/email/test',
        { method: 'POST', body: JSON.stringify({}) }
      );
      if (res.emailResult.sent) {
        setNotice(`Test email sent to ${res.recipient}.`);
      } else {
        setError(res.emailResult.reason || 'Test email could not be delivered.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send test email.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddAcc = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/settings/accreditations', { method: 'POST', body: JSON.stringify(accForm) });
      setAccForm({ full_name: '', saa_accreditation_no: '', accreditation_type: 'INSTALL', expiry_date: '', licence_number: '' });
      await load();
      setNotice('SAA accreditation saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add accreditation.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/settings/equipment-library', {
        method: 'POST',
        body: JSON.stringify({
          ...eqForm,
          capacity_value: Number(eqForm.capacity_value),
          unit_cost_aud: Number(eqForm.unit_cost_aud),
          warranty_years: Number(eqForm.warranty_years),
        }),
      });
      setEqForm({ ...eqForm, brand: '', model: '', cec_listing_ref: '', unit_cost_aud: 0 });
      await load();
      setNotice('Equipment model added to library.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add equipment.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddPriceBook = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/settings/price-book', {
        method: 'POST',
        body: JSON.stringify({ ...priceForm, unit_price_aud: Number(priceForm.unit_price_aud) }),
      });
      setPriceForm({ category: 'LABOUR', name: '', unit: 'job', unit_price_aud: 0, gst_applicable: true });
      await load();
      setNotice('Price book item saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add price book item.');
    } finally {
      setBusy(false);
    }
  };

  const handlePaddleCheckout = async (planId: 'SOLO' | 'TEAM' | 'BUSINESS' | 'PAY_PER_JOB') => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ transactionId?: string; checkoutUrl?: string; error?: string }>(
        '/billing/paddle/checkout',
        { method: 'POST', body: JSON.stringify({ planId }) }
      );
      if (res.checkoutUrl) {
        setNotice(`Paddle transaction ${res.transactionId} created. Open checkout link below.`);
        window.location.assign(res.checkoutUrl);
      } else {
        setNotice(`Paddle transaction ${res.transactionId} initialized.`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paddle checkout unavailable.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <TableSkeleton rows={5} cols={4} />;
  if (!data) return <ErrorState message={error || 'Unable to load settings.'} onRetry={load} />;

  return (
    <div>
      <PageHeader
        title="Company Settings"
        subtitle="Manage business details, STC pricing, team members, SAA accreditations, equipment, price book, integrations, and billing."
      />

      {error && <ErrorState message={error} onRetry={load} />}
      {notice && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 mb-6">
        {(
          [
            ['profile', 'Company Profile'],
            ['team', 'Team & Invites'],
            ['accreditations', 'Installers & Designers'],
            ['equipment', 'Equipment Library'],
            ['pricebook', 'Price Book'],
            ['integrations', 'Integrations'],
            ['billing', 'Billing (Paddle)'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-md px-3.5 py-2 text-xs font-semibold whitespace-nowrap ${
              tab === k ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. Company Profile + STC Price */}
      {tab === 'profile' && (
        <form onSubmit={handleSaveProfile} className="rounded-lg border border-slate-200 bg-white p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Business Name</label>
            <input
              value={profileForm.name}
              onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">ABN</label>
            <input
              value={profileForm.abn}
              onChange={(e) => setProfileForm({ ...profileForm, abn: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
            <input
              value={profileForm.phone}
              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={profileForm.email}
              onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Address</label>
            <input
              value={profileForm.address}
              onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">NETCC Approved Seller #</label>
            <input
              value={profileForm.netcc_number}
              onChange={(e) => setProfileForm({ ...profileForm, netcc_number: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              STC Price (AUD per STC)
            </label>
            <input
              type="number"
              step="0.05"
              min={0}
              max={100}
              value={profileForm.stc_price_aud}
              onChange={(e) => setProfileForm({ ...profileForm, stc_price_aud: e.target.value })}
              placeholder="Not set"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="sm:col-span-2 border-t border-slate-100 pt-4">
            <h3 className="text-sm font-bold text-[#0B1F3A]">Invoice Payment Details</h3>
            <p className="mt-1 text-xs text-slate-500">
              Shown on tax invoices, invoice emails and payment reminders. Leave blank if you do
              not want bank details printed.
            </p>
          </div>
          {(
            [
              ['payment_bank_name', 'Bank Name'],
              ['payment_account_name', 'Account Name'],
              ['payment_bsb', 'BSB'],
              ['payment_account_number', 'Account Number'],
              ['payment_reference_prefix', 'Payment Reference Prefix'],
              ['payment_link_url', 'Payment Link URL (optional)'],
            ] as const
          ).map(([field, label]) => (
            <div key={field}>
              <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
              <input
                value={profileForm[field]}
                onChange={(e) => setProfileForm({ ...profileForm, [field]: e.target.value })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          ))}
          <div className="sm:col-span-2 flex flex-wrap justify-between gap-3 pt-2">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  try {
                    await downloadProtectedPdf('/settings/data-export', 'solarops-export.json');
                    setNotice('Tenant data export downloaded.');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Export failed.');
                  }
                }}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Export My Data (Owner)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  try {
                    const res = await apiFetch<{ message: string }>('/settings/data-requests', {
                      method: 'POST',
                      body: JSON.stringify({ kind: 'DELETE', notes: '' }),
                    });
                    setNotice(res.message);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Delete request failed.');
                  }
                }}
                className="rounded-md border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50"
              >
                Request Data Deletion
              </button>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white hover:bg-[#132C4E]"
            >
              Save Profile
            </button>
          </div>
        </form>
      )}

      {/* 2. Team & Invites */}
      {tab === 'team' && (
        <div className="space-y-6">
          <form onSubmit={handleInvite} className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Invite Team Member Email</label>
              <input
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                placeholder="Team member email address"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
              <select
                value={inviteForm.role}
                onChange={(e) => setInviteForm({ ...inviteForm, role: e.target.value })}
                className="rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="ADMIN">Admin</option>
                <option value="SALES">Sales</option>
                <option value="DESIGNER">Designer</option>
                <option value="INSTALLER">Installer (Mobile Only)</option>
                <option value="OFFICE">Office</option>
                <option value="VIEWER">Viewer (Read Only)</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              Send Invite
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-5 py-3 bg-slate-50 text-xs font-bold text-slate-700">
              Members ({data.team.filter((m) => m.is_active).length} active)
            </div>
            {data.team.map((m) => (
              <div key={m.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm">
                <div>
                  <p className="font-semibold text-slate-900">
                    {m.full_name}
                    {!m.is_active && <span className="ml-2 text-xs font-semibold text-red-700">Inactive</span>}
                  </p>
                  <p className="text-xs text-slate-500">{m.email}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Role for ${m.full_name}`}
                    value={m.role}
                    disabled={!m.is_active || busy}
                    onChange={async (e) => {
                      try {
                        await apiFetch(`/settings/members/${m.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ role: e.target.value }),
                        });
                        await load();
                        setNotice('Member role updated.');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Role update failed.');
                        await load();
                      }
                    }}
                    className="rounded-md border border-slate-300 px-2 py-1.5 text-xs bg-white"
                  >
                    {['OWNER', 'ADMIN', 'SALES', 'DESIGNER', 'INSTALLER', 'OFFICE', 'VIEWER'].map((role) => (
                      <option key={role} value={role}>{role}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      try {
                        await apiFetch(`/settings/members/${m.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ is_active: !m.is_active }),
                        });
                        await load();
                        setNotice(m.is_active ? 'Member deactivated.' : 'Member reactivated.');
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Member update failed.');
                      }
                    }}
                    className="text-xs font-semibold text-slate-700 hover:underline"
                  >
                    {m.is_active ? 'Deactivate' : 'Reactivate'}
                  </button>
                  {!m.is_active && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await apiFetch(`/settings/members/${m.id}`, { method: 'DELETE' });
                          await load();
                          setNotice('Member removed.');
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Member removal failed.');
                        }
                      }}
                      className="text-xs font-semibold text-red-700 hover:underline"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {data.invites.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
              <div className="px-5 py-3 bg-slate-50 text-xs font-bold text-slate-700">Invitations</div>
              {data.invites.map((inv) => (
                <div key={inv.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium">{inv.email}</span>
                    <span className="text-xs text-slate-500 ml-2">
                      {inv.role} · {inv.status}
                    </span>
                  </div>
                  {inv.status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/settings/invites/${inv.id}`, { method: 'DELETE' });
                        await load();
                      }}
                      className="text-xs font-semibold text-red-700 hover:underline"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Installers & Designers Accreditations */}
      {tab === 'accreditations' && (
        <div className="space-y-6">
          <form onSubmit={handleAddAcc} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              required
              placeholder="Full Name *"
              value={accForm.full_name}
              onChange={(e) => setAccForm({ ...accForm, full_name: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="SAA Accreditation No. *"
              value={accForm.saa_accreditation_no}
              onChange={(e) => setAccForm({ ...accForm, saa_accreditation_no: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <select
              value={accForm.accreditation_type}
              onChange={(e) => setAccForm({ ...accForm, accreditation_type: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="INSTALL">Install</option>
              <option value="DESIGN">Design</option>
              <option value="BATTERY">Battery</option>
              <option value="DESIGN_INSTALL">Design + Install</option>
            </select>
            <input
              required
              type="date"
              value={accForm.expiry_date}
              onChange={(e) => setAccForm({ ...accForm, expiry_date: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              required
              placeholder="Electrical Licence No. *"
              value={accForm.licence_number}
              onChange={(e) => setAccForm({ ...accForm, licence_number: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white">
              Add Accreditation
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {data.accreditations.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No accredited installers or designers added yet.</p>
            ) : (
              data.accreditations.map((a) => {
                const exp = getAccreditationExpiryStatus(a.expiry_date);
                return (
                  <div key={a.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {a.full_name} · <span className="font-mono">{a.saa_accreditation_no}</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {a.accreditation_type} · Licence {a.licence_number} · Expires {a.expiry_date}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      {exp.status !== 'VALID' && (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-red-700">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {exp.status === 'EXPIRED' ? 'EXPIRED (Blocked)' : `Expires in ${exp.daysRemaining}d`}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/settings/accreditations/${a.id}`, { method: 'DELETE' });
                          await load();
                        }}
                        className="text-slate-400 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* 4. Equipment Library */}
      {tab === 'equipment' && (
        <div className="space-y-6">
          <form onSubmit={handleAddEquipment} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={eqForm.type}
              onChange={(e) => setEqForm({ ...eqForm, type: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="PANEL">Panel</option>
              <option value="INVERTER">Inverter</option>
              <option value="BATTERY">Battery</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              required
              placeholder="Brand *"
              value={eqForm.brand}
              onChange={(e) => setEqForm({ ...eqForm, brand: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Model *"
              value={eqForm.model}
              onChange={(e) => setEqForm({ ...eqForm, model: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              step="0.01"
              placeholder="kW or kWh"
              value={eqForm.capacity_value}
              onChange={(e) => setEqForm({ ...eqForm, capacity_value: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              placeholder="CEC Listing Ref"
              value={eqForm.cec_listing_ref}
              onChange={(e) => setEqForm({ ...eqForm, cec_listing_ref: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Unit Cost AUD"
              value={eqForm.unit_cost_aud}
              onChange={(e) => setEqForm({ ...eqForm, unit_cost_aud: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 px-2">
              <input
                type="checkbox"
                checked={eqForm.cec_approved}
                onChange={(e) => setEqForm({ ...eqForm, cec_approved: e.target.checked })}
                className="h-4 w-4 accent-[#0B1F3A]"
              />
              CEC Approved
            </label>
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white">
              Add Model
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {data.equipmentLibrary.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No CEC equipment models added yet.</p>
            ) : (
              data.equipmentLibrary.map((eq) => (
                <div key={eq.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-semibold">{eq.type}</span> · {eq.brand} {eq.model} ({eq.capacity_value})
                    <span className="text-xs text-slate-500 ml-2">
                      {eq.cec_approved ? 'CEC Approved' : 'Unverified'} · {formatAud(eq.unit_cost_aud)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await apiFetch(`/settings/equipment-library/${eq.id}`, { method: 'DELETE' });
                      await load();
                    }}
                    className="text-slate-400 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 5. Price Book */}
      {tab === 'pricebook' && (
        <div className="space-y-6">
          <form onSubmit={handleAddPriceBook} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-5 gap-3">
            <select
              value={priceForm.category}
              onChange={(e) => setPriceForm({ ...priceForm, category: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="LABOUR">Labour</option>
              <option value="TRAVEL">Travel</option>
              <option value="ADDER">Site Adder</option>
              <option value="OTHER">Other</option>
            </select>
            <input
              required
              placeholder="Line Item Name *"
              value={priceForm.name}
              onChange={(e) => setPriceForm({ ...priceForm, name: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
            />
            <input
              type="number"
              step="0.01"
              placeholder="Price AUD"
              value={priceForm.unit_price_aud}
              onChange={(e) => setPriceForm({ ...priceForm, unit_price_aud: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white">
              Add Item
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {data.priceBook.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">No price book items configured yet.</p>
            ) : (
              data.priceBook.map((item) => (
                <div key={item.id} className="px-5 py-3 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-semibold">{item.name}</span>
                    <span className="text-xs text-slate-500 ml-2">
                      {item.category} · per {item.unit}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold">{formatAud(item.unit_price_aud)}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/settings/price-book/${item.id}`, { method: 'DELETE' });
                        await load();
                      }}
                      className="text-slate-400 hover:text-red-700"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 6. Integrations (100% Truthful Status) */}
      {tab === 'integrations' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700 leading-relaxed">
            <p className="font-bold text-[#0B1F3A]">Built and operated from India, for Australian installers</p>
            <p className="mt-1">
              SolarOps AU is built and operated from India for Australian solar and battery
              installation businesses. Support is provided from India, subscription pricing is in
              AUD, and DNSP, STC and state-scheme features are tracking and record tools —
              submissions remain with the relevant Australian DNSP, Clean Energy Regulator,
              scheme administrator or trader.
            </p>
            {data.integrations.operator && !data.integrations.operator.configured && (
              <p className="mt-2 text-xs text-amber-800">
                Operator legal details are not fully published yet. Missing public configuration:{' '}
                {data.integrations.operator.missing.join(', ')}.
              </p>
            )}
          </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0B1F3A]">Xero Accounting</h3>
                <span
                  className={`text-xs font-bold ${
                    data.integrations.xero.connected ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {data.integrations.xero.connected ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Link your Xero organisation to sync invoices and payments. Tokens are stored
                encrypted; Xero is only shown as connected when encrypted tokens are actually
                stored. Invoices keep a real Xero ID only after Xero returns one.
              </p>
              {!data.integrations.xero.connected && data.integrations.xero.reason && (
                <p className="mt-2 text-xs text-amber-800">{data.integrations.xero.reason}</p>
              )}
              {data.integrations.xero.readiness && (
                <div className="mt-3 space-y-2 text-xs text-slate-600">
                  <p>
                    <span className="font-semibold">Redirect URI to register in Xero:</span>{' '}
                    <code className="break-all">{data.integrations.xero.readiness.redirectUriToRegister}</code>
                  </p>
                  <p>
                    Account codes:{' '}
                    {data.integrations.xero.readiness.companyAccountCodesConfigured
                      ? 'configured for your company below'
                      : data.integrations.xero.readiness.accountCodesConfigured
                        ? 'using server fallback codes — save your own company codes below'
                        : 'missing — add your company codes below before syncing'}
                  </p>
                  {(data.integrations.xero.readiness.missing.length > 0 ||
                    data.integrations.xero.readiness.invalid.length > 0) && (
                    <p className="text-amber-800">
                      Missing/invalid configuration:{' '}
                      {[
                        ...data.integrations.xero.readiness.missing,
                        ...data.integrations.xero.readiness.invalid.map((name) => `${name} (invalid)`),
                      ].join(', ')}
                    </p>
                  )}
                  {data.integrations.xero.connected && !data.integrations.xero.readiness.syncReady && (
                    <p className="text-amber-800">
                      Xero is connected, but invoice/payment sync is not ready until the missing
                      configuration above is completed. Nothing is sent to Xero until then.
                    </p>
                  )}
                </div>
              )}
            </div>
            <form onSubmit={handleSaveXeroCodes} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                Enter the account codes from <span className="font-semibold">your own Xero
                organisation's chart of accounts</span> (Xero &gt; Accounting &gt; Chart of
                accounts). Codes differ between businesses, so SolarOps AU does not pre-fill
                them. Examples only: many Australian Xero files use <code>200</code> for Sales
                and <code>090</code> for a business bank account — check your own chart before
                using them.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Xero Sales Account Code
                </label>
                <input
                  value={xeroCodesForm.xero_sales_account_code}
                  onChange={(e) =>
                    setXeroCodesForm({ ...xeroCodesForm, xero_sales_account_code: e.target.value })
                  }
                  placeholder="e.g. 200 (example only)"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Xero Bank Account Code
                </label>
                <input
                  value={xeroCodesForm.xero_bank_account_code}
                  onChange={(e) =>
                    setXeroCodesForm({ ...xeroCodesForm, xero_bank_account_code: e.target.value })
                  }
                  placeholder="e.g. 090 (example only)"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
              >
                Save Xero Account Codes
              </button>
            </form>
            <div className="mt-5">
              {data.integrations.xero.oauth.configured && data.integrations.xero.oauth.url ? (
                <a
                  href={data.integrations.xero.oauth.url}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132C4E]"
                >
                  Connect Xero Organisation
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded p-2.5">
                  {data.integrations.xero.oauth.reason ||
                    'Not connected. Connect your Xero organisation when ready to sync invoices.'}
                </p>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0B1F3A]">Paddle Billing</h3>
                <span
                  className={`text-xs font-bold ${
                    data.integrations.paddle.configured ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {data.integrations.paddle.configured ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Manage your SolarOps AU subscription plan, seats, and billing.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTab('billing')}
              className="mt-5 w-fit rounded-md border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              Manage Subscription Plans
            </button>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-[#0B1F3A]">Transactional Email</h3>
                <span
                  className={`text-xs font-bold ${
                    data.integrations.resend.configured ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {data.integrations.resend.configured ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Powers Email OTP sign-in, password reset codes, quotes, handover packs, tax invoices, and team invitations.
              </p>
              {data.integrations.resend.email && (
                <div className="mt-3 space-y-2 text-xs text-slate-600">
                  <p>
                    <span className="font-semibold">Sender:</span>{' '}
                    <code className="break-all">{data.integrations.resend.email.sender}</code>
                  </p>
                  <p>
                    Customer email:{' '}
                    {data.integrations.resend.email.customerEmailReady
                      ? 'sender domain is configured for customer email (domain must be verified in Resend)'
                      : 'not ready'}
                  </p>
                  {data.integrations.resend.email.warning && (
                    <p className="rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-800">
                      {data.integrations.resend.email.warning}
                    </p>
                  )}
                </div>
              )}
            </div>
            {data.integrations.resend.configured ? (
              <button
                type="button"
                disabled={busy}
                onClick={handleSendTestEmail}
                className="mt-5 w-fit rounded-md border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                Send Test Email
              </button>
            ) : (
              <p className="mt-5 text-xs text-slate-500">
                Not connected. Connect email delivery when ready to send codes and documents directly.
              </p>
            )}
          </div>
        </div>
        </div>
      )}

      {/* 7. Paddle Billing */}
      {tab === 'billing' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500">Current Subscription Plan</p>
              <p className="text-lg font-bold text-[#0B1F3A] mt-0.5">
                {data.company.subscription_plan} · <span className="font-mono text-sm">{data.company.subscription_status}</span>
              </p>
              {data.billing && (
                <p className="mt-1 text-xs text-slate-600">
                  {data.billing.reason}
                  {data.billing.accessUntil
                    ? ` Access until ${new Date(data.billing.accessUntil).toLocaleDateString('en-AU')}.`
                    : ''}
                  {!data.integrations.paddle.configured
                    ? ' Paddle is not configured on this server (sandbox/unconfigured), so checkout cannot complete yet.'
                    : ` Paddle environment: ${data.integrations.paddle.environment}.`}
                </p>
              )}
            </div>
            <div className="flex gap-6 text-sm font-mono tabular-nums">
              <div>
                <span className="block text-xs text-slate-500 font-sans">Active Seats</span>
                <span className="font-bold text-[#0B1F3A]">{data.billingUsage.seatsUsed}</span>
              </div>
              <div>
                <span className="block text-xs text-slate-500 font-sans">Jobs This Month</span>
                <span className="font-bold text-[#0B1F3A]">{data.billingUsage.jobsThisMonth}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {data.billingUsage.plans.map((plan) => (
              <div key={plan.id} className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-slate-500">{plan.audience}</p>
                  <h3 className="mt-1 text-lg font-bold text-[#0B1F3A]">{plan.name}</h3>
                  <p className="mt-3 text-2xl font-bold font-mono text-[#0B1F3A] tabular-nums">{plan.priceLabel}</p>
                  <p className="text-xs text-slate-500">{plan.cadence}</p>
                  <ul className="mt-4 space-y-1.5 text-xs text-slate-700 border-t border-slate-100 pt-3">
                    <li>{plan.seatsIncluded}</li>
                    <li>{plan.jobsIncluded}</li>
                    <li>Full Australian compliance &amp; PDF packs</li>
                  </ul>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handlePaddleCheckout(plan.id)}
                  className="mt-5 w-full rounded-md bg-[#0B1F3A] py-2 text-xs font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
                >
                  {data.integrations.paddle.configured ? `Subscribe via Paddle (${plan.name})` : `Configure Paddle for ${plan.name}`}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

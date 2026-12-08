import { formatDateAU } from '../lib/formatDate.ts';
import { Link } from 'react-router-dom';
import { AuDateInput } from '../components/AuDateInput.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, Plus, Trash2 } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, formatAud, getListCache, setListCache } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { getAccreditationExpiryStatus } from '../shared/compliance.ts';
import { handleTabListKeyDown } from '../shared/tabKeyboard.ts';
import {
  clearStoredPlanIntent,
  parsePlanIntent,
  planIntentSummary,
  readStoredPlanIntent,
  type PlanIntentId,
} from '../shared/planIntent.ts';
import {
  INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE,
  INSTALLER_REFERRAL_REWARD_TEXT,
} from '../shared/installerReferral.ts';
import type {
  Accreditation,
  Company,
  CompanyUser,
  EquipmentLibraryItem,
  PriceBookItem,
  TeamInvite,
} from '../shared/types.ts';
import { ConfirmModal, ErrorState, PageHeader, TableSkeleton, formatStatusLabel } from '../components/UI.tsx';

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
    email: {
      configured: boolean;
      smtpConfigured?: boolean;
      provider?: string;
      email?: {
        configured: boolean;
        provider?: string;
        smtpConfigured?: boolean;
        sender: string;
        senderDomain: string | null;
        validSender: boolean;
        ownerOnly: boolean;
        customerEmailReady: boolean;
        warning: string | null;
      };
    };
    operator?: {
      legalName?: string | null;
      abn?: string | null;
      configured: boolean;
      missing: string[];
      builtAndOperatedFrom: string;
      builtFor: string;
      supportLocation: string;
      pricingCurrency: string;
    };
  };
}

type SettingsTab = 'profile' | 'security' | 'team' | 'accreditations' | 'equipment' | 'pricebook' | 'integrations' | 'billing';

/** The 8 Settings sections, in tab order — single source for the tab bar
    and the arrow-key handler (index → key), round 26. */
const SETTINGS_TABS = [
  ['profile', 'Company Profile'],
  ['security', 'Security & Data'],
  ['team', 'Team & Invites'],
  ['accreditations', 'Installers & Designers'],
  ['equipment', 'Equipment Library'],
  ['pricebook', 'Price Book'],
  ['integrations', 'Integrations'],
  ['billing', 'Billing (Paddle)'],
] as const;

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

// --- Security & data wording (wedge part C) -------------------------------
// Exported so tests pin the honest wording: support hours are a target,
// not a guarantee, and submissions/liability stay with the installer.
export const SUPPORT_WORDING =
  'Support is provided from India. We aim to respond during Australian business hours where possible, but response times are a target, not a guarantee, and support is not a 24/7 or emergency service.';
export const DATA_EXIT_WORDING =
  'The company owner can download a full JSON export of this company\'s SolarOps data at any time from this page — you do not need to ask us or wait for approval to take your data with you. Integration tokens and invite/acceptance secrets are never included in the export. A deletion request is recorded for the operator to verify identity, authority and retention obligations; data is not deleted immediately when the button is clicked.';
export const INSTALLER_RESPONSIBILITY_WORDING =
  'SolarOps AU is a tracking and record tool. It does not lodge anything for you: the installer/retailer remains responsible for checking every figure and document, and for lodging submissions with the relevant DNSP, the Clean Energy Regulator, scheme administrator or STC trader, and for meeting NETCC and other regulatory obligations.';
export const MFA_SIGNIN_WORDING =
  'Enrolling here adds a TOTP factor to your sign-in account. Once a factor is verified, SolarOps asks for the 6-digit authenticator code after password or email-code sign-in before the workspace opens, and the server rejects workspace requests until that step is completed. Keep the factor in your authenticator app — there is no self-service bypass if you lose it.';

export interface MfaFactorSummary {
  id: string;
  friendly_name?: string;
  factor_type: string;
  status: string;
}

/** Honest one-line MFA status; never claims protection that is not set up. */
export function mfaStatusLabel(available: boolean, factors: MfaFactorSummary[]): string {
  if (!available) return 'MFA status unavailable in this session.';
  const verified = factors.filter((f) => f.factor_type === 'totp' && f.status === 'verified');
  if (verified.length > 0) return `TOTP factor enrolled and verified (${verified.length}) — code required at sign-in.`;
  if (factors.length > 0) return 'TOTP enrollment started but not verified yet.';
  return 'No TOTP factor enrolled for this account.';
}

export const SettingsPage: React.FC = () => {
  const { refreshProfile, supabase, session } = useAuth();
  const [tab, setTab] = useState<SettingsTab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    const valid: SettingsTab[] = SETTINGS_TABS.map(([k]) => k);
    return valid.includes(requested as SettingsTab) ? (requested as SettingsTab) : 'profile';
  });
  // Plan selected on the pricing page (?plan= at signup). Precedence:
  // the ?plan= deep link first, then the account record (user metadata,
  // survives a device change), then the browser copy. Highlight only —
  // the plan is subscribed by the existing Paddle checkout below, which
  // this state never triggers. Cleared once a checkout is started.
  const [intendedPlan, setIntendedPlan] = useState<PlanIntentId | null>(() => {
    const fromUrl = parsePlanIntent(new URLSearchParams(window.location.search).get('plan'));
    if (fromUrl) return fromUrl;
    const fromAccount = parsePlanIntent(
      (session?.user?.user_metadata as Record<string, unknown> | undefined)?.intended_plan
    );
    if (fromAccount) return fromAccount;
    return readStoredPlanIntent();
  });
  // Seed from the list cache so revisits render the last-known settings
  // instantly instead of a skeleton (round 4, bug 1) — same pattern as
  // Dashboard/Customers. The background load revalidates.
  const [data, setData] = useState<SettingsPayload | null>(() => getListCache<SettingsPayload>('settings:company'));
  const [loading, setLoading] = useState(() => getListCache<SettingsPayload>('settings:company') === null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{
    path: string;
    title: string;
    description: string;
    confirmLabel: string;
    successNotice: string;
  } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const confirmPendingDelete = async () => {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await apiFetch(pendingDelete.path, { method: 'DELETE' });
      setPendingDelete(null);
      await load();
      setNotice(pendingDelete.successNotice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  };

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

  const [mfaFactors, setMfaFactors] = useState<MfaFactorSummary[]>([]);
  const [mfaAvailable, setMfaAvailable] = useState(false);
  const [mfaChecked, setMfaChecked] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const [mfaPending, setMfaPending] = useState<{ id: string; qrCode: string; secret: string } | null>(null);
  const [mfaCode, setMfaCode] = useState('');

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
          ? 'Company profile saved. Payment details could not be stored yet — please contact SolarOps AU support.'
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
          ? 'Xero account codes could not be stored yet, so nothing was saved for these fields. Please contact SolarOps AU support.'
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

  const handleExportData = async () => {
    setError(null);
    try {
      await downloadProtectedPdf('/settings/data-export', 'solarops-export.json');
      setNotice('Tenant data export downloaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const handleDeleteRequest = async () => {
    setError(null);
    try {
      const res = await apiFetch<{ message: string }>('/settings/data-requests', {
        method: 'POST',
        body: JSON.stringify({ kind: 'DELETE', notes: '' }),
      });
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete request failed.');
    }
  };

  // MFA/TOTP via the browser Supabase client from useAuth(). Availability
  // is only claimed after listFactors() actually answers for this
  // session; any error (no session, MFA not enabled on the Supabase
  // project, network) is shown as unavailable, never as "enabled".
  const loadMfaFactors = useCallback(async () => {
    if (!supabase || !session || !supabase.auth.mfa) {
      setMfaAvailable(false);
      setMfaChecked(true);
      setMfaError('MFA is unavailable in this session (no Supabase sign-in session). Sign in again and retry.');
      return;
    }
    try {
      const { data: factorData, error: factorError } = await supabase.auth.mfa.listFactors();
      if (factorError) throw factorError;
      setMfaFactors((factorData?.all ?? []) as MfaFactorSummary[]);
      setMfaAvailable(true);
      setMfaError(null);
    } catch (err) {
      setMfaAvailable(false);
      setMfaError(
        `Could not confirm MFA status from Supabase: ${err instanceof Error ? err.message : 'unknown error'}. MFA may not be enabled for this project.`
      );
    } finally {
      setMfaChecked(true);
    }
  }, [supabase, session]);

  useEffect(() => {
    if (tab === 'security') void loadMfaFactors();
  }, [tab, loadMfaFactors]);

  const handleMfaEnroll = async () => {
    if (!supabase || !session) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { data: enrollData, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'SolarOps AU',
      });
      if (enrollError) throw enrollError;
      setMfaPending({ id: enrollData.id, qrCode: enrollData.totp.qr_code, secret: enrollData.totp.secret });
      setMfaCode('');
      await loadMfaFactors();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'TOTP enrollment failed.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleMfaVerify = async () => {
    if (!supabase || !mfaPending) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: mfaPending.id,
        code: mfaCode.trim(),
      });
      if (verifyError) throw verifyError;
      setMfaPending(null);
      setMfaCode('');
      setNotice('TOTP factor verified for your Supabase account.');
      await loadMfaFactors();
    } catch (err) {
      setMfaError(err instanceof Error ? err.message : 'That code could not be verified. Check the authenticator app and try again.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleMfaUnenroll = async (factorId: string) => {
    if (!supabase) return;
    setMfaBusy(true);
    setMfaError(null);
    try {
      const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId });
      if (unenrollError) throw unenrollError;
      if (mfaPending?.id === factorId) setMfaPending(null);
      setNotice('TOTP factor removed from your Supabase account.');
      await loadMfaFactors();
    } catch (err) {
      // Supabase can refuse to remove a verified factor without a fresh
      // MFA-verified session; surface that instead of pretending it went.
      setMfaError(err instanceof Error ? err.message : 'Could not remove that factor.');
    } finally {
      setMfaBusy(false);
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
        clearStoredPlanIntent();
        setIntendedPlan(null);
        window.location.assign(res.checkoutUrl);
      } else {
        setNotice(`Paddle transaction ${res.transactionId} initialized.`);
        clearStoredPlanIntent();
        setIntendedPlan(null);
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
        <div role="status" className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* Tabs — proper tab/tabpanel wiring (same pattern as the landing
          workflow tabs, round 24): each tab names its panel and each
          panel names its tab, so assistive tech announces the
          relationship instead of a bare toggle button. Arrow keys move
          focus and activate (round 26, shared handleTabListKeyDown);
          roving tabindex keeps Tab entering the tablist once. */}
      <div
        role="tablist"
        aria-label="Settings sections"
        onKeyDown={(e) => handleTabListKeyDown(e, (i) => setTab(SETTINGS_TABS[i][0]))}
        className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 mb-6"
      >
        {SETTINGS_TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            id={`settings-tab-${k}`}
            role="tab"
            aria-selected={tab === k}
            aria-controls={`settings-panel-${k}`}
            tabIndex={tab === k ? 0 : -1}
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
        <form role="tabpanel" id="settings-panel-profile" aria-labelledby="settings-tab-profile" onSubmit={handleSaveProfile} className="rounded-lg border border-slate-200 bg-white p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-3xl">
          <div>
            <label htmlFor="settings-business-name" className="block text-xs font-semibold text-slate-700 mb-1">Business Name</label>
            <input id="settings-business-name"
              value={profileForm.name}
              onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="settings-abn" className="block text-xs font-semibold text-slate-700 mb-1">ABN</label>
            <input id="settings-abn"
              value={profileForm.abn}
              onChange={(e) => setProfileForm({ ...profileForm, abn: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <p className="mt-1 text-xs text-slate-500">
              11 digits, ABN format/checksum check only — not an ABN Lookup registration
              check. Changing ABN does not reset the free trial.
            </p>
          </div>
          <div>
            <label htmlFor="settings-phone" className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
            <input id="settings-phone"
              value={profileForm.phone}
              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="settings-email" className="block text-xs font-semibold text-slate-700 mb-1">Email</label>
            <input id="settings-email"
              type="email"
              value={profileForm.email}
              onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="settings-address" className="block text-xs font-semibold text-slate-700 mb-1">Address</label>
            <input id="settings-address"
              value={profileForm.address}
              onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="settings-netcc-approved-seller" className="block text-xs font-semibold text-slate-700 mb-1">NETCC Approved Seller #</label>
            <input id="settings-netcc-approved-seller"
              value={profileForm.netcc_number}
              onChange={(e) => setProfileForm({ ...profileForm, netcc_number: e.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="settings-stc-price-aud-per-stc" className="block text-xs font-semibold text-slate-700 mb-1">
              STC Price (AUD per STC)
            </label>
            <input id="settings-stc-price-aud-per-stc"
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
              <label htmlFor={field} className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
              <input id={field}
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
                onClick={() => void handleExportData()}
                className="rounded-md border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
              >
                Export My Data (Owner)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteRequest()}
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

      {/* Security, data export/exit, support & responsibility */}
      {tab === 'security' && (
        <div role="tabpanel" id="settings-panel-security" aria-labelledby="settings-tab-security" className="space-y-4 max-w-3xl">
          <section className="rounded-lg border border-slate-200 bg-white p-6">
            <h3 className="text-base font-bold text-[#0B1F3A]">Your data — export and exit</h3>
            <p className="mt-2 text-sm text-slate-700 leading-relaxed">{DATA_EXIT_WORDING}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" disabled={busy} onClick={() => void handleExportData()} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50">
                Export My Data (Owner)
              </button>
              <button type="button" disabled={busy} onClick={() => void handleDeleteRequest()} className="rounded-md border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">
                Request Data Deletion
              </button>
            </div>
            <p className="mt-2 text-xs text-slate-500">Only the company owner can download the full export or request deletion; other roles will be refused by the server.</p>
          </section>

          <section className="rounded-lg border border-slate-200 bg-white p-6">
            <h3 className="text-base font-bold text-[#0B1F3A]">Multi-factor authentication (TOTP)</h3>
            <p className="mt-2 text-sm font-semibold text-slate-800">
              {!mfaChecked ? 'Checking MFA status with Supabase…' : mfaStatusLabel(mfaAvailable, mfaFactors)}
            </p>
            <p className="mt-2 text-sm text-slate-700 leading-relaxed">{MFA_SIGNIN_WORDING}</p>
            {mfaError && <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{mfaError}</div>}
            {mfaAvailable && mfaFactors.length > 0 && (
              <ul className="mt-4 divide-y divide-slate-100 rounded-md border border-slate-200">
                {mfaFactors.map((factor) => (
                  <li key={factor.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                    <span>
                      <span className="font-semibold text-slate-900">{factor.friendly_name || 'Authenticator app'}</span>{' '}
                      <span className="text-xs text-slate-500">{formatStatusLabel(factor.factor_type)} · {formatStatusLabel(factor.status)}</span>
                    </span>
                    <button type="button" disabled={mfaBusy} onClick={() => void handleMfaUnenroll(factor.id)} className="text-xs font-semibold text-red-700 hover:underline disabled:opacity-50">
                      Remove factor
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {mfaPending ? (
              <div className="mt-4 space-y-3">
                <p className="text-sm text-slate-700">Scan this QR code with your authenticator app, then enter the 6-digit code it shows. Keep the secret private — anyone with it can generate your codes.</p>
                {/* qr_code is an SVG data URI returned by Supabase for this enrollment only. */}
                <img src={mfaPending.qrCode} alt="TOTP enrollment QR code" className="h-44 w-44 rounded-md border border-slate-200 bg-white p-2" />
                <p className="text-xs text-slate-600">Manual entry secret: <span className="font-mono break-all">{mfaPending.secret}</span></p>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label htmlFor="mfa-code" className="block text-xs font-semibold text-slate-700 mb-1">6-digit code</label>
                    <input id="mfa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, ''))} className="w-36 rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
                  </div>
                  <button type="button" disabled={mfaBusy || mfaCode.length !== 6} onClick={() => void handleMfaVerify()} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50">
                    {mfaBusy ? 'Verifying…' : 'Verify code'}
                  </button>
                  <button type="button" disabled={mfaBusy} onClick={() => void handleMfaUnenroll(mfaPending.id)} className="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 disabled:opacity-50">
                    Cancel enrollment
                  </button>
                </div>
              </div>
            ) : (
              mfaAvailable && (
                <button type="button" disabled={mfaBusy} onClick={() => void handleMfaEnroll()} className="mt-4 rounded-md bg-[#0B1F3A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50">
                  {mfaBusy ? 'Starting enrollment…' : 'Enroll authenticator app (TOTP)'}
                </button>
              )
            )}
          </section>

          <section className="rounded-lg border border-slate-200 bg-slate-50 p-6 text-sm text-slate-700 leading-relaxed">
            <h3 className="text-base font-bold text-[#0B1F3A]">Support and responsibility</h3>
            <p className="mt-2">{SUPPORT_WORDING}</p>
            <p className="mt-2">{INSTALLER_RESPONSIBILITY_WORDING}</p>
          </section>
        </div>
      )}

      {/* 2. Team & Invites */}
      {tab === 'team' && (
        <div role="tabpanel" id="settings-panel-team" aria-labelledby="settings-tab-team" className="space-y-6">
          <form onSubmit={handleInvite} className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label htmlFor="settings-invite-team-member-email" className="block text-xs font-semibold text-slate-700 mb-1">Invite Team Member Email</label>
              <input id="settings-invite-team-member-email"
                type="email"
                required
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                aria-label="Invite team member email"
                placeholder="Team member email address"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label htmlFor="settings-role" className="block text-xs font-semibold text-slate-700 mb-1">Role</label>
              <select id="settings-role"
                aria-label="Invite role"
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
                      <option key={role} value={role}>{formatStatusLabel(role)}</option>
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
                      onClick={() =>
                        setPendingDelete({
                          path: `/settings/members/${m.id}`,
                          title: 'Remove team member',
                          description: `Remove ${m.full_name} (${m.email}) from this workspace? This cannot be undone.`,
                          confirmLabel: 'Remove member',
                          successNotice: 'Member removed.',
                        })
                      }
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
                      {formatStatusLabel(inv.role)} · {formatStatusLabel(inv.status)}
                    </span>
                  </div>
                  {inv.status === 'PENDING' && (
                    <button
                      type="button"
                      onClick={() =>
                        setPendingDelete({
                          path: `/settings/invites/${inv.id}`,
                          title: 'Revoke invitation',
                          description: `Revoke the pending invitation for ${inv.email}? They will no longer be able to accept it.`,
                          confirmLabel: 'Revoke invitation',
                          successNotice: 'Invitation revoked.',
                        })
                      }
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
        <div role="tabpanel" id="settings-panel-accreditations" aria-labelledby="settings-tab-accreditations" className="space-y-6">
          <form onSubmit={handleAddAcc} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              required
              aria-label="Accredited person full name"
              placeholder="Full Name *"
              value={accForm.full_name}
              onChange={(e) => setAccForm({ ...accForm, full_name: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              aria-label="SAA accreditation number"
              placeholder="SAA Accreditation No. *"
              value={accForm.saa_accreditation_no}
              onChange={(e) => setAccForm({ ...accForm, saa_accreditation_no: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <select
              aria-label="Accreditation type"
              value={accForm.accreditation_type}
              onChange={(e) => setAccForm({ ...accForm, accreditation_type: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="INSTALL">Install</option>
              <option value="DESIGN">Design</option>
              <option value="BATTERY">Battery</option>
              <option value="DESIGN_INSTALL">Design + Install</option>
            </select>
            <AuDateInput aria-label="Accreditation expiry date" required value={accForm.expiry_date} onChange={(v) => setAccForm({ ...accForm, expiry_date: v })} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            <input
              required
              aria-label="Electrical licence number"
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
                        {formatStatusLabel(a.accreditation_type)} · Licence {a.licence_number} · Expires {formatDateAU(a.expiry_date)}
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
                        aria-label={`Remove accreditation for ${a.full_name}`}
                        title="Remove accreditation"
                        onClick={() =>
                          setPendingDelete({
                            path: `/settings/accreditations/${a.id}`,
                            title: 'Remove accreditation',
                            description: `Remove the accreditation record for ${a.full_name}? Jobs that reference it keep their saved details.`,
                            confirmLabel: 'Remove accreditation',
                            successNotice: 'Accreditation removed.',
                          })
                        }
                        className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"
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
        <div role="tabpanel" id="settings-panel-equipment" aria-labelledby="settings-tab-equipment" className="space-y-6">
          <form onSubmit={handleAddEquipment} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              aria-label="Equipment type"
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
              aria-label="Equipment brand"
              placeholder="Brand *"
              value={eqForm.brand}
              onChange={(e) => setEqForm({ ...eqForm, brand: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              aria-label="Equipment model"
              placeholder="Model *"
              value={eqForm.model}
              onChange={(e) => setEqForm({ ...eqForm, model: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="number"
              step="0.01"
              aria-label="Capacity in kW or kWh"
              placeholder="kW or kWh"
              value={eqForm.capacity_value}
              onChange={(e) => setEqForm({ ...eqForm, capacity_value: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              aria-label="CEC listing reference"
              placeholder="CEC Listing Ref"
              value={eqForm.cec_listing_ref}
              onChange={(e) => setEqForm({ ...eqForm, cec_listing_ref: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              step="0.01"
              aria-label="Unit cost in AUD"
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
                    <span className="font-semibold">{formatStatusLabel(eq.type)}</span> · {eq.brand} {eq.model} ({eq.capacity_value})
                    <span className="text-xs text-slate-500 ml-2">
                      {eq.cec_approved ? 'CEC Approved' : 'Unverified'} · {formatAud(eq.unit_cost_aud)}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove equipment ${eq.brand} ${eq.model}`}
                    title="Remove equipment"
                    onClick={() =>
                      setPendingDelete({
                        path: `/settings/equipment-library/${eq.id}`,
                        title: 'Remove equipment model',
                        description: `Remove ${eq.brand} ${eq.model} from the equipment library? Existing jobs keep their saved details.`,
                        confirmLabel: 'Remove model',
                        successNotice: 'Equipment model removed.',
                      })
                    }
                    className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"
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
        <div role="tabpanel" id="settings-panel-pricebook" aria-labelledby="settings-tab-pricebook" className="space-y-6">
          <form onSubmit={handleAddPriceBook} className="rounded-lg border border-slate-200 bg-white p-5 grid grid-cols-1 sm:grid-cols-5 gap-3">
            <select
              aria-label="Price book category"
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
              aria-label="Price book line item name"
              placeholder="Line Item Name *"
              value={priceForm.name}
              onChange={(e) => setPriceForm({ ...priceForm, name: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm sm:col-span-2"
            />
            <input
              type="number"
              step="0.01"
              aria-label="Price in AUD"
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
                      {formatStatusLabel(item.category)} · per {item.unit}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-semibold">{formatAud(item.unit_price_aud)}</span>
                    <button
                      type="button"
                      aria-label={`Remove price book item ${item.name}`}
                      title="Remove price book item"
                      onClick={() =>
                        setPendingDelete({
                          path: `/settings/price-book/${item.id}`,
                          title: 'Remove price book item',
                          description: `Remove "${item.name}" from the price book? Existing quotes keep their saved prices.`,
                          confirmLabel: 'Remove item',
                          successNotice: 'Price book item removed.',
                        })
                      }
                      className="flex min-h-11 min-w-11 items-center justify-center rounded-md text-slate-500 hover:bg-red-50 hover:text-red-700"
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
        <div role="tabpanel" id="settings-panel-integrations" aria-labelledby="settings-tab-integrations" className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-5 text-sm text-slate-700 leading-relaxed">
            <p className="font-bold text-[#0B1F3A]">Built and operated from India, for Australian installers</p>
            <p className="mt-1">
              SolarOps AU is built and operated from India for Australian solar and battery
              installation businesses, and subscription pricing is in AUD. {SUPPORT_WORDING}{' '}
              {INSTALLER_RESPONSIBILITY_WORDING}
            </p>
            <p className="mt-2 text-xs text-slate-600">
              Operated by{' '}
              {data.integrations.operator?.legalName ||
                'SolarOps AU'}
              {data.integrations.operator?.abn
                ? ` (ABN ${data.integrations.operator.abn})`
                : ', based in India'}
              .
            </p>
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
                        : 'add your company codes below before syncing'}
                  </p>
                  {(data.integrations.xero.readiness.missing.length > 0 ||
                    data.integrations.xero.readiness.invalid.length > 0) && (
                    <p className="text-amber-800">
                      Some Xero connection setup still needs attention before sync can run.
                    </p>
                  )}
                  {data.integrations.xero.connected && !data.integrations.xero.readiness.syncReady && (
                    <p className="text-amber-800">
                      Xero is connected, but invoice/payment sync is not ready until the setup above is completed. Nothing is sent to Xero until then.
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
                <label htmlFor="settings-xero-sales-account-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  Xero Sales Account Code
                </label>
                <input id="settings-xero-sales-account-code"
                  value={xeroCodesForm.xero_sales_account_code}
                  onChange={(e) =>
                    setXeroCodesForm({ ...xeroCodesForm, xero_sales_account_code: e.target.value })
                  }
                  placeholder="e.g. 200 (example only)"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label htmlFor="settings-xero-bank-account-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  Xero Bank Account Code
                </label>
                <input id="settings-xero-bank-account-code"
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
                    data.integrations.email.configured ? 'text-emerald-700' : 'text-slate-500'
                  }`}
                >
                  {data.integrations.email.configured ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Powers Email OTP sign-in, password reset codes, quotes, handover packs, tax invoices, and team invitations.
              </p>
              {data.integrations.email.email && (
                <div className="mt-3 space-y-2 text-xs text-slate-600">
                  <p>
                    <span className="font-semibold">Sender:</span>{' '}
                    <code className="break-all">{data.integrations.email.email.sender}</code>
                  </p>
                  <p>
                    Customer email:{' '}
                    {data.integrations.email.email.customerEmailReady
                      ? 'ready for customer email via ' + (data.integrations.email.provider || 'email')
                      : 'not ready'}
                  </p>
                  {data.integrations.email.email.warning && (
                    <p className="rounded border border-amber-200 bg-amber-50 p-2.5 text-amber-800">
                      {data.integrations.email.email.warning}
                    </p>
                  )}
                </div>
              )}
            </div>
            {data.integrations.email.configured ? (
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
        <div role="tabpanel" id="settings-panel-billing" aria-labelledby="settings-tab-billing" className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs text-slate-500">Current Subscription Plan</p>
              <p className="text-lg font-bold text-[#0B1F3A] mt-0.5">
                {formatStatusLabel(data.company.subscription_plan || '')} · <span className="text-sm">{formatStatusLabel(data.company.subscription_status || '')}</span>
              </p>
              {data.billing && (
                <p className="mt-1 text-xs text-slate-600">
                  {data.billing.reason}
                  {data.billing.accessUntil
                    ? ` Access until ${formatDateAU(data.billing.accessUntil)}.`
                    : ''}
                  {!data.integrations.paddle.configured
                    ? ' Online checkout is not available yet, so a plan cannot be purchased here right now.'
                    : ''}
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

          {intendedPlan && (
            <div
              role="status"
              className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900"
            >
              You selected the <strong>{planIntentSummary(intendedPlan)}</strong> plan when you
              signed up — it is highlighted below. Your 14-day free trial runs first; subscribe
              here when you are ready, to this plan or any other.
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {data.billingUsage.plans.map((plan) => (
              <div
                key={plan.id}
                className={`rounded-lg border p-5 flex flex-col justify-between ${
                  intendedPlan === plan.id
                    ? 'border-[#0B1F3A] ring-1 ring-[#0B1F3A] bg-white'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs text-slate-500">{plan.audience}</p>
                    {intendedPlan === plan.id && (
                      <span className="shrink-0 rounded-full bg-[#0B1F3A] px-2 py-0.5 text-[11px] font-semibold text-white">
                        Your selected plan
                      </span>
                    )}
                  </div>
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

          {/* Installer referral: Settings is already 8 tabs, so the full
              card lives on the Growth page — this is only a pointer. */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-[#0B1F3A]">Refer a fellow installer</h3>
            <p className="mt-1 text-sm text-slate-700">{INSTALLER_REFERRAL_REWARD_TEXT}</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              {INSTALLER_REFERRAL_MANUAL_CREDIT_NOTE}
            </p>
            <Link
              to="/growth"
              className="mt-3 inline-flex text-sm font-semibold text-[#0B1F3A] underline underline-offset-4"
            >
              Get your referral link on the Growth page
            </Link>
          </div>
        </div>
      )}

      <ConfirmModal
        open={pendingDelete !== null}
        title={pendingDelete?.title || 'Confirm'}
        description={pendingDelete?.description || ''}
        confirmLabel={pendingDelete?.confirmLabel || 'Confirm'}
        busy={deleteBusy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmPendingDelete}
      />
    </div>
  );
};

import React, { useEffect, useState } from 'react';
import { Building2, Check, Copy, Database, ExternalLink, LogOut, UserPlus } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useAuth } from '../lib/authContext.tsx';
import { createCompanySchema } from '../shared/validators.ts';
import {
  parsePlanIntent,
  planIntentSummary,
  readStoredPlanIntent,
} from '../shared/planIntent.ts';
import { LogoMark } from '../components/Logo.tsx';
import { SkipLink } from '../components/SkipLink.tsx';
import { formatStatusLabel } from '../components/UI.tsx';

const AU_STATES = ['NSW', 'QLD', 'VIC', 'SA', 'WA', 'TAS', 'ACT', 'NT'] as const;

function getSupabaseSqlEditorUrl(supabaseUrl?: string): string | null {
  if (!supabaseUrl) return null;
  const match = supabaseUrl.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
  if (!match?.[1]) return null;
  return `https://supabase.com/dashboard/project/${match[1]}/sql/new`;
}

export const OnboardingPage: React.FC = () => {
  const { config, session, pendingInvites, schemaNotInitialized, refreshProfile, signOut } = useAuth();
  const [form, setForm] = useState({
    full_name: '',
    name: '',
    abn: '',
    phone: '',
    email: session?.user?.email || '',
    address: '',
    suburb: '',
    state: 'NSW' as (typeof AU_STATES)[number],
    postcode: '',
    saa_cec_details: '',
    netcc_number: '',
    netcc_status: 'NOT_REGISTERED' as 'NOT_REGISTERED' | 'PENDING' | 'APPROVED',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sqlData, setSqlData] = useState<{ schemaSql: string; seedSql: string; combinedSql: string } | null>(null);
  const [sqlLoading, setSqlLoading] = useState(false);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Plan selected on the pricing page (?plan= at signup). The account
  // record (user metadata) wins over the browser copy, so the choice
  // survives a device change; localStorage is the fallback. Display
  // only — onboarding never activates or pays for a plan; the workspace
  // starts on the 14-day free trial and the plan is subscribed in
  // Settings > Billing once the workspace exists.
  const planIntent =
    parsePlanIntent(
      (session?.user?.user_metadata as Record<string, unknown> | undefined)?.intended_plan
    ) ?? readStoredPlanIntent();

  useEffect(() => {
    if (!schemaNotInitialized || sqlData) return;
    // /setup/sql requires auth — apiFetch attaches the session token;
    // a bare fetch 401s and the Copy Setup SQL button never appears.
    // A failed fetch used to fail silently (no button, no explanation);
    // surface it so the user is not stuck on this screen with no way
    // to get the SQL.
    setSqlLoading(true);
    setSqlError(null);
    apiFetch<{ schemaSql: string; seedSql: string; combinedSql: string }>('/setup/sql')
      .then((data) => setSqlData(data))
      .catch(() => setSqlError('Could not load the setup SQL. Check your connection, then click “Check Database” to try again.'))
      .finally(() => setSqlLoading(false));
  }, [schemaNotInitialized, sqlData]);

  const sqlEditorUrl = getSupabaseSqlEditorUrl(config?.supabaseUrl);

  const copySql = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const parsed = createCompanySchema.safeParse(form);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Please check all required company fields.');
      return;
    }

    setBusy(true);
    try {
      await apiFetch('/companies', {
        method: 'POST',
        body: JSON.stringify(parsed.data),
      });
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create company.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (token: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/invites/${token}/accept`, {
        method: 'POST',
        body: JSON.stringify({ full_name: form.full_name || session?.user?.email?.split('@')[0] || 'Team Member' }),
      });
      await refreshProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invite.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <SkipLink />
      <main id="main-content" tabIndex={-1} className="max-w-3xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-2.5">
            <LogoMark className="h-9 w-9" />
            <div>
              <span className="text-lg font-bold text-[#0B1F3A]">SolarOps AU</span>
              <p className="text-xs text-slate-500">Signed in as {session?.user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign Out
          </button>
        </div>

        {schemaNotInitialized ? (
          <div className="rounded-lg border border-amber-300 bg-white p-8">
            <div className="flex items-center gap-3">
              <Database className="h-6 w-6 text-amber-600" />
              <h1 className="text-xl font-bold text-[#0B1F3A]">Complete Workspace Database Setup</h1>
            </div>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Run the initial database setup script once in your database console, then click{' '}
              <strong>Check Database</strong> to continue.
            </p>
            {sqlLoading && (
              <p role="status" className="mt-3 text-sm text-slate-600">Loading the setup SQL…</p>
            )}
            {sqlError && !sqlData && (
              <div role="alert" className="mt-3 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                {sqlError}
              </div>
            )}
            <div className="mt-5 flex flex-wrap items-center gap-3">
              {sqlData && (
                <button
                  type="button"
                  onClick={() => copySql('combined', sqlData.combinedSql)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132C4E]"
                >
                  {copied === 'combined' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  {copied === 'combined' ? 'Copied Setup SQL!' : '1. Copy Complete Setup SQL'}
                </button>
              )}
              {sqlEditorUrl && (
                <a
                  href={sqlEditorUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  2. Open Database SQL Editor
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              <button
                type="button"
                onClick={refreshProfile}
                className="rounded-md bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
              >
                3. Check Database
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {pendingInvites.length > 0 && (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-6">
                <div className="flex items-center gap-2 text-amber-950 font-semibold text-sm">
                  <UserPlus className="h-4 w-4 text-amber-700" />
                  Pending Team Invitations
                </div>
                <div className="mt-3 space-y-2.5">
                  {pendingInvites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-amber-200 bg-white p-4"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {inv.company?.name || 'Solar Installation Company'}
                        </p>
                        <p className="text-xs text-slate-600">
                          Invited as {formatStatusLabel(inv.role)} · {inv.company?.state}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleAcceptInvite(inv.token)}
                        className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
                      >
                        Accept Invitation
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-white p-6 sm:p-8">
              <div className="flex items-center gap-2.5 border-b border-slate-200 pb-4">
                <Building2 className="h-5 w-5 text-amber-600" />
                <div>
                  <h1 className="text-xl font-bold text-[#0B1F3A]">Register Your Solar Installation Company</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Required before accessing jobs, quotes, DNSP packs, or STC compliance. No payment card required to start.
                  </p>
                </div>
              </div>

              {error && (
                <div className="mt-4 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                  {error}
                </div>
              )}

              {planIntent && (
                <div
                  role="status"
                  className="mt-4 rounded-md border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900"
                >
                  You selected the <strong>{planIntentSummary(planIntent)}</strong> plan. Your
                  workspace still starts on the 14-day free trial — once it is created, choose this
                  plan (or any plan) in Settings → Billing.
                </div>
              )}

              <form onSubmit={handleCreateCompany} className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="onb-full-name" className="block text-xs font-semibold text-slate-700 mb-1">Your Full Name (Owner) *</label>
                  <input
 id="onb-full-name"                    required
                    value={form.full_name}
                    onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-company-name" className="block text-xs font-semibold text-slate-700 mb-1">Registered Business Name *</label>
                  <input
 id="onb-company-name"                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-abn" className="block text-xs font-semibold text-slate-700 mb-1">Australian ABN (11 digits) *</label>
                  <input
 id="onb-abn"                    required
                    value={form.abn}
                    onChange={(e) => setForm({ ...form, abn: e.target.value })}
                    placeholder="11-digit ABN"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0B1F3A] focus:outline-none"
                  />
                  <p className="mt-1 text-xs text-slate-500">
                    We check ABN format/checksum only — not ABN Lookup registration. One
                    14-day free trial per ABN and owner account/email.
                  </p>
                </div>

                <div>
                  <label htmlFor="onb-phone" className="block text-xs font-semibold text-slate-700 mb-1">Business Phone *</label>
                  <input
 id="onb-phone"                    required
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-email" className="block text-xs font-semibold text-slate-700 mb-1">Business Email *</label>
                  <input
 id="onb-email"                    required
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="onb-address" className="block text-xs font-semibold text-slate-700 mb-1">Street Address *</label>
                  <input
 id="onb-address"                    required
                    value={form.address}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-suburb" className="block text-xs font-semibold text-slate-700 mb-1">Suburb *</label>
                  <input
 id="onb-suburb"                    required
                    value={form.suburb}
                    onChange={(e) => setForm({ ...form, suburb: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="onb-state" className="block text-xs font-semibold text-slate-700 mb-1">State *</label>
                    <select
 id="onb-state"                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value as (typeof AU_STATES)[number] })}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0B1F3A] focus:outline-none"
                    >
                      {AU_STATES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="onb-postcode" className="block text-xs font-semibold text-slate-700 mb-1">Postcode *</label>
                    <input
 id="onb-postcode"                      required
                      maxLength={4}
                      value={form.postcode}
                      onChange={(e) => setForm({ ...form, postcode: e.target.value })}
                      className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono focus:border-[#0B1F3A] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="onb-accreditation" className="block text-xs font-semibold text-slate-700 mb-1">
                    SAA / CEC Accreditation &amp; Electrical Contractor Licence Details
                  </label>
                  <input
 id="onb-accreditation"                    value={form.saa_cec_details}
                    onChange={(e) => setForm({ ...form, saa_cec_details: e.target.value })}
                    placeholder="Optional — can also add individual installers/designers in Settings"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-netcc-number" className="block text-xs font-semibold text-slate-700 mb-1">NETCC Approved Seller Number</label>
                  <input
 id="onb-netcc-number"                    value={form.netcc_number}
                    onChange={(e) => setForm({ ...form, netcc_number: e.target.value })}
                    placeholder="Optional"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-[#0B1F3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="onb-netcc-status" className="block text-xs font-semibold text-slate-700 mb-1">NETCC Status</label>
                  <select
 id="onb-netcc-status"                    value={form.netcc_status}
                    onChange={(e) =>
                      setForm({ ...form, netcc_status: e.target.value as 'NOT_REGISTERED' | 'PENDING' | 'APPROVED' })
                    }
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white focus:border-[#0B1F3A] focus:outline-none"
                  >
                    <option value="NOT_REGISTERED">Not Registered</option>
                    <option value="PENDING">Application Pending</option>
                    <option value="APPROVED">Approved Seller</option>
                  </select>
                </div>

                <div className="sm:col-span-2 pt-3 border-t border-slate-200 flex justify-end">
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-md bg-[#0B1F3A] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
                  >
                    {busy ? 'Creating Company...' : 'Create Company & Enter Workspace'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

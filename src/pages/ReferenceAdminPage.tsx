import { formatDateAU } from '../lib/formatDate.ts';
import { AuDateInput } from '../components/AuDateInput.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { Database, Save } from 'lucide-react';
import { apiFetch, getListCache, setListCache } from '../lib/api.ts';
import { formatYears } from '../shared/format.ts';
import type {
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceDnsp,
  ReferenceStateScheme,
  ReferenceZoneRating,
} from '../shared/types.ts';
import { ErrorState, PageHeader, TableSkeleton } from '../components/UI.tsx';

interface ReferencePayload {
  canEditReference?: boolean;
  zoneRatings: ReferenceZoneRating[];
  deeming: ReferenceDeeming[];
  batteryFactors: ReferenceBatteryFactor[];
  dnsps: ReferenceDnsp[];
  stateSchemes: ReferenceStateScheme[];
}

export const ReferenceAdminPage: React.FC = () => {
  // Seed from the list cache (shared with JobsPage's 'reference:list')
  // so revisits render instantly instead of a skeleton (round 4, bug 1).
  const [data, setData] = useState<ReferencePayload | null>(() => getListCache<ReferencePayload>('reference:list'));
  const [tab, setTab] = useState<'zones' | 'deeming' | 'battery' | 'dnsps' | 'schemes'>('zones');
  const [loading, setLoading] = useState(() => getListCache<ReferencePayload>('reference:list') === null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Shared DNSP limit drafts for the phone cards and desktop table, so
  // resizing/rotating does not lose an unsaved edit (round 6).
  const [dnspDrafts, setDnspDrafts] = useState<Record<string, { single: number; three: number }>>({});

  // Quick-add / update forms
  // New zone rules take effect from the day they are entered, so the
  // prefill is today — the same default the battery-factor form uses.
  // It must NOT be 2026-01-01: the CER zone ratings in force are
  // effective 2020-01-01 (unchanged since, see migration 006), and a
  // 2026-01-01 prefill implied the ratings started in 2026.
  const [zoneForm, setZoneForm] = useState({
    postcode_prefix_or_state: '',
    zone: 3,
    rating: 1.382,
    effective_from: new Date().toISOString().slice(0, 10),
  });
  const [deemingForm, setDeemingForm] = useState({
    install_year: 2031,
    deeming_years: 1,
    effective_from: '2031-01-01',
  });
  const [batForm, setBatForm] = useState({
    effective_from: new Date().toISOString().slice(0, 10),
    stc_per_kwh: 6.8,
    notes: '',
  });

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<ReferencePayload>('/reference');
      setData(res);
      setListCache('reference:list', res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load reference compliance tables.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleAddZone = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/reference/zones', {
        method: 'POST',
        body: JSON.stringify({ ...zoneForm, zone: Number(zoneForm.zone), rating: Number(zoneForm.rating) }),
      });
      setZoneForm({ postcode_prefix_or_state: '', zone: 3, rating: 1.382, effective_from: new Date().toISOString().slice(0, 10) });
      await load();
      setNotice('Zone rating row added and audited.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Global reference data is read-only for tenant accounts.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddDeeming = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/reference/deeming', {
        method: 'POST',
        body: JSON.stringify({
          ...deemingForm,
          install_year: Number(deemingForm.install_year),
          deeming_years: Number(deemingForm.deeming_years),
        }),
      });
      await load();
      setNotice('Deeming year added and audited.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Global reference data is read-only for tenant accounts.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddBatteryFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/reference/battery', {
        method: 'POST',
        body: JSON.stringify({
          effective_from: batForm.effective_from,
          stc_per_kwh: Number(batForm.stc_per_kwh),
          max_kwh_tier_rules_json: [
            { upToKwh: 14, multiplier: 1.0 },
            { upToKwh: 28, multiplier: 0.6 },
            { upToKwh: 50, multiplier: 0.15 },
          ],
          notes: batForm.notes,
        }),
      });
      await load();
      setNotice('Battery STC reference factor updated and audited.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Global reference data is read-only for tenant accounts.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateDnsp = async (dnsp: ReferenceDnsp, singleKw: number, threeKw: number) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/reference/dnsps/${dnsp.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          dnsps_name: dnsp.dnsps_name,
          state: dnsp.state,
          standard_export_limit_single_kw: singleKw,
          standard_export_limit_three_kw: threeKw,
          portal_url: dnsp.portal_url,
          required_docs_json: dnsp.required_docs_json,
          typical_days_min: dnsp.typical_days_min,
          typical_days_max: dnsp.typical_days_max,
        }),
      });
      await load();
      setNotice(`${dnsp.dnsps_name} limits updated and audited.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update DNSP.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleScheme = async (scheme: ReferenceStateScheme) => {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/reference/schemes/${scheme.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          scheme_name: scheme.scheme_name,
          state: scheme.state,
          description: scheme.description,
          eligibility_rules_json: scheme.eligibility_rules_json,
          effective_from: scheme.effective_from,
          effective_to: scheme.effective_to,
          is_active: !scheme.is_active,
        }),
      });
      await load();
      setNotice(`${scheme.scheme_name} active status updated.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update scheme.');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <TableSkeleton rows={6} cols={5} />;
  if (!data) return <ErrorState message={error || 'Unable to load reference tables.'} onRetry={load} />;

  return (
    <div>
      <PageHeader
        title="Compliance Reference Data"
        subtitle={data.canEditReference ? "Platform-admin editing for CER zone ratings, deeming schedules, battery factors, DNSP export limits, and state schemes." : "View CER zone ratings, deeming schedules, battery factors, DNSP export limits, and state schemes. Global reference data is read-only for tenant accounts."}
      />

      {error && <ErrorState message={error} onRetry={load} />}
      {notice && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      <div className="flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 mb-6 w-fit">
        {(
          [
            ['zones', `Zone Ratings (${data.zoneRatings.length})`],
            ['deeming', `Deeming (${data.deeming.length})`],
            ['battery', `Battery Factors (${data.batteryFactors.length})`],
            ['dnsps', `DNSPs (${data.dnsps.length})`],
            ['schemes', `State Schemes (${data.stateSchemes.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`rounded-md px-3.5 py-2 text-xs font-semibold ${
              tab === k ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'zones' && (
        <div className="space-y-4">
          {data.canEditReference && (<form onSubmit={handleAddZone} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-5 gap-3">
            <input aria-label="Postcode prefix or state"
              required
              placeholder="Postcode prefix or State"
              value={zoneForm.postcode_prefix_or_state}
              onChange={(e) => setZoneForm({ ...zoneForm, postcode_prefix_or_state: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input aria-label="Zone (1 to 4)"
              type="number"
              min={1}
              max={4}
              value={zoneForm.zone}
              onChange={(e) => setZoneForm({ ...zoneForm, zone: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input aria-label="Zone rating"
              type="number"
              step="0.001"
              value={zoneForm.rating}
              onChange={(e) => setZoneForm({ ...zoneForm, rating: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <AuDateInput aria-label="Effective from" value={zoneForm.effective_from} onChange={(v) => setZoneForm({ ...zoneForm, effective_from: v })} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Zone Rule
            </button>
          </form> )}

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Prefix / State</th>
                  <th className="py-3 px-4">Zone</th>
                  <th className="py-3 px-4">Rating</th>
                  <th className="py-3 px-4">Effective From</th>
                  <th className="py-3 px-4">Last Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.zoneRatings.map((z) => (
                  <tr key={z.id}>
                    <td className="py-2.5 px-4 font-mono font-semibold">{z.postcode_prefix_or_state}</td>
                    <td className="py-2.5 px-4 font-mono">Zone {z.zone}</td>
                    <td className="py-2.5 px-4 font-mono font-bold text-[#0B1F3A]">{z.rating}</td>
                    <td className="py-2.5 px-4 font-mono text-xs">{formatDateAU(z.effective_from)}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">
                      Last updated by {z.updated_by_name} on {formatDateAU(z.updated_at)}
                    </td>
                  </tr>
                ))}
                {data.zoneRatings.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-sm text-slate-500">
                      No zone ratings yet — platform administrator seeding is required.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'deeming' && (
        <div className="space-y-4">
          {data.canEditReference && (<form onSubmit={handleAddDeeming} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input aria-label="Install year"
              type="number"
              value={deemingForm.install_year}
              onChange={(e) => setDeemingForm({ ...deemingForm, install_year: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input aria-label="Deeming years"
              type="number"
              value={deemingForm.deeming_years}
              onChange={(e) => setDeemingForm({ ...deemingForm, deeming_years: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <AuDateInput aria-label="Effective from" value={deemingForm.effective_from} onChange={(v) => setDeemingForm({ ...deemingForm, effective_from: v })} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Deeming Year
            </button>
          </form> )}

          <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Install Year</th>
                  <th className="py-3 px-4">Deeming Years</th>
                  <th className="py-3 px-4">Effective Range</th>
                  <th className="py-3 px-4">Last Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.deeming.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-4 font-mono font-bold text-[#0B1F3A]">{d.install_year}</td>
                    <td className="py-2.5 px-4 font-mono">{formatYears(d.deeming_years)}</td>
                    <td className="py-2.5 px-4 font-mono text-xs">
                      {formatDateAU(d.effective_from)} → {d.effective_to ? formatDateAU(d.effective_to) : 'Open'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">
                      Last updated by {d.updated_by_name} on {formatDateAU(d.updated_at)}
                    </td>
                  </tr>
                ))}
                {data.deeming.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 px-4 text-sm text-slate-500">
                      No deeming years yet — platform administrator seeding is required.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'battery' && (
        <div className="space-y-4">
          {data.canEditReference && (<form onSubmit={handleAddBatteryFactor} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <AuDateInput aria-label="Effective from" required value={batForm.effective_from} onChange={(v) => setBatForm({ ...batForm, effective_from: v })} className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            <input aria-label="STCs per kWh"
              type="number"
              step="0.1"
              required
              value={batForm.stc_per_kwh}
              onChange={(e) => setBatForm({ ...batForm, stc_per_kwh: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input aria-label="CER update note"
              placeholder="CER update note"
              value={batForm.notes}
              onChange={(e) => setBatForm({ ...batForm, notes: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Effective Factor
            </button>
          </form> )}

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {data.batteryFactors.map((b) => (
              <div key={b.id} className="p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#0B1F3A]">
                    {b.stc_per_kwh} STCs / kWh · Effective {formatDateAU(b.effective_from)}
                  </span>
                  <span className="text-xs text-slate-500">
                    Last updated by {b.updated_by_name} on {formatDateAU(b.updated_at)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{b.notes}</p>
              </div>
            ))}
            {data.batteryFactors.length === 0 && (
              <p className="p-6 text-sm text-slate-500">
                No battery factors yet — platform administrator seeding is required.
              </p>
            )}
          </div>
        </div>
      )}

      {tab === 'dnsps' && (
        <>
          {/* Phone layout (round 6): stacked cards instead of a table whose
              Quick Save column fell off the right edge. Both phase limits
              and Save stay inside the viewport at 375px and 540px. */}
          <div className="space-y-3 md:hidden">
            {data.dnsps.map((dnsp) => (
              <DnspEditableCard
                key={dnsp.id}
                dnsp={dnsp}
                busy={busy}
                draft={dnspDrafts[dnsp.id]}
                onDraftChange={(draft) => setDnspDrafts((prev) => ({ ...prev, [dnsp.id]: draft }))}
                onSave={handleUpdateDnsp}
                readOnly={!data.canEditReference}
              />
            ))}
            {data.dnsps.length === 0 && (
              <p className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-500">
                No DNSPs yet — platform administrator seeding is required.
              </p>
            )}
          </div>

          <div className="hidden rounded-lg border border-slate-200 bg-white overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">DNSP</th>
                  <th className="py-3 px-4">State</th>
                  <th className="py-3 px-4">1-Phase Limit (kW)</th>
                  <th className="py-3 px-4 hidden md:table-cell">3-Phase Limit (kW)</th>
                  <th className="py-3 px-4 hidden lg:table-cell">Last Updated</th>
                  <th className="py-3 px-4 text-right">Quick Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.dnsps.map((dnsp) => (
                  <DnspEditableRow
                    key={dnsp.id}
                    dnsp={dnsp}
                    busy={busy}
                    draft={dnspDrafts[dnsp.id]}
                    onDraftChange={(draft) => setDnspDrafts((prev) => ({ ...prev, [dnsp.id]: draft }))}
                    onSave={handleUpdateDnsp}
                    readOnly={!data.canEditReference}
                  />
                ))}
                {data.dnsps.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-sm text-slate-500">
                      No DNSPs yet — platform administrator seeding is required.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
      {tab === 'schemes' && (
        <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
          {data.stateSchemes.map((s) => (
            <div key={s.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-amber-600" />
                  <span className="font-bold text-[#0B1F3A]">{s.scheme_name}</span>
                  <span className="text-xs font-mono text-slate-500">({s.state})</span>
                  <span className={`text-xs font-bold ${s.is_active ? 'text-emerald-700' : 'text-slate-400'}`}>
                    {s.is_active ? 'ACTIVE' : 'INACTIVE'}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{s.description}</p>
                <p className="text-[11px] text-slate-400 mt-1">
                  Last updated by {s.updated_by_name} on {formatDateAU(s.updated_at)}
                </p>
              </div>
              {data.canEditReference && (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleScheme(s)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 shrink-0"
              >
                {s.is_active ? 'Mark Inactive' : 'Mark Active'}
              </button>
              )}
            </div>
          ))}
          {data.stateSchemes.length === 0 && (
            <p className="p-6 text-sm text-slate-500">
              No state schemes yet — platform administrator seeding is required.
            </p>
          )}
        </div>
      )}
    </div>
  );
};

interface DnspDraft {
  single: number;
  three: number;
}

interface DnspEditorProps {
  dnsp: ReferenceDnsp;
  busy: boolean;
  draft?: DnspDraft;
  onDraftChange: (draft: DnspDraft) => void;
  onSave: (dnsp: ReferenceDnsp, singleKw: number, threeKw: number) => Promise<void>;
  readOnly?: boolean;
}

function dnspDraftValues(dnsp: ReferenceDnsp, draft?: DnspDraft): DnspDraft {
  return (
    draft ?? {
      single: Number(dnsp.standard_export_limit_single_kw),
      three: Number(dnsp.standard_export_limit_three_kw),
    }
  );
}

const DnspEditableCard: React.FC<DnspEditorProps> = ({ dnsp, busy, draft, onDraftChange, onSave, readOnly }) => {
  const { single: s1, three: s3 } = dnspDraftValues(dnsp, draft);
  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <h2 className="min-w-0 font-semibold text-slate-900 break-words">{dnsp.dnsps_name}</h2>
        <span className="shrink-0 rounded bg-slate-100 px-2 py-1 font-mono text-xs text-slate-700">{dnsp.state}</span>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="min-w-0 text-xs font-semibold text-slate-600">
          1-Phase Limit (kW)
          <input
            type="number"
            step="0.5"
            value={s1}
            disabled={readOnly}
            onChange={(e) => onDraftChange({ single: Number(e.target.value), three: s3 })}
            className="mt-1 w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm font-mono"
          />
        </label>
        <label className="min-w-0 text-xs font-semibold text-slate-600">
          3-Phase Limit (kW)
          <input
            type="number"
            step="0.5"
            value={s3}
            disabled={readOnly}
            onChange={(e) => onDraftChange({ single: s1, three: Number(e.target.value) })}
            className="mt-1 w-full min-w-0 rounded border border-slate-300 px-2 py-1.5 text-sm font-mono"
          />
        </label>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-slate-500 break-words">
          {dnsp.updated_by_name} · {formatDateAU(dnsp.updated_at)}
        </p>
        <button
          type="button"
          disabled={busy || readOnly}
          onClick={() => onSave(dnsp, s1, s3)}
          className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50"
        >
          <Save className="h-3 w-3" />
          Save
        </button>
      </div>
    </article>
  );
};

const DnspEditableRow: React.FC<DnspEditorProps> = ({ dnsp, busy, draft, onDraftChange, onSave, readOnly }) => {
  const { single: s1, three: s3 } = dnspDraftValues(dnsp, draft);
  return (
    <tr>
      <td className="py-2.5 px-4 font-semibold text-slate-900">{dnsp.dnsps_name}</td>
      <td className="py-2.5 px-4 font-mono text-xs">{dnsp.state}</td>
      <td className="py-2.5 px-4">
        <input aria-label={`1-phase export limit (kW) for ${dnsp.dnsps_name}`} 
          type="number"
          step="0.5"
          value={s1}
          disabled={readOnly}
            onChange={(e) => onDraftChange({ single: Number(e.target.value), three: s3 })}
          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-4 hidden md:table-cell">
        <input aria-label={`3-phase export limit (kW) for ${dnsp.dnsps_name}`} 
          type="number"
          step="0.5"
          value={s3}
          disabled={readOnly}
            onChange={(e) => onDraftChange({ single: s1, three: Number(e.target.value) })}
          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-4 text-xs text-slate-500 hidden lg:table-cell">
        {dnsp.updated_by_name} · {formatDateAU(dnsp.updated_at)}
      </td>
      <td className="py-2.5 px-4 text-right">
        <button
          type="button"
          disabled={busy || readOnly}
          onClick={() => onSave(dnsp, s1, s3)}
          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-[#0B1F3A] hover:bg-slate-50"
        >
          <Save className="h-3 w-3" />
          Save
        </button>
      </td>
    </tr>
  );
};

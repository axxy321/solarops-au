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

  // Quick-add / update forms
  const [zoneForm, setZoneForm] = useState({
    postcode_prefix_or_state: '',
    zone: 3,
    rating: 1.382,
    effective_from: '2026-01-01',
  });
  const [deemingForm, setDeemingForm] = useState({
    install_year: 2031,
    deeming_years: 1,
    effective_from: '2031-01-01',
  });
  const [batForm, setBatForm] = useState({
    effective_from: new Date().toISOString().slice(0, 10),
    stc_per_kwh: 8.4,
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
      setZoneForm({ postcode_prefix_or_state: '', zone: 3, rating: 1.382, effective_from: '2026-01-01' });
      await load();
      setNotice('Zone rating row added and audited.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Only Owner/Admin can edit reference data.');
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
      setError(err instanceof Error ? err.message : 'Only Owner/Admin can edit reference data.');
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
      setError(err instanceof Error ? err.message : 'Only Owner/Admin can edit reference data.');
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
        subtitle="Manage CER zone ratings, deeming schedules, battery factors, DNSP export limits, and state schemes."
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
          <form onSubmit={handleAddZone} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-5 gap-3">
            <input
              required
              placeholder="Postcode prefix or State"
              value={zoneForm.postcode_prefix_or_state}
              onChange={(e) => setZoneForm({ ...zoneForm, postcode_prefix_or_state: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              min={1}
              max={4}
              value={zoneForm.zone}
              onChange={(e) => setZoneForm({ ...zoneForm, zone: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              step="0.001"
              value={zoneForm.rating}
              onChange={(e) => setZoneForm({ ...zoneForm, rating: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="date"
              value={zoneForm.effective_from}
              onChange={(e) => setZoneForm({ ...zoneForm, effective_from: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Zone Rule
            </button>
          </form>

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
                    <td className="py-2.5 px-4 font-mono text-xs">{z.effective_from}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">
                      Last updated by {z.updated_by_name} on {z.updated_at.slice(0, 10)}
                    </td>
                  </tr>
                ))}
                {data.zoneRatings.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 px-4 text-sm text-slate-500">
                      No zone ratings yet — run the reference seed (Setup → Seed Reference Data) or add a
                      rule above.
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
          <form onSubmit={handleAddDeeming} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="number"
              value={deemingForm.install_year}
              onChange={(e) => setDeemingForm({ ...deemingForm, install_year: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              value={deemingForm.deeming_years}
              onChange={(e) => setDeemingForm({ ...deemingForm, deeming_years: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="date"
              value={deemingForm.effective_from}
              onChange={(e) => setDeemingForm({ ...deemingForm, effective_from: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Deeming Year
            </button>
          </form>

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
                      {d.effective_from} → {d.effective_to || 'Open'}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-500">
                      Last updated by {d.updated_by_name} on {d.updated_at.slice(0, 10)}
                    </td>
                  </tr>
                ))}
                {data.deeming.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-6 px-4 text-sm text-slate-500">
                      No deeming years yet — run the reference seed (Setup → Seed Reference Data) or add
                      one above.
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
          <form onSubmit={handleAddBatteryFactor} className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="date"
              required
              value={batForm.effective_from}
              onChange={(e) => setBatForm({ ...batForm, effective_from: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              type="number"
              step="0.1"
              required
              value={batForm.stc_per_kwh}
              onChange={(e) => setBatForm({ ...batForm, stc_per_kwh: Number(e.target.value) })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <input
              placeholder="CER update note"
              value={batForm.notes}
              onChange={(e) => setBatForm({ ...batForm, notes: e.target.value })}
              className="rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <button type="submit" disabled={busy} className="rounded-md bg-[#0B1F3A] px-4 py-2 text-xs font-semibold text-white">
              Add Effective Factor
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            {data.batteryFactors.map((b) => (
              <div key={b.id} className="p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#0B1F3A]">
                    {b.stc_per_kwh} STCs / kWh · Effective {b.effective_from}
                  </span>
                  <span className="text-xs text-slate-500">
                    Last updated by {b.updated_by_name} on {b.updated_at.slice(0, 10)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1">{b.notes}</p>
              </div>
            ))}
            {data.batteryFactors.length === 0 && (
              <p className="p-6 text-sm text-slate-500">
                No battery factors yet — run the reference seed (Setup → Seed Reference Data) or add one
                above.
              </p>
            )}
          </div>
        </div>
      )}

      {tab === 'dnsps' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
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
                <DnspEditableRow key={dnsp.id} dnsp={dnsp} busy={busy} onSave={handleUpdateDnsp} />
              ))}
              {data.dnsps.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 px-4 text-sm text-slate-500">
                    No DNSPs yet — run the reference seed (Setup → Seed Reference Data).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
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
                  Last updated by {s.updated_by_name} on {s.updated_at.slice(0, 10)}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleToggleScheme(s)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 shrink-0"
              >
                {s.is_active ? 'Mark Inactive' : 'Mark Active'}
              </button>
            </div>
          ))}
          {data.stateSchemes.length === 0 && (
            <p className="p-6 text-sm text-slate-500">
              No state schemes yet — run the reference seed (Setup → Seed Reference Data).
            </p>
          )}
        </div>
      )}
    </div>
  );
};

const DnspEditableRow: React.FC<{
  dnsp: ReferenceDnsp;
  busy: boolean;
  onSave: (dnsp: ReferenceDnsp, singleKw: number, threeKw: number) => Promise<void>;
}> = ({ dnsp, busy, onSave }) => {
  const [s1, setS1] = useState(Number(dnsp.standard_export_limit_single_kw));
  const [s3, setS3] = useState(Number(dnsp.standard_export_limit_three_kw));
  return (
    <tr>
      <td className="py-2.5 px-4 font-semibold text-slate-900">{dnsp.dnsps_name}</td>
      <td className="py-2.5 px-4 font-mono text-xs">{dnsp.state}</td>
      <td className="py-2.5 px-4">
        <input
          type="number"
          step="0.5"
          value={s1}
          onChange={(e) => setS1(Number(e.target.value))}
          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-4 hidden md:table-cell">
        <input
          type="number"
          step="0.5"
          value={s3}
          onChange={(e) => setS3(Number(e.target.value))}
          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs font-mono"
        />
      </td>
      <td className="py-2.5 px-4 text-xs text-slate-500 hidden lg:table-cell">
        {dnsp.updated_by_name} · {dnsp.updated_at.slice(0, 10)}
      </td>
      <td className="py-2.5 px-4 text-right">
        <button
          type="button"
          disabled={busy}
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

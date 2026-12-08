import React, { useState } from 'react';
import { AuDateInput } from '../AuDateInput.tsx';
import { Camera, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import type { JobBundle } from '../../shared/types.ts';
import { siteSurveySchema, surveyCompletionBlockers } from '../../shared/validators.ts';

export const JobSurveyTab: React.FC<{ bundle: JobBundle; onSaved: () => Promise<void> }> = ({
  bundle,
  onSaved,
}) => {
  const s = bundle.survey;
  const initialForm = {
    roof_type: s?.roof_type || 'Colorbond Metal',
    roof_pitch: s?.roof_pitch ?? 22,
    roof_azimuth: s?.roof_azimuth || 'North (0 deg)',
    shading_notes: s?.shading_notes || '',
    switchboard_photo_url: s?.switchboard_photo_url || '',
    meter_number: s?.meter_number || '',
    phase_type: (s?.phase_type || bundle.job.phase_type || 'SINGLE') as 'SINGLE' | 'THREE',
    survey_date: s?.survey_date || new Date().toISOString().slice(0, 10),
    is_complete: false,
  };
  const [form, setForm] = useState(() => ({
    ...initialForm,
    is_complete:
      Boolean(s?.is_complete) &&
      surveyCompletionBlockers(initialForm, Boolean(bundle.design)).length === 0,
  }));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const completionBlockers = surveyCompletionBlockers(form, Boolean(bundle.design));
  const surveyIsComplete = Boolean(s?.is_complete) && completionBlockers.length === 0 && form.is_complete;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMsg(null);
    const parsed = siteSurveySchema.safeParse({
      ...form,
      roof_pitch: Number(form.roof_pitch),
      is_complete: form.is_complete && completionBlockers.length === 0,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check required survey fields.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/survey`, {
        method: 'PUT',
        body: JSON.stringify(parsed.data),
      });
      setSavedMsg(completionBlockers.length ? 'Partial site survey saved. It is not marked complete yet.' : 'Site survey saved to database.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save site survey.');
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchboardPhoto = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      if (navigator.geolocation) {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 6000 })
          );
          lat = pos.coords.latitude;
          lng = pos.coords.longitude;
        } catch {
          // GPS optional warning handled server-side
        }
      }
      const fd = new FormData();
      fd.append('file', file);
      fd.append('category', 'SWITCHBOARD');
      if (lat !== null) fd.append('gps_lat', String(lat));
      if (lng !== null) fd.append('gps_lng', String(lng));
      fd.append('taken_at', new Date().toISOString());

      const res = await apiFetch<{ photo: { storage_path: string } }>(`/jobs/${bundle.job.id}/photos`, {
        method: 'POST',
        body: fd,
      });
      setForm((prev) => ({ ...prev, switchboard_photo_url: res.photo.storage_path }));
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-6">
      <div className="flex items-center justify-between border-b border-slate-200 pb-4 mb-5">
        <div>
          <h3 className="text-base font-bold text-[#0B1F3A]">Site Survey</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Site survey must be marked complete before a Quote can be sent to the customer.
          </p>
        </div>
        {surveyIsComplete && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            Completed
          </span>
        )}
      </div>

      {error && (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">{error}</div>
      )}
      {savedMsg && (
        <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
          {savedMsg}
        </div>
      )}

      {completionBlockers.length > 0 && (
        <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-950" role="status">
          <p className="font-bold">Survey incomplete — not marked complete</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {completionBlockers.map((reason) => <li key={reason}>{reason}</li>)}
          </ul>
          <p className="mt-1">You can save a partial survey now and finish these items later.</p>
        </div>
      )}

      <form onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="survey-roof-type" className="block text-xs font-semibold text-slate-700 mb-1">Roof Type *</label>
          <select id="survey-roof-type"
            value={form.roof_type}
            onChange={(e) => setForm({ ...form, roof_type: e.target.value })}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="Colorbond Metal">Colorbond Metal</option>
            <option value="Concrete Tile">Concrete Tile</option>
            <option value="Terracotta Tile">Terracotta Tile</option>
            <option value="Klip-Lok">Klip-Lok</option>
            <option value="Flat / Tilt Frame">Flat / Tilt Frame</option>
          </select>
        </div>

        <div>
          <label htmlFor="survey-roof-pitch-degrees" className="block text-xs font-semibold text-slate-700 mb-1">Roof Pitch (degrees) *</label>
          <input id="survey-roof-pitch-degrees"
            type="number"
            min={0}
            max={85}
            step="0.5"
            value={form.roof_pitch}
            onChange={(e) => setForm({ ...form, roof_pitch: Number(e.target.value) })}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div>
          <label htmlFor="survey-roof-azimuth-orientation" className="block text-xs font-semibold text-slate-700 mb-1">Roof Azimuth / Orientation *</label>
          <input id="survey-roof-azimuth-orientation"
            value={form.roof_azimuth}
            onChange={(e) => setForm({ ...form, roof_azimuth: e.target.value })}
            placeholder="Roof orientation and tilt"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label htmlFor="survey-meter-nmi-number" className="block text-xs font-semibold text-slate-700 mb-1">Meter / NMI Number *</label>
          <input id="survey-meter-nmi-number"
            value={form.meter_number}
            onChange={(e) => setForm({ ...form, meter_number: e.target.value })}
            placeholder="10–11 digit NMI"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div>
          <label htmlFor="survey-supply-phase" className="block text-xs font-semibold text-slate-700 mb-1">Supply Phase *</label>
          <select id="survey-supply-phase"
            value={form.phase_type}
            onChange={(e) => setForm({ ...form, phase_type: e.target.value as 'SINGLE' | 'THREE' })}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="SINGLE">Single Phase</option>
            <option value="THREE">Three Phase</option>
          </select>
        </div>

        <div>
          <label htmlFor="survey-survey-date" className="block text-xs font-semibold text-slate-700 mb-1">Survey Date *</label>
          <AuDateInput id="survey-survey-date" value={form.survey_date} onChange={(v) => setForm({ ...form, survey_date: v })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
        </div>

        <div className="sm:col-span-2">
          <label htmlFor="survey-shading-and-switchboard-notes" className="block text-xs font-semibold text-slate-700 mb-1">Shading &amp; Switchboard Notes</label>
          <textarea id="survey-shading-and-switchboard-notes"
            rows={3}
            value={form.shading_notes}
            onChange={(e) => setForm({ ...form, shading_notes: e.target.value })}
            placeholder="Document nearby trees, chimneys, asbestos backing board, or main switch upgrades needed..."
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </div>

        <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 bg-slate-50 p-4">
          <div>
            <p className="text-xs font-semibold text-slate-800">Switchboard Photo (GPS Stamped)</p>
            <p className="text-xs text-slate-500 mt-0.5 font-mono truncate max-w-md">
              {form.switchboard_photo_url ? `Stored: ${form.switchboard_photo_url}` : 'No switchboard photo uploaded yet'}
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100">
            <Camera className="h-4 w-4 text-amber-600" />
            {uploading ? 'Uploading...' : 'Capture / Upload Switchboard Photo'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleSwitchboardPhoto(file);
              }}
            />
          </label>
        </div>

        <div className="sm:col-span-2 flex items-center justify-between pt-3 border-t border-slate-200">
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_complete && completionBlockers.length === 0}
              disabled={completionBlockers.length > 0}
              onChange={(e) => setForm({ ...form, is_complete: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 accent-[#0B1F3A]"
            />
            Mark Site Survey Complete (unlocks Quote stage){completionBlockers.length > 0 ? ' — finish the items above first' : ''}
          </label>

          <button
            type="submit"
            disabled={busy}
            className="rounded-md bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
          >
            {busy ? 'Saving...' : completionBlockers.length > 0 ? 'Save Partial Survey' : 'Save Site Survey'}
          </button>
        </div>
      </form>
    </div>
  );
};

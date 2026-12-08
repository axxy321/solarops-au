import { formatDateAU, formatDateTimeAU } from '../lib/formatDate.ts';
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  HardHat,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { apiFetch, getListCache, setListCache } from '../lib/api.ts';
import { barcodeScanningSupported, scanBarcodeOnce } from '../lib/barcode.ts';
import {
  enqueueOfflineInstallUpdate,
  enqueueOfflinePhoto,
  enqueueOfflineSerial,
  getOfflineQueueCounts,
  syncOfflineQueue,
} from '../lib/offlineQueue.ts';
import { useOnlineStatus } from '../components/PWAInstall.tsx';
import { isDuplicateSerial } from '../shared/compliance.ts';
import { formatAddressLine } from '../shared/format.ts';
import {
  requiredStcPhotoCategories,
  type CommissioningChecklist,
  type EquipmentType,
  type Job,
  type JobBundle,
  type PhotoCategory,
} from '../shared/types.ts';
import { EmptyState, ErrorState, PageHeader, StatusText, formatStatusLabel } from '../components/UI.tsx';

type MobileTab = 'today' | 'job' | 'photos' | 'serials';

const PHOTO_LABELS: Record<PhotoCategory, string> = {
  ROOF: 'Roof Array / Mounting',
  MID_INSTALL: 'Mid-Install Cabling & Rails',
  TESTING: 'Testing & Commissioning Meter',
  INSTALLER_SELFIE: 'Accredited Installer Selfie On Site',
  SWITCHBOARD: 'Switchboard & Main Isolator',
  SERIAL_LABEL: 'Inverter / Battery Serial Label',
  COMMISSIONING: 'Commissioning Screen',
  INSTALLER_SETUP: 'Installer Selfie — Job Setup',
  INSTALLER_MID: 'Installer Selfie — Mid-Installation',
  INSTALLER_COMMISSIONING: 'Installer Selfie — Testing & Commissioning',
  COMPLETION: 'Completion Photo (matches electrical certificate date)',
  LABELLING_METER_BOX: 'Battery Labelling — Meter Box Outside',
  LABELLING_SWITCHBOARD: 'Battery Labelling — Switchboard & Inside Cover',
  LABELLING_BATTERY: 'Battery Labelling — Battery Front & Sides',
};

export const InstallerPwaPage: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [searchParams, setSearchParams] = useSearchParams();
  // The active tab lives in the URL (?tab=...) so the shared bottom nav
  // (rendered by AppLayout on every page) can drive it, and the tab
  // survives navigation and reloads (round 2, bug 10).
  const tabParam = searchParams.get('tab');
  const tab: MobileTab =
    tabParam === 'job' || tabParam === 'photos' || tabParam === 'serials'
      ? tabParam
      : searchParams.get('jobId')
      ? 'job'
      : 'today';
  const setTab = (next: MobileTab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', next);
    setSearchParams(nextParams, { replace: true });
  };
  // Seed the job list from the shared 'jobs:list' cache (same key JobsPage
  // uses) so the field app renders instantly on revisit (round 4, bug 1).
  const [jobs, setJobs] = useState<Job[]>(() => getListCache<Job[]>('jobs:list') ?? []);
  const [selectedJobId, setSelectedJobId] = useState<string>(
    () =>
      searchParams.get('jobId') ||
      (() => {
        const seeded = getListCache<Job[]>('jobs:list') ?? [];
        const preferred =
          seeded.find((j) => ['SCHEDULED', 'INSTALLING', 'EVIDENCE_REVIEW'].includes(j.status)) || seeded[0];
        return preferred?.id || '';
      })()
  );
  const [bundle, setBundle] = useState<JobBundle | null>(null);
  const [loading, setLoading] = useState(() => getListCache<Job[]>('jobs:list') === null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingCounts, setPendingCounts] = useState({ photos: 0, serials: 0, installs: 0, total: 0 });

  // Commissioning state
  const [checklist, setChecklist] = useState<CommissioningChecklist>({
    isolators: false,
    labels: false,
    earthing: false,
    testing: false,
    monitoring: false,
  });
  const [commNotes, setCommNotes] = useState('');
  const [sigName, setSigName] = useState('');

  // Serial state
  const [serialForm, setSerialForm] = useState({
    type: 'PANEL' as EquipmentType,
    brand: '',
    model: '',
    serial_number: '',
  });
  // Cross-job reuse warning for the serial being entered (warn only — saving is never blocked).
  const [serialReuseWarning, setSerialReuseWarning] = useState<{
    serialNumber: string;
    otherJobNumber: string;
  } | null>(null);

  const checkSerialReuse = useCallback(
    async (serial: string) => {
      const value = serial.trim();
      if (!selectedJobId || !navigator.onLine || value.length < 3) {
        setSerialReuseWarning(null);
        return;
      }
      try {
        const res = await apiFetch<{ serial: string; reusedOn: Array<{ jobId: string; jobNumber: string }> }>(
          `/jobs/${selectedJobId}/serials/check?serial=${encodeURIComponent(value)}`,
        );
        setSerialReuseWarning(
          res.reusedOn.length > 0
            ? { serialNumber: res.serial, otherJobNumber: res.reusedOn[0].jobNumber }
            : null,
        );
      } catch {
        // Live check is best-effort: the server still checks on save.
        setSerialReuseWarning(null);
      }
    },
    [selectedJobId],
  );

  const refreshQueueCounts = useCallback(async () => {
    try {
      setPendingCounts(await getOfflineQueueCounts(selectedJobId || undefined));
    } catch {
      // ignore if IDB unavailable
    }
  }, [selectedJobId]);

  const loadJobs = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<{ jobs: Job[] }>('/jobs');
      setJobs(res.jobs);
      setListCache('jobs:list', res.jobs);
      if (!selectedJobId && res.jobs.length > 0) {
        const preferred =
          res.jobs.find((j) => ['SCHEDULED', 'INSTALLING', 'EVIDENCE_REVIEW'].includes(j.status)) || res.jobs[0];
        setSelectedJobId(preferred.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load assigned install jobs.');
    } finally {
      setLoading(false);
    }
  }, [selectedJobId]);

  const loadBundle = useCallback(async (jobId: string) => {
    if (!jobId) return;
    try {
      const res = await apiFetch<{ bundle: JobBundle }>(`/jobs/${jobId}`);
      setBundle(res.bundle);
      const inst = res.bundle.install;
      if (inst) {
        setChecklist(
          inst.commissioning_checklist_json || {
            isolators: false,
            labels: false,
            earthing: false,
            testing: false,
            monitoring: false,
          }
        );
        setCommNotes(inst.commissioning_notes || '');
        setSigName(inst.installer_signature_name || '');
      }
      if (res.bundle.design) {
        setSerialForm((prev) => ({
          ...prev,
          brand: prev.brand || res.bundle.design!.panel_model.split(' ')[0] || '',
          model: prev.model || res.bundle.design!.panel_model || '',
        }));
      }
    } catch (err) {
      if (isOnline) {
        setError(err instanceof Error ? err.message : 'Failed to load job details.');
      }
    }
  }, [isOnline]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  useEffect(() => {
    if (selectedJobId) {
      loadBundle(selectedJobId);
      refreshQueueCounts();
    }
  }, [selectedJobId, loadBundle, refreshQueueCounts]);

  const captureGps = async (): Promise<{ lat: number | null; lng: number | null }> => {
    if (!navigator.geolocation) return { lat: null, lng: null };
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 6000,
        })
      );
      return { lat: pos.coords.latitude, lng: pos.coords.longitude };
    } catch {
      return { lat: null, lng: null };
    }
  };

  const handlePhotoCapture = async (category: PhotoCategory, file: File) => {
    if (!selectedJobId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const gps = await captureGps();
    const takenAt = new Date().toISOString();

    try {
      if (!navigator.onLine) {
        await enqueueOfflinePhoto({
          jobId: selectedJobId,
          category,
          blob: file,
          fileName: file.name || `${category}.jpg`,
          mimeType: file.type || 'image/jpeg',
          gpsLat: gps.lat,
          gpsLng: gps.lng,
          takenAt,
        });
        await refreshQueueCounts();
        setNotice(
          `${PHOTO_LABELS[category]} saved offline on this device.${gps.lat === null ? ' Warning: GPS missing.' : ''}`
        );
      } else {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('category', category);
        if (gps.lat !== null) fd.append('gps_lat', String(gps.lat));
        if (gps.lng !== null) fd.append('gps_lng', String(gps.lng));
        fd.append('taken_at', takenAt);
        await apiFetch(`/jobs/${selectedJobId}/photos`, { method: 'POST', body: fd });
        await loadBundle(selectedJobId);
        setNotice(
          `${PHOTO_LABELS[category]} uploaded.${gps.lat === null ? ' Warning: GPS missing on this photo.' : ''}`
        );
      }
    } catch (err) {
      // Fallback queue offline if network dropped mid-upload
      await enqueueOfflinePhoto({
        jobId: selectedJobId,
        category,
        blob: file,
        fileName: file.name || `${category}.jpg`,
        mimeType: file.type || 'image/jpeg',
        gpsLat: gps.lat,
        gpsLng: gps.lng,
        takenAt,
      });
      await refreshQueueCounts();
      setError(
        err instanceof Error
          ? `Upload interrupted (${err.message}). Queued locally for automatic sync.`
          : 'Upload queued offline.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddSerial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJobId) return;
    setError(null);
    setNotice(null);

    const existingSerials = (bundle?.equipment || []).map((eq) => eq.serial_number);
    if (isDuplicateSerial(existingSerials, serialForm.serial_number)) {
      setError(`Duplicate serial number: ${serialForm.serial_number} is already recorded on this job.`);
      return;
    }

    setBusy(true);
    try {
      if (!navigator.onLine) {
        await enqueueOfflineSerial({
          jobId: selectedJobId,
          type: serialForm.type,
          brand: serialForm.brand,
          model: serialForm.model,
          serialNumber: serialForm.serial_number.trim().toUpperCase(),
          quantity: 1,
        });
        await refreshQueueCounts();
        setSerialForm((prev) => ({ ...prev, serial_number: '' }));
        setNotice('Serial saved offline on this device (Sync Pending).');
      } else {
        const res = await apiFetch<{
          item: { id: string };
          reuseWarning: { serialNumber: string; otherJobId: string; otherJobNumber: string } | null;
        }>(`/jobs/${selectedJobId}/serials`, {
          method: 'POST',
          body: JSON.stringify({
            ...serialForm,
            quantity: 1,
          }),
        });
        setSerialForm((prev) => ({ ...prev, serial_number: '' }));
        setSerialReuseWarning(null);
        await loadBundle(selectedJobId);
        setNotice(
          res.reuseWarning
            ? `Serial saved. Warning: ${res.reuseWarning.serialNumber} is also recorded on job ${res.reuseWarning.otherJobNumber} (same company) — check it is not the same physical unit claimed twice.`
            : 'Serial verified and saved.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save serial number.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCommissioning = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedJobId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!navigator.onLine) {
        await enqueueOfflineInstallUpdate({
          jobId: selectedJobId,
          commissioningNotes: commNotes,
          checklist,
          signatureName: sigName,
        });
        await refreshQueueCounts();
        setNotice('Commissioning checklist & signature queued offline.');
      } else {
        await apiFetch(`/jobs/${selectedJobId}/install`, {
          method: 'PUT',
          body: JSON.stringify({
            commissioning_notes: commNotes,
            commissioning_checklist_json: checklist,
            installer_signature_name: sigName,
          }),
        });
        await loadBundle(selectedJobId);
        setNotice('Commissioning checklist & installer signature saved.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save commissioning.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitEvidence = async () => {
    if (!selectedJobId) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/jobs/${selectedJobId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'EVIDENCE_REVIEW' }),
      });
      await loadBundle(selectedJobId);
      setNotice('Job submitted to Office for STC Evidence Review.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cannot submit evidence yet.');
    } finally {
      setBusy(false);
    }
  };

  const handleManualSync = async () => {
    setBusy(true);
    const res = await syncOfflineQueue();
    await refreshQueueCounts();
    if (selectedJobId) await loadBundle(selectedJobId);
    setNotice(`Synced ${res.synced} queued item(s). ${res.remaining} remaining.`);
    setBusy(false);
  };

  const panelSerials = (bundle?.equipment || []).filter((e) => e.type === 'PANEL').length;
  const invSerials = (bundle?.equipment || []).filter((e) => e.type === 'INVERTER').length;
  const expectedPanels = bundle?.design?.panel_qty ?? 0;
  const expectedInverters = bundle?.design?.inverter_qty ?? 0;
  const serialMismatch = expectedPanels > 0 && (panelSerials !== expectedPanels || invSerials !== expectedInverters);

  return (
    <div>
      <PageHeader
        title="Installer Field App"
        subtitle="On-site photo capture, equipment serial scanning, commissioning checks, and offline sync."
        actions={
          <div className="flex items-center gap-2">
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <WifiOff className="h-4 w-4" />
                Offline
              </span>
            )}
            {pendingCounts.total > 0 && (
              <button
                type="button"
                disabled={!isOnline || busy}
                onClick={handleManualSync}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                Sync Pending ({pendingCounts.total})
              </button>
            )}
          </div>
        }
      />

      {/* Desktop Mode Tabs */}
      <div className="hidden md:flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1 mb-6 w-fit">
        {[
          { k: 'today', label: 'Today’s Jobs' },
          { k: 'job', label: 'Job & Commissioning' },
          { k: 'photos', label: 'Required Photos (6)' },
          { k: 'serials', label: 'Serial Capture' },
        ].map((item) => (
          <button
            key={item.k}
            type="button"
            onClick={() => setTab(item.k as MobileTab)}
            className={`rounded-md px-4 py-2 text-sm font-semibold ${
              tab === item.k ? 'bg-white text-[#0B1F3A] shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={loadJobs} />}
      {notice && (
        <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          {notice}
        </div>
      )}

      {/* TAB 1: TODAY'S JOBS */}
      {tab === 'today' && (
        <div className="space-y-4">
          {loading ? (
            <div className="h-32 rounded-lg border border-slate-200 bg-white animate-pulse" />
          ) : jobs.length === 0 ? (
            <EmptyState
              icon={<HardHat className="h-6 w-6" />}
              title="No install jobs assigned yet"
              description="Once a job is scheduled with an accredited installer, it appears here for on-site photos, serial capture, and commissioning."
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {jobs.map((j) => (
                <button
                  key={j.id}
                  type="button"
                  onClick={() => {
                    setSelectedJobId(j.id);
                    setSearchParams({ jobId: j.id });
                    setTab('job');
                  }}
                  className={`text-left rounded-lg border p-5 min-h-[112px] transition-colors ${
                    j.id === selectedJobId
                      ? 'border-[#0B1F3A] bg-white'
                      : 'border-slate-200 bg-white hover:border-slate-400'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-bold text-[#0B1F3A] text-sm">{j.job_number}</span>
                    <StatusText status={j.status} />
                  </div>
                  <p className="mt-2 text-base font-bold text-slate-900">
                    {formatAddressLine({
                      address: j.site_address,
                      suburb: j.suburb,
                      state: j.state,
                      postcode: j.postcode,
                    })}
                  </p>
                  <p className="mt-1 text-xs text-slate-600">
                    {j.customer ? `${j.customer.first_name} ${j.customer.last_name} · ${j.customer.phone}` : ''}
                  </p>
                  <p className="mt-1 text-xs font-mono text-slate-500">
                    Scheduled: {formatDateAU(j.scheduled_date, 'Not scheduled')}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: JOB & COMMISSIONING */}
      {tab === 'job' && bundle && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-mono text-sm font-bold text-[#0B1F3A]">{bundle.job.job_number}</p>
                <h2 className="text-xl font-bold text-slate-900 mt-0.5">
                  {formatAddressLine({
                    address: bundle.job.site_address,
                    suburb: bundle.job.suburb,
                    state: bundle.job.state,
                    postcode: bundle.job.postcode,
                  })}
                </h2>
              </div>
              <StatusText status={bundle.job.status} />
            </div>
            {bundle.design && (
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-100 pt-4 text-sm">
                <div>
                  <span className="text-xs text-slate-500 block">System Size</span>
                  <span className="font-mono font-bold text-[#0B1F3A]">{bundle.design.system_kw} kW</span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Panels</span>
                  <span className="font-semibold">
                    {bundle.design.panel_qty}x {bundle.design.panel_model}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Inverter</span>
                  <span className="font-semibold">
                    {bundle.design.inverter_qty}x {bundle.design.inverter_model}
                  </span>
                </div>
                <div>
                  <span className="text-xs text-slate-500 block">Export Limit</span>
                  <span className="font-mono font-semibold">{bundle.design.export_limit_kw} kW</span>
                </div>
              </div>
            )}
          </div>

          <form onSubmit={handleSaveCommissioning} className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
            <h3 className="text-base font-bold text-[#0B1F3A]">Mandatory Commissioning Checklist</h3>
            <div className="space-y-3">
              {(
                [
                  ['isolators', 'DC & AC Isolators Installed and Verified (AS/NZS 5033)'],
                  ['labels', 'All Solar PV, Battery & Switchboard Safety Labels Affixed'],
                  ['earthing', 'Equipotential Bonding & Protective Earthing Tested'],
                  ['testing', 'Insulation Resistance, Polarity & Anti-Islanding Tests Passed'],
                  ['monitoring', 'Inverter Wi-Fi / Customer Monitoring Configured & Export Limit Set'],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-3 rounded-lg border border-slate-200 p-4 min-h-[56px] cursor-pointer hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={checklist[key]}
                    onChange={(e) => setChecklist({ ...checklist, [key]: e.target.checked })}
                    className="h-6 w-6 accent-[#0B1F3A] shrink-0"
                  />
                  <span className="text-sm font-medium text-slate-900">{label}</span>
                </label>
              ))}
            </div>

            <div>
              <label htmlFor="installer-commissioning-notes" className="block text-sm font-semibold text-slate-800 mb-1.5">Commissioning Notes</label>
              <textarea id="installer-commissioning-notes"
                rows={3}
                value={commNotes}
                onChange={(e) => setCommNotes(e.target.value)}
                placeholder="Record VOC, insulation readings, inverter firmware, or site notes..."
                className="w-full rounded-md border border-slate-300 p-3 text-base"
              />
            </div>

            <div>
              <label htmlFor="installer-accredited-installer-full-name-on-site-e-signatu" className="block text-sm font-semibold text-slate-800 mb-1.5">
                Accredited Installer Full Name (On-Site E-Signature) *
              </label>
              <input id="installer-accredited-installer-full-name-on-site-e-signatu"
                required
                value={sigName}
                onChange={(e) => setSigName(e.target.value)}
                placeholder="Type full legal name to sign off installation"
                className="w-full rounded-md border border-slate-300 px-4 py-3 text-base"
              />
              {bundle.install?.installer_signed_at && (
                <p className="mt-1.5 text-xs font-mono text-emerald-700">
                  Signed at {formatDateTimeAU(bundle.install.installer_signed_at)}
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[48px] rounded-md bg-[#0B1F3A] px-5 py-3 text-base font-bold text-white hover:bg-[#132C4E] disabled:opacity-50"
              >
                Save Commissioning &amp; Signature
              </button>
              <button
                type="button"
                disabled={busy || !isOnline}
                onClick={handleSubmitEvidence}
                className="flex-1 min-h-[48px] rounded-md bg-emerald-700 px-5 py-3 text-base font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
              >
                Submit for Evidence Review
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 3: CER PHOTO STEPS (MANDATORY) */}
      {tab === 'photos' && bundle && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {requiredStcPhotoCategories((bundle.design?.battery_qty ?? 0) > 0 || (bundle.design?.battery_kwh ?? 0) > 0).map((cat) => {
            const catPhotos = bundle.photos.filter((p) => p.category === cat);
            const hasOne = catPhotos.length > 0;
            const anyMissingGps = catPhotos.some((p) => !p.has_gps);
            return (
              <div key={cat} className="rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-base font-bold text-[#0B1F3A]">{PHOTO_LABELS[cat]}</span>
                    {hasOne ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                    ) : (
                      <span className="text-xs font-bold text-red-700">REQUIRED</span>
                    )}
                  </div>
                  {anyMissingGps && (
                    <p className="mt-1.5 text-xs font-semibold text-amber-800 flex items-center gap-1">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      GPS missing on uploaded photo — enable location services
                    </p>
                  )}
                  {catPhotos.length > 0 && (
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {catPhotos.map((p) => (
                        <div key={p.id} className="rounded border border-slate-200 overflow-hidden">
                          {p.signed_url && (
                            <img src={p.signed_url} alt={cat} referrerPolicy="no-referrer" className="h-24 w-full object-cover" />
                          )}
                          <p className="p-1.5 text-[11px] font-mono text-slate-600 truncate">
                            {p.has_gps ? `${p.gps_lat?.toFixed(4)}, ${p.gps_lng?.toFixed(4)}` : 'GPS missing'}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <label className="w-full min-h-[52px] cursor-pointer inline-flex items-center justify-center gap-2 rounded-md bg-amber-600 px-4 py-3 text-base font-bold text-white hover:bg-amber-700 active:scale-[0.99] transition-transform">
                  <Camera className="h-5 w-5" />
                  {hasOne ? 'Add Another Photo' : 'Capture Photo'}
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handlePhotoCapture(cat, file);
                    }}
                  />
                </label>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 4: SERIAL CAPTURE */}
      {tab === 'serials' && bundle && (
        <div className="space-y-5">
          {serialMismatch && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Equipment Serial Count Mismatch vs Design</p>
                <p className="mt-0.5 font-mono text-xs">
                  Panels captured: {panelSerials}/{expectedPanels} · Inverters captured: {invSerials}/{expectedInverters}
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleAddSerial} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-base font-bold text-[#0B1F3A]">Scan or Type Equipment Serial Number</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="installer-type" className="block text-xs font-semibold text-slate-700 mb-1">Type</label>
                <select id="installer-type"
                  value={serialForm.type}
                  onChange={(e) => setSerialForm({ ...serialForm, type: e.target.value as EquipmentType })}
                  className="w-full min-h-[48px] rounded-md border border-slate-300 px-3 text-base bg-white"
                >
                  <option value="PANEL">Solar Panel</option>
                  <option value="INVERTER">Inverter</option>
                  <option value="BATTERY">Battery</option>
                  <option value="OTHER">Other</option>
                </select>
              </div>
              <div>
                <label htmlFor="installer-brand" className="block text-xs font-semibold text-slate-700 mb-1">Brand *</label>
                <input id="installer-brand"
                  required
                  value={serialForm.brand}
                  onChange={(e) => setSerialForm({ ...serialForm, brand: e.target.value })}
                  className="w-full min-h-[48px] rounded-md border border-slate-300 px-3 text-base"
                />
              </div>
              <div>
                <label htmlFor="installer-model" className="block text-xs font-semibold text-slate-700 mb-1">Model *</label>
                <input id="installer-model"
                  required
                  value={serialForm.model}
                  onChange={(e) => setSerialForm({ ...serialForm, model: e.target.value })}
                  className="w-full min-h-[48px] rounded-md border border-slate-300 px-3 text-base"
                />
              </div>
            </div>
            <div>
              <label htmlFor="installer-serial-number-duplicate-checked" className="block text-xs font-semibold text-slate-700 mb-1">Serial Number (Duplicate Checked) *</label>
              <input id="installer-serial-number-duplicate-checked"
                required
                value={serialForm.serial_number}
                onChange={(e) => {
                  setSerialForm({ ...serialForm, serial_number: e.target.value });
                  setSerialReuseWarning(null);
                }}
                onBlur={(e) => void checkSerialReuse(e.target.value)}
                placeholder="Scan barcode or type exact serial"
                className="w-full min-h-[52px] rounded-md border border-slate-300 px-4 text-lg font-mono uppercase"
              />
              {serialReuseWarning && (
                <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900">
                  Warning: serial {serialReuseWarning.serialNumber} is already recorded on job{' '}
                  {serialReuseWarning.otherJobNumber} (same company). Check it is not the same physical
                  unit claimed twice. Saving is not blocked.
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setError(null);
                try {
                  const value = await scanBarcodeOnce();
                  setSerialForm((prev) => ({ ...prev, serial_number: value }));
                  void checkSerialReuse(value);
                  setNotice('Barcode scanned. Check it matches the label, then save.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Barcode scan failed.');
                }
              }}
              className="w-full min-h-[48px] rounded-md border border-slate-300 bg-white text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {barcodeScanningSupported() ? 'Scan Barcode with Camera' : 'Barcode Scan Not Supported Here — Type Serial'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[52px] rounded-md bg-[#0B1F3A] text-base font-bold text-white hover:bg-[#132C4E] disabled:opacity-50"
            >
              Save Serial Number
            </button>
          </form>

          <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-5 py-3 bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-700">
              <span>Captured Serials ({bundle.equipment.length})</span>
              <span className="font-mono">
                Panels {panelSerials}/{expectedPanels} · Inverters {invSerials}/{expectedInverters}
              </span>
            </div>
            {bundle.equipment.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">No serials scanned yet for this job.</p>
            ) : (
              bundle.equipment.map((eq) => (
                <div key={eq.id} className="px-5 py-3.5 flex items-center justify-between text-sm">
                  <div>
                    <span className="font-semibold text-slate-900">{formatStatusLabel(eq.type)}</span>
                    <span className="text-slate-400 mx-1.5">·</span>
                    <span className="text-slate-600">
                      {eq.brand} {eq.model}
                    </span>
                  </div>
                  <span className="font-mono font-bold text-[#0B1F3A]">{eq.serial_number}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};

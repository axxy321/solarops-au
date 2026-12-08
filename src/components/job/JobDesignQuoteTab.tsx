import React, { useMemo, useState } from 'react';
import { AuDateInput } from '../AuDateInput.tsx';
import { Check, Download, FilePlus2, Mail, Send, X } from 'lucide-react';
import { apiFetch, downloadProtectedPdf, formatAud } from '../../lib/api.ts';
import { useAuth } from '../../lib/authContext.tsx';
import { calculateQuote, getQuotePriceBlocker, resolveQuotePricingDate, round2 } from '../../shared/compliance.ts';
import type {
  Accreditation,
  EquipmentLibraryItem,
  JobBundle,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceZoneRating,
} from '../../shared/types.ts';
import { createQuoteSchema, designSchema } from '../../shared/validators.ts';
import { StatusText } from '../UI.tsx';
import { Jan2027DeadlineBanner } from '../Jan2027DeadlineBanner.tsx';
import { formatDateAU } from '../../lib/formatDate.ts';

interface ReferenceBundle {
  zoneRatings: ReferenceZoneRating[];
  deeming: ReferenceDeeming[];
  batteryFactors: ReferenceBatteryFactor[];
}

/**
 * The design form's starting values: 15 panels x 0.44 kW = 6.6 kW.
 * Single source of truth for the draft size shown in the Job Summary
 * before a design is saved (round 2, bug 7).
 */
export const DEFAULT_DESIGN_FORM = { panel_qty: 15, panel_kw_each: 0.44 } as const;

/** Draft system size from the design form defaults — "6.6 kW (draft — not saved)". */
export function getDraftSystemKw(): number {
  return round2(DEFAULT_DESIGN_FORM.panel_qty * DEFAULT_DESIGN_FORM.panel_kw_each);
}

/**
 * Why "Create Quote" is disabled. The server refuses a quote without a
 * saved design (422 "Save system design before generating a quote"), so
 * the button must say so — and name exactly which required design fields
 * are still empty (round 2, bug 6). Returns [] when a quote can be created.
 */
export function getQuoteBlockers(input: {
  hasSavedDesign: boolean;
  panelModel: string;
  inverterModel: string;
  designerAccreditationNo: string;
}): string[] {
  if (input.hasSavedDesign) return [];
  const missing: string[] = [];
  if (!input.panelModel.trim()) missing.push('Panel brand & model');
  if (!input.inverterModel.trim()) missing.push('Inverter model');
  if (!input.designerAccreditationNo.trim()) missing.push('Designer SAA accreditation number');
  return missing;
}

export const JobDesignQuoteTab: React.FC<{
  bundle: JobBundle;
  reference: ReferenceBundle;
  accreditations: Accreditation[];
  equipmentLibrary: EquipmentLibraryItem[];
  onSaved: () => Promise<void>;
}> = ({ bundle, reference, accreditations, equipmentLibrary, onSaved }) => {
  const { activeCompany } = useAuth();
  const d = bundle.design;

  const [designForm, setDesignForm] = useState({
    panel_model: d?.panel_model || '',
    panel_qty: d?.panel_qty || DEFAULT_DESIGN_FORM.panel_qty,
    panel_kw_each: d?.panel_kw_each || DEFAULT_DESIGN_FORM.panel_kw_each,
    inverter_model: d?.inverter_model || '',
    inverter_kw: d?.inverter_kw || 5,
    inverter_qty: d?.inverter_qty || 1,
    battery_model: d?.battery_model || '',
    battery_kwh: d?.battery_kwh || 0,
    battery_qty: d?.battery_qty || 0,
    string_config: d?.string_config || '',
    export_limit_kw: d?.export_limit_kw ?? 5,
    single_line_diagram_url: d?.single_line_diagram_url || '',
    designer_id: d?.designer_id || '',
    designer_accreditation_no: d?.designer_accreditation_no || '',
    design_date: d?.design_date || new Date().toISOString().slice(0, 10),
  });

  const [quoteForm, setQuoteForm] = useState({
    panel_cost: 0,
    inverter_cost: 0,
    battery_cost: 0,
    labour_cost: 0,
    other_cost: 0,
    state_scheme_value: bundle.stateSchemes.reduce((s, sc) => s + (sc.eligible ? Number(sc.amount) : 0), 0),
    install_year: new Date().getFullYear() < 2026 ? 2026 : new Date().getFullYear(),
    // Optional expected install / certification date. When set, the live
    // STC calc prices at the CER factor in force on this date and the
    // install year follows it; when blank, STCs price as of 1 June of the
    // install year. A quote is priced before the install date exists, so
    // this is expected, not confirmed — the pre-lodgement re-check still
    // recomputes against the recorded install date before lodging.
    expected_install_date: '',
    valid_until: new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10),
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const computedSystemKw = round2(Number(designForm.panel_qty || 0) * Number(designForm.panel_kw_each || 0));

  const liveCalc = useMemo(() => {
    const pricingDate = resolveQuotePricingDate(
      Number(quoteForm.install_year),
      quoteForm.expected_install_date || null,
    );
    return calculateQuote({
      systemKw: computedSystemKw,
      batteryKwh: Number(designForm.battery_kwh || 0),
      panelCost: Number(quoteForm.panel_cost || 0),
      inverterCost: Number(quoteForm.inverter_cost || 0),
      batteryCost: Number(quoteForm.battery_cost || 0),
      labourCost: Number(quoteForm.labour_cost || 0),
      otherCost: Number(quoteForm.other_cost || 0),
      stateSchemeValue: Number(quoteForm.state_scheme_value || 0),
      stcPriceAud: activeCompany?.stc_price_aud !== null && activeCompany?.stc_price_aud !== undefined ? Number(activeCompany.stc_price_aud) : null,
      postcode: bundle.job.postcode,
      state: bundle.job.state,
      installYear: pricingDate.installYear,
      asOfDate: pricingDate.asOfDate,
      zoneRows: reference.zoneRatings,
      deemingRows: reference.deeming,
      batteryFactorRows: reference.batteryFactors,
    });
  }, [computedSystemKw, designForm.battery_kwh, quoteForm, activeCompany, bundle.job, reference]);

  const quotePriceBlocker = getQuotePriceBlocker(liveCalc);

  // The server refuses a quote when the CER reference data does not cover
  // the priced date (422) — the STC counts would silently be 0. Show the
  // same refusal live so the installer fixes the date before submitting.
  const referenceBlocker =
    liveCalc.missingReference.length > 0
      ? `Cannot create this quote: ${liveCalc.missingReference.join(', ')} reference data is not configured for ${liveCalc.asOfDate}. Add the reference rows in Settings, or pick a date within the configured CER schedule.`
      : null;

  const designers = accreditations.filter((a) => ['DESIGN', 'DESIGN_INSTALL'].includes(a.accreditation_type));
  const libraryPanels = equipmentLibrary.filter((e) => e.type === 'PANEL');
  const libraryInverters = equipmentLibrary.filter((e) => e.type === 'INVERTER');
  const libraryBatteries = equipmentLibrary.filter((e) => e.type === 'BATTERY');

  // The server refuses a quote without a saved design (422), so the
  // disabled button must name what is missing instead of staying silent.
  const quoteBlockers = getQuoteBlockers({
    hasSavedDesign: Boolean(bundle.design),
    panelModel: designForm.panel_model,
    inverterModel: designForm.inverter_model,
    designerAccreditationNo: designForm.designer_accreditation_no,
  });

  const designDirty = Boolean(
    bundle.design &&
      (designForm.panel_model !== (bundle.design.panel_model || '') ||
        Number(designForm.panel_qty) !== Number(bundle.design.panel_qty) ||
        Number(designForm.panel_kw_each) !== Number(bundle.design.panel_kw_each) ||
        designForm.inverter_model !== (bundle.design.inverter_model || '') ||
        Number(designForm.inverter_kw) !== Number(bundle.design.inverter_kw) ||
        designForm.battery_model !== (bundle.design.battery_model || '') ||
        Number(designForm.battery_kwh) !== Number(bundle.design.battery_kwh) ||
        designForm.designer_accreditation_no !== (bundle.design.designer_accreditation_no || ''))
  );

  const saveDesign = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = designSchema.safeParse({
      ...designForm,
      panel_qty: Number(designForm.panel_qty),
      panel_kw_each: Number(designForm.panel_kw_each),
      inverter_kw: Number(designForm.inverter_kw),
      inverter_qty: Number(designForm.inverter_qty),
      battery_kwh: Number(designForm.battery_kwh),
      battery_qty: Number(designForm.battery_qty),
      export_limit_kw: Number(designForm.export_limit_kw),
      designer_id: designForm.designer_id || null,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check system design fields.');
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/design`, { method: 'PUT', body: JSON.stringify(parsed.data) });
      setNotice(`System design saved (${computedSystemKw} kW).`);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save design.');
    } finally {
      setBusy(false);
    }
  };

  const createQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsed = createQuoteSchema.safeParse({
      panel_cost: Number(quoteForm.panel_cost),
      inverter_cost: Number(quoteForm.inverter_cost),
      battery_cost: Number(quoteForm.battery_cost),
      labour_cost: Number(quoteForm.labour_cost),
      other_cost: Number(quoteForm.other_cost),
      state_scheme_value: Number(quoteForm.state_scheme_value),
      install_year: Number(quoteForm.install_year),
      expected_install_date: quoteForm.expected_install_date || null,
      valid_until: quoteForm.valid_until,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check quote pricing inputs.');
      return;
    }
    if (referenceBlocker) {
      setError(referenceBlocker);
      return;
    }
    if (quotePriceBlocker) {
      setError(quotePriceBlocker);
      return;
    }
    setBusy(true);
    try {
      await apiFetch(`/jobs/${bundle.job.id}/quotes`, { method: 'POST', body: JSON.stringify(parsed.data) });
      setNotice('New quote version saved.');
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate quote.');
    } finally {
      setBusy(false);
    }
  };

  const updateQuoteStatus = async (quoteId: string, status: 'SENT' | 'ACCEPTED' | 'DECLINED') => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/quotes/${quoteId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update quote status.');
    } finally {
      setBusy(false);
    }
  };

  const sendAcceptanceLink = async (quoteId: string) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      const res = await apiFetch<{ acceptUrl: string; emailResult: { sent: boolean; reason?: string } | null }>(
        `/jobs/${bundle.job.id}/acceptance-links`,
        { method: 'POST', body: JSON.stringify({ purpose: 'QUOTE', quote_id: quoteId }) }
      );
      setNotice(
        res.emailResult?.sent
          ? 'Customer acceptance link emailed. It expires in 14 days and can be used once.'
          : `Acceptance link created (email not sent): ${res.acceptUrl}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create acceptance link.');
    } finally { setBusy(false); }
  };

  const emailQuote = async (quoteId: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ emailResult: { sent: boolean; reason?: string } }>(
        `/quotes/${quoteId}/send`,
        { method: 'POST' }
      );
      if (res.emailResult.sent) {
        setNotice('Quote PDF emailed to customer.');
        await onSaved();
      } else {
        setError(res.emailResult.reason || 'Could not email quote.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to email quote.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>
      )}
      {notice && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          {notice}
        </div>
      )}

      {/* System Design Section */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-4 mb-5">
          <div>
            <h3 className="text-base font-bold text-[#0B1F3A]">System Design Specification</h3>
            <p className="text-xs text-slate-500">
              Auto-calculates system kW from panel quantity x wattage. Pick from Equipment Library or enter CEC model.
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">Calculated System Size</p>
            <p className="text-xl font-bold font-mono text-[#0B1F3A] tabular-nums">{computedSystemKw} kW</p>
          </div>
        </div>

        {(!bundle.design || designDirty) && (
          <div className="mb-5 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950" role="alert">
            <p className="font-bold">{bundle.design ? 'Unsaved design changes' : 'Design not saved — draft only'}</p>
            <p className="mt-0.5 text-xs">
              {bundle.design
                ? 'Your edits are not saved yet. Press “Save System Design” before creating a quote or acceptance link.'
                : 'The size and STC figures below are a draft. Press “Save System Design” first — then create a quote, then send the customer acceptance link.'}
            </p>
          </div>
        )}

        <form onSubmit={saveDesign} className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {libraryPanels.length > 0 && (
            <div className="sm:col-span-3">
              <label htmlFor="design-quick-fill-panel-from-equipment-library" className="block text-xs font-semibold text-slate-600 mb-1">Quick-fill Panel from Equipment Library</label>
              <select id="design-quick-fill-panel-from-equipment-library"
                onChange={(e) => {
                  const item = libraryPanels.find((p) => p.id === e.target.value);
                  if (item) {
                    setDesignForm((prev) => ({
                      ...prev,
                      panel_model: `${item.brand} ${item.model}`,
                      panel_kw_each: Number(item.capacity_value),
                    }));
                    setQuoteForm((prev) => ({
                      ...prev,
                      panel_cost: round2(Number(item.unit_cost_aud) * Number(designForm.panel_qty || 1)),
                    }));
                  }
                }}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="">Choose from library (optional)...</option>
                {libraryPanels.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.brand} {p.model} ({p.capacity_value} kW) — {formatAud(p.unit_cost_aud)}/ea
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="design-panel-brand-and-model" className="block text-xs font-semibold text-slate-700 mb-1">Panel Brand &amp; Model *</label>
            <input id="design-panel-brand-and-model"
              required
              value={designForm.panel_model}
              onChange={(e) => setDesignForm({ ...designForm, panel_model: e.target.value })}
              placeholder="Panel model"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="design-panel-quantity" className="block text-xs font-semibold text-slate-700 mb-1">Panel Quantity *</label>
            <input id="design-panel-quantity"
              type="number"
              min={1}
              required
              value={designForm.panel_qty}
              onChange={(e) => setDesignForm({ ...designForm, panel_qty: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="design-panel-kw-each" className="block text-xs font-semibold text-slate-700 mb-1">Panel kW Each *</label>
            <input id="design-panel-kw-each"
              type="number"
              step="0.005"
              min={0.1}
              required
              value={designForm.panel_kw_each}
              onChange={(e) => setDesignForm({ ...designForm, panel_kw_each: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="design-inverter-model" className="block text-xs font-semibold text-slate-700 mb-1">Inverter Model *</label>
            <input id="design-inverter-model"
              required
              list="inv-models"
              value={designForm.inverter_model}
              onChange={(e) => setDesignForm({ ...designForm, inverter_model: e.target.value })}
              placeholder="Inverter model"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <datalist id="inv-models">
              {libraryInverters.map((i) => (
                <option key={i.id} value={`${i.brand} ${i.model}`} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="design-inverter-rating-kw" className="block text-xs font-semibold text-slate-700 mb-1">Inverter Rating (kW) *</label>
            <input id="design-inverter-rating-kw"
              type="number"
              step="0.1"
              min={0.5}
              required
              value={designForm.inverter_kw}
              onChange={(e) => setDesignForm({ ...designForm, inverter_kw: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="design-inverter-qty" className="block text-xs font-semibold text-slate-700 mb-1">Inverter Qty *</label>
            <input id="design-inverter-qty"
              type="number"
              min={1}
              required
              value={designForm.inverter_qty}
              onChange={(e) => setDesignForm({ ...designForm, inverter_qty: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="design-battery-model-optional" className="block text-xs font-semibold text-slate-700 mb-1">Battery Model (optional)</label>
            <input id="design-battery-model-optional"
              list="bat-models"
              value={designForm.battery_model}
              onChange={(e) => setDesignForm({ ...designForm, battery_model: e.target.value })}
              placeholder="Battery model (optional)"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
            <datalist id="bat-models">
              {libraryBatteries.map((b) => (
                <option key={b.id} value={`${b.brand} ${b.model}`} />
              ))}
            </datalist>
          </div>
          <div>
            <label htmlFor="design-battery-usable-capacity-kwh" className="block text-xs font-semibold text-slate-700 mb-1">Battery Usable Capacity (kWh)</label>
            <input id="design-battery-usable-capacity-kwh"
              type="number"
              step="0.1"
              min={0}
              value={designForm.battery_kwh}
              onChange={(e) => setDesignForm({ ...designForm, battery_kwh: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="design-battery-qty" className="block text-xs font-semibold text-slate-700 mb-1">Battery Qty</label>
            <input id="design-battery-qty"
              type="number"
              min={0}
              value={designForm.battery_qty}
              onChange={(e) => setDesignForm({ ...designForm, battery_qty: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label htmlFor="design-string-configuration" className="block text-xs font-semibold text-slate-700 mb-1">String Configuration</label>
            <input id="design-string-configuration"
              value={designForm.string_config}
              onChange={(e) => setDesignForm({ ...designForm, string_config: e.target.value })}
              placeholder="String and MPPT layout"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label htmlFor="design-export-limit-kw" className="block text-xs font-semibold text-slate-700 mb-1">Export Limit (kW)</label>
            <input id="design-export-limit-kw"
              type="number"
              step="0.5"
              min={0}
              value={designForm.export_limit_kw}
              onChange={(e) => setDesignForm({ ...designForm, export_limit_kw: Number(e.target.value) })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="design-design-date" className="block text-xs font-semibold text-slate-700 mb-1">Design Date *</label>
            <AuDateInput id="design-design-date" required value={designForm.design_date} onChange={(v) => setDesignForm({ ...designForm, design_date: v })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
          </div>

          <div>
            <label htmlFor="design-saa-accredited-designer" className="block text-xs font-semibold text-slate-700 mb-1">SAA Accredited Designer</label>
            <select id="design-saa-accredited-designer"
              value={designForm.designer_id}
              onChange={(e) => {
                const acc = designers.find((a) => a.id === e.target.value);
                setDesignForm({
                  ...designForm,
                  designer_id: e.target.value,
                  designer_accreditation_no: acc ? acc.saa_accreditation_no : designForm.designer_accreditation_no,
                });
              }}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">Select from Settings...</option>
              {designers.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.full_name} ({a.saa_accreditation_no})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="design-designer-saa-acc-no" className="block text-xs font-semibold text-slate-700 mb-1">Designer SAA Acc. No. *</label>
            <input id="design-designer-saa-acc-no"
              required
              value={designForm.designer_accreditation_no}
              onChange={(e) => setDesignForm({ ...designForm, designer_accreditation_no: e.target.value })}
              placeholder="SAA accreditation number"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label htmlFor="design-sld-reference-url" className="block text-xs font-semibold text-slate-700 mb-1">SLD Reference / URL</label>
            <input id="design-sld-reference-url"
              value={designForm.single_line_diagram_url}
              onChange={(e) => setDesignForm({ ...designForm, single_line_diagram_url: e.target.value })}
              placeholder="SLD document reference"
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="sm:col-span-3 flex justify-end pt-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-md bg-[#0B1F3A] px-5 py-2 text-sm font-semibold text-white hover:bg-[#132C4E] disabled:opacity-50"
            >
              {busy ? 'Saving...' : 'Save System Design'}
            </button>
          </div>
        </form>
      </div>

      {/* Quote Engine Section */}
      <div className="rounded-lg border border-slate-200 bg-white p-6">
        <div className="border-b border-slate-200 pb-4 mb-5">
          <h3 className="text-base font-bold text-[#0B1F3A]">Quote &amp; CER STC Calculation</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Zone rating and deeming period are looked up live from Reference Data for postcode {bundle.job.postcode} ({bundle.job.state}).
          </p>
        </div>

        <form onSubmit={createQuote} className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="design-panels-cost-aud" className="block text-xs font-semibold text-slate-700 mb-1">Panels Cost (AUD)</label>
              <input id="design-panels-cost-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.panel_cost}
                onChange={(e) => setQuoteForm({ ...quoteForm, panel_cost: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-inverter-cost-aud" className="block text-xs font-semibold text-slate-700 mb-1">Inverter Cost (AUD)</label>
              <input id="design-inverter-cost-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.inverter_cost}
                onChange={(e) => setQuoteForm({ ...quoteForm, inverter_cost: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-battery-cost-aud" className="block text-xs font-semibold text-slate-700 mb-1">Battery Cost (AUD)</label>
              <input id="design-battery-cost-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.battery_cost}
                onChange={(e) => setQuoteForm({ ...quoteForm, battery_cost: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-labour-and-compliance-aud" className="block text-xs font-semibold text-slate-700 mb-1">Labour &amp; Compliance (AUD)</label>
              <input id="design-labour-and-compliance-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.labour_cost}
                onChange={(e) => setQuoteForm({ ...quoteForm, labour_cost: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-other-site-adders-aud" className="block text-xs font-semibold text-slate-700 mb-1">Other / Site Adders (AUD)</label>
              <input id="design-other-site-adders-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.other_cost}
                onChange={(e) => setQuoteForm({ ...quoteForm, other_cost: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-state-scheme-incentive-aud" className="block text-xs font-semibold text-slate-700 mb-1">State Scheme Incentive (AUD)</label>
              <input id="design-state-scheme-incentive-aud"
                type="number"
                step="0.01"
                min={0}
                value={quoteForm.state_scheme_value}
                onChange={(e) => setQuoteForm({ ...quoteForm, state_scheme_value: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label htmlFor="design-install-year-cer-deeming" className="block text-xs font-semibold text-slate-700 mb-1">Install Year (CER Deeming)</label>
              <input id="design-install-year-cer-deeming"
                type="number"
                min={2026}
                max={2035}
                value={quoteForm.install_year}
                disabled={Boolean(quoteForm.expected_install_date)}
                title={quoteForm.expected_install_date ? 'Set from the expected install date below.' : undefined}
                onChange={(e) => setQuoteForm({ ...quoteForm, install_year: Number(e.target.value) })}
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label htmlFor="design-expected-install-date" className="block text-xs font-semibold text-slate-700 mb-1">Expected Install / Certification Date (optional)</label>
              <AuDateInput id="design-expected-install-date" value={quoteForm.expected_install_date} onChange={(v) => setQuoteForm({ ...quoteForm, expected_install_date: v, install_year: v ? Number(v.slice(0, 4)) : quoteForm.install_year })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
              <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                When set, STCs are priced at the CER factor in force on this date — the install year above
                follows it. When blank, STCs are priced as of 1 June of the install year. The battery
                factor steps down on fixed dates, so a February install prices very differently from a
                June one. This is expected, not confirmed; the pre-lodgement check recomputes against
                the recorded install date before lodging.
              </p>
            </div>
            <div>
              <label htmlFor="design-quote-valid-until" className="block text-xs font-semibold text-slate-700 mb-1">Quote Valid Until *</label>
              <AuDateInput id="design-quote-valid-until" required value={quoteForm.valid_until} onChange={(v) => setQuoteForm({ ...quoteForm, valid_until: v })} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono" />
            </div>
          </div>

          {/* Live Transparent Formula Breakdown */}
          <div className="lg:col-span-5 rounded-md border border-slate-200 bg-slate-50 p-5 flex flex-col justify-between">
            <div className="space-y-3 text-sm">
              <p className="text-xs font-bold text-[#0B1F3A]">Live STC &amp; Pricing Breakdown</p>
              <div className="rounded border border-slate-200 bg-white p-3 font-mono text-xs text-slate-800 space-y-1">
                <div>Solar: {liveCalc.solarFormula}</div>
                {Number(designForm.battery_kwh) > 0 && <div>Battery: {liveCalc.batteryFormula}</div>}
                <div className="text-slate-500">
                  CER Zone {liveCalc.zone ?? '—'} (Rating {liveCalc.zoneRating ?? '—'}) · Deeming {liveCalc.deemingYears ?? '—'} yrs
                </div>
                <div className="text-slate-500">
                  Priced as of {liveCalc.asOfDate}
                  {quoteForm.expected_install_date ? ' — expected install date' : ' — 1 June of install year'}
                </div>
              </div>

              <div className="space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-600">Gross Subtotal</span>
                  <span className="font-mono font-semibold">{formatAud(liveCalc.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-600">Solar STCs ({liveCalc.stcCount})</span>
                  <span className="font-mono text-emerald-700">
                    {liveCalc.stcPricePending ? 'STC value to be confirmed' : `-${formatAud(liveCalc.stcValue)}`}
                  </span>
                </div>
                {liveCalc.batteryStcCount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">Battery STCs ({liveCalc.batteryStcCount})</span>
                    <span className="font-mono text-emerald-700">
                      {liveCalc.stcPricePending ? 'STC value to be confirmed' : `-${formatAud(liveCalc.batteryStcValue)}`}
                    </span>
                  </div>
                )}
                {liveCalc.stateSchemeValue > 0 && (
                  <div className="flex justify-between">
                    <span className="text-slate-600">State Scheme</span>
                    <span className="font-mono text-emerald-700">-{formatAud(liveCalc.stateSchemeValue)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-[#0B1F3A]">
                  <span>Total Payable</span>
                  <span className="font-mono">{formatAud(liveCalc.totalPayable)}</span>
                </div>
              </div>

              {liveCalc.stcPricePending && (
                <p className="text-[11px] text-amber-800">
                  Admin STC trader price is not set yet in Settings. STCs are counted, and dollar discount shows “STC value to be confirmed”.
                </p>
              )}
            </div>

            {bundle.design && quotePriceBlocker && (
              <p className="mt-5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {quotePriceBlocker}
              </p>
            )}
            {bundle.design && referenceBlocker && (
              <p className="mt-5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                {referenceBlocker}
              </p>
            )}
            {!bundle.design && (
              <p className="mt-5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Create Quote is disabled until the system design is saved — press “Save System Design”
                above.
                {quoteBlockers.length > 0
                  ? ` Still missing: ${quoteBlockers.join(', ')}.`
                  : ''}
              </p>
            )}
            <button
              type="submit"
              disabled={busy || !bundle.design || Boolean(quotePriceBlocker) || Boolean(referenceBlocker)}
              title={
                !bundle.design
                  ? 'Save the system design first to create a quote.'
                  : (referenceBlocker ?? quotePriceBlocker ?? undefined)
              }
              className="mt-5 w-full inline-flex items-center justify-center gap-2 rounded-md bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <FilePlus2 className="h-4 w-4" />
              Create Quote Version v{(bundle.quotes[0]?.version ?? 0) + 1}
            </button>
          </div>
        </form>

        {/* Version History */}
        <div className="mt-8 border-t border-slate-200 pt-5">
          <h4 className="text-sm font-bold text-[#0B1F3A] mb-3">Quote Versions &amp; Customer Acceptance ({bundle.quotes.length})</h4>
          {bundle.quotes.length === 0 ? (
            <div className="rounded-md border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              <p className="font-bold text-[#0B1F3A]">Customer acceptance link — next steps</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4">
                <li>{bundle.design ? 'System design saved ✓' : 'Save the system design above'}</li>
                <li>Create a quote version</li>
                <li>Use “Send Customer Acceptance Link” on that quote version</li>
              </ol>
            </div>
          ) : (
            <>
            {/* Jan 2027 step-down: open battery quotes only. The install date
                is the confirmed install date, or the scheduled date, or the
                expected install date entered on the open quote when neither
                exists yet. Prices are never changed here. */}
            {(() => {
              const openBatteryQuote = bundle.quotes.find(
                (q) => (q.status === 'DRAFT' || q.status === 'SENT') && q.battery_stc_count > 0,
              );
              if (!openBatteryQuote) return null;
              const installDate = bundle.install?.install_date?.slice(0, 10) || null;
              const expectedDate =
                openBatteryQuote.calculation_breakdown_json?.expectedInstallDate?.slice(0, 10) || null;
              const scheduledDate =
                bundle.job.scheduled_date?.slice(0, 10) || expectedDate || null;
              return (
                <div className="mb-3">
                  <Jan2027DeadlineBanner
                    batteryKwh={Number(bundle.design?.battery_kwh || 0)}
                    installDate={installDate || scheduledDate}
                    dateKind={installDate ? 'install' : 'scheduled'}
                    jobId={bundle.job.id}
                    jobNumber={bundle.job.job_number}
                  />
                </div>
              );
            })()}
            <p className="mb-3 text-xs text-slate-600">
              To get customer-signed acceptance, use <strong>Send Customer Acceptance Link</strong> on a quote version below.
            </p>
            <div className="space-y-3">
              {bundle.quotes.map((q) => (
                <div
                  key={q.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-md border border-slate-200 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2.5 text-sm">
                      <span className="font-mono font-bold text-[#0B1F3A]">Version v{q.version}</span>
                      <span className="text-slate-300">·</span>
                      <StatusText status={q.status} />
                      <span className="text-slate-300">·</span>
                      <span className="font-mono font-semibold tabular-nums">{formatAud(q.total_payable)}</span>
                    </div>
                    <p className="mt-1 text-xs font-mono text-slate-500">
                      {q.calculation_breakdown_json?.solarFormula} · Valid until {formatDateAU(q.valid_until)}
                      {q.status === 'ACCEPTED' && q.accepted_via
                        ? ` · Accepted via ${q.accepted_via === 'CUSTOMER_LINK' ? 'customer link' : 'staff-recorded'}`
                        : ''}
                      {q.snapshot_hash ? ` · Snapshot ${String(q.snapshot_hash).slice(0, 12)}…` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadProtectedPdf(`/quotes/${q.id}/pdf`, `Quote-${bundle.job.job_number}-v${q.version}.pdf`)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Quote PDF
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => emailQuote(q.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      <Mail className="h-3.5 w-3.5" />
                      Email Quote
                    </button>
                    {q.status === 'DRAFT' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQuoteStatus(q.id, 'SENT')}
                        className="inline-flex items-center gap-1 rounded-md bg-[#0B1F3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#132C4E]"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Mark Sent
                      </button>
                    )}
                    {q.status !== 'ACCEPTED' && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => sendAcceptanceLink(q.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Send Customer Acceptance Link
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => updateQuoteStatus(q.id, 'ACCEPTED')}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-700 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Record Staff Acceptance
                        </button>
                      </>
                    )}
                    {q.status === 'SENT' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => updateQuoteStatus(q.id, 'DECLINED')}
                        className="inline-flex items-center gap-1 rounded-md border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        Decline
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

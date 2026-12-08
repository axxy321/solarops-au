import {
  Accreditation,
  FORCED_INSTALL_PHOTO_CATEGORIES,
  requiredStcPhotoCategories,
  JOB_STAGE_ORDER,
  JobBundle,
  JobStatus,
  PhaseType,
  ReferenceBatteryFactor,
  ReferenceDeeming,
  ReferenceDnsp,
  ReferenceZoneRating,
  StcValidationItem,
  UserRole,
} from './types.ts';
import { surveyCompletionBlockers } from './validators.ts';

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function isEffectiveOnDate(effectiveFrom: string, effectiveTo: string | null, onDate: string): boolean {
  if (onDate < effectiveFrom) return false;
  if (effectiveTo && onDate > effectiveTo) return false;
  return true;
}

/**
 * Looks up CER zone rating strictly from reference_zone_ratings rows (never hardcoded).
 * Prefers longest matching postcode prefix, then falls back to state code.
 */export function lookupZoneRating(
  postcode: string,
  state: string,
  rows: ReferenceZoneRating[],
  onDate: string = new Date().toISOString().slice(0, 10)
): ReferenceZoneRating | null {
  const cleanPostcode = postcode.trim();
  const cleanState = state.trim().toUpperCase();
  const active = rows.filter((r) => isEffectiveOnDate(r.effective_from, r.effective_to, onDate));

  const postcodeMatches = active
    .filter((r) => /^\d+$/.test(r.postcode_prefix_or_state) && cleanPostcode.startsWith(r.postcode_prefix_or_state))
    .sort((a, b) => b.postcode_prefix_or_state.length - a.postcode_prefix_or_state.length);

  if (postcodeMatches.length > 0) {
    return postcodeMatches[0];
  }

  const stateMatch = active.find((r) => r.postcode_prefix_or_state.toUpperCase() === cleanState);
  return stateMatch ?? null;
}

/**
 * Looks up CER deeming years strictly from reference_deeming rows (never hardcoded).
 */
export function lookupDeemingYears(
  installYear: number,
  rows: ReferenceDeeming[],
  onDate?: string
): ReferenceDeeming | null {
  const dateCheck = onDate ?? `${installYear}-06-01`;
  const exact = rows.find(
    (r) => r.install_year === installYear && isEffectiveOnDate(r.effective_from, r.effective_to, dateCheck)
  );
  if (exact) return exact;
  return rows.find((r) => r.install_year === installYear) ?? null;
}

/**
 * Looks up active battery STC factor strictly from reference_battery_factors rows.
 */
export function lookupBatteryFactor(
  rows: ReferenceBatteryFactor[],
  onDate: string = new Date().toISOString().slice(0, 10)
): ReferenceBatteryFactor | null {
  const active = rows
    .filter((r) => isEffectiveOnDate(r.effective_from, r.effective_to, onDate))
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return active[0] ?? null;
}

export interface ReferenceHealthSummary {
  zoneRows: number;
  deemingRows: number;
  batteryFactorRows: number;
  /** Battery factor in force on the given date, or null when no row covers it (quotes cannot price batteries). */
  batteryFactorToday: { stcPerKwh: number; effectiveFrom: string; effectiveTo: string | null } | null;
  /** Next scheduled battery factor step-down after the given date, or null when the schedule ends. */
  nextBatteryStepDown: { effectiveFrom: string; stcPerKwh: number } | null;
}

/**
 * Reference-data freshness for /api/health: row counts plus the battery
 * factor in force today and the next step-down. Pure function over the
 * reference rows — no DB, no env. A missing factor row is reported as
 * null, never invented: it means battery quotes cannot be priced.
 */
export function summarizeReferenceHealth(
  zoneRows: ReferenceZoneRating[],
  deemingRows: ReferenceDeeming[],
  batteryFactorRows: ReferenceBatteryFactor[],
  today: string = new Date().toISOString().slice(0, 10),
): ReferenceHealthSummary {
  const current = lookupBatteryFactor(batteryFactorRows, today);
  const later = batteryFactorRows
    .filter((r) => r.effective_from > today)
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from));
  return {
    zoneRows: zoneRows.length,
    deemingRows: deemingRows.length,
    batteryFactorRows: batteryFactorRows.length,
    batteryFactorToday: current
      ? { stcPerKwh: current.stc_per_kwh, effectiveFrom: current.effective_from, effectiveTo: current.effective_to }
      : null,
    nextBatteryStepDown: later[0]
      ? { effectiveFrom: later[0].effective_from, stcPerKwh: later[0].stc_per_kwh }
      : null,
  };
}

/**
 * Calculates Solar STCs: FLOOR(system_kw * zone_rating * deeming_years).
 */
export function calculateSolarStcs(
  systemKw: number,
  zoneRating: number,
  deemingYears: number
): { stcCount: number; formula: string } {
  const raw = systemKw * zoneRating * deemingYears;
  const stcCount = Math.floor(Math.max(0, raw));
  const formula = `${systemKw} kW x ${zoneRating} x ${deemingYears} = ${stcCount} STCs`;
  return { stcCount, formula };
}

/**
 * Calculates Battery STCs using DB-stored factor & tiered kWh rules.
 */
export function calculateBatteryStcs(
  batteryKwh: number,
  factorRow: ReferenceBatteryFactor | null
): { batteryStcCount: number; formula: string } {
  if (batteryKwh <= 0 || !factorRow) {
    return {
      batteryStcCount: 0,
      formula: batteryKwh <= 0 ? 'No battery included' : 'Battery reference factor not configured',
    };
  }

  const tiers = [...(factorRow.max_kwh_tier_rules_json ?? [])].sort((a, b) => a.upToKwh - b.upToKwh);
  if (tiers.length === 0) {
    const count = Math.floor(batteryKwh * factorRow.stc_per_kwh);
    return {
      batteryStcCount: count,
      formula: `${batteryKwh} kWh x ${factorRow.stc_per_kwh} = ${count} Battery STCs`,
    };
  }

  let prevLimit = 0;
  let totalRaw = 0;
  const parts: string[] = [];

  for (const tier of tiers) {
    if (batteryKwh <= prevLimit) break;
    const bracketKwh = Math.min(batteryKwh, tier.upToKwh) - prevLimit;
    if (bracketKwh > 0) {
      totalRaw += bracketKwh * factorRow.stc_per_kwh * tier.multiplier;
      parts.push(`${round2(bracketKwh)} kWh x ${factorRow.stc_per_kwh} x ${tier.multiplier}`);
    }
    prevLimit = tier.upToKwh;
  }

  const batteryStcCount = Math.floor(Math.max(0, totalRaw));
  return {
    batteryStcCount,
    formula: `${parts.join(' + ')} = ${batteryStcCount} Battery STCs`,
  };
}

export interface QuoteCalcInput {
  systemKw: number;
  batteryKwh: number;
  panelCost: number;
  inverterCost: number;
  batteryCost: number;
  labourCost: number;
  otherCost: number;
  stateSchemeValue: number;
  stcPriceAud: number | null;
  postcode: string;
  state: string;
  installYear: number;
  zoneRows: ReferenceZoneRating[];
  deemingRows: ReferenceDeeming[];
  batteryFactorRows: ReferenceBatteryFactor[];
  asOfDate?: string;
}

export interface QuoteCalcOutput {
  subtotal: number;
  stcCount: number;
  stcValue: number;
  batteryStcCount: number;
  batteryStcValue: number;
  stateSchemeValue: number;
  totalDiscount: number;
  totalPayable: number;
  stcPricePending: boolean;
  zone: number | null;
  zoneRating: number | null;
  deemingYears: number | null;
  solarFormula: string;
  batteryFormula: string;
  /** The date the STCs were priced as of: the expected install date when one was given, else 1 June of the install year. */
  asOfDate: string;
  /**
   * Reference rows missing for the priced date (empty when fully priced).
   * Entries are 'CER zone rating', 'CER deeming years' and/or 'battery STC
   * factor'. A quote must not be saved while this is non-empty: the STC
   * counts would silently be 0 for the missing piece.
   */
  missingReference: string[];
}

/**
 * Resolve the date a quote's STCs are priced as of. An expected install /
 * certification date, when the installer entered one, is the precise fact:
 * it sets both the as-of date and the install year (the battery factor
 * steps down on fixed dates, so the year alone can price the wrong
 * factor). Without a date, quotes price as of 1 June of the install year,
 * the same mid-year fallback the pre-lodgement re-check uses.
 */
export function resolveQuotePricingDate(
  installYear: number,
  expectedInstallDate?: string | null,
): { installYear: number; asOfDate: string } {
  const date = (expectedInstallDate || '').slice(0, 10) || null;
  if (!date) return { installYear, asOfDate: `${installYear}-06-01` };
  return { installYear: Number(date.slice(0, 4)), asOfDate: date };
}

/**
 * A quote version must never be saved at $0.00. Returns the blocker
 * message when the system price (subtotal) or Total Payable after
 * STC/scheme discounts is zero or negative, else null.
 */
export function getQuotePriceBlocker(calc: { subtotal: number; totalPayable: number }): string | null {
  if (!(calc.subtotal > 0)) {
    return 'Enter a positive system price before creating a quote — add panel, inverter, battery, labour or other costs so the quote is not $0.00.';
  }
  if (!(calc.totalPayable > 0)) {
    return 'Total Payable is $0.00 after STC/scheme discounts — increase the system price or reduce the discounts before creating a quote.';
  }
  return null;
}

export function calculateQuote(input: QuoteCalcInput): QuoteCalcOutput {
  const asOf = input.asOfDate ?? `${input.installYear}-06-01`;
  const zoneRow = lookupZoneRating(input.postcode, input.state, input.zoneRows, asOf);
  const deemingRow = lookupDeemingYears(input.installYear, input.deemingRows, asOf);
  const batteryRow = lookupBatteryFactor(input.batteryFactorRows, asOf);

  const solarCalc =
    zoneRow && deemingRow
      ? calculateSolarStcs(input.systemKw, Number(zoneRow.rating), Number(deemingRow.deeming_years))
      : {
          stcCount: 0,
          formula: 'Missing CER zone or deeming reference data',
        };

  const batteryCalc = calculateBatteryStcs(input.batteryKwh, batteryRow);

  const missingReference: string[] = [];
  if (!zoneRow) missingReference.push('CER zone rating');
  if (!deemingRow) missingReference.push('CER deeming years');
  if (input.batteryKwh > 0 && !batteryRow) missingReference.push('battery STC factor');

  const subtotal = round2(
    input.panelCost + input.inverterCost + input.batteryCost + input.labourCost + input.otherCost
  );

  const stcPricePending = input.stcPriceAud === null || Number.isNaN(input.stcPriceAud);
  const stcValue = stcPricePending ? 0 : round2(solarCalc.stcCount * (input.stcPriceAud ?? 0));
  const batteryStcValue = stcPricePending ? 0 : round2(batteryCalc.batteryStcCount * (input.stcPriceAud ?? 0));
  const stateSchemeValue = round2(Math.max(0, input.stateSchemeValue));
  const totalDiscount = round2(stcValue + batteryStcValue + stateSchemeValue);
  const totalPayable = round2(Math.max(0, subtotal - totalDiscount));

  return {
    subtotal,
    stcCount: solarCalc.stcCount,
    stcValue,
    batteryStcCount: batteryCalc.batteryStcCount,
    batteryStcValue,
    stateSchemeValue,
    totalDiscount,
    totalPayable,
    stcPricePending,
    zone: zoneRow ? Number(zoneRow.zone) : null,
    zoneRating: zoneRow ? Number(zoneRow.rating) : null,
    deemingYears: deemingRow ? Number(deemingRow.deeming_years) : null,
    solarFormula: solarCalc.formula,
    batteryFormula: batteryCalc.formula,
    asOfDate: asOf,
    missingReference,
  };
}

/**
 * Evaluates DNSP export limit strictly against reference_dnsps table.
 */
export function evaluateDnspExportLimit(
  requestedExportKw: number,
  phaseType: PhaseType,
  dnspRef: ReferenceDnsp | null
): {
  standardLimitKw: number | null;
  requiresAssessment: boolean;
  warning: string | null;
} {
  if (!dnspRef) {
    return {
      standardLimitKw: null,
      requiresAssessment: false,
      warning: 'Select a DNSP from the reference directory to evaluate export limits.',
    };
  }

  const standardLimitKw =
    phaseType === 'THREE'
      ? Number(dnspRef.standard_export_limit_three_kw)
      : Number(dnspRef.standard_export_limit_single_kw);

  if (requestedExportKw > standardLimitKw) {
    return {
      standardLimitKw,
      requiresAssessment: true,
      warning: 'Requires assessment, typical 40 to 65 business days',
    };
  }

  return {
    standardLimitKw,
    requiresAssessment: false,
    warning: null,
  };
}

/**
 * Case-insensitive trimmed serial number duplicate check.
 */
export function isDuplicateSerial(existingSerials: string[], candidateSerial: string): boolean {
  const normalized = candidateSerial.trim().toUpperCase();
  if (!normalized) return false;
  return existingSerials.some((s) => s.trim().toUpperCase() === normalized);
}

/**
 * Suggests the DNSP for an Australian postcode from the networks' published
 * service areas. This is a DEFAULT for the job form only — the installer can
 * always pick a different DNSP, and export limits are still evaluated
 * strictly against the reference_dnsps table (see evaluateDnspExportLimit).
 *
 * Ranges are the well-established postcode footprints, not a full
 * network-boundary table: Sydney metro/Central Coast/Hunter = Ausgrid;
 * Greater Western Sydney/Illawarra/South Coast/Blue Mountains = Endeavour
 * Energy; regional NSW = Essential Energy; South East Queensland = Energex;
 * rest of QLD = Ergon Energy; SA = SA Power Networks; Melbourne CBD/inner
 * = CitiPower; Geelong/Ballarat = Powercor; south-east Melbourne = United
 * Energy; outer east VIC = AusNet Services; ACT = Evoenergy; TAS =
 * TasNetworks; WA = Western Power. Postcodes outside the listed ranges
 * (including all of VIC outside the anchors and the NT, which has no DNSP
 * in the reference directory) return null so the caller falls back to the
 * first DNSP for the state instead of guessing.
 */
export function suggestDnspForPostcode(
  postcode: string,
  dnsps: Array<{ dnsps_name: string; state: string }>
): string | null {
  const pc = Number.parseInt((postcode || '').trim(), 10);
  if (!Number.isFinite(pc)) return null;
  const wanted = suggestDnspNameForPostcode(pc);
  if (!wanted) return null;
  return dnsps.some((d) => d.dnsps_name === wanted) ? wanted : null;
}

function suggestDnspNameForPostcode(pc: number): string | null {
  const inRange = (ranges: Array<[number, number]>) =>
    ranges.some(([lo, hi]) => pc >= lo && pc <= hi);
  // NSW — Ausgrid: Sydney metro east/north, Sutherland Shire, Central Coast, Hunter.
  if (inRange([[2000, 2082], [2084, 2114], [2232, 2234], [2250, 2263], [2280, 2338]])) return 'Ausgrid';
  // NSW — Endeavour Energy: Greater Western Sydney, Illawarra, South Coast, Blue Mountains.
  if (inRange([[2115, 2231], [2500, 2530], [2540, 2570], [2745, 2786]])) return 'Endeavour Energy';
  // ACT — Evoenergy. Checked BEFORE the NSW fallback below: ACT postcodes
  // (2600–2620, 2900–2914) sit numerically inside the NSW 2000–2999 range.
  if (inRange([[2600, 2620], [2900, 2914]])) return 'Evoenergy';
  // NSW — everything else in the state is regional Essential Energy.
  if (pc >= 2000 && pc <= 2999) return 'Essential Energy';
  // QLD — Energex: Brisbane / Gold Coast / Sunshine Coast / Ipswich.
  if (inRange([[4000, 4207], [4210, 4228], [4300, 4306], [4500, 4551]])) return 'Energex';
  if (pc >= 4000 && pc <= 4999) return 'Ergon Energy';
  // SA, TAS, WA — single network per state.
  if (pc >= 5000 && pc <= 5999) return 'SA Power Networks';
  if (pc >= 7000 && pc <= 7999) return 'TasNetworks';
  if (pc >= 6000 && pc <= 6999) return 'Western Power';
  // VIC — only the well-established anchors; the five VIC networks
  // interleave too finely for a range table (a finer postcode table
  // belongs in reference data, not code).
  if (pc >= 3000 && pc <= 3121) return 'CitiPower';
  if (pc >= 3145 && pc <= 3207) return 'United Energy';
  if (pc >= 3214 && pc <= 3355) return 'Powercor';
  if (pc >= 3800 && pc <= 3999) return 'AusNet Services';
  return null;
}

/**
 * NETCC complaint business-day deadline calculator (skips weekends).
 */
export function addBusinessDays(startDate: Date, businessDays: number): Date {
  const result = new Date(startDate.getTime());
  let added = 0;
  while (added < businessDays) {
    result.setDate(result.getDate() + 1);
    const day = result.getDay();
    if (day !== 0 && day !== 6) {
      added += 1;
    }
  }
  return result;
}

export function getAccreditationExpiryStatus(
  expiryDate: string,
  now: Date = new Date()
): { status: 'EXPIRED' | 'EXPIRING_SOON' | 'VALID'; daysRemaining: number } {
  const expiry = new Date(`${expiryDate}T23:59:59`);
  const diffMs = expiry.getTime() - now.getTime();
  const dayMs = 1000 * 60 * 60 * 24;
  // Ceil for future dates (part-day counts as a remaining day), floor for
  // past dates — Math.ceil(-0.5) is -0, which is NOT < 0, so a plain ceil
  // would report an accreditation expired yesterday as EXPIRING_SOON.
  const daysRemaining = diffMs < 0 ? Math.floor(diffMs / dayMs) : Math.ceil(diffMs / dayMs);
  if (diffMs < 0) return { status: 'EXPIRED', daysRemaining };
  if (daysRemaining <= 30) return { status: 'EXPIRING_SOON', daysRemaining };
  return { status: 'VALID', daysRemaining };
}

/**
 * Comprehensive STC Evidence Pack validation checklist (PASS / FAIL per item).
 */
export function evaluateStcEvidencePack(bundle: JobBundle): StcValidationItem[] {
  const items: StcValidationItem[] = [];
  const design = bundle.design;
  const install = bundle.install;
  const contract = bundle.contract;
  const dnsp = bundle.dnsp;
  const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED');

  // 1. Design & Designer Accreditation
  const hasDesign = Boolean(
    design &&
      design.system_kw > 0 &&
      design.panel_model &&
      design.panel_qty > 0 &&
      design.inverter_model &&
      design.designer_accreditation_no
  );
  items.push({
    key: 'design_complete',
    label: 'System Design & SAA Designer Accreditation',
    status: hasDesign ? 'PASS' : 'FAIL',
    detail: hasDesign
      ? `${design!.system_kw} kW · ${design!.panel_qty}x ${design!.panel_model} · SAA ${design!.designer_accreditation_no}`
      : 'Missing system design specs or SAA designer accreditation number.',
  });

  // 2. Accepted Quote & Signed Contract
  const hasContract = Boolean(acceptedQuote && contract && contract.signed_at && contract.signer_name);
  items.push({
    key: 'contract_signed',
    label: 'Accepted Quote & Customer Signed Contract',
    status: hasContract ? 'PASS' : 'FAIL',
    detail: hasContract
      ? `Signed by ${contract!.signer_name} on ${contract!.signed_at!.slice(0, 10)}`
      : 'Accepted quote and customer signed contract required.',
  });

  // 3. DNSP Approval
  const hasDnsp = Boolean(
    dnsp && (dnsp.status === 'APPROVED' || (dnsp.status === 'NOT_REQUIRED' && dnsp.not_required_reason.trim().length > 0))
  );
  items.push({
    key: 'dnsp_approved',
    label: 'DNSP Connection Approval',
    status: hasDnsp ? 'PASS' : 'FAIL',
    detail: hasDnsp
      ? dnsp!.status === 'APPROVED'
        ? `${dnsp!.dnsps_name} Approved (${dnsp!.application_ref || 'Ref recorded'})`
        : `Not required: ${dnsp!.not_required_reason}`
      : 'DNSP application must be Approved (or marked Not Required with reason).',
  });

  // 4. Installer SAA Accreditation (valid & not expired)
  const installerAcc: Accreditation | null | undefined = bundle.installerAccreditation;
  const accStatus = installerAcc ? getAccreditationExpiryStatus(installerAcc.expiry_date) : null;
  const hasValidInstaller = Boolean(
    install?.installer_accreditation_no && (!accStatus || accStatus.status !== 'EXPIRED')
  );
  items.push({
    key: 'installer_accreditation',
    label: 'Installer SAA Accreditation Valid',
    status: hasValidInstaller ? 'PASS' : 'FAIL',
    detail: hasValidInstaller
      ? `SAA ${install!.installer_accreditation_no}${installerAcc ? ` (Exp ${installerAcc.expiry_date})` : ''}`
      : accStatus?.status === 'EXPIRED'
      ? `Assigned installer accreditation expired on ${installerAcc?.expiry_date}.`
      : 'Installer SAA accreditation number missing.',
  });

  // 5. CER photo evidence: installer selfies (setup/mid/commissioning),
  // completion, serial labels, plus battery critical labelling. All must
  // carry geolocation + time/date metadata.
  const hasBattery = (design?.battery_qty ?? 0) > 0 || (design?.battery_kwh ?? 0) > 0;
  const requiredPhotos = requiredStcPhotoCategories(hasBattery);
  const uploadedCategories = new Set(bundle.photos.map((p) => p.category));
  const missingPhotos = requiredPhotos.filter((cat) => !uploadedCategories.has(cat));
  const badMetadata = bundle.photos.filter(
    (p) => requiredPhotos.includes(p.category) && (!p.has_gps || !p.gps_lat || !p.gps_lng || !p.has_timestamp || !p.taken_at)
  );
  items.push({
    key: 'forced_photos',
    label: hasBattery ? 'CER Photos incl. Battery Labelling' : 'CER Installer/Serial Photos',
    status: missingPhotos.length === 0 && badMetadata.length === 0 ? 'PASS' : 'FAIL',
    detail:
      missingPhotos.length > 0
        ? `Missing photos: ${missingPhotos.join(', ')}`
        : badMetadata.length > 0
          ? `${badMetadata.length} required photo(s) missing geolocation and/or time/date metadata.`
          : 'All required CER photo categories uploaded with geolocation & timestamp.',
  });

  // 6. Equipment Serials match Design Qty
  const panelSerials = bundle.equipment.filter((e) => e.type === 'PANEL').length;
  const inverterSerials = bundle.equipment.filter((e) => e.type === 'INVERTER').length;
  const batterySerials = bundle.equipment.filter((e) => e.type === 'BATTERY').length;
  const expectedPanels = design?.panel_qty ?? 0;
  const expectedInverters = design?.inverter_qty ?? 0;
  const expectedBatteries = design?.battery_qty ?? 0;
  const serialsMatch =
    expectedPanels > 0 &&
    panelSerials >= expectedPanels &&
    inverterSerials >= expectedInverters &&
    batterySerials >= expectedBatteries;

  items.push({
    key: 'equipment_serials',
    label: 'Panel, Inverter & Battery Serial Numbers',
    status: serialsMatch ? 'PASS' : 'FAIL',
    detail: serialsMatch
      ? `Panels ${panelSerials}/${expectedPanels}, Inverters ${inverterSerials}/${expectedInverters}${
          expectedBatteries > 0 ? `, Batteries ${batterySerials}/${expectedBatteries}` : ''
        }`
      : `Serial mismatch: Panels ${panelSerials}/${expectedPanels}, Inverters ${inverterSerials}/${expectedInverters}${
          expectedBatteries > 0 ? `, Batteries ${batterySerials}/${expectedBatteries}` : ''
        }`,
  });

  // 7. Commissioning Checklist (all 5 items)
  const chk = install?.commissioning_checklist_json;
  const commissioningDone = Boolean(chk && chk.isolators && chk.labels && chk.earthing && chk.testing && chk.monitoring);
  items.push({
    key: 'commissioning_checklist',
    label: 'Commissioning Safety Checklist',
    status: commissioningDone ? 'PASS' : 'FAIL',
    detail: commissioningDone
      ? 'Isolators, Labels, Earthing, Testing & Monitoring verified.'
      : 'All 5 commissioning checklist items must be completed.',
  });

  // 8. Installer Signature
  const hasSig = Boolean(install?.installer_signature_name && install?.installer_signed_at);
  items.push({
    key: 'installer_signature',
    label: 'Installer On-Site Sign-Off',
    status: hasSig ? 'PASS' : 'FAIL',
    detail: hasSig
      ? `Signed by ${install!.installer_signature_name} on ${install!.installer_signed_at!.slice(0, 10)}`
      : 'Installer signature and timestamp required.',
  });

  // 9. CER documents signed before creating STCs
  const docs = install?.stc_documents_json ?? {};
  const missingDocs: string[] = [];
  if (!docs.designer_installer_statement) missingDocs.push('designer/installer compliance statement');
  if (!docs.retailer_statement) missingDocs.push('retailer statement');
  if (!docs.electrical_safety_certificate) missingDocs.push('certificate of electrical safety');
  if (bundle.job.state === 'WA' && !docs.wa_notice_of_completion) missingDocs.push('WA Notice of Completion');
  if (!docs.assignment_form_or_owner_rights) missingDocs.push('STC assignment form / owner rights confirmed');
  items.push({
    key: 'cer_documents',
    label: 'CER Statements & Electrical Certificate',
    status: missingDocs.length === 0 ? 'PASS' : 'FAIL',
    detail: missingDocs.length === 0
      ? 'Required statements/certificate recorded as signed/held.'
      : `Missing: ${missingDocs.join(', ')}.`,
  });

  return items;
}

/**
 * Backend-enforced Job Compliance State Machine.
 * Blocks moving to targetStatus if prior stage requirements or compliance evidence are missing.
 */
export function validateJobStageTransition(
  targetStatus: JobStatus,
  bundle: JobBundle
): { allowed: boolean; reasons: string[] } {
  if (targetStatus === 'CANCELLED') {
    if (bundle.stcClaim && ['SUBMITTED', 'APPROVED'].includes(bundle.stcClaim.claim_status)) {
      return { allowed: false, reasons: ['Cannot cancel a job after an STC claim has been submitted.'] };
    }
    return { allowed: true, reasons: [] };
  }

  const currentIdx = JOB_STAGE_ORDER.indexOf(bundle.job.status);
  const targetIdx = JOB_STAGE_ORDER.indexOf(targetStatus);
  if (targetIdx === -1) {
    return { allowed: false, reasons: [`Unknown target status: ${targetStatus}`] };
  }

  // Allow moving backward for rework except after STC submitted into pre-install stages
  if (targetIdx <= currentIdx) {
    return { allowed: true, reasons: [] };
  }

  const reasons: string[] = [];

  // Block skipping more than 1 stage at a time (strict compliance chain)
  if (targetIdx > currentIdx + 1) {
    const nextStage = JOB_STAGE_ORDER[currentIdx + 1];
    reasons.push(`Cannot skip stages directly from ${bundle.job.status} to ${targetStatus}. Next required stage is ${nextStage}.`);
  }

  const acceptedQuote = bundle.quotes.find((q) => q.status === 'ACCEPTED');

  if (targetStatus === 'QUOTE') {
    const surveyBlockers = bundle.survey
      ? surveyCompletionBlockers(bundle.survey)
      : ['Site survey has not been saved'];
    if (!bundle.survey || !bundle.survey.is_complete || surveyBlockers.length > 0) {
      reasons.push(
        `Site Survey must be completed before moving to Quote.${surveyBlockers.length ? ` Incomplete: ${surveyBlockers.join('; ')}.` : ''}`
      );
    }
  }

  if (targetStatus === 'CONTRACT') {
    if (bundle.quotes.length === 0) {
      reasons.push('At least one Quote must be created before moving to Contract.');
    }
  }

  if (targetStatus === 'DNSP_PENDING') {
    if (!acceptedQuote) {
      reasons.push('An Accepted Quote is required before submitting DNSP.');
    }
    if (!bundle.contract || !bundle.contract.signed_at || !bundle.contract.consent_checked) {
      reasons.push('Customer Signed Contract is required before DNSP.');
    }
    const depositOk = Boolean(
      bundle.contract &&
        (bundle.contract.deposit_paid ||
          (bundle.contract.deposit_waived && bundle.contract.deposit_waived_reason.trim().length > 0))
    );
    if (!depositOk) {
      reasons.push('Deposit Paid (or Deposit Waived with logged reason) is required before DNSP.');
    }
  }

  if (targetStatus === 'DNSP_APPROVED') {
    const dnspOk = Boolean(
      bundle.dnsp &&
        (bundle.dnsp.status === 'APPROVED' ||
          (bundle.dnsp.status === 'NOT_REQUIRED' && bundle.dnsp.not_required_reason.trim().length > 0))
    );
    if (!dnspOk) {
      reasons.push('DNSP Application must be Approved (or marked Not Required with reason).');
    }
  }

  if (targetStatus === 'SCHEDULED') {
    const dnspOk = Boolean(
      bundle.dnsp &&
        (bundle.dnsp.status === 'APPROVED' ||
          (bundle.dnsp.status === 'NOT_REQUIRED' && bundle.dnsp.not_required_reason.trim().length > 0))
    );
    if (!dnspOk) {
      reasons.push('DNSP Approval (or Not Required with reason) is required before scheduling installation.');
    }
    if (!bundle.job.assigned_installer_id || !bundle.job.scheduled_date) {
      reasons.push('Assigned accredited installer and scheduled install date are required.');
    }
    if (bundle.installerAccreditation) {
      const exp = getAccreditationExpiryStatus(bundle.installerAccreditation.expiry_date);
      if (exp.status === 'EXPIRED') {
        reasons.push(`Assigned installer accreditation expired on ${bundle.installerAccreditation.expiry_date}.`);
      }
    }
  }

  if (targetStatus === 'EVIDENCE_REVIEW') {
    const uploadedCategories = new Set(bundle.photos.map((p) => p.category));
    const missingPhotos = FORCED_INSTALL_PHOTO_CATEGORIES.filter((c) => !uploadedCategories.has(c));
    if (missingPhotos.length > 0) {
      reasons.push(`Missing mandatory install photos: ${missingPhotos.join(', ')}.`);
    }
    const panelCount = bundle.equipment.filter((e) => e.type === 'PANEL').length;
    const invCount = bundle.equipment.filter((e) => e.type === 'INVERTER').length;
    if (!bundle.design || panelCount < bundle.design.panel_qty || invCount < bundle.design.inverter_qty) {
      reasons.push(
        `Serial count mismatch: Panels ${panelCount}/${bundle.design?.panel_qty ?? 0}, Inverters ${invCount}/${bundle.design?.inverter_qty ?? 0}.`
      );
    }
    const chk = bundle.install?.commissioning_checklist_json;
    if (!chk || !chk.isolators || !chk.labels || !chk.earthing || !chk.testing || !chk.monitoring) {
      reasons.push('All 5 commissioning checklist items must be ticked.');
    }
    if (!bundle.install?.installer_signature_name || !bundle.install?.installer_signed_at) {
      reasons.push('Installer signature is required before submitting for Evidence Review.');
    }
  }

  if (targetStatus === 'STC_READY') {
    const validation = evaluateStcEvidencePack(bundle);
    const failed = validation.filter((v) => v.status === 'FAIL');
    for (const f of failed) {
      reasons.push(`${f.label}: ${f.detail}`);
    }
  }

  if (targetStatus === 'STC_SUBMITTED') {
    const validation = evaluateStcEvidencePack(bundle);
    const failed = validation.filter((v) => v.status === 'FAIL');
    if (failed.length > 0) {
      reasons.push(`STC Evidence Pack has ${failed.length} failed compliance check(s).`);
    }
    if (!bundle.stcClaim?.rec_registry_ref?.trim()) {
      reasons.push('Real REC Registry Reference is required to mark STC Submitted.');
    }
  }

  if (targetStatus === 'HANDOVER_DONE') {
    if (!bundle.handover?.generated_at) {
      reasons.push('Handover Pack PDF must be generated first.');
    }
  }

  if (targetStatus === 'INVOICED') {
    if (!bundle.handover?.generated_at) {
      reasons.push('Job cannot move to INVOICED until Handover Pack is generated.');
    }
  }

  if (targetStatus === 'PAID') {
    const hasPaidInvoice = bundle.invoices.some((i) => i.status === 'PAID');
    if (!hasPaidInvoice) {
      reasons.push('At least one Invoice must be marked PAID.');
    }
  }

  return { allowed: reasons.length === 0, reasons };
}

/**
 * Role-based Access Control Matrix (Section 4) enforced on backend middleware.
 */
export type PermissionAction =
  | 'company:delete'
  | 'billing:manage'
  | 'users:manage'
  | 'reference:edit'
  | 'survey:edit'
  | 'contract:manage'
  | 'schemes:manage'
  | 'settings:edit'
  | 'jobs:create'
  | 'jobs:delete'
  | 'jobs:status_to_install'
  | 'quotes:edit'
  | 'design:edit'
  | 'dnsp:manage'
  | 'install:upload_evidence'
  | 'stc:approve'
  | 'handover:manage'
  | 'invoices:manage'
  | 'service:manage'
  | 'read:all';

const ROLE_MATRIX: Record<UserRole, PermissionAction[]> = {
  OWNER: [
    'company:delete',
    'billing:manage',
    'users:manage',
    'settings:edit',
    'survey:edit',
    'contract:manage',
    'schemes:manage',
    'jobs:create',
    'jobs:delete',
    'jobs:status_to_install',
    'quotes:edit',
    'design:edit',
    'dnsp:manage',
    'install:upload_evidence',
    'stc:approve',
    'handover:manage',
    'invoices:manage',
    'service:manage',
    'read:all',
  ],
  ADMIN: [
    'users:manage',
    'settings:edit',
    'survey:edit',
    'contract:manage',
    'schemes:manage',
    'jobs:create',
    'jobs:delete',
    'jobs:status_to_install',
    'quotes:edit',
    'design:edit',
    'dnsp:manage',
    'install:upload_evidence',
    'stc:approve',
    'handover:manage',
    'invoices:manage',
    'service:manage',
    'read:all',
  ],
  SALES: ['jobs:create', 'survey:edit', 'quotes:edit', 'contract:manage', 'schemes:manage', 'read:all'],
  DESIGNER: ['survey:edit', 'design:edit', 'read:all'],
  INSTALLER: ['install:upload_evidence'],
  OFFICE: [
    'jobs:create',
    'survey:edit',
    'contract:manage',
    'schemes:manage',
    'jobs:status_to_install',
    'dnsp:manage',
    'stc:approve',
    'handover:manage',
    'invoices:manage',
    'service:manage',
    'read:all',
  ],
  VIEWER: ['read:all'],
};

export function hasPermission(role: UserRole, action: PermissionAction): boolean {
  return ROLE_MATRIX[role]?.includes(action) ?? false;
}


/**
 * Job stage transitions are writes, so read-only and field-only roles do
 * not inherit the whole state machine. Installers may submit their
 * assigned job for evidence review; sales/design roles are limited to
 * their part of the lifecycle; office/admin/owner run operations.
 */
export function canTransitionJobStatus(role: UserRole, targetStatus: JobStatus): boolean {
  switch (role) {
    case 'OWNER':
    case 'ADMIN':
    case 'OFFICE':
      return true;
    case 'SALES':
      return ['LEAD', 'SURVEY', 'QUOTE', 'CONTRACT'].includes(targetStatus);
    case 'DESIGNER':
      return ['SURVEY', 'QUOTE'].includes(targetStatus);
    case 'INSTALLER':
      return targetStatus === 'EVIDENCE_REVIEW';
    case 'VIEWER':
      return false;
    default:
      return false;
  }
}

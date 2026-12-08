/**
 * Pre-lodgement 26-check panel for STC claims.
 *
 * Pure logic only (no DB, no env, no I/O). The panel is a human review aid:
 * it reuses the existing 9-item STC evidence-pack validation where a check
 * already exists and adds the missing checks as explicit PASS / FAIL /
 * NOT_CHECKED / WARN. A check is NEVER marked PASS on missing data — when
 * the evidence is not in the system the check says NOT_CHECKED and a human
 * must verify it outside SolarOps before signing off.
 *
 * WARN (cross-job serial reuse) never blocks lodgement: the same serial on
 * another job in this company is suspicious but not proof of a bad claim
 * (cross-company reuse cannot be seen at all — only the installer can know).
 *
 * Passing all 26 checks does NOT guarantee CER approval. The 12-month
 * creation window, current CER rules and REC Registry state must be verified
 * in REC Registry before lodging.
 */
import {
  calculateBatteryStcs,
  calculateSolarStcs,
  getAccreditationExpiryStatus,
  isDuplicateSerial,
  lookupBatteryFactor,
  lookupDeemingYears,
  lookupZoneRating,
} from './compliance.ts';
import { photoEvidenceStatus, type PhotoEvidenceFields } from './evidence.ts';
import {
  BATTERY_LABELLING_PHOTO_CATEGORIES,
  requiredStcPhotoCategories,
  type ReferenceBatteryFactor,
  type ReferenceDeeming,
  type ReferenceZoneRating,
  type StcValidationItem,
} from './types.ts';

export type PreLodgementCheckStatus = 'PASS' | 'FAIL' | 'NOT_CHECKED' | 'WARN';

export interface PreLodgementCheck {
  key: string;
  label: string;
  status: PreLodgementCheckStatus;
  detail: string;
  /** False for the warn-only cross-job serial check; every FAIL blocks. */
  blocksLodgement: boolean;
}

export interface PreLodgementSignoff {
  signedBy: string;
  signedAt: string;
  passed: number;
  failed: number;
}

export interface PreLodgementResult {
  checks: PreLodgementCheck[];
  total: number;
  passed: number;
  failed: number;
  notChecked: number;
  warnings: number;
  /** True when no check FAILs. Warnings and not-checked items do not block — the human sign-off covers them. */
  readyToLodge: boolean;
  signoff: PreLodgementSignoff | null;
}

export interface CrossJobSerial {
  serial_number: string;
  job_id: string;
  job_number: string;
}

/** Serials on this job that also appear on another job in the same company. */
export function findCrossJobSerialReuse(
  jobSerials: string[],
  otherJobSerials: CrossJobSerial[],
): CrossJobSerial[] {
  const seen = new Set<string>();
  const reuse: CrossJobSerial[] = [];
  for (const other of otherJobSerials) {
    const normalized = other.serial_number.trim().toUpperCase();
    if (!normalized || seen.has(`${normalized}|${other.job_id}`)) continue;
    if (isDuplicateSerial(jobSerials, other.serial_number)) {
      seen.add(`${normalized}|${other.job_id}`);
      reuse.push(other);
    }
  }
  return reuse;
}

export interface PreLodgementBundleLike {
  job: {
    job_number: string;
    site_address: string;
    suburb: string;
    state: string;
    postcode: string;
  };
  survey: { meter_number: string } | null;
  design: {
    system_kw: number;
    panel_qty: number;
    inverter_qty: number;
    battery_qty: number;
    battery_kwh: number;
    designer_accreditation_no: string;
  } | null;
  quotes: Array<{ status: string; stc_count: number; battery_stc_count: number }>;
  contract: { signed_at: string | null; signer_name: string } | null;
  dnsp: {
    status: string;
    not_required_reason: string;
    dnsps_name: string;
    application_ref: string | null;
  } | null;
  install: {
    install_date: string | null;
    installer_accreditation_no: string;
    commissioning_checklist_json: {
      isolators: boolean;
      labels: boolean;
      earthing: boolean;
      testing: boolean;
      monitoring: boolean;
    } | null;
    installer_signature_name: string;
    installer_signed_at: string | null;
    stc_documents_json?: {
      designer_installer_statement?: boolean;
      retailer_statement?: boolean;
      electrical_safety_certificate?: boolean;
      wa_notice_of_completion?: boolean;
      assignment_form_or_owner_rights?: boolean;
    } | null;
  } | null;
  equipment: Array<{ type: string; serial_number: string }>;
  photos: PhotoEvidenceFields[];
  installerAccreditation?: { expiry_date: string } | null;
}

export interface PreLodgementInput {
  bundle: PreLodgementBundleLike;
  /** The 9 existing STC evidence-pack items (evaluateStcEvidencePack). */
  baseValidation: StcValidationItem[];
  zoneRows: ReferenceZoneRating[];
  deemingRows: ReferenceDeeming[];
  batteryFactorRows: ReferenceBatteryFactor[];
  /**
   * Serials from OTHER jobs in the same company. null/undefined means the
   * cross-job data was not loaded — the reuse check then reports
   * NOT_CHECKED instead of a fake PASS.
   */
  crossJobSerials?: CrossJobSerial[] | null;
  signoff?: PreLodgementSignoff | null;
  /** YYYY-MM-DD; defaults to today. */
  today?: string;
}

const REC_REGISTRY_NOTE =
  'Verify the current CER rules and the 12-month creation window in REC Registry before lodging — SolarOps cannot confirm REC Registry state.';

function daysBetween(fromIso: string, toIso: string): number {
  return Math.floor(
    (new Date(`${toIso}T00:00:00.000Z`).getTime() - new Date(`${fromIso}T00:00:00.000Z`).getTime()) /
      86_400_000,
  );
}

export function evaluatePreLodgementChecks(input: PreLodgementInput): PreLodgementResult {
  const bundle = input.bundle;
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const baseByKey = new Map(input.baseValidation.map((item) => [item.key, item]));
  const checks: PreLodgementCheck[] = [];
  const push = (
    key: string,
    label: string,
    status: PreLodgementCheckStatus,
    detail: string,
    blocksLodgement = true,
  ) => {
    checks.push({ key, label, status, detail, blocksLodgement });
  };
  /** Reuse one of the existing 9 evidence-pack items, or NOT_CHECKED when it was not evaluated. */
  const fromBase = (key: string, label: string) => {
    const item = baseByKey.get(key);
    if (!item) {
      push(key, label, 'NOT_CHECKED', 'Base compliance check was not evaluated — verify manually before lodging.');
      return;
    }
    push(key, label, item.status, item.detail);
  };

  const design = bundle.design;
  const install = bundle.install;
  const hasBattery = (design?.battery_qty ?? 0) > 0 || (design?.battery_kwh ?? 0) > 0;
  const installDate = install?.install_date?.slice(0, 10) || null;

  // 1–4. Existing evidence-pack checks, reused as-is.
  fromBase('design_complete', 'System design & designer accreditation');
  fromBase('contract_signed', 'Accepted quote & signed contract');
  fromBase('dnsp_approved', 'DNSP connection approval');
  fromBase('installer_accreditation', 'Installer SAA accreditation valid now');

  // 5. Accreditation current on the install date (not just today).
  if (!installDate) {
    push(
      'accreditation_current_on_install_date',
      'Accreditation current on install date',
      'NOT_CHECKED',
      'No install date recorded yet, so accreditation on the install date cannot be checked.',
    );
  } else if (!bundle.installerAccreditation?.expiry_date && !install?.installer_accreditation_no) {
    push(
      'accreditation_current_on_install_date',
      'Accreditation current on install date',
      'NOT_CHECKED',
      'No installer accreditation on file, so accreditation on the install date cannot be checked.',
    );
  } else {
    const expiry = bundle.installerAccreditation?.expiry_date || null;
    if (!expiry) {
      push(
        'accreditation_current_on_install_date',
        'Accreditation current on install date',
        'NOT_CHECKED',
        'Installer accreditation number is recorded but no expiry date is on file — verify the expiry against the install date manually.',
      );
    } else if (expiry >= installDate) {
      push(
        'accreditation_current_on_install_date',
        'Accreditation current on install date',
        'PASS',
        `Accreditation valid until ${expiry}; install date ${installDate}.`,
      );
    } else {
      push(
        'accreditation_current_on_install_date',
        'Accreditation current on install date',
        'FAIL',
        `Accreditation expired ${expiry}, before the install date ${installDate}.`,
      );
    }
  }

  // 6–8. Install date facts.
  if (!installDate) {
    push('install_date_recorded', 'Install date recorded', 'NOT_CHECKED', 'No install date recorded yet.');
    push('install_date_not_future', 'Install date is not in the future', 'NOT_CHECKED', 'No install date recorded yet.');
    push(
      'within_12_month_window',
      'Install within 12-month STC creation window',
      'NOT_CHECKED',
      `No install date recorded yet. ${REC_REGISTRY_NOTE}`,
    );
  } else {
    push('install_date_recorded', 'Install date recorded', 'PASS', `Install date ${installDate}.`);
    if (installDate > today) {
      push(
        'install_date_not_future',
        'Install date is not in the future',
        'FAIL',
        `Install date ${installDate} is after today (${today}).`,
      );
    } else {
      push(
        'install_date_not_future',
        'Install date is not in the future',
        'PASS',
        `Install date ${installDate} is on or before today.`,
      );
    }
    const ageDays = daysBetween(installDate, today);
    if (ageDays > 365) {
      push(
        'within_12_month_window',
        'Install within 12-month STC creation window',
        'FAIL',
        `Installed ${installDate} — more than 12 months ago (${ageDays} days). ${REC_REGISTRY_NOTE}`,
      );
    } else {
      push(
        'within_12_month_window',
        'Install within 12-month STC creation window',
        'PASS',
        `Installed ${installDate} (${ageDays} days ago, within 12 months). ${REC_REGISTRY_NOTE}`,
      );
    }
  }

  // 9. Serial counts match design (existing check).
  fromBase('equipment_serials', 'Serial counts match design');

  // 10. Serials unique within this job.
  const serials = bundle.equipment.map((eq) => eq.serial_number);
  if (serials.length === 0) {
    push(
      'serials_unique_within_job',
      'Serial numbers unique within this job',
      'NOT_CHECKED',
      'No serials recorded yet.',
    );
  } else {
    const seen = new Map<string, number>();
    for (const serial of serials) seen.set(serial.trim().toUpperCase(), (seen.get(serial.trim().toUpperCase()) ?? 0) + 1);
    const duplicates = [...seen.entries()].filter(([, count]) => count > 1).map(([serial]) => serial);
    if (duplicates.length > 0) {
      push(
        'serials_unique_within_job',
        'Serial numbers unique within this job',
        'FAIL',
        `Duplicate serial number(s) on this job: ${duplicates.join(', ')}.`,
      );
    } else {
      push(
        'serials_unique_within_job',
        'Serial numbers unique within this job',
        'PASS',
        `${serials.length} serial(s), all unique within this job.`,
      );
    }
  }

  // 11. Serials not used on another job in the same company (warn only).
  if (input.crossJobSerials === undefined || input.crossJobSerials === null) {
    push(
      'serials_not_reused_on_other_job',
      'Serials not used on another job (same company)',
      'NOT_CHECKED',
      'Other-job serials were not loaded, so reuse was not checked. Cross-company reuse cannot be seen at all — only the installer can know.',
      false,
    );
  } else {
    const reuse = findCrossJobSerialReuse(serials, input.crossJobSerials);
    if (reuse.length > 0) {
      push(
        'serials_not_reused_on_other_job',
        'Serials not used on another job (same company)',
        'WARN',
        reuse
          .map((r) => `Serial ${r.serial_number} is also recorded on job ${r.job_number}.`)
          .join(' ') +
          ' Check it is not the same physical unit claimed twice. This warns only and does not block lodgement.',
        false,
      );
    } else {
      push(
        'serials_not_reused_on_other_job',
        'Serials not used on another job (same company)',
        'PASS',
        'No serial on this job appears on another job in this company. Cross-company reuse cannot be seen — only the installer can know.',
        false,
      );
    }
  }

  // 12. Serial-label photos evidence the recorded serials.
  const serialLabelPhotos = bundle.photos.filter((p) => p.category === 'SERIAL_LABEL').length;
  if (serials.length === 0) {
    push(
      'serial_label_photos',
      'Serial-label photos evidence the serials',
      'NOT_CHECKED',
      'No serials recorded yet, so there is nothing to photograph.',
    );
  } else if (serialLabelPhotos > 0) {
    push(
      'serial_label_photos',
      'Serial-label photos evidence the serials',
      'PASS',
      `${serialLabelPhotos} serial-label photo(s) for ${serials.length} serial number(s).`,
    );
  } else {
    push(
      'serial_label_photos',
      'Serial-label photos evidence the serials',
      'FAIL',
      `${serials.length} serial number(s) recorded but no serial-label photo to evidence them.`,
    );
  }

  // 13–15. Required photo categories present, geotagged, timestamped.
  const requiredCategories = requiredStcPhotoCategories(hasBattery);
  const present = new Set(bundle.photos.map((p) => p.category));
  const missingCategories = requiredCategories.filter((c) => !present.has(c));
  if (missingCategories.length > 0) {
    push(
      'required_photo_categories',
      'All required CER photo categories present',
      'FAIL',
      `Missing photos: ${missingCategories.join(', ')}.`,
    );
  } else {
    push(
      'required_photo_categories',
      'All required CER photo categories present',
      'PASS',
      'All required CER photo categories uploaded.',
    );
  }
  const requiredPhotos = bundle.photos.filter((p) =>
    requiredCategories.includes(p.category as (typeof requiredCategories)[number]),
  );
  if (requiredPhotos.length === 0) {
    push(
      'photos_geotagged',
      'Required photos geotagged',
      'NOT_CHECKED',
      'No required-category photos uploaded yet.',
    );
    push(
      'photos_timestamped',
      'Required photos timestamped',
      'NOT_CHECKED',
      'No required-category photos uploaded yet.',
    );
  } else {
    const noGps = requiredPhotos.filter((p) => !photoEvidenceStatus(p).hasGeotag);
    if (noGps.length > 0) {
      push(
        'photos_geotagged',
        'Required photos geotagged',
        'FAIL',
        `${noGps.length} required photo(s) missing a GPS geotag: ${[...new Set(noGps.map((p) => p.category))].join(', ')}.`,
      );
    } else {
      push('photos_geotagged', 'Required photos geotagged', 'PASS', 'Every required photo carries a GPS geotag.');
    }
    const noTimestamp = requiredPhotos.filter((p) => !photoEvidenceStatus(p).hasTimestamp);
    if (noTimestamp.length > 0) {
      push(
        'photos_timestamped',
        'Required photos timestamped',
        'FAIL',
        `${noTimestamp.length} required photo(s) missing a capture timestamp: ${[...new Set(noTimestamp.map((p) => p.category))].join(', ')}.`,
      );
    } else {
      push(
        'photos_timestamped',
        'Required photos timestamped',
        'PASS',
        'Every required photo carries a capture timestamp.',
      );
    }
  }

  // 16. Battery labelling photos (not applicable without a battery).
  if (!hasBattery) {
    push(
      'battery_labelling_photos',
      'Battery labelling photos',
      'PASS',
      'No battery in design — not applicable.',
    );
  } else {
    const missingLabelling = BATTERY_LABELLING_PHOTO_CATEGORIES.filter((c) => !present.has(c));
    if (missingLabelling.length > 0) {
      push(
        'battery_labelling_photos',
        'Battery labelling photos',
        'FAIL',
        `Missing battery labelling photos: ${missingLabelling.join(', ')}.`,
      );
    } else {
      push(
        'battery_labelling_photos',
        'Battery labelling photos',
        'PASS',
        'Meter-box, switchboard and battery labelling photos uploaded.',
      );
    }
  }

  // 17–18. Commissioning + installer sign-off (existing checks).
  fromBase('commissioning_checklist', 'Commissioning safety checklist');
  fromBase('installer_signature', 'Installer on-site sign-off');

  // 19–22. CER statements / certificates held (split out of the old combined check).
  const docs = install?.stc_documents_json ?? {};
  const docCheck = (
    key: string,
    label: string,
    held: boolean,
    missingDetail: string,
    heldDetail: string,
  ) => {
    if (!install) {
      push(key, label, 'NOT_CHECKED', 'No install record yet — document not recorded.');
    } else if (held) {
      push(key, label, 'PASS', heldDetail);
    } else {
      push(key, label, 'FAIL', missingDetail);
    }
  };
  docCheck(
    'designer_installer_statement',
    'Designer + installer statement signed',
    Boolean(docs.designer_installer_statement),
    'Designer/installer compliance statement not recorded as signed/held.',
    'Designer/installer compliance statement recorded as signed/held.',
  );
  docCheck(
    'retailer_statement',
    'Retailer statement signed',
    Boolean(docs.retailer_statement),
    'Retailer statement not recorded as signed/held.',
    'Retailer statement recorded as signed/held.',
  );
  const waMissing = bundle.job.state === 'WA' && !docs.wa_notice_of_completion;
  docCheck(
    'electrical_safety_certificate',
    'Certificate of electrical safety',
    Boolean(docs.electrical_safety_certificate) && !waMissing,
    waMissing
      ? 'Certificate of electrical safety and/or WA Notice of Completion not recorded as signed/held.'
      : 'Certificate of electrical safety not recorded as signed/held.',
    bundle.job.state === 'WA'
      ? 'Certificate of electrical safety and WA Notice of Completion recorded as signed/held.'
      : 'Certificate of electrical safety recorded as signed/held.',
  );
  docCheck(
    'stc_assignment_form',
    'STC assignment form / owner rights confirmed',
    Boolean(docs.assignment_form_or_owner_rights),
    'STC assignment form / owner rights not confirmed.',
    'STC assignment form / owner rights confirmed.',
  );

  // 23–24. Site identity.
  const nmi = bundle.survey?.meter_number?.trim() || '';
  if (nmi) {
    push('nmi_present', 'NMI (meter number) recorded', 'PASS', 'NMI recorded on the site survey.');
  } else {
    push(
      'nmi_present',
      'NMI (meter number) recorded',
      'FAIL',
      'No NMI (meter number) recorded on the site survey — record it before lodging.',
    );
  }
  const missingAddress = [
    !bundle.job.site_address?.trim() && 'street address',
    !bundle.job.suburb?.trim() && 'suburb',
    !bundle.job.state?.trim() && 'state',
    !bundle.job.postcode?.trim() && 'postcode',
  ].filter(Boolean) as string[];
  if (missingAddress.length > 0) {
    push(
      'site_address_complete',
      'Site address complete',
      'FAIL',
      `Site address is missing: ${missingAddress.join(', ')}.`,
    );
  } else {
    push(
      'site_address_complete',
      'Site address complete',
      'PASS',
      'Street address, suburb, state and postcode are all recorded.',
    );
  }

  // 25–26. STC counts match the formula, recomputed from the reference
  // tables as of the exact install/certification date when one is recorded
  // (the battery factor steps down on fixed dates — 6.8 to 5.7 on
  // 1 January 2027 — so a mid-year date can give the wrong factor for a
  // December or January install). Without a recorded install date, fall
  // back to 1 June of the install year, the same as-of date the quote
  // calculation uses (a quote is priced before the install date exists).
  // The recorded counts come from the accepted quote (the claim total is
  // copied from the quote when the claim is saved).
  const acceptedQuote =
    bundle.quotes.find((q) => q.status === 'ACCEPTED') || bundle.quotes[0] || null;
  const installYear = installDate ? Number(installDate.slice(0, 4)) : Number(today.slice(0, 4));
  const asOf = installDate ?? `${installYear}-06-01`;
  if (!design) {
    push(
      'solar_stc_count_matches_formula',
      'Solar STC count matches formula',
      'NOT_CHECKED',
      'No system design recorded, so the solar STC formula cannot be recomputed.',
    );
  } else if (!acceptedQuote) {
    push(
      'solar_stc_count_matches_formula',
      'Solar STC count matches formula',
      'NOT_CHECKED',
      'No quote recorded yet, so there is no recorded STC count to verify against the formula.',
    );
  } else {
    const zoneRow = lookupZoneRating(bundle.job.postcode, bundle.job.state, input.zoneRows, asOf);
    const deemingRow = lookupDeemingYears(installYear, input.deemingRows, asOf);
    if (!zoneRow || !deemingRow) {
      push(
        'solar_stc_count_matches_formula',
        'Solar STC count matches formula',
        'NOT_CHECKED',
        'Reference zone/deeming data is not configured, so the solar STC formula cannot be recomputed — verify manually.',
      );
    } else {
      const expected = calculateSolarStcs(
        design.system_kw,
        Number(zoneRow.rating),
        Number(deemingRow.deeming_years),
      );
      if (expected.stcCount === acceptedQuote.stc_count) {
        push(
          'solar_stc_count_matches_formula',
          'Solar STC count matches formula',
          'PASS',
          `Quote records ${acceptedQuote.stc_count} solar STCs; formula gives ${expected.stcCount} (${expected.formula}, as of ${asOf}).`,
        );
      } else {
        push(
          'solar_stc_count_matches_formula',
          'Solar STC count matches formula',
          'FAIL',
          `Quote records ${acceptedQuote.stc_count} solar STCs but the formula gives ${expected.stcCount} (${expected.formula}, as of ${asOf}). Do not lodge until they agree.`,
        );
      }
    }
  }
  if (!hasBattery) {
    push(
      'battery_stc_count_matches_formula',
      'Battery STC count matches formula',
      'PASS',
      'No battery in design — not applicable.',
    );
  } else if (!design) {
    push(
      'battery_stc_count_matches_formula',
      'Battery STC count matches formula',
      'NOT_CHECKED',
      'No system design recorded, so the battery STC formula cannot be recomputed.',
    );
  } else if (!acceptedQuote) {
    push(
      'battery_stc_count_matches_formula',
      'Battery STC count matches formula',
      'NOT_CHECKED',
      'No quote recorded yet, so there is no recorded battery STC count to verify against the formula.',
    );
  } else {
    const factorRow = lookupBatteryFactor(input.batteryFactorRows, asOf);
    if (!factorRow) {
      push(
        'battery_stc_count_matches_formula',
        'Battery STC count matches formula',
        'NOT_CHECKED',
        'Battery reference factor is not configured, so the battery STC formula cannot be recomputed — verify manually.',
      );
    } else {
      const expected = calculateBatteryStcs(design.battery_kwh, factorRow);
      if (expected.batteryStcCount === acceptedQuote.battery_stc_count) {
        push(
          'battery_stc_count_matches_formula',
          'Battery STC count matches formula',
          'PASS',
          `Quote records ${acceptedQuote.battery_stc_count} battery STCs; formula gives ${expected.batteryStcCount} (${expected.formula}, as of ${asOf}).`,
        );
      } else {
        push(
          'battery_stc_count_matches_formula',
          'Battery STC count matches formula',
          'FAIL',
          `Quote records ${acceptedQuote.battery_stc_count} battery STCs but the formula gives ${expected.batteryStcCount} (${expected.formula}, as of ${asOf}). Do not lodge until they agree.`,
        );
      }
    }
  }

  const passed = checks.filter((c) => c.status === 'PASS').length;
  const failed = checks.filter((c) => c.status === 'FAIL').length;
  const notChecked = checks.filter((c) => c.status === 'NOT_CHECKED').length;
  const warnings = checks.filter((c) => c.status === 'WARN').length;
  return {
    checks,
    total: checks.length,
    passed,
    failed,
    notChecked,
    warnings,
    readyToLodge: failed === 0,
    signoff: input.signoff ?? null,
  };
}

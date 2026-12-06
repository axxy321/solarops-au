export interface StcHandoffInput {
  jobNumber: string; customerName?: string; siteAddress?: string; suburb?: string; state?: string; postcode?: string;
  claimType?: string; claimStatus?: string; recRegistryRef?: string;
  blockers?: string[]; warnings?: string[]; companyName?: string;
}
export interface StcHandoffDraft { subject: string; body: string; packZipFilename: string; packPdfFilename: string; ready: boolean; }
/** Draft only — SolarOps never sends this. The user reviews, attaches the pack, and sends it themselves. */
export function buildStcHandoffDraft(input: StcHandoffInput): StcHandoffDraft {
  const blockers = input.blockers ?? []; const warnings = input.warnings ?? [];
  const ready = blockers.length === 0;
  const site = [input.siteAddress, input.suburb, input.state, input.postcode].filter(Boolean).join(', ');
  const lines = [
    'Hi,', '',
    `Please find attached the STC evidence pack for job ${input.jobNumber}${input.customerName ? ` (${input.customerName})` : ''}${site ? ` at ${site}` : ''}.`,
    `Claim type: ${input.claimType || 'Not recorded'} · Status in SolarOps: ${input.claimStatus || 'Not recorded'}${input.recRegistryRef ? ` · REC Registry reference: ${input.recRegistryRef}` : ''}`,
    '', 'Attached / to attach before sending:',
    `- STC-Agent-Pack-${input.jobNumber}.zip (evidence pack with manifest and original photos)`,
    `- STC-Evidence-Pack-${input.jobNumber}.pdf (summary)`,
  ];
  if (blockers.length) lines.push('', 'Outstanding readiness blockers recorded in SolarOps (fix before submission):', ...blockers.map(b => `- ${b}`));
  else lines.push('', 'SolarOps readiness checks show no missing-evidence blockers. Please verify eligibility, documents and current CER rules before creating STCs — this pack does not guarantee CER acceptance.');
  if (warnings.length) lines.push('', 'Warnings recorded in SolarOps:', ...warnings.map(w => `- ${w}`));
  lines.push('', 'Please confirm receipt and let us know if anything else is needed.', '', input.companyName ? `Regards,\n${input.companyName}` : 'Regards');
  return { subject: `STC evidence pack — ${input.jobNumber}${input.customerName ? ` — ${input.customerName}` : ''}`,
    body: lines.join('\n'), packZipFilename: `STC-Agent-Pack-${input.jobNumber}.zip`,
    packPdfFilename: `STC-Evidence-Pack-${input.jobNumber}.pdf`, ready };
}
export function stcHandoffMailto(draft: StcHandoffDraft): string {
  return `mailto:?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
}

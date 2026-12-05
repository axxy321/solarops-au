/**
 * Shared display formatting for addresses and supply phase.
 *
 * These helpers exist so every joined address string in the app is built the
 * same way, with explicit separators — a stored street address must never
 * lose its spaces or run into the suburb/state/postcode when rendered.
 * Input values are only trimmed at the edges; internal spaces are preserved.
 */

export interface AddressParts {
  address: string;
  suburb: string;
  state: string;
  postcode: string;
}

/** "2 Test Avenue, Sydney NSW 2000" — empty parts are skipped, never joined bare. */
export function formatAddressLine(parts: AddressParts): string {
  const street = (parts.address || '').trim();
  const locality = [parts.suburb, parts.state, parts.postcode]
    .map((p) => (p || '').trim())
    .filter(Boolean)
    .join(' ');
  return [street, locality].filter(Boolean).join(', ');
}

/** "Single Phase" / "Three Phase" — human label, never the raw enum token. */
export function formatPhaseLabel(phase: string): string {
  return phase === 'THREE' ? 'Three Phase' : 'Single Phase';
}

/** "Essential Energy · Single Phase" for the job list DNSP/Phase column. */
export function formatDnspPhase(dnspsName: string | null | undefined, phase: string): string {
  return `${dnspsName?.trim() || 'Unset'} · ${formatPhaseLabel(phase)}`;
}

/** "1 year" / "2 years" — never "1 years" (round 3, bug 8). */
export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : plural ?? `${singular}s`;
}

/** "5 years" / "1 year" for the deeming table. */
export function formatYears(count: number): string {
  return `${count} ${pluralize(count, 'year')}`;
}

/**
 * Monitoring credentials are never stored in SolarOps.
 *
 * The legacy database column is named `monitoring_login_details` and may
 * contain historical free text entered by tenants. That raw value is
 * therefore treated as potentially secret and is never returned by the
 * API or rendered in a PDF/email. New writes encode only the non-secret
 * platform and username as JSON in that existing column until a schema
 * migration adds dedicated columns and scrubs/drops the legacy column.
 */
export interface MonitoringPortalDetails {
  platform: string;
  username: string;
}

const EMPTY: MonitoringPortalDetails = { platform: '', username: '' };
const PASSWORD_LIKE = /\b(password|passwd|pwd|passcode|pin|secret|token)\b\s*[:=#-]?\s*\S+/i;

export function containsPasswordLikeText(value: string): boolean {
  return PASSWORD_LIKE.test(value.trim());
}

function clean(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().slice(0, 200);
  return containsPasswordLikeText(trimmed) ? '' : trimmed;
}

export function parseMonitoringPortalDetails(raw: unknown): MonitoringPortalDetails {
  if (typeof raw !== 'string' || !raw.trim().startsWith('{')) return { ...EMPTY };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // Only the exact non-secret shape written by round 7 is trusted.
    // Any extra credential-shaped key makes the whole legacy value unsafe.
    if (Object.keys(parsed).some((key) => !['platform', 'username'].includes(key))) {
      return { ...EMPTY };
    }
    return {
      platform: clean(parsed.platform),
      username: clean(parsed.username),
    };
  } catch {
    return { ...EMPTY };
  }
}

export function serializeMonitoringPortalDetails(details: MonitoringPortalDetails): string {
  const platform = clean(details.platform);
  const username = clean(details.username);
  if (!platform && !username) return '';
  return JSON.stringify({ platform, username });
}

/**
 * Remove the legacy credential-bearing field from any handover row before
 * it crosses the API boundary, replacing it with explicit non-secret fields.
 */
export function sanitizeHandoverRecord<T extends Record<string, unknown>>(row: T): Omit<T, 'monitoring_login_details'> & {
  monitoring_platform: string;
  monitoring_username: string;
} {
  const details = parseMonitoringPortalDetails(row.monitoring_login_details);
  const { monitoring_login_details: _legacySecret, ...rest } = row;
  return {
    ...rest,
    monitoring_platform:
      typeof row.monitoring_platform === 'string' ? clean(row.monitoring_platform) : details.platform,
    monitoring_username:
      typeof row.monitoring_username === 'string' ? clean(row.monitoring_username) : details.username,
  };
}

import crypto from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Secure customer-acceptance utilities (quote / contract acceptance links).
 *
 * This module is deliberately pure: it never touches the database, the
 * environment, or the filesystem. Callers pass every secret, timestamp, and
 * stored record in explicitly, and are responsible for persistence.
 *
 * Storage rules for callers:
 * - Send the raw token to the customer exactly once (e.g. in the link).
 * - Persist only the {@link AcceptanceTokenRecord} returned by
 *   {@link issueAcceptanceToken} — it contains the token *hash*, never the
 *   raw token, so a database leak does not leak usable acceptance links.
 * - Single-use cannot be guaranteed by these helpers alone: when a token is
 *   accepted, mark `usedAt` with an atomic conditional update
 *   (e.g. `UPDATE ... SET used_at = now() WHERE id = ? AND used_at IS NULL`)
 *   and only proceed if exactly one row changed. The same applies to the
 *   `tokenId` (jti) of a signed token — a valid signature proves authenticity,
 *   not that the token has not already been redeemed.
 * - Bind every token to the {@link AcceptanceSnapshot} hash of exactly what
 *   the customer was shown, and re-check that hash at acceptance time. If the
 *   quote changes after the link is sent, issue a new token for the new
 *   snapshot instead of accepting against the old one.
 */

export const ACCEPTANCE_SNAPSHOT_VERSION = 1 as const;
export const ACCEPTANCE_TOKEN_BYTES = 32;
export const DEFAULT_ACCEPTANCE_TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const MAX_ACCEPTANCE_TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
export const MAX_ACCEPTANCE_USER_AGENT_LENGTH = 512;

const SIGNED_TOKEN_PREFIX = 'acc1';
const MIN_HMAC_SECRET_BYTES = 32;
const MAX_CANONICAL_DEPTH = 100;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

// ---------------------------------------------------------------------------
// Canonical JSON snapshot + SHA-256
// ---------------------------------------------------------------------------

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface AcceptanceSnapshot {
  /** Snapshot format version; bump only with a new canonicalisation scheme. */
  version: typeof ACCEPTANCE_SNAPSHOT_VERSION;
  /** Deterministic canonical JSON encoding of the snapshotted value. */
  canonicalJson: string;
  /** Lowercase hex SHA-256 over the version-tagged canonical JSON. */
  sha256: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function canonicalize(value: unknown, depth: number, seen: Set<object>): string {
  if (depth > MAX_CANONICAL_DEPTH) {
    throw new RangeError(`Canonical JSON exceeds maximum depth of ${MAX_CANONICAL_DEPTH}.`);
  }
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number': {
      if (!Number.isFinite(value)) {
        throw new TypeError('Canonical JSON cannot contain NaN or Infinity.');
      }
      // Normalise -0 so -0 and 0 snapshot identically.
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    }
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      if (seen.has(value)) {
        throw new TypeError('Canonical JSON cannot contain circular references.');
      }
      seen.add(value);
      try {
        if (Array.isArray(value)) {
          if (Object.keys(value).length !== value.length) {
            throw new TypeError('Canonical JSON arrays cannot have extra properties.');
          }
          const items: string[] = [];
          for (let i = 0; i < value.length; i++) {
            if (!(i in value)) {
              throw new TypeError('Canonical JSON arrays cannot contain holes.');
            }
            items.push(canonicalize(value[i], depth + 1, seen));
          }
          return `[${items.join(',')}]`;
        }
        if (!isPlainObject(value)) {
          throw new TypeError(
            'Canonical JSON can only contain plain objects, arrays, strings, numbers, booleans, and null. ' +
              'Convert Dates and other class instances to plain JSON values first.'
          );
        }
        if (Object.getOwnPropertySymbols(value).length > 0) {
          throw new TypeError('Canonical JSON objects cannot contain symbol keys.');
        }
        // Sort keys by UTF-16 code unit so key insertion order never
        // affects the snapshot. `undefined` values throw below rather than
        // being silently dropped the way JSON.stringify would drop them.
        const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        const entries = keys.map(
          (key) => `${JSON.stringify(key)}:${canonicalize(value[key], depth + 1, seen)}`
        );
        return `{${entries.join(',')}}`;
      } finally {
        seen.delete(value);
      }
    }
    default:
      // undefined, function, symbol, bigint
      throw new TypeError(`Canonical JSON cannot contain values of type ${typeof value}.`);
  }
}

/**
 * Deterministic JSON encoding: object keys sorted, no insignificant
 * whitespace, array order preserved. Throws on anything that is not a plain
 * JSON value (undefined, functions, Dates, Maps, NaN/Infinity, circular
 * references, ...) instead of silently dropping or coercing it — a snapshot
 * must never quietly lose part of what the customer accepted.
 */
export function canonicalJsonStringify(value: unknown): string {
  return canonicalize(value, 0, new Set());
}

/** Lowercase hex SHA-256 of a string (UTF-8) or byte buffer. */
export function sha256Hex(input: string | Uint8Array): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function snapshotDigest(version: number, canonicalJson: string): string {
  // Domain-separated and version-tagged so a snapshot hash can never be
  // confused with a token hash or a hash from a future snapshot format.
  return sha256Hex(`solarops-au:acceptance-snapshot:v${version}\n${canonicalJson}`);
}

/**
 * Snapshot exactly what the customer is being asked to accept (quote totals,
 * line items, terms version, ...). Store `canonicalJson`, `sha256`, and
 * `version` together so the accepted content can be re-derived and audited.
 */
export function createAcceptanceSnapshot(value: unknown): AcceptanceSnapshot {
  const canonicalJson = canonicalJsonStringify(value);
  return {
    version: ACCEPTANCE_SNAPSHOT_VERSION,
    canonicalJson,
    sha256: snapshotDigest(ACCEPTANCE_SNAPSHOT_VERSION, canonicalJson),
  };
}

/**
 * True only if `value` still canonicalises to the stored snapshot. Returns
 * false (never throws) for malformed snapshots or non-JSON values.
 */
export function verifyAcceptanceSnapshot(
  snapshot: { version: number; sha256: string; canonicalJson?: string },
  value: unknown
): boolean {
  if (!snapshot || snapshot.version !== ACCEPTANCE_SNAPSHOT_VERSION) return false;
  if (typeof snapshot.sha256 !== 'string' || !SHA256_HEX_RE.test(snapshot.sha256)) return false;
  let recomputed: AcceptanceSnapshot;
  try {
    recomputed = createAcceptanceSnapshot(value);
  } catch {
    return false;
  }
  if (!timingSafeEqualString(recomputed.sha256, snapshot.sha256)) return false;
  if (snapshot.canonicalJson !== undefined) {
    return timingSafeEqualString(recomputed.canonicalJson, snapshot.canonicalJson);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Timing-safe comparison
// ---------------------------------------------------------------------------

/**
 * Constant-time string equality. Both sides are hashed first, so inputs of
 * different lengths compare safely (crypto.timingSafeEqual throws on length
 * mismatch) and the comparison does not short-circuit on a shared prefix.
 * Non-string inputs return false rather than throwing.
 */
export function timingSafeEqualString(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

// ---------------------------------------------------------------------------
// Opaque random tokens (hash-only storage)
// ---------------------------------------------------------------------------

export type AcceptanceTimeInput = Date | number | string;

function parseTimeMs(input: AcceptanceTimeInput, label: string): number {
  let ms: number;
  if (input instanceof Date) {
    ms = input.getTime();
  } else if (typeof input === 'number') {
    ms = input;
  } else if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}/.test(input.trim())) {
    ms = Date.parse(input.trim());
  } else {
    throw new TypeError(`${label} must be a Date, epoch milliseconds, or an ISO date string.`);
  }
  if (!Number.isFinite(ms)) {
    throw new TypeError(`${label} is not a valid time.`);
  }
  return ms;
}

function tryParseTimeMs(input: unknown): number | null {
  if (input instanceof Date || typeof input === 'number' || typeof input === 'string') {
    try {
      return parseTimeMs(input, 'time');
    } catch {
      return null;
    }
  }
  return null;
}

function resolveTtlMs(ttlMs: number | undefined): number {
  const ttl = ttlMs ?? DEFAULT_ACCEPTANCE_TOKEN_TTL_MS;
  if (!Number.isFinite(ttl) || ttl <= 0) {
    throw new RangeError('Acceptance token TTL must be a positive number of milliseconds.');
  }
  if (ttl > MAX_ACCEPTANCE_TOKEN_TTL_MS) {
    throw new RangeError(
      `Acceptance token TTL must not exceed ${MAX_ACCEPTANCE_TOKEN_TTL_MS}ms (90 days).`
    );
  }
  return ttl;
}

/** ISO expiry timestamp for a token issued at `now` with the given TTL. */
export function acceptanceTokenExpiresAt(
  now: AcceptanceTimeInput = Date.now(),
  ttlMs?: number
): string {
  return new Date(parseTimeMs(now, 'now') + resolveTtlMs(ttlMs)).toISOString();
}

/** A token is expired at and after its expiry instant (`now >= expiresAt`). */
export function isAcceptanceTokenExpired(
  expiresAt: AcceptanceTimeInput,
  now: AcceptanceTimeInput = Date.now()
): boolean {
  return parseTimeMs(now, 'now') >= parseTimeMs(expiresAt, 'expiresAt');
}

/**
 * Cryptographically random opaque token (base64url). 32 bytes / 256 bits by
 * default; shorter tokens are refused so acceptance links stay unguessable.
 */
export function generateAcceptanceToken(byteLength: number = ACCEPTANCE_TOKEN_BYTES): string {
  if (!Number.isInteger(byteLength) || byteLength < 32 || byteLength > 64) {
    throw new RangeError('Acceptance token byte length must be an integer between 32 and 64.');
  }
  return crypto.randomBytes(byteLength).toString('base64url');
}

function assertTokenShape(token: unknown): asserts token is string {
  if (
    typeof token !== 'string' ||
    token.length < 16 ||
    token.length > 4096 ||
    /[\s\u0000-\u001f\u007f]/.test(token)
  ) {
    throw new TypeError('Acceptance token must be a non-empty string without whitespace.');
  }
}

/**
 * Hash to store in place of the raw token. Domain-separated SHA-256; the raw
 * token itself must never be persisted or logged.
 */
export function hashAcceptanceToken(token: string): string {
  assertTokenShape(token);
  return sha256Hex(`solarops-au:acceptance-token:v1\n${token}`);
}

/** Timing-safe check of a presented token against its stored hash. */
export function verifyAcceptanceTokenHash(token: unknown, storedTokenHash: unknown): boolean {
  if (typeof storedTokenHash !== 'string' || !SHA256_HEX_RE.test(storedTokenHash)) return false;
  try {
    assertTokenShape(token);
  } catch {
    return false;
  }
  return timingSafeEqualString(hashAcceptanceToken(token), storedTokenHash);
}

export interface AcceptanceTokenRecord {
  /** Hash of the raw token — the raw token is never stored. */
  tokenHash: string;
  /** Snapshot this token may accept, or null if not snapshot-bound. */
  snapshotHash: string | null;
  snapshotVersion: number | null;
  issuedAt: string;
  expiresAt: string;
  /** Set atomically by the caller on first successful acceptance. */
  usedAt: string | null;
  revokedAt: string | null;
}

export interface IssuedAcceptanceToken {
  /** Raw token: send to the customer once, never store or log it. */
  token: string;
  /** Record safe to persist as-is. */
  record: AcceptanceTokenRecord;
}

function resolveSnapshotBinding(
  snapshot: { sha256: string; version: number } | undefined,
  snapshotHash: string | undefined,
  snapshotVersion: number | undefined
): { snapshotHash: string | null; snapshotVersion: number | null } {
  const hash = snapshotHash ?? snapshot?.sha256;
  const version = snapshotVersion ?? snapshot?.version;
  if (snapshot && snapshotHash !== undefined && snapshot.sha256 !== snapshotHash) {
    throw new TypeError('snapshot and snapshotHash disagree.');
  }
  if (snapshot && snapshotVersion !== undefined && snapshot.version !== snapshotVersion) {
    throw new TypeError('snapshot and snapshotVersion disagree.');
  }
  if (hash === undefined && version === undefined) {
    return { snapshotHash: null, snapshotVersion: null };
  }
  if (typeof hash !== 'string' || !SHA256_HEX_RE.test(hash)) {
    throw new TypeError('snapshotHash must be a lowercase hex SHA-256 hash.');
  }
  if (!Number.isInteger(version) || (version as number) < 1) {
    throw new TypeError('snapshotVersion must be a positive integer.');
  }
  return { snapshotHash: hash, snapshotVersion: version as number };
}

/**
 * Issue an opaque acceptance token plus the hash-only record to persist.
 * Prefer binding it to the acceptance snapshot so the link can only ever
 * accept exactly what was snapshotted when it was sent.
 */
export function issueAcceptanceToken(options?: {
  now?: AcceptanceTimeInput;
  ttlMs?: number;
  byteLength?: number;
  snapshot?: { sha256: string; version: number };
  snapshotHash?: string;
  snapshotVersion?: number;
}): IssuedAcceptanceToken {
  const nowMs = parseTimeMs(options?.now ?? Date.now(), 'now');
  const binding = resolveSnapshotBinding(
    options?.snapshot,
    options?.snapshotHash,
    options?.snapshotVersion
  );
  const token = generateAcceptanceToken(options?.byteLength);
  return {
    token,
    record: {
      tokenHash: hashAcceptanceToken(token),
      snapshotHash: binding.snapshotHash,
      snapshotVersion: binding.snapshotVersion,
      issuedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(nowMs + resolveTtlMs(options?.ttlMs)).toISOString(),
      usedAt: null,
      revokedAt: null,
    },
  };
}

export type AcceptanceTokenRejection =
  | 'invalid_token'
  | 'invalid_record'
  | 'expired'
  | 'already_used'
  | 'revoked'
  | 'snapshot_mismatch';

export type AcceptanceTokenValidation =
  | { valid: true }
  | { valid: false; reason: AcceptanceTokenRejection };

/**
 * Validate a presented token against its stored record: hash match
 * (timing-safe), not revoked, not already used, not expired, and — when
 * `expectedSnapshotHash` is given — bound to that snapshot. The token hash
 * is checked before any state is revealed, so holding a wrong token learns
 * nothing about the record. Fails closed on malformed records.
 *
 * This only *checks* single-use; the caller must still consume the token
 * with an atomic conditional update (see module header).
 */
export function validateAcceptanceToken(input: {
  token: unknown;
  record: {
    tokenHash: unknown;
    expiresAt: unknown;
    usedAt?: unknown;
    revokedAt?: unknown;
    snapshotHash?: unknown;
  } | null | undefined;
  now?: AcceptanceTimeInput;
  expectedSnapshotHash?: string;
}): AcceptanceTokenValidation {
  const { record } = input;
  if (!record || typeof record !== 'object') return { valid: false, reason: 'invalid_record' };
  if (typeof record.tokenHash !== 'string' || !SHA256_HEX_RE.test(record.tokenHash)) {
    return { valid: false, reason: 'invalid_record' };
  }
  if (!verifyAcceptanceTokenHash(input.token, record.tokenHash)) {
    return { valid: false, reason: 'invalid_token' };
  }
  const expiresMs = tryParseTimeMs(record.expiresAt);
  if (expiresMs === null) return { valid: false, reason: 'invalid_record' };

  for (const [field, reason] of [
    ['revokedAt', 'revoked'],
    ['usedAt', 'already_used'],
  ] as const) {
    const value = record[field];
    if (value === null || value === undefined) continue;
    if (tryParseTimeMs(value) === null) return { valid: false, reason: 'invalid_record' };
    return { valid: false, reason };
  }

  let nowMs: number;
  try {
    nowMs = parseTimeMs(input.now ?? Date.now(), 'now');
  } catch {
    return { valid: false, reason: 'invalid_record' };
  }
  if (nowMs >= expiresMs) return { valid: false, reason: 'expired' };

  if (input.expectedSnapshotHash !== undefined) {
    if (
      typeof record.snapshotHash !== 'string' ||
      !timingSafeEqualString(record.snapshotHash, input.expectedSnapshotHash)
    ) {
      return { valid: false, reason: 'snapshot_mismatch' };
    }
  }
  return { valid: true };
}

// ---------------------------------------------------------------------------
// HMAC-signed tokens (stateless authenticity; still needs single-use storage)
// ---------------------------------------------------------------------------

export interface SignedAcceptanceTokenClaims {
  version: 1;
  acceptanceId: string;
  snapshotHash: string;
  snapshotVersion: number;
  /** Unique token id (jti): store it and mark it used to enforce single-use. */
  tokenId: string;
  issuedAt: string;
  expiresAt: string;
}

export type SignedAcceptanceTokenRejection =
  | 'malformed'
  | 'invalid_signature'
  | 'expired'
  | 'not_yet_valid'
  | 'snapshot_mismatch'
  | 'acceptance_mismatch';

export type SignedAcceptanceTokenVerification =
  | { valid: true; claims: SignedAcceptanceTokenClaims }
  | { valid: false; reason: SignedAcceptanceTokenRejection };

function secretBytes(secret: string | Uint8Array): Buffer {
  const bytes =
    typeof secret === 'string'
      ? Buffer.from(secret, 'utf8')
      : secret instanceof Uint8Array
        ? Buffer.from(secret)
        : null;
  if (!bytes || bytes.length < MIN_HMAC_SECRET_BYTES) {
    // Programmer/configuration error, not a token problem: throw so a weak
    // or missing secret can never silently degrade to forgeable tokens.
    throw new TypeError(
      `Acceptance HMAC secret must be at least ${MIN_HMAC_SECRET_BYTES} bytes.`
    );
  }
  return bytes;
}

function assertAcceptanceId(acceptanceId: unknown): asserts acceptanceId is string {
  if (
    typeof acceptanceId !== 'string' ||
    acceptanceId.trim().length === 0 ||
    acceptanceId.trim().length > 200 ||
    /[\u0000-\u001f\u007f]/.test(acceptanceId)
  ) {
    throw new TypeError('acceptanceId must be a non-empty string of at most 200 characters.');
  }
}

function signPayload(secret: string | Uint8Array, signingInput: string): Buffer {
  return crypto.createHmac('sha256', secretBytes(secret)).update(signingInput, 'ascii').digest();
}

/**
 * Create a signed acceptance token: `acc1.<base64url claims>.<base64url HMAC>`.
 * The secret is supplied explicitly by the caller (never read from the
 * environment here) and must be at least 32 bytes. Claims bind the token to
 * one acceptance id and one snapshot hash, with issued/expiry times and a
 * unique tokenId for single-use tracking.
 */
export function createSignedAcceptanceToken(input: {
  secret: string | Uint8Array;
  acceptanceId: string;
  snapshotHash: string;
  snapshotVersion?: number;
  tokenId?: string;
  now?: AcceptanceTimeInput;
  ttlMs?: number;
  expiresAt?: AcceptanceTimeInput;
}): string {
  assertAcceptanceId(input.acceptanceId);
  const binding = resolveSnapshotBinding(
    undefined,
    input.snapshotHash,
    input.snapshotVersion ?? ACCEPTANCE_SNAPSHOT_VERSION
  );
  if (input.ttlMs !== undefined && input.expiresAt !== undefined) {
    throw new TypeError('Pass either ttlMs or expiresAt, not both.');
  }
  const tokenId = input.tokenId ?? crypto.randomBytes(16).toString('base64url');
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(tokenId)) {
    throw new TypeError('tokenId must be 8-128 base64url characters.');
  }
  const nowMs = parseTimeMs(input.now ?? Date.now(), 'now');
  const expiresMs =
    input.expiresAt !== undefined
      ? parseTimeMs(input.expiresAt, 'expiresAt')
      : nowMs + resolveTtlMs(input.ttlMs);
  if (expiresMs <= nowMs) {
    throw new RangeError('Signed acceptance token expiry must be in the future.');
  }
  if (expiresMs - nowMs > MAX_ACCEPTANCE_TOKEN_TTL_MS) {
    throw new RangeError('Signed acceptance token lifetime must not exceed 90 days.');
  }
  const payload = {
    v: 1,
    aid: input.acceptanceId.trim(),
    sh: binding.snapshotHash,
    sv: binding.snapshotVersion,
    jti: tokenId,
    iat: Math.floor(nowMs / 1000),
    exp: Math.floor(expiresMs / 1000),
  };
  const payloadB64 = Buffer.from(canonicalJsonStringify(payload), 'utf8').toString('base64url');
  const signingInput = `${SIGNED_TOKEN_PREFIX}.${payloadB64}`;
  const signatureB64 = signPayload(input.secret, signingInput).toString('base64url');
  return `${signingInput}.${signatureB64}`;
}

function decodeCanonicalBase64Url(part: string): Buffer | null {
  if (!BASE64URL_RE.test(part)) return null;
  const decoded = Buffer.from(part, 'base64url');
  // Reject padded / non-canonical encodings of the same bytes.
  if (decoded.toString('base64url') !== part) return null;
  return decoded;
}

/**
 * Verify a signed acceptance token. Signature is checked (timing-safe)
 * before any claim is trusted; then claim shape, lifetime, expiry, and any
 * expected acceptance/snapshot binding. Claims are only returned on success.
 * Throws only for a missing/weak secret (configuration error).
 */
export function verifySignedAcceptanceToken(
  token: unknown,
  options: {
    secret: string | Uint8Array;
    now?: AcceptanceTimeInput;
    clockSkewSeconds?: number;
    expectedAcceptanceId?: string;
    expectedSnapshotHash?: string;
  }
): SignedAcceptanceTokenVerification {
  const key = secretBytes(options.secret);
  if (typeof token !== 'string' || token.length > 4096) {
    return { valid: false, reason: 'malformed' };
  }
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== SIGNED_TOKEN_PREFIX) {
    return { valid: false, reason: 'malformed' };
  }
  const payloadBytes = decodeCanonicalBase64Url(parts[1]);
  const signatureBytes = decodeCanonicalBase64Url(parts[2]);
  if (!payloadBytes || !signatureBytes || signatureBytes.length !== 32) {
    return { valid: false, reason: 'malformed' };
  }
  const expectedSignature = crypto
    .createHmac('sha256', key)
    .update(`${SIGNED_TOKEN_PREFIX}.${parts[1]}`, 'ascii')
    .digest();
  if (!crypto.timingSafeEqual(signatureBytes, expectedSignature)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return { valid: false, reason: 'malformed' };
  }
  if (!isPlainObject(payload)) return { valid: false, reason: 'malformed' };
  const expectedKeys = ['aid', 'exp', 'iat', 'jti', 'sh', 'sv', 'v'];
  const keys = Object.keys(payload).sort();
  if (keys.length !== expectedKeys.length || keys.some((k, i) => k !== expectedKeys[i])) {
    return { valid: false, reason: 'malformed' };
  }
  const { v, aid, sh, sv, jti, iat, exp } = payload as Record<string, unknown>;
  if (
    v !== 1 ||
    typeof aid !== 'string' ||
    aid.trim().length === 0 ||
    aid.length > 200 ||
    typeof sh !== 'string' ||
    !SHA256_HEX_RE.test(sh) ||
    !Number.isInteger(sv) ||
    (sv as number) < 1 ||
    typeof jti !== 'string' ||
    !/^[A-Za-z0-9_-]{8,128}$/.test(jti) ||
    !Number.isSafeInteger(iat) ||
    !Number.isSafeInteger(exp) ||
    (exp as number) <= (iat as number) ||
    ((exp as number) - (iat as number)) * 1000 > MAX_ACCEPTANCE_TOKEN_TTL_MS
  ) {
    return { valid: false, reason: 'malformed' };
  }

  const skew = options.clockSkewSeconds ?? 0;
  if (!Number.isFinite(skew) || skew < 0 || skew > 300) {
    throw new RangeError('clockSkewSeconds must be between 0 and 300.');
  }
  const nowSeconds = Math.floor(parseTimeMs(options.now ?? Date.now(), 'now') / 1000);
  if ((iat as number) > nowSeconds + skew) return { valid: false, reason: 'not_yet_valid' };
  if (nowSeconds >= (exp as number) + skew) return { valid: false, reason: 'expired' };

  if (
    options.expectedAcceptanceId !== undefined &&
    !timingSafeEqualString(aid, options.expectedAcceptanceId)
  ) {
    return { valid: false, reason: 'acceptance_mismatch' };
  }
  if (
    options.expectedSnapshotHash !== undefined &&
    !timingSafeEqualString(sh, options.expectedSnapshotHash)
  ) {
    return { valid: false, reason: 'snapshot_mismatch' };
  }

  return {
    valid: true,
    claims: {
      version: 1,
      acceptanceId: aid,
      snapshotHash: sh,
      snapshotVersion: sv as number,
      tokenId: jti,
      issuedAt: new Date((iat as number) * 1000).toISOString(),
      expiresAt: new Date((exp as number) * 1000).toISOString(),
    },
  };
}

// ---------------------------------------------------------------------------
// Acceptance evidence
// ---------------------------------------------------------------------------

export type AcceptanceMethod = 'opaque_token' | 'signed_token';

export interface AcceptanceEvidence {
  /** Name the customer typed/confirmed when accepting. */
  acceptedByName: string;
  /** ISO timestamp of acceptance. */
  acceptedAt: string;
  /**
   * Client IP as resolved by the caller from the trusted connection/proxy
   * chain. Never populate this from an untrusted X-Forwarded-For header.
   */
  ipAddress: string | null;
  userAgent: string | null;
  snapshotHash: string;
  snapshotVersion: number;
  acceptanceMethod: AcceptanceMethod | null;
}

function normalizeName(name: unknown): string {
  if (typeof name !== 'string') throw new TypeError('acceptedByName must be a string.');
  const normalized = name.replace(/\s+/g, ' ').trim();
  if (normalized.length === 0 || normalized.length > 200) {
    throw new TypeError('acceptedByName must be 1-200 characters.');
  }
  if (/[\u0000-\u001f\u007f]/.test(normalized)) {
    throw new TypeError('acceptedByName must not contain control characters.');
  }
  return normalized;
}

function normalizeIp(ipAddress: string | null | undefined): string | null {
  if (ipAddress === null || ipAddress === undefined) return null;
  if (typeof ipAddress !== 'string') throw new TypeError('ipAddress must be a string.');
  const trimmed = ipAddress.trim();
  if (trimmed.length === 0) return null;
  if (isIP(trimmed) === 0) throw new TypeError('ipAddress must be a valid IPv4 or IPv6 address.');
  return trimmed.toLowerCase();
}

function normalizeUserAgent(userAgent: string | null | undefined): string | null {
  if (userAgent === null || userAgent === undefined) return null;
  if (typeof userAgent !== 'string') throw new TypeError('userAgent must be a string.');
  const normalized = userAgent
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_ACCEPTANCE_USER_AGENT_LENGTH)
    .trimEnd();
  return normalized.length === 0 ? null : normalized;
}

/**
 * Build the evidence record to persist alongside an acceptance: who accepted,
 * when, from where, and the hash/version of exactly what they accepted.
 * Throws on invalid input so incomplete evidence is never silently stored.
 */
export function createAcceptanceEvidence(input: {
  acceptedByName: string;
  acceptedAt?: AcceptanceTimeInput;
  ipAddress?: string | null;
  userAgent?: string | null;
  snapshot?: { sha256: string; version: number };
  snapshotHash?: string;
  snapshotVersion?: number;
  acceptanceMethod?: AcceptanceMethod;
}): AcceptanceEvidence {
  const binding = resolveSnapshotBinding(
    input.snapshot,
    input.snapshotHash,
    input.snapshotVersion ?? input.snapshot?.version
  );
  if (binding.snapshotHash === null || binding.snapshotVersion === null) {
    throw new TypeError('Acceptance evidence requires a snapshot hash and version.');
  }
  if (
    input.acceptanceMethod !== undefined &&
    input.acceptanceMethod !== 'opaque_token' &&
    input.acceptanceMethod !== 'signed_token'
  ) {
    throw new TypeError("acceptanceMethod must be 'opaque_token' or 'signed_token'.");
  }
  return {
    acceptedByName: normalizeName(input.acceptedByName),
    acceptedAt: new Date(parseTimeMs(input.acceptedAt ?? Date.now(), 'acceptedAt')).toISOString(),
    ipAddress: normalizeIp(input.ipAddress),
    userAgent: normalizeUserAgent(input.userAgent),
    snapshotHash: binding.snapshotHash,
    snapshotVersion: binding.snapshotVersion,
    acceptanceMethod: input.acceptanceMethod ?? null,
  };
}

/** Structural check for a stored evidence record (extra fields are allowed). */
export function isAcceptanceEvidence(value: unknown): value is AcceptanceEvidence {
  if (!isPlainObject(value)) return false;
  try {
    normalizeName(value.acceptedByName);
    if (value.acceptedByName !== normalizeName(value.acceptedByName)) return false;
  } catch {
    return false;
  }
  if (
    typeof value.acceptedAt !== 'string' ||
    tryParseTimeMs(value.acceptedAt) === null ||
    new Date(tryParseTimeMs(value.acceptedAt) as number).toISOString() !== value.acceptedAt
  ) {
    return false;
  }
  if (value.ipAddress !== null && (typeof value.ipAddress !== 'string' || isIP(value.ipAddress) === 0)) {
    return false;
  }
  if (
    value.userAgent !== null &&
    (typeof value.userAgent !== 'string' ||
      value.userAgent.length === 0 ||
      value.userAgent.length > MAX_ACCEPTANCE_USER_AGENT_LENGTH ||
      /[\u0000-\u001f\u007f]/.test(value.userAgent))
  ) {
    return false;
  }
  if (typeof value.snapshotHash !== 'string' || !SHA256_HEX_RE.test(value.snapshotHash)) {
    return false;
  }
  if (!Number.isInteger(value.snapshotVersion) || (value.snapshotVersion as number) < 1) {
    return false;
  }
  return (
    value.acceptanceMethod === null ||
    value.acceptanceMethod === 'opaque_token' ||
    value.acceptanceMethod === 'signed_token'
  );
}

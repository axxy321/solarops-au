import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ACCEPTANCE_SNAPSHOT_VERSION,
  DEFAULT_ACCEPTANCE_TOKEN_TTL_MS,
  MAX_ACCEPTANCE_USER_AGENT_LENGTH,
  acceptanceTokenExpiresAt,
  canonicalJsonStringify,
  createAcceptanceEvidence,
  createAcceptanceSnapshot,
  createSignedAcceptanceToken,
  generateAcceptanceToken,
  hashAcceptanceToken,
  isAcceptanceEvidence,
  isAcceptanceTokenExpired,
  issueAcceptanceToken,
  sha256Hex,
  timingSafeEqualString,
  validateAcceptanceToken,
  verifyAcceptanceSnapshot,
  verifyAcceptanceTokenHash,
  verifySignedAcceptanceToken,
} from '../server/acceptance.ts';

const T0 = Date.parse('2026-12-06T00:00:00.000Z');
const SECRET = 'test-acceptance-secret-at-least-32-bytes!!';
const QUOTE = {
  jobNumber: 'SO-1001',
  totalPayable: 8500,
  lineItems: [
    { description: 'Panels', qty: 16, amount: 6000 },
    { description: 'Inverter', qty: 1, amount: 2500 },
  ],
  termsVersion: '2026-01',
};

describe('canonical JSON snapshot', () => {
  it('sorts object keys recursively and preserves array order', () => {
    expect(canonicalJsonStringify({ b: 1, a: { d: [3, 1], c: true } })).toBe(
      '{"a":{"c":true,"d":[3,1]},"b":1}'
    );
    // Key insertion order must not change the snapshot.
    expect(canonicalJsonStringify({ a: 1, b: 2 })).toBe(canonicalJsonStringify({ b: 2, a: 1 }));
    expect(canonicalJsonStringify([2, 1])).not.toBe(canonicalJsonStringify([1, 2]));
  });

  it('normalises -0 and encodes strings/numbers/null deterministically', () => {
    expect(canonicalJsonStringify({ n: -0 })).toBe('{"n":0}');
    expect(canonicalJsonStringify({ s: 'a"b\nc', x: null, f: 1.5 })).toBe(
      '{"f":1.5,"s":"a\\"b\\nc","x":null}'
    );
  });

  it('rejects values JSON would silently drop or coerce', () => {
    expect(() => canonicalJsonStringify({ a: undefined })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ a: () => 1 })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ a: Number.NaN })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ a: Infinity })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ a: 10n })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ at: new Date(T0) })).toThrow(TypeError);
    expect(() => canonicalJsonStringify({ m: new Map() })).toThrow(TypeError);
    expect(() => canonicalJsonStringify([undefined])).toThrow(TypeError);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => canonicalJsonStringify(circular)).toThrow(/circular/);
  });

  it('hashes the version-tagged canonical JSON with SHA-256', () => {
    const snapshot = createAcceptanceSnapshot(QUOTE);
    expect(snapshot.version).toBe(ACCEPTANCE_SNAPSHOT_VERSION);
    expect(snapshot.canonicalJson).toBe(canonicalJsonStringify(QUOTE));
    const expected = crypto
      .createHash('sha256')
      .update(`solarops-au:acceptance-snapshot:v1\n${snapshot.canonicalJson}`, 'utf8')
      .digest('hex');
    expect(snapshot.sha256).toBe(expected);
    expect(snapshot.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('verifies an unchanged snapshot and rejects any change', () => {
    const snapshot = createAcceptanceSnapshot(QUOTE);
    const reordered = {
      termsVersion: '2026-01',
      lineItems: QUOTE.lineItems,
      totalPayable: 8500,
      jobNumber: 'SO-1001',
    };
    expect(verifyAcceptanceSnapshot(snapshot, reordered)).toBe(true);
    expect(verifyAcceptanceSnapshot(snapshot, { ...QUOTE, totalPayable: 8400 })).toBe(false);
    expect(verifyAcceptanceSnapshot({ version: 999, sha256: snapshot.sha256 }, QUOTE)).toBe(false);
    expect(verifyAcceptanceSnapshot({ version: 1, sha256: 'not-a-hash' }, QUOTE)).toBe(false);
    expect(verifyAcceptanceSnapshot(snapshot, { bad: undefined })).toBe(false);
  });
});

describe('timing-safe comparison', () => {
  it('compares equal, different, and different-length strings', () => {
    expect(timingSafeEqualString('abc', 'abc')).toBe(true);
    expect(timingSafeEqualString('abc', 'abd')).toBe(false);
    expect(timingSafeEqualString('abc', 'abcd')).toBe(false);
    expect(timingSafeEqualString('', '')).toBe(true);
    expect(timingSafeEqualString('abc', null)).toBe(false);
    expect(timingSafeEqualString(undefined, undefined)).toBe(false);
  });
});

describe('opaque acceptance tokens', () => {
  it('generates unique 256-bit base64url tokens and refuses weak lengths', () => {
    const a = generateAcceptanceToken();
    const b = generateAcceptanceToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(() => generateAcceptanceToken(16)).toThrow(RangeError);
    expect(() => generateAcceptanceToken(32.5)).toThrow(RangeError);
  });

  it('stores only a domain-separated hash, never the raw token', () => {
    const snapshot = createAcceptanceSnapshot(QUOTE);
    const { token, record } = issueAcceptanceToken({ now: T0, snapshot });
    expect(record.tokenHash).toBe(hashAcceptanceToken(token));
    expect(record.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(record)).not.toContain(token);
    expect(record.snapshotHash).toBe(snapshot.sha256);
    expect(record.snapshotVersion).toBe(1);
    expect(record.issuedAt).toBe(new Date(T0).toISOString());
    expect(record.expiresAt).toBe(new Date(T0 + DEFAULT_ACCEPTANCE_TOKEN_TTL_MS).toISOString());
    expect(record.usedAt).toBeNull();
    expect(record.revokedAt).toBeNull();
    expect(verifyAcceptanceTokenHash(token, record.tokenHash)).toBe(true);
    expect(verifyAcceptanceTokenHash(`${token}x`, record.tokenHash)).toBe(false);
    expect(verifyAcceptanceTokenHash(token, 'garbage')).toBe(false);
    expect(verifyAcceptanceTokenHash('', record.tokenHash)).toBe(false);
    expect(() => hashAcceptanceToken('has spaces in it.....')).toThrow(TypeError);
  });

  it('validates expiry boundary, single-use, revocation, and snapshot binding', () => {
    const snapshot = createAcceptanceSnapshot(QUOTE);
    const { token, record } = issueAcceptanceToken({ now: T0, ttlMs: 60_000, snapshot });

    expect(
      validateAcceptanceToken({ token, record, now: T0 + 59_999, expectedSnapshotHash: snapshot.sha256 })
    ).toEqual({ valid: true });
    // Expired at exactly expiresAt.
    expect(validateAcceptanceToken({ token, record, now: T0 + 60_000 })).toEqual({
      valid: false,
      reason: 'expired',
    });
    expect(isAcceptanceTokenExpired(record.expiresAt, T0 + 60_000)).toBe(true);
    expect(acceptanceTokenExpiresAt(T0, 60_000)).toBe(new Date(T0 + 60_000).toISOString());

    const used = { ...record, usedAt: new Date(T0 + 1000).toISOString() };
    expect(validateAcceptanceToken({ token, record: used, now: T0 + 2000 })).toEqual({
      valid: false,
      reason: 'already_used',
    });

    const revoked = { ...record, revokedAt: new Date(T0 + 1000).toISOString() };
    expect(validateAcceptanceToken({ token, record: revoked, now: T0 + 2000 })).toEqual({
      valid: false,
      reason: 'revoked',
    });

    const otherSnapshot = createAcceptanceSnapshot({ ...QUOTE, totalPayable: 1 });
    expect(
      validateAcceptanceToken({
        token,
        record,
        now: T0 + 1000,
        expectedSnapshotHash: otherSnapshot.sha256,
      })
    ).toEqual({ valid: false, reason: 'snapshot_mismatch' });
  });

  it('reveals no record state to a wrong token and fails closed on bad records', () => {
    const { record } = issueAcceptanceToken({ now: T0, ttlMs: 1000 });
    const expiredAndUsed = {
      ...record,
      usedAt: new Date(T0).toISOString(),
    };
    expect(
      validateAcceptanceToken({ token: generateAcceptanceToken(), record: expiredAndUsed, now: T0 + 5000 })
    ).toEqual({ valid: false, reason: 'invalid_token' });
    expect(validateAcceptanceToken({ token: 'x'.repeat(43), record: null })).toEqual({
      valid: false,
      reason: 'invalid_record',
    });
    expect(
      validateAcceptanceToken({
        token: 'x'.repeat(43),
        record: { tokenHash: 'nope', expiresAt: new Date(T0).toISOString() },
      })
    ).toEqual({ valid: false, reason: 'invalid_record' });
  });

  it('refuses non-positive or excessive TTLs', () => {
    expect(() => issueAcceptanceToken({ ttlMs: 0 })).toThrow(RangeError);
    expect(() => issueAcceptanceToken({ ttlMs: 91 * 24 * 60 * 60 * 1000 })).toThrow(RangeError);
  });
});

describe('HMAC-signed acceptance tokens', () => {
  const snapshot = createAcceptanceSnapshot(QUOTE);

  it('round-trips claims bound to acceptance id and snapshot', () => {
    const token = createSignedAcceptanceToken({
      secret: SECRET,
      acceptanceId: 'acc-123',
      snapshotHash: snapshot.sha256,
      snapshotVersion: snapshot.version,
      tokenId: 'token-id-123456',
      now: T0,
      ttlMs: 60_000,
    });
    expect(token).toMatch(/^acc1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    const result = verifySignedAcceptanceToken(token, {
      secret: SECRET,
      now: T0 + 1000,
      expectedAcceptanceId: 'acc-123',
      expectedSnapshotHash: snapshot.sha256,
    });
    expect(result).toEqual({
      valid: true,
      claims: {
        version: 1,
        acceptanceId: 'acc-123',
        snapshotHash: snapshot.sha256,
        snapshotVersion: 1,
        tokenId: 'token-id-123456',
        issuedAt: new Date(T0).toISOString(),
        expiresAt: new Date(T0 + 60_000).toISOString(),
      },
    });
    // A signed token can also be hash-stored for single-use tracking.
    expect(hashAcceptanceToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('generates a unique tokenId when none is supplied', () => {
    const make = () =>
      createSignedAcceptanceToken({
        secret: SECRET,
        acceptanceId: 'acc-123',
        snapshotHash: snapshot.sha256,
        now: T0,
      });
    const a = verifySignedAcceptanceToken(make(), { secret: SECRET, now: T0 });
    const b = verifySignedAcceptanceToken(make(), { secret: SECRET, now: T0 });
    expect(a.valid && b.valid && a.claims.tokenId !== b.claims.tokenId).toBe(true);
  });

  it('rejects tampered payloads, wrong secrets, and malformed tokens', () => {
    const token = createSignedAcceptanceToken({
      secret: SECRET,
      acceptanceId: 'acc-123',
      snapshotHash: snapshot.sha256,
      now: T0,
      ttlMs: 60_000,
    });
    const [prefix, payload, signature] = token.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({ v: 1, aid: 'acc-999', sh: snapshot.sha256, sv: 1, jti: 'token-id-123456', iat: T0 / 1000, exp: T0 / 1000 + 60 }),
      'utf8'
    ).toString('base64url');
    expect(
      verifySignedAcceptanceToken(`${prefix}.${tamperedPayload}.${signature}`, {
        secret: SECRET,
        now: T0,
      })
    ).toEqual({ valid: false, reason: 'invalid_signature' });
    expect(
      verifySignedAcceptanceToken(token, { secret: `${SECRET}-other`, now: T0 })
    ).toEqual({ valid: false, reason: 'invalid_signature' });
    expect(verifySignedAcceptanceToken('not-a-token', { secret: SECRET, now: T0 })).toEqual({
      valid: false,
      reason: 'malformed',
    });
    expect(verifySignedAcceptanceToken(`${payload}.${signature}`, { secret: SECRET, now: T0 })).toEqual({
      valid: false,
      reason: 'malformed',
    });
    expect(verifySignedAcceptanceToken(null, { secret: SECRET, now: T0 })).toEqual({
      valid: false,
      reason: 'malformed',
    });
    // Padded (non-canonical) base64url is rejected.
    expect(
      verifySignedAcceptanceToken(`${token}=`, { secret: SECRET, now: T0 })
    ).toEqual({ valid: false, reason: 'malformed' });
  });

  it('enforces expiry, not-before, and expected bindings', () => {
    const token = createSignedAcceptanceToken({
      secret: SECRET,
      acceptanceId: 'acc-123',
      snapshotHash: snapshot.sha256,
      now: T0,
      ttlMs: 60_000,
    });
    expect(verifySignedAcceptanceToken(token, { secret: SECRET, now: T0 + 60_000 })).toEqual({
      valid: false,
      reason: 'expired',
    });
    expect(verifySignedAcceptanceToken(token, { secret: SECRET, now: T0 - 1000 })).toEqual({
      valid: false,
      reason: 'not_yet_valid',
    });
    expect(
      verifySignedAcceptanceToken(token, { secret: SECRET, now: T0 - 1000, clockSkewSeconds: 5 }).valid
    ).toBe(true);
    expect(
      verifySignedAcceptanceToken(token, {
        secret: SECRET,
        now: T0,
        expectedAcceptanceId: 'acc-other',
      })
    ).toEqual({ valid: false, reason: 'acceptance_mismatch' });
    expect(
      verifySignedAcceptanceToken(token, {
        secret: SECRET,
        now: T0,
        expectedSnapshotHash: createAcceptanceSnapshot({ other: true }).sha256,
      })
    ).toEqual({ valid: false, reason: 'snapshot_mismatch' });
  });

  it('refuses weak secrets and ambiguous or excessive lifetimes', () => {
    expect(() =>
      createSignedAcceptanceToken({
        secret: 'short',
        acceptanceId: 'acc-123',
        snapshotHash: snapshot.sha256,
        now: T0,
      })
    ).toThrow(/at least 32 bytes/);
    expect(() => verifySignedAcceptanceToken('acc1.x.y', { secret: 'short' })).toThrow(
      /at least 32 bytes/
    );
    expect(() =>
      createSignedAcceptanceToken({
        secret: SECRET,
        acceptanceId: 'acc-123',
        snapshotHash: snapshot.sha256,
        now: T0,
        ttlMs: 1000,
        expiresAt: T0 + 1000,
      })
    ).toThrow(/either ttlMs or expiresAt/);
    expect(() =>
      createSignedAcceptanceToken({
        secret: SECRET,
        acceptanceId: 'acc-123',
        snapshotHash: snapshot.sha256,
        now: T0,
        expiresAt: T0 - 1000,
      })
    ).toThrow(RangeError);
  });
});

describe('acceptance evidence', () => {
  const snapshot = createAcceptanceSnapshot(QUOTE);

  it('records name, time, IP, user-agent, and snapshot binding', () => {
    const evidence = createAcceptanceEvidence({
      acceptedByName: '  Jane   Citizen ',
      acceptedAt: T0,
      ipAddress: '203.0.113.10',
      userAgent: 'Mozilla/5.0 (Test)',
      snapshot,
      acceptanceMethod: 'signed_token',
    });
    expect(evidence).toEqual({
      acceptedByName: 'Jane Citizen',
      acceptedAt: new Date(T0).toISOString(),
      ipAddress: '203.0.113.10',
      userAgent: 'Mozilla/5.0 (Test)',
      snapshotHash: snapshot.sha256,
      snapshotVersion: 1,
      acceptanceMethod: 'signed_token',
    });
    expect(isAcceptanceEvidence(evidence)).toBe(true);
    expect(isAcceptanceEvidence({ ...evidence, id: 'row-1' })).toBe(true);
  });

  it('accepts IPv6, null IP/user-agent, and truncates overlong user-agents', () => {
    const evidence = createAcceptanceEvidence({
      acceptedByName: 'Jane Citizen',
      acceptedAt: new Date(T0),
      ipAddress: '2001:DB8::1',
      userAgent: 'x'.repeat(MAX_ACCEPTANCE_USER_AGENT_LENGTH + 100),
      snapshotHash: snapshot.sha256,
      snapshotVersion: 1,
    });
    expect(evidence.ipAddress).toBe('2001:db8::1');
    expect(evidence.userAgent).toHaveLength(MAX_ACCEPTANCE_USER_AGENT_LENGTH);
    expect(evidence.acceptanceMethod).toBeNull();

    const minimal = createAcceptanceEvidence({
      acceptedByName: 'Jane Citizen',
      acceptedAt: T0,
      snapshot,
    });
    expect(minimal.ipAddress).toBeNull();
    expect(minimal.userAgent).toBeNull();
    expect(isAcceptanceEvidence(minimal)).toBe(true);
  });

  it('rejects incomplete or invalid evidence instead of storing it', () => {
    expect(() =>
      createAcceptanceEvidence({ acceptedByName: '   ', acceptedAt: T0, snapshot })
    ).toThrow(TypeError);
    expect(() =>
      createAcceptanceEvidence({
        acceptedByName: 'Jane Citizen',
        acceptedAt: T0,
        ipAddress: '999.1.1.1',
        snapshot,
      })
    ).toThrow(TypeError);
    expect(() =>
      createAcceptanceEvidence({
        acceptedByName: 'Jane Citizen',
        acceptedAt: 'not-a-date',
        snapshot,
      })
    ).toThrow(TypeError);
    expect(() =>
      createAcceptanceEvidence({ acceptedByName: 'Jane Citizen', acceptedAt: T0 })
    ).toThrow(/snapshot hash and version/);

    const evidence = createAcceptanceEvidence({
      acceptedByName: 'Jane Citizen',
      acceptedAt: T0,
      snapshot,
    });
    expect(isAcceptanceEvidence({ ...evidence, snapshotHash: 'nope' })).toBe(false);
    expect(isAcceptanceEvidence({ ...evidence, ipAddress: 'not-an-ip' })).toBe(false);
    expect(isAcceptanceEvidence({ ...evidence, acceptedAt: 'yesterday' })).toBe(false);
    expect(isAcceptanceEvidence(null)).toBe(false);
  });
});

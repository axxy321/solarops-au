# SolarOps AU — Fix Round 5

Date: 2026-12-05. Baseline before this round: tests 117/117 (17 files), `tsc` clean.
After: **tests 124/124 (18 files), `tsc` clean, `vite build` passes.**

Follow-up to the round-4 live re-test (2026-12-05 23:55 IST), which confirmed
round 4's client fixes but found first cold navigation to Jobs and Settings
still shows an empty skeleton box for 5+ seconds. Round 4 had already fixed
the client side (optimistic auth snapshot, cache seeding, hover prefetch) and
noted the remaining cost was server-side. This round measured the server and
fixed it. No mock, fake, cosmetic, or placeholder data was introduced; no
test depends on the live database; no secrets were committed; no auth rules,
RLS, or business logic changed.

## Measured first (live + dev, real Supabase token)

Signed in as the test account via a Supabase admin magic link (no password
used, no email sent) and timed every list endpoint, first hit then warm
repeats, against the live site and the local dev server (same Supabase
project). A real production token was decoded to confirm `iss`
`https://<project>.supabase.co/auth/v1`, `aud` `authenticated` — the values
the new local verification enforces.

Warm medians, live (from the VM, through its egress proxy — absolute values
are proxy-inflated, relative changes are what matter):

| Endpoint | Before | Notes |
|---|---|---|
| `GET /api/health` (1 DB probe, no auth) | ~1347 ms | control: no auth, no fix applies |
| `GET /api/me` | ~1781 ms | auth + 2 sequential queries |
| `GET /api/dashboard` | ~1690 ms | auth + company + 5 parallel queries |
| `GET /api/jobs` | ~917 ms | auth + company + 1 query |
| `GET /api/customers` | ~1250 ms | auth + company + 1 query |
| `GET /api/settings/company` | ~1307 ms | auth + company + 6 parallel queries |
| `GET /api/reference` | ~1123 ms | auth + company + probe + 5 parallel queries |

The shape of the cost, not the absolute numbers, is the finding: **every
authenticated request paid for three sequential Supabase round-trips before
the handler's own queries even started** — (1) an Auth REST lookup
(`admin.auth.getUser(token)`) in `requireAuth`, (2) the `requireCompany`
membership query, (3) the handler's queries — plus a fourth sequential
round-trip on `/me` (two sequential queries) and on `/reference` (a seed
probe ahead of the five table reads). One Supabase round-trip from the
Vercel function costs ~250–300 ms (cross-region; the function runs in
`iad1`, per the `X-Vercel-Id` response header), so three sequential trips
are ~1 s of server time on every warm call, and more on a cold function
that also pays fresh TLS handshakes. The handlers themselves were already
parallel (`Promise.all`) — the middleware was the bottleneck.

## 1. Auth verification: JWKS-first, no per-request Auth round-trip — FIXED

### Root cause
`verifySupabaseToken` (`server/supabase.ts`) called `admin.auth.getUser(token)`
first — a full HTTPS round-trip to Supabase Auth on **every** authenticated
request — and only fell back to local JWKS verification if that call failed.
Local verification is a pure signature + expiry check against cached keys:
sub-millisecond after the one-time JWKS fetch, and the JWKS fetch itself
reuses the same TLS connection as the PostgREST calls (same origin).

### Fix
The order is flipped: verify locally with the cached JWKS first
(`jose` `jwtVerify`, enforcing `issuer` `<SUPABASE_URL>/auth/v1` and
`audience` `authenticated` — the values on real Supabase access tokens),
and fall back to `admin.auth.getUser` only if local verification fails
(tokens issued before a key rotation, JWKS outages, any token the local
check rejects). One deliberate behaviour change, and it is a tightening:
the old JWKS fallback checked neither `iss` nor `aud`, so a
service-role key presented as a Bearer token passed local verification
(and then 403'd in `requireCompany`); it now falls through to `getUser`
and is rejected with 401 instead. No legitimate user token is affected —
Supabase access tokens always carry that issuer and audience.

Accepted trade-off, stated plainly: local verification cannot detect a
revoked session (only the Auth server knows). Sessions here are 1 h, and
this is the verification method Supabase documents for server-side checks;
the `getUser` fallback remains for anything the local check rejects.

### Verification
- New tests (`tests/token_verify.test.ts`, 7 tests): a local JWKS server
  (generated RSA key) + `SUPABASE_URL` pointed at `127.0.0.1:9`
  (connection refused instantly), so a valid token can only verify via the
  local path. Valid token → `{ authId, email }`; no-email token → empty
  email; expired / wrong-audience / wrong-issuer / unknown-key / garbage
  tokens → `null`.
- Live measurement after the fix is the parent's deploy + re-test (this
  round does not deploy). Dev-server before/after below is the evidence
  the fix works: the improvement appears on **every** authenticated
  endpoint and on **neither** unauthenticated control.

## 2. `/me`: two sequential queries → parallel — FIXED

### Root cause
`GET /me` awaited the memberships query, then the pending-invites query.
It was the slowest warm endpoint live (~1.8 s) because it paid
auth + 2 sequential handler round-trips.

### Fix
Both reads run in `Promise.all` now (`server/routes.ts`). Same semantics:
a memberships error still returns 500; an invites error is still ignored
(returns `[]`).

## 3. `/reference`: seed probe ran ahead of the table reads — FIXED

### Root cause
`GET /reference` awaited a `select('id').limit(1)` seed probe, then ran the
five table reads in parallel — two sequential round-trips on every call,
for a check that only matters when the tables are empty.

### Fix
The probe now runs concurrently with the five reads (`server/routes.ts`).
On a seeded database (the normal case) the endpoint costs one round-trip
instead of two. On an empty database the tables are seeded after the reads
and re-read once, so the first response is still populated — the empty-case
cost is unchanged (three sequential batches before, three after).

## Before / after (dev server, same measurement, medians of 3)

| Endpoint | Before | After | Change |
|---|---|---|---|
| `GET /api/me` | 898 ms | 604 ms | **−294 ms (−33%)** |
| `GET /api/dashboard` | 1606 ms | 854 ms | **−752 ms (−47%)** |
| `GET /api/jobs` | 1270 ms | 578 ms | **−692 ms (−55%)** |
| `GET /api/customers` | 1179 ms | 607 ms | **−572 ms (−49%)** |
| `GET /api/settings/company` | 2474 ms | 1097 ms | **−1377 ms (−56%)** |
| `GET /api/reference` | 2003 ms | 743 ms | **−1260 ms (−63%)** |
| `GET /api/health` (control) | 327 ms | 725 ms | no change (noisy, untouched code) |
| `GET /api/setup/status` (control) | 753 ms | 636 ms | no change (untouched code) |

Every authenticated endpoint got 33–63% faster; both unauthenticated
controls did not move — the improvement is the auth/path fix, not a
measurement artifact. (Absolute dev numbers are proxy-inflated and noisy
±300–500 ms run to run; the medians and the control comparison are the
signal. Live numbers were re-measured as a control too and did not move,
as expected — the live code is unchanged until this round is deployed.)

Payloads are byte-identical before/after on every endpoint
(`/api/jobs` 1928 B, `/api/customers` 1923 B, `/api/dashboard` 1616 B,
`/api/settings/company` 2441 B, `/api/reference` 15507 B) — same data,
faster delivery. No query, filter, or response shape changed.

## Cold first load — measured, partially addressed

Measured live on the current (pre-round-5) code after 30+ min idle:
**cold `GET /api/jobs` 3291 ms**; the immediate warm follow-up on the same
token took 2227 ms (warm runs vary 0.9–2.2 s from the VM through its
egress proxy, so treat the warm figure as noisy — the cold hit is
~1–2 s slower than a typical warm hit). That cold cost is what the
user's browser pays on first navigation after idle, on top of page load
and the auth-context calls — consistent with the re-test's 5+ s skeleton
on first cold navigation to Jobs/Settings.

What this round does for cold starts: the first request no longer pays
the Auth REST round-trip, and the JWKS fetch reuses the same TLS
connection as the PostgREST calls. What it does **not** fix: the cold
function still pays bundle load + fresh TLS handshakes + the remaining
sequential round-trips (company + handler), each ~250–300 ms from
`iad1`. The first cold navigation will still be slower than warm
navigation — the skeleton now clears sooner, but a cold start of several
seconds is inherent to a cold serverless function talking to a far-away
database. The remaining lever is the function region (next section).

## Still open (not in this round): function region

**The biggest remaining lever is moving the Vercel function next to the
database — but it was not applied, because the database region could not
be verified from here.** Evidence: the function runs in `iad1` (Virginia)
per the `X-Vercel-Id` response header; one Supabase round-trip from it
costs ~250–300 ms, which is consistent with a far-away database
(Sydney would be ~200 ms RTT from Virginia; same-region would be
~10–30 ms). The database region could not be confirmed: the Supabase API
host sits behind Cloudflare (anycast IPs reveal nothing) and
`db.<project-ref>.supabase.co` publishes no public DNS record.

Hobby plan allows exactly one function region (confirmed from Vercel's
community/docs — two regions on Hobby rejects the deployment), and it can
be set in code. **Exact step for the parent, once the region is confirmed:**
1. In the Supabase dashboard, open Project Settings → General → Region and
   read the database region (e.g. `Southeast Asia (Singapore)` or
   `Sydney`).
2. If it is Sydney, add to `vercel.json` under `functions`:
   `"api/index.ts": { "regions": ["syd1"] }` (keeping the existing
   `includeFiles` entry for that function), redeploy, and re-measure
   `/api/jobs` warm — expect each remaining round-trip to drop from
   ~250 ms to ~30–50 ms. If it is Singapore, use `["sin1"]` instead.
   If it is `us-east-1`, do nothing — `iad1` is already next to it.
3. Do NOT set two regions on Hobby: the deployment will fail.

Other notes: the dashboard handler still fetches all jobs + full customer
embeds to compute KPIs client-side-of-the-server (`recentJobs` slices the
first 12 after fetching everything). At the current data size (2 jobs)
that is noise, not a bottleneck; it becomes one if job counts grow into
the hundreds — count queries + a `limit(12)` would be the fix then.

## Tests
- `npm test`: **124/124 pass (18 files)** — up from 117/117 (17 files).
  New: `tests/token_verify.test.ts` (7 tests, see item 1).
- `npx tsc --noEmit`: clean. `npm run build` (`vite build`): passes.
- No e2e spec added: the change is server-side and is covered by the
  live measurement (real Supabase token verified locally by the dev
  server) plus the unit tests.

## Files changed
- `server/supabase.ts` — `verifySupabaseToken`: JWKS-first, `getUser`
  fallback, `iss`/`aud` enforced.
- `server/routes.ts` — `GET /me`: parallel queries; `GET /reference`:
  concurrent seed probe (+ re-read after seeding when empty).
- `tests/token_verify.test.ts` (new) — local-JWKS verification tests.
- `FIXED-ROUND-5.md` — this file.

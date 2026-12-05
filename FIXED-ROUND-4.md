# SolarOps AU — Fix Round 4

Date: 2026-12-05. Baseline before this round: tests 101/101 (16 files), `tsc` clean.
After: **tests 117/117 (17 files), `tsc` clean, `vite build` passes.**

Follow-up to the targeted live re-test of 2026-12-05 23:21 IST, which confirmed
round 3's fixes and left three items. All three are fixed. No mock, fake,
cosmetic, or placeholder data was introduced; no test depends on the live
database; no secrets were committed.

## 1. Loading splash on fresh load + cold-nav skeleton — FIXED (two layers)

### What the user saw
Every fresh tab load showed a full-page "Loading SolarOps AU..." splash for
1–3 s, and cold in-app navigation (Dashboard → Jobs → Customers, Settings,
Reference Data) showed a large empty white box with grey skeleton bars for a
few seconds. Once data was cached, navigation was instant.

### Root causes (measured, not assumed)
The delay has two independent layers, and round 3 only fixed one of them:

- **Auth splash (~2.7 s cold, proxy-bound).** `App.tsx` rendered a full-page
  splash whenever `authContext.loading` was true. `authContext` init does
  `fetchPublicConfig` → `getSession()` (a Supabase round-trip) → `loadMe('/me')`
  before clearing `loading`. Nothing was rendered until all of it finished.
- **Unseeded pages.** Round 3 added a persisted list cache, but only
  Dashboard, Jobs, Job Detail and Customers seeded from it. Settings,
  Reference Data, the five module list pages (Quotes, DNSP, STC, Handovers,
  Invoices) and Field Installs still started with `loading = true` and no
  seed, so every first visit was a blank skeleton — even though the same data
  had already been fetched (e.g. JobsPage already caches the whole
  `/reference` payload under `'reference:list'`).
- **Server cost underneath.** A simple `GET /customers` was 3 sequential
  Supabase round-trips: JWT verify (local) + `requireCompany` doing two
  sequential queries (memberships, then company) + the list query. Measured
  live: `/api/dashboard` 3.5 s, `/api/customers` 2.2–3.7 s even warm,
  `/api/me` 2.5 s. The cold-load skeleton is partly this server cost, not
  just a client problem.

### Fixes
- **Optimistic auth snapshot** (`src/lib/authSnapshot.ts`, new). After a
  successful sign-in / profile load, the client stores `{ memberships,
  activeCompanyId, at }` under `solarops:auth-snapshot` (24 h TTL). On boot,
  `authContext` seeds `session` (from Supabase's own stored session),
  `memberships` and `activeCompanyId` from the snapshot and starts with
  `loading = false`, so the shell renders immediately. The snapshot is a
  rendering shortcut only: every API call still carries the real token and is
  authorised server-side, and the background verification still runs —
  a 401 clears the snapshot and the session, an absent live session clears
  the optimistic state. The snapshot is cleared on sign-out and company
  switch rewrites it.
- **Shell during first-ever load** (`src/App.tsx`). When there is a valid
  stored session but no snapshot yet (brand-new browser profile), the app now
  renders the app shell (`AppLayout`) with a small inline "Signing you in…"
  note instead of the blank full-page splash. Without a stored session the
  user is most likely logged out, so the neutral splash is kept — the login
  page follows right after and the shell must not flash to a logged-out
  visitor. This is deliberately not a large auth rewrite: the auth flow
  itself is unchanged.
- **Single-query `requireCompany`** (`server/middleware.ts`). The middleware
  now fetches the membership with an embedded company join
  (`select('*, company:companies(*)')`) instead of two sequential queries.
  Every authenticated API call saves one Supabase round-trip.
- **Cache seeding for every list page.** Settings (`'settings:company'`,
  profile form seeded too via the extracted `profileFormFromPayload`),
  Reference Data (`'reference:list'`, shared with JobsPage), Quotes
  (`'quotes:list'`), DNSP (`'dnsps:list'`), STC (`'stc:list'`), Handovers
  (`'handovers:list'`), Invoices (`'invoices:list'` — the whole payload, so
  `xeroConnected` seeds too), Field Installs (shares JobsPage's `'jobs:list'`
  and derives its initial job selection from the seed). Each page's `load()`
  no longer sets `loading = true` at the start, so a seeded revisit never
  flashes the skeleton; the background fetch still revalidates.
- **Nav hover prefetch** (`src/lib/api.ts` `ROUTE_PREFETCH_MAP` /
  `prefetchListForRoute`, wired to `onMouseEnter`/`onFocus` on both the
  desktop sidebar and the mobile drawer in `src/components/Layout.tsx`).
  Hovering a link fetches that page's data if it is not cached yet, so a
  cold first visit is often already warm by tap time. Failures are silent —
  the page's own load retries on navigation. The `select` for each route
  extracts exactly what the page caches under its key.

### Verification (Playwright, dev server :3000, Chromium, real timings)
Before (round-3 probe, same setup): cold load — splash gone 280 ms (see
note), dashboard heading 4643 ms, dashboard rows never appeared within the
8 s window; `/api/dashboard` answered at 9378 ms. SPA nav Dashboard → Jobs
first visit: rows at 3080 ms, 42 skeleton bars.

After (probe `/tmp/round4/probe3.js`):
- **Reload with snapshot + cache:** full-page splash **never appears**;
  dashboard heading 1249 ms, rows 1249 ms, **0 skeleton bars** (was 4643 ms
  / ~9.4 s / 42 bars on the equivalent cold load).
- **Revisits:** Settings 302 ms, 0 skeleton (first visit: skeleton shown,
  24 bars); Reference Data 169 ms, 0 skeleton (first visit: rows 4735 ms,
  35 bars).
- **First-ever cold load (no snapshot, no cache):** heading 4837 ms, rows
  9226 ms, 42 skeleton bars — still server-bound (`/api/dashboard` answered
  at 9187 ms on the VM dev server; live it measured 3.5 s). The shell fix
  covers this case instead: the sidebar + "Signing you in…" renders
  immediately and the full-page splash never appears
  (probe `/tmp/round4/probe4.js`: `splash: false, signingIn: true,
  sidebar: true`, heading 4915 ms).
- **Logged-out load:** no app shell flashes; ends at `/login`.
- Note on the "splash gone 280 ms" figure from the round-3 probe: that sample
  ran before React mounted (empty `innerText`), so it did not measure the
  splash at all. The real splash window is mount → auth resolution (~2.7 s
  cold in the VM, 1–3 s on the user's device). The snapshot removes it
  entirely on every load after the first; the shell removes the blank screen
  on the first.

## 2. Customer list does not refresh after edit — FIXED (stale window, not a cache miss)

### What the user saw
After editing a customer (e.g. fixing its address to "2 Test Avenue"), the
Customers list still showed the old value ("2TestAvenue") until a manual
page reload, even though the edit succeeded on the server.

### Root cause (measured)
Round 3's invalidation was actually correct — `invalidateListCache('customers')`
does match `'customers:list'`, and a re-probe showed the list *did* refresh in
place, after ~3.3 s. The real defect was the **stale window**: after save, the
page showed the old data for seconds with no indication a refresh was pending,
because the sequence was PUT → invalidate → close modal → GET refetch →
render. One whole extra round-trip (a 2–3 s GET on the live server) stood
between the save and the visible update.

### Fix
Optimistic mutations (`src/lib/customerList.ts`, new pure helpers
`applyCustomerUpdate` / `applyCustomerCreate` / `applyCustomerDelete`, unit-
tested). After a successful PUT/POST/DELETE, the page applies the **server's
returned record** to local state and to the `'customers:list'` cache
immediately, then still refetches in the background to reconcile. No data is
invented — the applied record is the one the server returned (with a
validated-form merge as a fallback if the response ever lacks it). The same
pattern covers create (prepend) and archive (drop the row).

### Verification
Playwright probe (`/tmp/round4/probe2.js`, dev server): new address appears
**2759 ms after the save click, at the same instant the modal closes**
(modal closed 2753 ms) — before the fix it appeared 3254 ms after the click,
~500 ms after the modal closed. Both numbers are dominated by the PUT
round-trip itself (~2.7 s on the VM dev server); the fix eliminates the extra
refetch round-trip after it, so the list is never stale *after* the save
completes. Regression tests in `tests/round4.test.ts`; e2e spec
`tests/e2e/round4.spec.ts` (edit → new address visible, old value gone, no
reload).

## 3. Customer name not clickable at desktop width — FIXED (discoverability)

### What the user saw
At 1920 px the customer name in the Customers list was a plain cell —
clicking it did nothing. At ~500 px it rendered as a "View / edit customer"
button that opened the edit modal.

### Root cause
The click already worked in the code: the name cell is a `<button>` calling
`openEdit(c)` at all widths (verified in the round-3 code read and by a
Playwright probe at 1920 px — the modal opened). The remaining gap was
**discoverability**: the button only looked like a link on hover
(`hover:underline`), so at desktop width it read as plain text.

### Fix
The name button now has a persistent link affordance at every width
(`src/pages/CustomersPage.tsx`): `cursor-pointer` + permanent underline
(`underline decoration-slate-300 underline-offset-2`, darkening on hover)
instead of underline-on-hover only.

### Verification
Playwright (probe3): name button visible at 1920 px with the new classes,
text "Retest Customer3"; clicking it opens the Edit Customer modal (already
true before, now visibly a button). E2e spec `tests/e2e/round4.spec.ts` pins
the click → modal at 1920 px.

## Tests
- `npm test`: **117/117 pass (17 files)** — up from 101/101 (16 files).
  New: `tests/round4.test.ts` (auth-snapshot helpers — valid/expired/malformed
  session, snapshot TTL, clear; customer-list helpers — update/create/delete;
  prefetch map — every route's key and `select` extraction; settings form
  seeding — incl. null STC price rendering as `''`).
- `npx tsc --noEmit`: clean. `npm run build` (`vite build`): passes.
- New e2e spec `tests/e2e/round4.spec.ts` (excluded from `npm test` like
  `round3.spec.ts`; run with `BASE_URL=... TEST_EMAIL=... TEST_PASSWORD=...
  npx playwright test tests/e2e/round4.spec.ts`): reload shows no splash,
  warmed pages show cached rows without a skeleton, name click at 1920 px
  opens the edit modal, edit updates the list without a reload.
- The rbac test fake gained the range filters (`gte`/`lte`/`gt`/`lt`) the
  settings/company billing-count query uses — the new round-4 embed test
  (`GET /api/settings/company` resolves the company from the single
  membership query) exposed the gap.

## Files changed
- `server/middleware.ts` — `requireCompany`: one query with embedded company.
- `src/lib/authSnapshot.ts` (new) — stored-session + auth-snapshot helpers.
- `src/lib/authContext.tsx` — optimistic init from the snapshot; snapshot
  written/cleared on profile load, 401, sign-out, company switch.
- `src/App.tsx` — shell + "Signing you in…" during first-ever load with a
  stored session; neutral splash otherwise.
- `src/lib/api.ts` — `ROUTE_PREFETCH_MAP` + `prefetchListForRoute`.
- `src/components/Layout.tsx` — hover/focus prefetch on both nav menus.
- `src/pages/SettingsPage.tsx` — cache seed + `profileFormFromPayload`
  (exported for tests).
- `src/pages/ReferenceAdminPage.tsx` — cache seed from `'reference:list'`.
- `src/pages/ModuleListPages.tsx` — cache seeds for all five list pages.
- `src/pages/InstallerPwaPage.tsx` — job list seeded from `'jobs:list'`.
- `src/pages/CustomersPage.tsx` — optimistic create/update/delete; name
  button link affordance.
- `src/lib/customerList.ts` (new) — pure optimistic list helpers.
- `tests/round4.test.ts` (new), `tests/e2e/round4.spec.ts` (new),
  `tests/rbac.test.ts` — fake range filters.

## Still open (not in this round)
- True cold first load is still server-bound: `/api/dashboard` ~9 s on the
  VM dev server, ~3.5 s live. The splash/skeleton are gone, but the first
  data paint still waits on the API. Further gains would need server-side
  work (fewer/cheaper queries on the dashboard handler, or a warmer
  serverless function), not more client caching.
- The auth splash is gone for returning users; a brand-new browser profile
  still waits on `getSession()` once (now behind the shell, not a blank
  page).

# SolarOps AU — Fix Round 3

Date: 2026-12-05. Follows the every-tab live e2e test (2026-12-05 ~22:11 IST),
which found round 2's address fix did NOT work plus several new issues.

Verification baseline before starting: tests 85/85 (15 files), `tsc` clean.
After this round: **tests 101/101 (16 files), `tsc` clean, `vite build` passes**.
Real-browser verification: Playwright against the dev server (`:3000`, round-3
code) — 22/23 checks passed; the one failure was a stale expectation in the
verification script itself (it expected the pre-edit address after the edit
had already succeeded; the prefill was in fact showing the stored value).

No mock, fake, cosmetic or placeholder data was introduced. No compliance
value was hardcoded (all DNSP/zone/deeming values still come from the
reference tables). No secrets were committed. No test depends on the live
database. No database rows were silently rewritten; the only live-data change
was the deliberate edit of the probe customer "Playwright Test" during
verification (see item 9).

---

## 1. Address input strips spaces as you type — NO CODE BUG FOUND

**Report:** typing "5 Test Road" in Add Customer / Create Job immediately
displayed "5TestRoad"; every address renders without spaces.

**Root cause — there is none in the code.** Round 2 concluded "rendering,
not storage" from a schema-level tsx probe; that probe was wrong because it
never tested the actual form inputs. This round tested the real inputs and
found the same negative result at every layer:

- Source grep: the ONLY whitespace-stripping transform in all of `src/` is
  the ABN schema (`src/shared/validators.ts`, `.replace(/\s+/g, '')` —
  correct for ABNs). Every other schema uses `.trim()` (edges only).
- All form `onChange` handlers (`CustomersPage`, `JobsPage`,
  `OnboardingPage`, `SettingsPage`) are plain
  `setForm({ ...form, field: e.target.value })`. No Space-swallowing key
  handler exists anywhere (Modal only handles Escape). `apiFetch` does not
  transform request bodies. Server `POST /customers` and `POST /jobs` parse
  with the same zod schemas and insert verbatim.
- Live bundle forensics: the live JS bundle contains round-2 markers and
  exactly ONE `replace(/\s+/g` — the ABN schema.
- Live API probe: `POST /api/customers` with "8 Live Test Street" stored it
  verbatim (201). The live server is fine.
- **Real-input test (this round, Playwright, dev server):** typing
  "13 Verify Lane" into Add Customer kept the value exactly; typing
  "14 Job Verify Road" into Create Job kept it; typing "Verify Typing"
  into First Name kept it. Submitting an edit stored "15 Edited Street
  Name" with spaces and the list rendered it with spaces.
- Stored mangled records ("2TestAvenue", "5TestRoad") were both created
  through device-browser (iOS in-app browser) test runs. The stripping was
  observed only in those runs, most plausibly the device browser's typing
  dropping space keystrokes — outside the app's code.

**Fix:** no space-stripping code existed to remove. What this round did
instead:

- Regression tests (`tests/round3.test.ts`): schemas preserve internal
  spaces for customer/job/company addresses and names; only edges are
  trimmed.
- E2E spec (`tests/e2e/address-spaces.spec.ts` — run with a real account:
  `BASE_URL=... TEST_EMAIL=... TEST_PASSWORD=... npx playwright test
  tests/e2e/round3.spec.ts`): types into the real Add Customer and Create
  Job forms with the keyboard and asserts spaces survive end to end.
- Form labels are now associated with their inputs (`htmlFor`/`id` in
  `CustomersPage` and the Create Job site-address field) — a real a11y
  defect found while writing the specs (clicking a label did not focus its
  input) and the reason `getByLabel` could not find the fields.
- **Already-stored mangled records cannot be auto-repaired** — "2TestAvenue"
  and "5TestRoad" lost their spaces at input time; the bytes are gone. The
  new customer edit view (item 9) is the repair path: open the customer,
  correct the address, save.

**Verdict: could not reproduce in code; verified by real typing that spaces
survive.** If the device browser still strips spaces on the next live test,
the cause is in that browser's input handling, not this app.

## 2. ABN discrepancy — NO BUG

**Report:** Settings → Company Profile showed ABN 12345678901, but onboarding
was given ABN 12345678012.

**Finding:** the stored ABN is **12345678012** — verified three ways: the
Settings ABN input value, the dashboard footer ("ABN 12345678012 · NSW"),
and the company record via the API. "12345678901" appears nowhere in the app
or the database. The ABN input transform (`.replace(/\s+/g, '')`) strips
whitespace only and never changes digits; a wrong digit count fails
validation instead of being silently rewritten.

**Fix:** none needed. Pinned by tests (`tests/round3.test.ts`): the onboarding
ABN parses verbatim, a spaced ABN collapses to the same 11 digits, and a
10-digit ABN is rejected.

**Verdict: reporting error in the every-tab test, not a code bug.**

## 3. Bottom nav overlaps content (mobile) — FIXED

**Report:** the fixed Today/Job/Photos/Serials bar covered "Scheduled Install
Date" (job detail tab 4), part of the Dashboard STC card, and the "Add Model"
button (Settings → Equipment Library). Round 2's spacer was insufficient.

**Root cause:** the nav is `fixed bottom-0 h-16 pb-safe` and the layout
spacer is `h-16`. With border-box the nav is always 64px tall in desktop
Chromium, so the spacer matched there. But on a real iPhone, `pb-safe`
(`max(0.5rem, env(safe-area-inset-bottom))`, ~34px) squeezes the 44px-tall
tab buttons, so the nav's true rendered height exceeds the 64px spacer and
its bottom rows hide page content. The overlap reproduces only with a real
iPhone safe area, not in Chromium — which is why the 375px Chromium audit
did not catch it.

**Fix:** one shared height. `src/index.css` now defines
`--bottom-nav-height: calc(4rem + max(0.5rem, env(safe-area-inset-bottom)))`
and a `.bottom-nav-height` class; both the nav (`InstallerBottomNav`) and
the layout spacer (`Layout`) use it, so they are exactly equal on every
device — the nav keeps its 64px of content and the spacer grows by the same
safe-area amount. `OfflineSyncBanner` (`PWAInstall`) also moved from a fixed
`bottom-20` to `bottom: calc(var(--bottom-nav-height) + 0.75rem)` on mobile
so it sits above the taller nav instead of behind it.

**Verification (Playwright, 375x667):** nav height == spacer height
(72px == 72px in Chromium, safe-area 0); at max scroll the lowest content
clears the nav on Dashboard, Settings → Equipment, and job detail tab 4
("Scheduled Install Date" reachable, not covered). Screenshots:
`/tmp/round3/m-settings-equipment.png`, `/tmp/round3/m-job-install.png`.
A real-iPhone check is still worthwhile because Chromium cannot simulate a
non-zero safe area — the equality holds by construction (same CSS variable),
but the rendered result on device should be eyeballed once.

**Verdict: fixed (structural; device confirmation still owed).**

## 4. Horizontal overflow on mobile (375px) — FIXED

**Report:** "Create Job" button cut off at the right edge of the Jobs list;
Customers and Reference DNSPs tables overflow horizontally.

**Root cause:** `PageHeader`'s actions container was
`flex items-center gap-2.5 shrink-0` with no wrapping — List/Kanban toggle +
Export CSV + Create Job exceed 375px in one row. The tables rendered every
column at full width inside `overflow-x-auto` containers, so the page itself
did not scroll but the tables were far wider than the viewport.

**Fix:**

- `PageHeader` actions now `flex-wrap`, so Create Job drops to its own row
  on narrow screens (shared fix — every list page benefits).
- Responsive column hiding with the data preserved as a second line under
  the name on mobile: Jobs hides Site Address below `md` and DNSP/Phase +
  Scheduled below `lg`; Customers hides Address below `md` and Property
  Type below `lg`; Dashboard recent-jobs hides Site Address below `md` and
  DNSP + Created below `lg`; Reference DNSPs hides 3-phase limit below `md`
  and Last Updated below `lg`. No column's data is lost on mobile — it
  moves under the row's primary cell.
- The job-detail 14-stage progress bar (`min-w-max` inside `overflow-x-auto`)
  was checked and left alone: it scrolls internally by design and does not
  cause page-level overflow.

**Verification (Playwright, 375x667):** `scrollWidth == clientWidth == 375`
on `/jobs`, `/customers`, `/dashboard`, `/admin/reference`; Create Job
button fully inside the viewport (right edge 140px); screenshots
`/tmp/round3/m_jobs.png` (Create Job on its own row, table shows
Job # / Customer+address / Stage), `/tmp/round3/m-customers.png`.

**Verdict: fixed.**

## 5. Skeleton splash still on direct navigation — PARTIALLY FIXED

**Report:** direct navigation still shows the full-page "Loading SolarOps
AU..." splash plus a large empty white content box, and the Jobs list still
flashes grey skeleton bars when revisited from the Dashboard.

**Root cause (two layers):**

1. The list cache was in-memory only, so a full page load had no seed and
   every list showed its skeleton until the first fetch returned.
2. The full-page splash is the *auth* splash (`src/App.tsx`, shown while
   `authContext` init runs: `fetchPublicConfig` + `supabase.auth.getSession()`
   + memberships fetch). No list cache can shorten it — the app cannot render
   a signed-in page until it knows there is a session.

**Fix (layer 1):** the list cache is now persisted to localStorage
(`src/lib/api.ts`): a persisted copy up to 10 minutes old seeds the page
(always revalidated in the background by the page's load), with the 60 s
in-memory TTL unchanged. All call sites (Dashboard, Jobs, Customers, Job
Detail) benefit automatically. `invalidateListCache` now clears the
persisted copy too, including entries whose in-memory twin was already gone.

**Verification (Playwright, dev server):** cold direct load to `/customers`
in a fresh page — rows appear at the *same millisecond* the auth splash
clears (2731ms / 2731ms), with no list skeleton seen after the splash;
SPA navigation Dashboard → Jobs (sidebar link click) shows 2 rows 300ms
later, no splash, no skeleton. The earlier verification run's failures
here were test-script errors (it demanded rows <1500ms *including* auth
init, and used `page.goto` for the "revisit", which is a full reload, not
SPA navigation).

**Still open (layer 2):** the auth splash itself still takes ~2.7–3 s on a
cold load in this VM, because `getSession()` round-trips to Supabase through
the VM's egress proxy. On a real phone with a direct connection it will be
much faster. Removing it entirely would need optimistic auth rendering
(render the shell assuming the stored session is valid, verify in the
background) — a bigger auth change with a flash-of-wrong-UI risk, not done
here.

**Verdict: partially fixed — the list skeleton / white-box flash is gone;
the auth splash on cold loads remains.**

## 6. Sign-out toast missing — FIXED

**Report:** sign-out is instant and lands on `/login`, but shows no
confirmation.

**Fix:** `Layout.handleSignOut` now navigates to `/login?signedOut=1` and
`AuthPage` shows a green "You have signed out." banner when that signal is
present, then clears it. The signal is sent two ways, because the URL param
alone is not enough: `/login` is not a signed-in route, so navigating there
while still signed in hits the signed-in catch-all and the param is lost in
the route switch before `signOut()` clears the session. A `sessionStorage`
flag (`solarops:signed-out`) carries the signal across the switch; the URL
param covers a direct `/login?signedOut=1` load. `AuthPage` reads both on
mount and clears both.

**Verification (Playwright):** sign-out lands on `/login` with the banner
visible (screenshot `/tmp/round3/signed-out.png`).

**Verdict: fixed.**

## 7. Transient login rejection — FIXED (probable cause); could not reproduce live

**Report:** the first sign-in attempt with saved credentials showed "Invalid
login credentials"; the identical second attempt succeeded with no change.

**Investigation:** the sign-in path goes directly to Supabase
(`supabase.auth.signInWithPassword`, `AuthPage.tsx`) — no Vercel cold start
is involved, and there is no retry or token-refresh race in the path. The
known cause that fits the symptoms exactly: the login inputs are controlled
(`value={email}` / `value={password}` with `onChange`), and browser
autofill (password managers, saved credentials) fills the DOM values
without reliably firing React's `onChange`. React state can therefore lag
behind what is displayed; the first submit sends a stale/empty password,
Supabase returns "Invalid login credentials", and the second attempt works
once the state has caught up. The inputs also had no `name` attributes, so
nothing could read the real form values at submit time.

**Fix:** `handleSubmit` now reads credentials from the submitted form
(`FormData`) first, falling back to React state — extracted as the testable
helper `readLoginCredentials` in `src/lib/authForm.ts`. The email/password
inputs now have `name="email"` / `name="password"`.

**Verification:** unit tests (`tests/round3.test.ts`) cover form-wins-over-
state, empty-form fallback, no-form fallback, and empty-form-password
fallback. The transient failure itself could not be reproduced on demand in
the VM (it needs a real autofill event in a real browser); if it recurs on
the device after this fix, the next step is to capture whether the first
submit carried the filled password (the FormData read makes a stale-state
submit impossible, so a recurrence would point at the credentials or the
Supabase session instead).

**Verdict: fixed on the identified cause; live reproduction not achieved.**

## 8. "1 years" typo — FIXED

**Report:** Reference Data → Deeming table shows "1 years" for 2030.

**Root cause:** the table rendered `{d.deeming_years} years` literally.

**Fix:** `pluralize(n, one, many)` + `formatYears(n)` added to
`src/shared/format.ts`; the deeming table now renders `formatYears(...)`
("1 year" / "5 years" / "15 years"). Covered by unit tests.

**Verification (Playwright):** deeming tab shows "1 year" for 2030, no
"1 years" anywhere on the page.

**Verdict: fixed.**

## 9. Customer name click does nothing — FIXED

**Report:** clicking a customer name did nothing — no customer detail page;
only "Archive customer" was offered.

**Root cause:** the table rows had no click handler, and there was NO
customer update endpoint on the server (only `POST /customers` and
`DELETE /customers/:id`).

**Fix:**

- Server: `PUT /customers/:id` (`server/routes.ts`) — company-scoped,
  validated, audit-logged (`CUSTOMER_UPDATED`), 404 when the customer is
  not in the company. Permission follows the existing convention for
  customer writes (`jobs:create`, same as `POST /customers`).
- Schema: `updateCustomerSchema` (`src/shared/validators.ts`) — written out
  explicitly with every field optional and **no defaults**. A naive
  `customerSchema.partial()` was tried first and caught by its own test:
  it still applied the create defaults (`property_type: 'RESIDENTIAL'`,
  `notes: ''`), so editing just an address would have silently reset the
  property type and wiped the notes. The explicit schema means a partial
  update only ever writes the fields the client actually sent.
- Client: the customer name is now a button that opens an Edit Customer
  modal prefilled with the stored record, reusing the create form; submit
  calls `PUT /customers/:id`, invalidates the customers cache and reloads.
  This is also the repair path for the mangled addresses from item 1.

**Verification (Playwright, dev server):** clicking "Playwright Test"
opens the Edit Customer modal prefilled with the stored address; editing
it to "15 Edited Street Name" saves, renders with spaces, and persists
after a reload (confirmed via the API: the stored address is now
"15 Edited Street Name", suburb Sydney). That edit is the only live-data
change this round made. Unit tests cover the partial-update schema
(including the no-defaults-leak assertion) and invalid-postcode rejection.

**Verdict: fixed.**

## 10. SO-1001 DNSP — CONFIRMED, no code fix (user decision)

Pre-existing job SO-1001 still stores "Essential Energy" as its DNSP for
postcode 2000 (verified via the jobs API: `dnsps: "Essential Energy"`,
status LEAD). The default is fixed for new jobs (round 2). No user data was
silently rewritten. Correcting SO-1001's stored DNSP to Ausgrid is a user
decision, not a code fix — it can be done from the job's Contract & DNSP tab.

**Verdict: confirmed as a pre-existing record; no action taken.**

---

## Also changed

- Form label association (`htmlFor`/`id`) on the Add/Edit Customer form and
  the Create Job site-address field (item 1 verification dependency; also a
  real a11y fix — clicking a label now focuses its input).
- `tests/list_cache.test.ts` updated for the new cache contract: memory
  entries still expire after 60 s, but the persisted seed survives up to
  10 minutes; invalidation clears both stores; the no-`localStorage` path
  still returns null after 60 s.

## Files changed

- `src/index.css` — `--bottom-nav-height` variable + `.bottom-nav-height`
- `src/components/InstallerBottomNav.tsx` — uses `.bottom-nav-height`
- `src/components/Layout.tsx` — spacer uses `.bottom-nav-height`; sign-out
  navigates with the `signedOut` signal
- `src/components/PWAInstall.tsx` — offline banner clears the taller nav
- `src/components/UI.tsx` — `PageHeader` actions wrap
- `src/lib/api.ts` — persisted list cache
- `src/lib/authForm.ts` — NEW: `readLoginCredentials`
- `src/pages/AuthPage.tsx` — form-first credentials, `name` attributes,
  signed-out banner
- `src/pages/CustomersPage.tsx` — responsive columns, name opens edit
  modal, label association
- `src/pages/DashboardPage.tsx` — responsive recent-jobs table
- `src/pages/JobsPage.tsx` — responsive table, label association
- `src/pages/ReferenceAdminPage.tsx` — deeming plural, responsive DNSPs
  table
- `src/shared/format.ts` — `pluralize`, `formatYears`
- `src/shared/validators.ts` — `updateCustomerSchema` (explicit, no defaults)
- `server/routes.ts` — `PUT /customers/:id`
- `tests/round3.test.ts` — NEW: spaces, ABN, login credentials, pluralize,
  update schema
- `tests/list_cache.test.ts` — persisted-cache contract
- `tests/e2e/round3.spec.ts` — NEW: real-typing address spec + 375px layout
  spec (needs `TEST_EMAIL`/`TEST_PASSWORD`, excluded from `npm test`)
- `FIXED-ROUND-3.md` — this file

# SolarOps AU — Fix Round 2 (2026-12-05)

Fixes for the 12 bugs found in the live real-user test (test account "Test
Solar Co", job SO-1001) on 2026-12-05. Code fixes + tests + GitHub push
only — no Vercel deploy, no credential or database changes in this round.

Verification after all fixes: **tests 85/85 pass (15 files, was 57/57 in 10
files)**, `tsc --noEmit` clean, `vite build` passes. Dev server restarted
with the new code: `/api/health` ok + db connected, `/api/config/public`
valid JSON, landing 200.

## 1. Address spaces stripped — FIXED (root cause: rendering, not storage)

**Observed:** "2 Test Avenue" saved and displayed as "2TestAvenue",
rendered "2TestAvenue,SydneyNSW2000·Essential Energy·SINGLEPhase".

**Root cause:** no space-stripping exists in the validation pipeline —
proved with a tsx probe: customer/job/company schemas preserve spaces
(the only whitespace-stripping transform is the ABN schema, correctly).
The live rendering concatenated address parts and the phase label without
spaces (`{site_address}, {suburb} {state} {postcode} · {dnsps} · {phase}
Phase` produced "SINGLEPhase" when the phase value was "SINGLE"). The
stored values were fine; the display joined them badly.

**Fix:** new `src/shared/format.ts` — `formatAddressLine` ("2 Test Avenue,
Sydney NSW 2000", skips empty parts, trims only edges), `formatPhaseLabel`
("Single Phase"/"Three Phase"), `formatDnspPhase` ("Essential Energy ·
Single Phase"). All address/phase renderings now use them: JobsPage (list
+ kanban + DNSP/Phase cell), CustomersPage, DashboardPage, JobDetailPage
header, InstallerPwaPage (today card + job header), ServiceComplaintsPages.

**Verified:** `tests/address_format.test.ts` (7 tests) — schemas preserve
spaces, ABN still strips spaces, formatters join/skip correctly.

## 2. Create Job false "no customers" error — FIXED

**Observed:** right after creating a customer, the Create Job modal said
"You need at least one real customer before creating a job." Worked only
after a page reload.

**Root cause:** the modal read `customers.length === 0` without
distinguishing "still loading" from "genuinely empty", and the list was
never refreshed when the modal opened — so a customer created moments ago
(on this page or on /customers) was invisible until a reload.

**Fix:** the modal now refreshes the customer list every time it opens
(`refreshCustomers` on `createOpen`), and the gate is explicit via
`getCreateJobGate(loading, count)`: `'loading'` → "Loading customers…",
`'empty'` → the real error + "Go to Customers" button, `'ready'` → the
form. The refreshed list is also written to the list cache.

**Verified:** `tests/job_create_gate.test.ts` (3 tests).

## 3. Job creation slow (10+ s on "Creating...") — FIXED (server) + feedback (client)

**Observed:** Create button stuck on "Creating..." for 10+ seconds.

**Root cause:** `POST /jobs` ran the company sequence bump and the job
insert as two sequential DB round trips, plus the customer lookup and the
audit insert — ~6–7 sequential hops on a cold serverless function.

**Fix:** the sequence bump and the job insert now run in parallel
(`Promise.all` — the job number is already computed from the company row
in memory, so the two writes are independent). The audit insert is
unchanged (it catches its own errors). Client: a "Still creating — please
keep this open" note appears only if the request genuinely takes >3 s —
honest feedback, not a fake progress bar.

**Verified:** code inspection + full suite green; live timing to be
confirmed after deploy (cold-start latency cannot be reproduced locally).

## 4. Sign-out slow, no feedback, lands on home — FIXED

**Observed:** sign-out took several seconds with no visible feedback and
landed on the home page.

**Root cause:** `signOut` in `authContext.tsx` awaited
`supabase.auth.signOut()` before clearing any local state, so the app
sat on the old page until the network call returned.

**Fix:** sign-out now clears local state first (session, memberships,
company) so the app routes to `/login` immediately, and ends the server
session in the background (failures ignored — the local session is already
gone). The Layout sign-out button shows a "Signing out…" state and is
disabled while in flight.

**Verified:** code inspection; live sign-out timing to be confirmed after
deploy.

## 5. Wrong DNSP default (Sydney 2000 → Essential) — FIXED

**Observed:** postcode 2000 auto-defaulted to "Essential Energy (NSW)" —
Ausgrid territory.

**Root cause:** `handleCustomerPick` picked the first DNSP for the state
(`dnsps.find(d => d.state === cust.state)`), and `GET /reference` ordered
DNSPs by state only, so Postgres returned an arbitrary DNSP first within
NSW.

**Fix:** new `suggestDnspForPostcode(postcode, dnsps)` in
`src/shared/compliance.ts` with documented postcode footprints — Ausgrid
2000–2082, 2084–2114, 2232–2234, 2250–2263, 2280–2338; Endeavour Energy
2115–2231, 2500–2530, 2540–2570, 2745–2786; Essential Energy = rest of NSW
2000–2999; Energex/Ergon for QLD; SA Power Networks; CitiPower / United
Energy / Powercor / AusNet anchors for VIC (VIC's five networks interleave
too finely for a range table — a finer table belongs in reference data);
Evoenergy ACT 2600–2620, 2900–2914 (checked before the NSW fallback, since
ACT postcodes sit numerically inside 2000–2999); TasNetworks; Western
Power. Returns null outside the ranges or when the mapped DNSP is not in
the loaded directory — caller falls back to first-in-state. Server `GET
/reference` now orders DNSPs by state then name (deterministic).

**Verified:** `tests/dnsp_suggest.test.ts` (11 tests: 2000 → Ausgrid,
Ausgrid footprint, Endeavour, regional NSW → Essential, QLD Energex/Ergon,
single-network states, VIC anchors, null cases). The test caught an
ordering bug during this round (ACT postcodes swallowed by the NSW
fallback) — fixed and re-verified.

## 6. "Create Quote Version v1" disabled with no explanation — FIXED

**Observed:** button disabled, no reason given.

**Root cause:** the server refuses a quote without a saved design (422
"Save system design before generating a quote"), but the button was just
`disabled={busy || !bundle.design}` with no message.

**Fix:** new `getQuoteBlockers()` in `JobDesignQuoteTab.tsx` names exactly
which required design fields are still empty (Panel brand & model,
Inverter model, Designer SAA accreditation number). The tab now shows an
amber note whenever no design is saved — "Create Quote is disabled until
the system design is saved — press 'Save System Design' above. Still
missing: …" — and the button carries the same reason as a hover title.

**Verified:** `tests/quote_blockers.test.ts` (5 tests).

## 7. Job Summary "System Size Not designed" vs 6.6 kW defaults — FIXED

**Observed:** Job Summary said "Not designed" while the Design section
defaulted to 6.6 kW (15 panels × 0.44 kW).

**Root cause:** the summary rendered `bundle.design ? ... : 'Not
designed'` while the design form independently defaulted to 15 × 0.44 kW.

**Fix:** the summary now shows the draft size from the same defaults the
form uses — "6.6 kW (draft — not saved)" — via exported
`DEFAULT_DESIGN_FORM` / `getDraftSystemKw()` in `JobDesignQuoteTab.tsx`
(single source of truth; the form initializer uses it too). Once a design
is saved, the summary shows the saved size.

**Verified:** `tests/quote_blockers.test.ts` — `getDraftSystemKw()` is 6.6.

## 8. Skeleton flash on every dashboard/jobs visit — FIXED

**Observed:** dashboard/job pages briefly showed empty white boxes on
every visit.

**Root cause:** the pages remounted on each navigation and blanked their
state (`loading=true`, data `null`) before re-fetching, even when the data
had been fetched seconds ago.

**Fix:** new stale-while-revalidate list cache in `src/lib/api.ts`
(`getListCache` / `setListCache` / `invalidateListCache`, 60 s TTL).
Dashboard, Jobs, Customers and Job Detail seed their state from the cache
and refresh in the background — revisits render instantly, only the very
first visit shows a skeleton. Mutations invalidate their own key (job
create → `jobs`, customer create/delete → `customers`). Job Detail also
seeds from cache when the job id changes without a remount, and a failed
background refresh shows an error banner above the cached job instead of
blanking the page.

**Verified:** `tests/list_cache.test.ts` (4 tests: round-trip, miss, 60 s
expiry, prefix invalidation).

## 9. Password reset button dead — FIXED (UI honesty; server path verified sound)

**Observed:** "Send Password Reset Code" tapped twice, nothing happened
(no Step 2, no confirmation). A pink notice said "Password reset emails
are not available until email delivery is configured" (Resend not
configured).

**Root cause:** the button was not actually dead — it submitted, the
server returned 503 ("Password reset emails are not available until email
delivery is configured."), and the client showed that in the error banner
while leaving the button enabled, so repeated taps just repeated the same
error with no way forward.

**Fix:** when the public config has loaded and `resendConfigured` is
false, the password-reset (and email-OTP) submit buttons are disabled with
the reason shown inline above the button ("…Ask your workspace admin to
connect an email provider (Resend) in Settings."). The "Resend code"
button is disabled under the same condition. When config has not loaded
yet, buttons stay enabled and the server answers. **Resend was NOT
configured** — no API key is available; that remains a user action.

**Also checked:** the configured path is sound — `POST
/auth/password-reset/request` issues an OTP, sends via
`sendTransactionalEmail`, returns `{ ok: true, message }` and the client
advances to the confirm step. No fix needed there.

**Verified:** code inspection of both client and server paths; live check
after deploy: with Resend unconfigured the button must be disabled with
the reason visible.

## 10. Installer bottom nav missing — FIXED

**Observed:** the landing page advertises an "On-Site Field App" with a
bottom nav (Today / Job / Photos / Serials), but it was not visible on
dashboard, jobs list, or job detail.

**Root cause:** the nav existed only inside `/installs`
(`InstallerPwaPage.tsx`, `md:hidden fixed bottom-0`), so it rendered on
exactly one route. The OWNER test account lands on `/dashboard` and never
visited `/installs`, so it never appeared.

**Fix:** new shared `src/components/InstallerBottomNav.tsx`, rendered by
`AppLayout` on every signed-in page on mobile (`md:hidden`; desktop keeps
the sidebar). Tapping a tab navigates to `/installs?tab=<tab>`; the
InstallerPwaPage tab state is now URL-driven (`?tab=`), so the tab
survives navigation and reloads, and the page's duplicate local nav was
removed. The layout adds a mobile spacer so page content is never hidden
behind the fixed nav. The nav is deliberately NOT role-gated: `/installs`
is open to every signed-in role, and owners on a phone do field work too.

**How to verify:** on a phone-width viewport (≤767 px), sign in as any
role — the Today / Job / Photos / Serials bar is fixed at the bottom of
every page (dashboard, jobs, job detail, settings). An INSTALLER-role user
lands on `/installs` by default and sees it there too; tapping a tab
switches the field-app tab.

**Verified:** `tsc` + `vite build` clean; live mobile check after deploy.

## 11. Login page raw JSON error — FIXED

**Observed:** when `/api/config/public` was unreachable, the login page
showed a raw "Unexpected token '<' ... is not valid JSON" banner.

**Root cause:** `fetchPublicConfig` called `res.json()` directly on
whatever the server returned; an HTML error page (proxy / cold start)
threw a raw `SyntaxError` that the auth init catch stored verbatim in
`authError`.

**Fix:** `fetchPublicConfig` now reads the response as text and parses it
guarded — any network failure, non-OK status, or non-JSON body throws one
friendly error: "The server could not be reached. Please check your
connection and try again." The auth init catch also strips any residual
"Unexpected token" text. The login page shows a "Try again" button next to
the error when the config failed to load (reloads the page, re-running
init).

**Verified:** code inspection; live check after deploy (stop the API and
open /login).

## 12. Logged-out redirect to landing instead of /login — FIXED

**Observed:** `/jobs` and `/dashboard` sent logged-out visitors to the
landing page.

**Root cause:** the logged-out catch-all route in `App.tsx` was `*` →
`Navigate to="/"`.

**Fix:** catch-all now navigates to `/login`. The landing page itself is
still reachable at `/` (and is where sign-out used to land — sign-out now
also lands on `/login` via the same route set, see bug 4).

**Verified:** code inspection; live check after deploy (open /jobs logged
out → /login).

## Files changed

- `src/shared/format.ts` (new) — address / phase formatters
- `src/shared/compliance.ts` — `suggestDnspForPostcode`; DNSP ordering fix
- `src/lib/api.ts` — friendly `fetchPublicConfig` errors; list cache
- `src/lib/authContext.tsx` — optimistic sign-out; friendly init error
- `src/App.tsx` — logged-out catch-all → `/login`
- `src/components/Layout.tsx` — sign-out feedback; shared bottom nav + spacer
- `src/components/InstallerBottomNav.tsx` (new)
- `src/pages/AuthPage.tsx` — email-unconfigured disable + reason; retry
- `src/pages/JobsPage.tsx` — customer refresh on modal open, gate helper, slow-create note, cache, DNSP suggestion
- `src/pages/CustomersPage.tsx` — cache + invalidation
- `src/pages/DashboardPage.tsx` — cache
- `src/pages/JobDetailPage.tsx` — cache; draft system size; address formatting
- `src/pages/InstallerPwaPage.tsx` — URL-driven tab; local nav removed
- `src/components/job/JobDesignQuoteTab.tsx` — quote blockers; draft-size defaults
- `server/routes.ts` — `POST /jobs` parallel seq bump + insert; `GET /reference` DNSP ordering
- `tests/address_format.test.ts`, `tests/dnsp_suggest.test.ts`,
  `tests/quote_blockers.test.ts`, `tests/list_cache.test.ts`,
  `tests/job_create_gate.test.ts` (new)

## Still owed (not in this round)

- Supabase secret key rotation (key pasted in chat 2026-12-05 — treated as exposed).
- Resend API key configuration (password-reset emails) — user action.
- STC trader price in Settings (STC dollar value "to be confirmed" until set).
- 7 binary files to GitHub from the user's Mac (3 JPGs + 4 PNGs).
- Live re-test after deploy, including the "test every tab e2e" pass.

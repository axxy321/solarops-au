# SolarOps AU — Fix Round 6

Date: 2026-12-06. Baseline before this round: tests 124/124 (18 files),
`tsc` clean, `vite build` passes.
After: **tests 131/131 (19 files), `tsc` clean, `vite build` passes.**
Round-6 Playwright/Chromium regression suite: **8/8 passed** against the
production build served locally, with config/Auth/API responses intercepted
in the browser (no credentials, database, `.env`, deploy, or GitHub push).

Follow-up to the live real-phone test on 2026-12-06. No mock, fake,
cosmetic, or placeholder product data was introduced. The browser fixtures
exist only inside the regression spec and are never shipped in the app.
No auth rule was weakened; server-side authorisation is unchanged.

## 1. Phone horizontal overflow — FIXED

### What the user saw

- Customers: the right side of the table was cut off; Actions/Edit were
  off-screen until sideways scrolling.
- Reference Data → DNSPs: the Quick Save heading and Save buttons were
  cut off until sideways scrolling.
- Jobs → Create Job already passed and was not changed.

### Root cause

Round 3 hid some columns below `md`/`lg`, but the remaining columns still
had a combined minimum content width wider than a phone:

- Customers still showed Name + Contact (including an unbroken email) +
  Actions.
- DNSPs still showed DNSP + State + 1-Phase Limit input + Quick Save.

Both tables sat inside `overflow-x-auto` containers. That prevented
page-level horizontal scrolling — which is why the round-3
`document.scrollWidth == 375` check passed — while still pushing the
essential actions outside the visible viewport inside the container.

### Fix

- **Customers (`src/pages/CustomersPage.tsx`)**
  - Below `md`, customers render as stacked cards instead of a table.
  - Each card keeps the name/edit link, address, email, phone, property
    type, and explicit **Edit** and **Archive** buttons inside the card.
  - Long names, addresses, emails, and phone numbers wrap instead of
    forcing the card wider than the viewport.
  - The existing table remains at `md` and above.
- **Reference DNSPs (`src/pages/ReferenceAdminPage.tsx`)**
  - Below `md`, DNSPs render as stacked cards instead of a table.
  - Each card shows the DNSP name, state, **both** 1-phase and 3-phase
    limit inputs, last-updated text, and a **Save** button.
  - The existing table remains at `md` and above.
  - Phone-card and desktop-table drafts now share parent state, so an
    unsaved limit edit is not lost when rotating/resizing across the
    breakpoint.

### Verification (Playwright/Chromium, production build)

The regression fixtures deliberately use a long customer name/email/address
and a long DNSP name. Measured results:

| Viewport | Page | `innerWidth` | document `scrollWidth` | body `scrollWidth` | Essential button right edge |
|---:|---|---:|---:|---:|---:|
| 375px | Customers | 375 | 375 | 375 | Edit 342.0px; Archive 342.0px |
| 375px | Reference DNSPs | 375 | 375 | 375 | Save 342.0px |
| 540px | Customers | 540 | 540 | 540 | Edit 507.0px; Archive 507.0px |
| 540px | Reference DNSPs | 540 | 540 | 540 | Save 507.0px |

All four overflow tests passed. The buttons are therefore fully inside
both target viewports, with no horizontal page scrolling and no sideways
table scrolling needed to reach them.

## 2. Sign-in landing race — FIXED

### What the user saw

An existing, onboarded test account repeatedly landed on `/onboarding`
(“Register Your Solar Installation Company”) after sign-in, even though
its company existed and `/dashboard` worked when opened directly.

### Root cause

`App` treated this state as “company-less user”:

```text
session exists + activeCompany === null
```

That state also occurs briefly after every fresh sign-in. Supabase emits
the new session through `onAuthStateChange`; `authContext` stored that
session immediately, then awaited `/me` to load memberships/company.
Because the initial `loading` flag was already false on the login screen,
routing saw “signed in, no company yet” and immediately selected the
onboarding routes. When `/me` returned, the company appeared — but the
user had already landed on onboarding.

The optimistic snapshot did not cover this case because sign-out clears
it, and a fresh sign-in has no memberships in memory yet.

### Fix

- Added `profileLoading` to `src/lib/authContext.tsx`.
  - It is set before a newly emitted session is exposed to routing.
  - It stays true until the latest `/me` profile/company lookup settles.
  - A known workspace remains visible during background refreshes.
  - Stale `/me` responses are ignored after sign-out/account switch, so
    they cannot repopulate memberships or the auth snapshot.
  - An account switch clears the previous user's memberships before the
    new profile resolves.
- Added `src/lib/authRouting.ts` with distinct route states:
  `loading`, `signed-out`, `resolving-profile`, `profile-error`,
  `onboarding`, and `workspace`.
  - Session + no company + profile still resolving →
    `resolving-profile` (“Signing you in…” shell), never onboarding.
  - Session + company resolved → `workspace` (dashboard/installs by role).
  - Session + completed profile lookup + no company → `onboarding`.
  - Session + uninitialised schema → `onboarding` setup flow.
- Added a distinct `profileError` state. If `/me` fails, the user now
  gets “Couldn’t load your workspace” with **Try again** / **Sign out**
  instead of being misrouted to company registration. This avoids
  treating a failed membership lookup as proof the user is company-less.

No server auth, RLS, token verification, or company authorisation logic
changed. The snapshot remains only a rendering shortcut; API calls still
carry the real token and are authorised server-side.

### Verification

- Unit tests (`tests/round6.test.ts`, 7 tests) cover resolving vs
  workspace vs company-less onboarding vs schema onboarding vs
  profile-error vs signed-out/loading.
- Playwright intercepted a delayed `/me` response:
  - Onboarded memberships delayed 1200ms: “Signing you in…” was shown,
    onboarding text was absent, then the app landed on `/dashboard`.
  - Empty memberships delayed 600ms: “Signing you in…” was shown, then
    the genuinely company-less user landed on `/onboarding`.
  - First `/me` returned 500: retry screen was shown instead of
    onboarding; clicking **Try again** then landed on `/dashboard`.

All three auth browser tests passed.

## 3. First job-detail skeleton — IMPROVED

### Root cause

First opening a job waited for three calls as one `Promise.all`:
`/jobs/:id`, `/reference`, and `/settings/company`. Even after the job
bundle itself arrived, the slowest supporting endpoint held the entire
job behind the skeleton.

### Fix

`src/pages/JobDetailPage.tsx` still starts all three calls together, but
now renders the job as soon as `/jobs/:id` returns. Reference/settings
data populates the relevant tabs when it lands. Supporting-call failures
show as an error banner above the loaded job instead of blanking it.
A load-sequence guard prevents a stale job load from overwriting a newer
one. The complete cache entry is still written only when all three calls
succeed.

### Verification

Playwright delayed both `/reference` and `/settings/company` by 1500ms
while returning the job immediately. The job number was visible within
the spec's 1000ms assertion window, before the supporting calls finished.

Remaining limit: if `/jobs/:id` itself is slow and there is no cached job
detail, the skeleton still shows until that bundle arrives. This round
removes the unnecessary wait for supporting data; it does not invent or
partially fabricate job data.

## Tests

- Baseline: `npm test` **124/124 (18 files)**, `npx tsc --noEmit` clean,
  `npm run build` passes.
- After: `npm test` **131/131 (19 files)**, `npx tsc --noEmit` clean,
  `npm run build` passes.
- New unit tests: `tests/round6.test.ts` (7 auth-routing tests).
- New browser regression spec: `tests/e2e/round6.spec.ts` (8 tests).
  It intercepts public config, the Supabase Auth token endpoint, and app
  API responses, so it needs no credentials and touches no database.
  Run it against a local dev/preview server with Playwright installed:
  `BASE_URL=http://127.0.0.1:4173 npx playwright test tests/e2e/round6.spec.ts`.
  `npm test` excludes `tests/e2e/**` by design, matching prior rounds.
- Local verification used the production build via `vite preview`,
  cached Playwright 1.65.1, and the installed Chromium 1248 executable.

## Files changed

- `src/App.tsx` — route-state based rendering; resolving-profile shell;
  profile-error retry/sign-out screen.
- `src/lib/authContext.tsx` — `profileLoading`, `profileError`, stale
  profile-response guard, account-switch clearing.
- `src/lib/authRouting.ts` — new pure auth route-state resolver.
- `src/pages/CustomersPage.tsx` — phone customer cards with visible
  Edit/Archive actions; desktop table retained.
- `src/pages/ReferenceAdminPage.tsx` — phone DNSP cards with both limits
  and visible Save; shared drafts; desktop table retained.
- `src/pages/JobDetailPage.tsx` — staged job-detail loading and stale-load
  guard.
- `tests/round6.test.ts` — new auth-routing unit tests.
- `tests/e2e/round6.spec.ts` — new intercepted-API browser regressions.
- `FIXED-ROUND-6.md` — this file.

## Still open / not done in this round

- **Not deployed and not pushed to GitHub**, per instruction. Changes are
  local only; the separate push approval remains pending.
- Real-device confirmation is still owed after deployment, especially
  the exact phone/browser combination that reported the overflow and
  onboarding landing.
- A first-ever job open can still skeleton while `/jobs/:id` itself is in
  flight; it no longer waits for reference/settings after the job arrives.

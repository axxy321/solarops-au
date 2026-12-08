# FIXED — Round 26: arrow-key navigation for tabs (WAI-ARIA Tabs pattern) (2026-12-08)

No deploy, no push, no emails/posts/payments. No pricing change
($5/job, $99/$249/$499 AUD untouched), no personal name, no mock/fake
data, no new claims — no new figures at all in this round.

## Known open items from Rounds 23–25 — checked first

### Supabase migration 006 — still to be applied, untouched

`supabase/migrations/006_reference_corrections.sql` remains to be
applied by the owner in the Supabase SQL Editor. Not attempted from
this VM, no change.

## What changed

### 1. Shared tab-keyboard helper — new `src/shared/tabKeyboard.ts`

One module owns the WAI-ARIA Tabs keyboard behaviour for every
tablist in the app, instead of three hand-rolled copies:

- `nextTabIndex(current, count, key)` — pure index math: ArrowRight /
  ArrowLeft step with wrap at both ends, Home → first, End → last.
- `handleTabListKeyDown(event, onSelect)` — attach to a
  `role="tablist"` container. Finds the focused tab among the
  container's `[role="tab"]` elements, moves focus to the target tab
  and calls `onSelect(index)` — **automatic activation**, the same as
  clicking the tab. Non-navigation keys and keydowns from outside a
  tab are ignored; `preventDefault()` stops arrow keys scrolling the
  page.

### 2. Settings tab bar — arrow keys + roving tabindex

`src/pages/SettingsPage.tsx` — the 8-section tablist (round 25
wiring) now has `onKeyDown` wired to the shared handler and roving
tabindex (`tabIndex={tab === k ? 0 : -1}`: active tab 0, others -1).
The tab list is hoisted to a module-level `SETTINGS_TABS` const, the
single source for the tab bar, the `?tab=` deep-link validation, and
the key handler's index → key mapping. Click activation and
`aria-selected` / `aria-controls` wiring are unchanged.

### 3. Landing workflow tabs — arrow keys + roving tabindex

`src/pages/LandingPage.tsx` — the job-lifecycle stage tablist now has
the same `onKeyDown` handler (`setActiveStageIdx` as the activator)
and roving tabindex. Click activation, `aria-selected` /
`aria-controls`, and the sliding highlight are unchanged.

### 4. Job detail workspace tabs are a real tablist now (audit find)

`src/pages/JobDetailPage.tsx` — the audit found a third genuine
tablist the brief only hinted at: the 5 numbered workspace sections
(Site Survey, Design & Quote, Contract & DNSP, Install & STC Pack,
Schemes/Handover/Invoice) were bare `aria-pressed` toggle buttons
with no link to the panels they switch. Now: `role="tablist"` with
`aria-label="Job workspace sections"`, each tab has `id`,
`role="tab"`, `aria-selected`, `aria-controls`, roving tabindex, and
the shared arrow-key handler (index → key via a hoisted `JOB_TABS`
const); the single `AnimatePresence` panel container is
`role="tabpanel"` with matching `id` + `aria-labelledby`. No
`aria-pressed` remains on the page. Click activation unchanged.

### 5. Audit: what was deliberately NOT converted

- **AuthPage mode switcher** (Sign In / Create Account / Email OTP)
  stays `aria-pressed`: it switches between three distinct auth
  forms (different forms, different submit behaviour), not panels of
  one tabbed interface. Forcing tab semantics onto it would be wrong.
- **InstallerBottomNav** stays page navigation (`aria-current="page"`).
- A test now pins the audit: exactly three `.tsx` files in `src/`
  declare a `tablist` (Settings, Landing, JobDetail).

### 6. SEO parity re-check — no drift, no fix needed

Verified again by test (Round 25 lock still holds): sitemap is still
exactly the 16 public routes (7 base + 9 guides), prerender covers
exactly the same 16, every route has a dedicated `seo.ts` entry with
canonical + index robots, and all 9 guide lastmods (2026-12-08)
match the prerender `dateModified`. No source change was needed.

## Tests

- New `tests/round26_tab_keyboard.test.ts` (30 tests):
  - `nextTabIndex`: Right/Left step + wrap both ends, Home/End,
    single-tab list stays put, empty list returns 0; `isTabNavKey`
    accepts only the four navigation keys.
  - `handleTabListKeyDown` with fake events (suite runs in node, no
    jsdom): Right focuses + activates next, Right wraps last → first,
    Left wraps first → last, Home/End, non-nav keys do nothing (no
    focus, no activation, no `preventDefault`), keydown from outside
    a tab ignored, empty tablist does not throw.
  - Source wiring for all three tablists: handler attached, roving
    tabindex, click activation + `aria-selected` / `aria-controls`
    intact, 8 Settings tabpanels, 5 Job tabs, no `aria-pressed` left
    on Settings or JobDetail.
  - Audit: exactly three tablist files; Auth + bottom nav are not
    tablists.
  - SEO parity: sitemap = prerender = seo.ts over the 16 public
    routes; guide lastmods match prerender dates.
- **Result: 777/777 tests pass (70 files), `tsc --noEmit` clean.**
  Was 747/747 (69 files) before this round (+30 new, +1 file).
- `npm run build` passes; all 16 routes prerendered. Verified in
  `dist/`: `tablist` + roving `tabIndex` present in the Settings,
  Landing (index chunk) and JobDetail chunks; the shared handler's
  `[role="tab"]` selector is bundled; `settings-panel-*` and
  `job-tab-panel-*` ids present.

## What is left for deploy / push (not done in this round)

- This VM copy has no `.git` — nothing was deployed or pushed.
  Deploy/push from the Mac repo (or the agent that owns deploys):
  copy the changed files below, run `npm test` + `npm run build`,
  deploy to Vercel production, then live-check with a keyboard:
  focus a Settings tab and press ArrowRight/Left (focus and panel
  both move, wrapping at the ends), Home/End jump to first/last, and
  Tab enters the tablist once (roving tabindex). Same check on the
  landing workflow stages and the Job detail section tabs.
- Still open: Supabase migration `006` still to be applied in the
  Supabase SQL Editor.

## Files changed

- `src/shared/tabKeyboard.ts` — new: shared `nextTabIndex` /
  `handleTabListKeyDown` / `isTabNavKey` (WAI-ARIA Tabs pattern,
  automatic activation).
- `src/pages/SettingsPage.tsx` — arrow-key handler + roving tabindex
  on the 8-section tablist; `SETTINGS_TABS` hoisted as single source.
- `src/pages/LandingPage.tsx` — arrow-key handler + roving tabindex
  on the workflow stage tablist.
- `src/pages/JobDetailPage.tsx` — 5 workspace section tabs converted
  from bare `aria-pressed` toggles to a proper tablist/tabpanel with
  arrow-key navigation + roving tabindex; `JOB_TABS` hoisted.
- `tests/round26_tab_keyboard.test.ts` — new, 30 tests.
- `FIXED-ROUND-26.md` — this note.

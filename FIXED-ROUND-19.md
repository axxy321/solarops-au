# FIXED — Round 19 (2026-12-08)

## Accessibility: skip links on all shells
- `SkipLink` component gained context/provider so it self-suppresses when an ancestor shell already provides one (avoids duplicates on pages rendered both standalone and inside `AppLayout`).
- Skip link + `<main id="main-content" tabindex="-1">` added to: Auth, MFA challenge, Admin login, Onboarding, Platform Admin, Acceptance, Customer Portal.
- Acceptance/Portal downgrade to a plain `<div>` inside `AppLayout` (no second skip link, no nested `<main>`).
- Tests: `tests/round19_skip_link_shells.test.ts` (6 tests).

## SEO: meta descriptions trimmed
- 3 descriptions exceeded the ~160-char snippet limit; trimmed with facts/numbers kept: `/calculator` 161→153, Jan-2027 step-down guide 168→155, STC worked-examples guide 179→153.
- Route coverage verified: sitemap == prerender == seo.ts == guides (15 public routes). No stale $19/$129/$299/$599 pricing anywhere. STC figures re-verified against repo functions (6.6 kW 2026 Zone 1/2/3/4 = 53/50/45/39; 13.5 kWh Dec 2026 = 91 STCs).
- Tests: `tests/round19_seo_descriptions.test.ts` (10 tests) — a 9th guide added without sitemap/prerender/seo entries now fails the suite.

## Leads (VIC focus, research only — nothing sent)
- 15 new verified VIC installers in `~/workspace/proactivity/solarops-leads-research-2026-12-08-round19-vic.md` (Geelong/Surf Coast 6, Mildura 3, Melbourne/Melton 2, Warrnambool 2, Bendigo 1, Echuca 1). Top pilot candidates: Midland Solar, Mildura Solar, Solar On Electrical. Tracker not appended (parent decision).

## Verification
- Tests: **680/680 passed, 62 files**; `tsc --noEmit` clean; build + prerender pass.
- Vercel production deployed: `solarops-83dcylhiu…` (Ready). Live: `/` 200, `/calculator` 200 (trimmed description live), `/sitemap.xml` 200, `/api/health` ok / DB connected.
- No sends, posts, or payments. No billing/auth/trial changes.

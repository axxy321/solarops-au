# FIXED-ROUND-11 — Installer referral program (2026-12-08)

## What was built
- Workspace/installer referral, separate from end-customer `SOLAR-` codes:
  deterministic `SO-XXXXXX` code from company id (FNV-1a, installer-namespaced),
  signup link `https://www.ausolarops.website/login?mode=signup&ref=CODE`
  (there is no `/signup` route — signup is `/login?mode=signup`).
- `GET /api/referral/me` (read-only, auth + company + read:all).
- `POST /auth/register` accepts optional validated `referralCode`, stored in
  Supabase `user_metadata` as `referred_by_installer_code`; invalid code → 400.
- AuthPage captures `?ref=`, shows "Referred by code SO-XXXXXX", localStorage
  fallback `solarops:installer-referral-code`.
- GrowthPage: full InstallerReferralCard near top. Settings Billing tab: short
  pointer box (Settings is crowded). Landing: new `#refer-an-installer`
  section after Pricing.

## Reward — honest limits
- Referrer gets ONE free Pay-Per-Job credit ($5 value) when a referred
  workspace completes its first paid job / first Paddle payment.
- The referral is RECORDED at signup only. There is NO Paddle credit API
  call and NO automatic billing credit. Copy on every surface states this:
  referrer emails sales@ausolarops.website with code + workspace name once
  the referred workspace has made its first Paddle payment, and the free job
  is honoured manually. Referred workspace gets NO free job. No referral
  counts or earnings are shown or tracked.
- No `POST /api/referral/claim-record`: no referral table/column exists in
  migrations 001–005 and none was invented.

## Verification
- Tests 576/576 (53 files), incl. 21 new referral tests; tsc clean; build passes.
- Vercel production deployed 2026-12-08; /api/health ok, DB connected; home + /growth 200.

## Also delivered (no send)
- Partner research: 15 STC traders/wholesalers/platforms, 12 verified emails —
  `~/workspace/proactivity/solarops-partner-leads-2026-12-08.md`
- Partnership drafts (templates + 10 personalised first-batch drafts) —
  `~/workspace/proactivity/solarops-partner-outreach-drafts-2026-12-08.md`
- Pilot proof plan — `~/workspace/proactivity/solarops-pilot-proof-plan-2026-12-08.md`

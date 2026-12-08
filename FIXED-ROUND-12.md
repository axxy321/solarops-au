# FIXED-ROUND-12 — Dec 2026 CEO sweep (pricing, guides, product fixes)

## Marketing sweep (no sends)
- All marketing files swept to new pricing: Pay Per Job $5/job, Solo $99/mo, Team $249/mo, Business $499/mo AUD. Zero $19/$129/$299/$599 in marketing pack / first-15 drafts / pilot drafts / shortlist / playbook / send plan / e2e checklist.
- Follow-up rule now Day 4 + Day 10 only; Day-14 breakup email removed.
- Personal name removed from pilot drafts (SolarOps AU wording only).
- 15 new verified installer leads added: tracker 79 → 94 rows, 20 sent unchanged. Saved in `~/workspace/proactivity/solarops-leads-research-2026-12-08-sweep.md`.
- Open: role08 batch of 15 leads (`solarops-leads-research-2026-12-08-role.md`) still NOT in tracker — needs separate append.

## New guide
- `/guides/stc-agent-handoff-deep-dive` — STC Agent Handoff Deep-Dive: assignment form, REC Registry role, 12-month clock + 8-week warning, $40 cap only. CER facts verified 2026-12-08; agent prices/timing labelled NOT VERIFIED. 8 guides now.

## Product fixes
- Home title 76 → 55 chars: "SolarOps AU — Battery-Job Evidence Packs for Installers".
- Soft-404 fixed: unknown URLs now return real 404 (new `src/shared/spaRoutes.ts`, server 404, explicit Vercel rewrites for 23 SPA routes).
- OG image verified: 1200×630, 241 KB, correctly referenced.
- Guide depth: thinnest guides expanded; all 8 guides ≥500 words.
- Onboarding setup-SQL: loading + visible error state instead of silent failure.
- Acceptance: plain-language "What you are accepting" summary above raw JSON + SHA-256 hash (kept, in labelled details).
- Labels: onboarding (12) + acceptance (3) now htmlFor/id associated.
- `/api/health`: top-level `integrations` booleans, no secrets.

## Tests
- 591/591 passed, 54 files. tsc clean. Build + prerender pass.

## Left open
- Remaining label sweep (~100 labels in Job tabs/Settings/Customers/Jobs) — scoped follow-up.
- Other page titles >60 chars (guides 65–85) — separate decision.
- `/calculator` Vercel rewrite still → /index.html (prerendered page not served) — behaviour change, separate call.
- No emails, posts, or payments in this round. LinkedIn draft prepared only: `~/workspace/proactivity/solarops-linkedin-draft-2026-12-08.md`.

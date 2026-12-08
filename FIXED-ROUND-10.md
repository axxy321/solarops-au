# FIXED-ROUND-10 — Dec 2026 repricing (CEO decision)

## Decision
Rivals SunLedger/SolarProof charge $4/project. SolarOps at $19/job was ~5x and
unsellable on price alone. New pricing competes on price AND wins on depth:
$5/job is only $1 above rivals, justified by the 26-check pre-lodgement panel,
evidence pack with manifest/hashes, serial duplicate warnings and ops joined
to the job record — none of which a $4 STC-only check provides.
Monthly tiers cut 17–23%: Solo $99 (breakeven 20 jobs/mo at $5), Team $249
(breakeven 50), Business $499. Old prices remain live in Paddle as archived
prices; no existing customer is on a paid plan yet (no payment ever tested),
so no migration/grandfathering issue.

## New live Paddle AUD prices (created 2026-12-08, live env)
- Pay Per Job $5 one-time: pri_01m99dvhywt7qwr6zjrjnf4ggb
- Solo $99/mo: pri_01m99dv4xt73j4675jw65nppce
- Team $249/mo: pri_01m99dv6n67nret5mepwr9p5ka
- Business $499/mo: pri_01m99dv81q74bcn9b2mh1gs68k
- Vercel Production PADDLE_PRICE_ID_* env vars updated to the new IDs.
- Old prices (pri_01m94xjxavt4qj1rg79bgf6j2x $19, pri_01m94xjqjsv7zcgcyvd8wdh5en $129,
  pri_01m94xjsazk54h65gghwfp3e3w $299, pri_01m94xjv8em7wfhbdz1s8qc6pb $599) left
  active in Paddle as archive; code no longer references them.

## Code changes
- server/integrations.ts, src/components/BillingBlockerModal.tsx,
  src/pages/LandingPage.tsx, src/pages/StcTrustPage.tsx, src/pages/ManualPage.tsx,
  index.html (JSON-LD offers), docs/FOUNDING-PILOT.md — all $19/$129/$299/$599
  replaced with $5/$99/$249/$499. No old price remains in src/server/index.html/tests.
- Tests: billing_blocker expectation updated; new repricing describe block
  (server labels + JSON-LD offers); seo.test.ts offers ['5','99','249','499'];
  wedge_landing.test.ts $5/job expectations.

## Not done
- No payment charged or tested (per instruction).
- Already-sent outreach drafts (7–8 Dec) still quote $19/job — future drafts
  must use $5/job; do not re-send old drafts.
- Paddle checkout domain www.ausolarops.website approval still unverified.

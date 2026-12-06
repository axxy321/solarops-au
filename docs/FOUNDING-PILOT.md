# Founding Pilot — SolarOps AU

Concierge pilot plan for the first SolarOps AU customers. This is an
operator playbook, not marketing copy: it defines who the pilot is for,
what is promised, how the 60 days run, what is measured, and the exact
outreach wording. **Nothing in this document authorises sending
anything** — every outreach message is sent by the operator, by hand,
after checking the recipient is a real, relevant business.

## The offer in one paragraph

SolarOps AU is the battery-job compliance evidence pack: from the
accepted quote, it drives the required photos, serials and
commissioning sign-off on site, checks what evidence is still missing,
and assembles an STC-agent-ready evidence pack plus customer handover —
instead of reconstructing it from camera rolls afterwards. The founding
pilot is **$19 AUD per active job** (pay-per-job, no subscription
commitment), with concierge onboarding: the operator personally migrates
the installer's recent jobs, sets up their team/equipment, and reviews
the first evidence packs with them. Built and operated from India for
Australian solar and battery installers; support from India; pricing in
AUD. DNSP and STC applications are still submitted by the installer or
their trader — SolarOps AU tracks and prepares, it does not submit, and
it does not claim NETCC approval or accreditation.

## Who qualifies (and who does not)

**Target:** small Australian retailer-installers, roughly 2–8 staff,
doing regular residential battery work (about 5–30 jobs/month),
currently running jobs from spreadsheets, folders, camera rolls,
ServiceM8/Tradify, and/or Pylon/OpenSolar for design and quoting. One
state at a time (start where the first partners are). The owner or ops
person feels the evidence-chasing pain personally.

**Not a fit — do not pitch:**

- Sales-only retailers who need leads (SolarOps AU does not generate
  leads) or design-led sellers whose pain is proposals, not evidence.
- Large installers already standardised on simPRO/AroFlo-class systems.
- Subcontractor install crews who never own the STC evidence pack.
- Anyone expecting automatic DNSP/STC submission, or unwilling to have
  customer job data processed by an India-operated service with the
  providers named in the privacy policy. Disclose this up front; a
  surprised customer is a churned customer.

## Pilot terms to state plainly

- **Price:** $19 AUD per active job during the pilot. Monthly plans
  exist but are not pushed; if volume makes a plan cheaper, say so.
- **Duration:** 60 days from workspace setup, then a review: continue
  pay-per-job, move to a plan, or stop.
- **Concierge included:** migration of up to ~20 recent jobs, team and
  equipment setup, a walkthrough call, and operator review of the first
  few evidence packs before they go to the STC agent.
- **Data/exit:** the installer can export their workspace data; on exit,
  export first, then deletion on request per the privacy policy. No
  lock-in pitch — the export is the trust offer.
- **Responsibility:** the installer/retailer remains responsible for
  DNSP/STC submissions, NETCC obligations, and verifying calculations
  against current CER rules. SolarOps AU prepares and checks records.
- **Support:** from India, overlapping the Australian workday; state the
  realistic response target and keep it. Do not promise an SLA that
  cannot be staffed.
- **Feedback ask:** a 30-minute call at day 30 and day 60, permission to
  use their logo/name as a founding pilot if (and only if) they are
  happy, and one reference call with a future prospect if willing.

## 60-day plan

### Days 0–7 — Setup and migration

- [ ] Qualification call (30 min): job volume, battery share, current
      tools, who chases evidence today, STC agent/trader used.
- [ ] Create workspace; add team members, accreditations, equipment
      library, price book basics, bank/payment details for invoices.
- [ ] Migrate up to ~20 recent jobs (CSV import for customers/jobs;
      operator does the cleanup, not the installer).
- [ ] Baseline metrics recorded (see below) from the migrated jobs:
      how complete was the evidence, how long did pack assembly take?
- [ ] Walkthrough call with owner + the person who will use it daily.
- [ ] Agree the first 2–3 live battery jobs that will run through
      SolarOps AU end to end.

### Days 8–30 — First live jobs

- [ ] Each pilot job: accepted quote → survey/design record → install
      photos/serials/commissioning captured on site → evidence
      readiness checked → STC pack exported → handover issued.
- [ ] Operator reviews each of the first packs with the installer
      before it goes to the STC agent; log every missing-evidence item
      and every point of confusion as a product fix, not user error.
- [ ] Weekly 15-minute check-in (message is fine): jobs run, blockers,
      time spent vs the old way.
- [ ] Day-30 call: metrics so far, what would make them stop, what
      would make this a no-brainer at $19/job.

### Days 31–60 — Prove repeatability

- [ ] Installer runs jobs without operator hand-holding; operator only
      reviews on request.
- [ ] Track pack acceptance: did the STC agent/trader accept packs
      first time? Any evidence rework requested?
- [ ] Test the exit path once: run a workspace data export together so
      they have seen it work before being asked to pay ongoing.
- [ ] Day-60 review: present their own numbers (jobs, completeness,
      time saved, rework avoided), then the choice — continue at
      $19/job, move to a monthly plan if cheaper, or stop with export.
- [ ] If continuing: ask for logo permission, a short quote, and one
      introduction to another installer. If stopping: record the exact
      reason verbatim; that reason is the product roadmap.

**Stop rule:** if concierge pilots will not pay $19/job after migration
and hand-holding, the problem is the product, not the marketing. Stop
building breadth and fix the evidence-pack workflow until they will.

## Metrics (record per pilot, weekly)

| Metric | How to measure | Why it matters |
| --- | --- | --- |
| Jobs run through SolarOps AU | Count of pilot jobs reaching evidence pack | Adoption, not signups |
| Evidence completeness at first check | % required photos/serials/sign-off present before operator review | The core promise |
| Missing-evidence items per job | Count by type (photo, serial, sign-off, document) | Where the workflow leaks |
| Pack assembly time | Minutes from install complete to STC pack exported, vs baseline | Time saved = willingness to pay |
| STC agent first-time acceptance | Accepted / queried / rejected per pack | External proof it works |
| Evidence rework requests | Count + reason from agent/trader | Cost avoided |
| Admin hours per week on job paperwork | Installer self-report at day 0/30/60 | Business case in their words |
| Support issues | Count, severity, resolution time | Solo-operator load |
| Conversion | Continues at $19/job or plan after day 60 (Y/N + reason) | The only metric that pays |

Record these in `docs/founding-pilot-tracker.csv` (one row per
prospect/pilot; copy it somewhere private before adding real names —
do not commit real customer details to the repo).

## Outreach templates (operator sends manually; nothing auto-sends)

Rules: personalise the first line with something true about their
business; one message, one follow-up maximum; stop immediately on a
no; never claim NETCC approval, automatic submission, or results that
have not happened; disclose India operation before any signup, not
after.

### Email / contact-form message

> Subject: Battery-job evidence packs without chasing photos — founding pilot
>
> Hi [Name],
>
> I saw [specific true detail: e.g. you install batteries around
> Newcastle / you're a NETCC Approved Seller in NSW]. I'm Ankur, a
> developer in India building SolarOps AU for Australian solar and
> battery installers.
>
> It does one job well: from the accepted quote, it drives the required
> install photos, serials and commissioning sign-off on site, flags
> missing evidence before the crew leaves, and assembles the
> STC-agent-ready evidence pack and customer handover — instead of
> reconstructing it from camera rolls later. You still submit DNSP/STC
> applications yourself; this prepares and checks the record.
>
> I'm taking a small number of founding pilots: $19 AUD per job, no
> subscription, and I'll personally migrate your recent jobs and review
> your first evidence packs with you over 60 days. If it doesn't save
> your team time, you stop and export your data.
>
> Worth a 20-minute call this week to see if it fits how you run jobs?
>
> Ankur Vishwakarma, trading as SolarOps AU (operated from India)

### LinkedIn / Facebook group message (short)

> Hi [Name] — I'm building SolarOps AU, a battery-job evidence pack
> tool for AU installers (accepted quote → photos/serials/sign-off
> checked on site → STC-agent-ready pack + handover). Founding pilot is
> $19/job with concierge migration of your recent jobs; I'm based in
> India and support AU installers directly. Open to a quick look at how
> it would handle one of your battery jobs?

### Follow-up (once, after ~5 business days)

> Hi [Name], just floating this back up — happy to show the evidence
> pack flow on a sample battery job in 15 minutes, no pitch deck. If
> evidence-chasing isn't a pain for your team, tell me and I'll close
> the loop.

### Qualification call opener

> Before I show anything: how many battery jobs a month, who chases the
> photos and serials today, and what happens when the STC agent sends a
> pack back? If that's not costing you time, SolarOps AU isn't for you
> yet and I'll say so.

## Where to find the first five

Installer communities and Facebook groups, solar wholesalers, STC
agents/traders, and bookkeepers who serve installers — partners who see
the evidence pain weekly. Five concierge design partners first; the
next five come from their referrals and from publishing what the pilots
proved (completeness and time-saved numbers, with permission), not from
broad advertising.

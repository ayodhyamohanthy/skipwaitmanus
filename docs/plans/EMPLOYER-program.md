# EMPLOYER-program: employer referral-programme management, design packet (D-556)

Status: design packet only, no code. Registered by D-556 (`docs/plans/FEATURE-map-gaps.md`).
Pricing, agreements, legal text and any production employer contract stay with the owner
(D-219 (7), D-434 (3), D-323). This packet proposes the product shape and the boundaries a
build must keep; it authorizes no runtime, price, legal or data change.

## 1. Human moment and 10/10 precheck (D-437, D-442, D-454)

- **Who and when:** the person who runs referrals at a company (founder, HR lead or
  programme manager) has an internal referral programme with a bonus, eligible roles and
  rules, and wants to know whether SkipWait brings them better-referred candidates without
  exposing employees, breaking the programme's rules or creating a public scoreboard.
- **Want, fear, expect:** wants eligible roles and bonus rules stated truthfully, a simple
  approval step, aggregate analytics (source quality, time to hire) and optionally a
  leaderboard for their own staff; fears employee surveillance, spam, unfair ranking,
  legal exposure and paying for a promise; expects control, audit and no surprises.
- **Principle:** autonomy and trust by architecture (Ryan & Deci 2000; D-454). The employer
  sets its own programme; employees opt in; seekers stay private; SkipWait never pays a
  referrer (D-055) and never sells a referral or a ranking (D-040, D-006).
- **Would they thank us?** Yes, if the programme page only states the employer's own
  sourced rules, analytics are aggregate-only, and every employee-facing surface is
  opt-in and private by default.

## 2. What the employer programme is, and is not

**Is:** a private management surface for a company's own referral programme on SkipWait:
which open roles are open to referrals, the employer's own bonus rules (sourced and dated),
who at the company may manage the programme, aggregate programme analytics, and an optional
leaderboard the employer runs for its own staff.

**Is not:** a SkipWait payout (referrers are never paid by SkipWait, D-055), a paid ranking
or boost for seekers or referrers (D-006, D-040, D-176), a public leaderboard or badge
(D-176, D-556), a way to see a seeker's identity, resume or request before the ordinary
acceptance gates (D-019(e)), or a replacement for the employer's own application process
(D-323).

## 3. Proposed capabilities

### 3.1 Eligible roles

- The employer admin picks which of the company's open catalog roles are open to referrals
  from the company's own careers-site jobs (the same catalog the company page and `/jobs`
  read). A role not selected stays a normal job; nothing about its public listing, order or
  visibility changes.
- Each eligible role can carry the employer's own short rule note (for example "referrals
  only for roles open 14+ days"), shown to verified employees at that company only.
- No role can be made eligible for another company; the company is bound to the admin's
  verified work-email domain and directory company (D-414 own-employer rules unchanged).
- Closing a role removes it from the eligible list; existing requests keep their normal
  lifecycle and money rules (D-034, D-147, D-038).

### 3.2 Bonus rules

- The employer states its own programme facts: amount and currency, when it is payable,
  conditions and a source link or document date. SkipWait stores and displays them as the
  employer's own programme, never as a SkipWait payment or promise (D-099, D-323).
- The existing sourced bonus line on the company page (D-099) and the referrer surfaces
  read the same fact; stale or unpublished facts show nothing rather than an old number.
- SkipWait never pays, collects or guarantees the bonus; the employer pays its own staff
  through its own process. No money moves through SkipWait for this feature.

### 3.3 Approval flow

- **Programme activation:** a company admin with a verified work email at the company
  proposes the programme (eligible roles, bonus rules, optional leaderboard) and confirms
  the employer's policy allows employees to refer; a second company admin or the same admin
  after a recorded confirmation activates it. One active programme per company.
- **Employee participation:** employees at the company are never enrolled automatically;
  they see the programme facts and choose to take part (existing verified work-email
  referrer account, D-030/D-057). An employee can leave the programme at any time.
- **Leaderboard publication:** off by default; the employer admin turns it on only for its
  own staff, and each employee opts in individually before any name or count appears.
- **Audit:** every change (roles, bonus rules, activation, leaderboard on/off, admin
  changes) is recorded with actor, time and before/after values, visible to the company's
  admins only.

### 3.4 Analytics (aggregate only)

- **Source quality:** referrals that came through SkipWait versus the employer's other
  sources, as reported by the employer or consented outcomes; counts and rates only.
- **Time to hire:** median days from referral to hire for the employer's programme, only
  when the employer supplies the dates or consented outcomes provide them.
- **Funnel:** eligible roles, referrals made, interviews, offers and hires — aggregate
  counts with the existing k=3 privacy floor (D-086): below the floor show "a few" or
  unavailable, never an exact small number.
- **Never shown to the employer:** seeker names, emails, resumes, request text, per-seeker
  history, per-referrer counts without that employee's opt-in, or any data from another
  company. No individual employee performance metric is derived for the employer.

### 3.5 Employer-run leaderboard (own staff only)

- Optional, off by default, private to the company's admins and participating employees.
- Each employee opts in; the employer chooses what is shown (for example referrals made or
  hires confirmed) from the employer's own records or consented outcomes. No SkipWait
  payout, no public page, no cross-company ranking, no ranking of seekers.
- An employee can withdraw from the leaderboard at any time; withdrawal removes their row.
- Copy never pressures employees to refer (D-454); the leaderboard celebrates help, not
  volume targets.

## 4. Roles, access and boundaries

| Actor | Can | Cannot |
|---|---|---|
| Company admin (verified work email at the company) | Edit eligible roles, bonus rules, programme activation, analytics, leaderboard settings | See seeker identity or resume before acceptance; see another company; change SkipWait prices or legal text |
| Verified employee at the company | See programme facts, opt in/out, use the existing referrer flows | Be auto-enrolled, see other employees' private data, see seeker identity before acceptance |
| Seeker | Nothing changes | Be ranked, boosted or exposed by an employer programme |
| SkipWait | Store and display the employer's own facts, aggregate counts at the k=3 floor | Pay referrers, sell rankings, publish a public leaderboard, share data across companies |

- **Auth:** reuses the existing employer/admin identity and verified work-email rules
  (D-030, D-400, D-057); no new login method, no new super-admin path, no production demo
  admin.
- **Privacy:** aggregate-only analytics, k=3 floor, no per-person export to employers,
  erasure and retention follow existing rules (D-019(e), D-086, D-436).
- **Money:** no SkipWait payment, no new charge, no price change; any employer agreement or
  fee is an owner decision (D-434 (3), D-219 (7)).

## 5. Data and contracts (proposed, not built)

- `shared/employerProgram.ts`: strict Zod contracts for programme settings (company slug,
  eligible role ids, bonus fact with source and date, leaderboard on/off), admin actions
  with idempotency keys, aggregate analytics (counts with the k=3 floor) and opt-in
  leaderboard entries.
- `server/employerProgramRoutes.ts`: admin-only reads/writes behind a default-off switch
  (`EMPLOYER_PROGRAM_ENABLED = false`), same-origin POST guard, bounded rate limits,
  `private, no-store`; aggregate reads only; audit rows.
- `client/src/pages/goal/employer/EmployerProgram.tsx`: programme setup, eligible roles,
  bonus rules, analytics and leaderboard settings with loading, empty, error and offline
  states; employee opt-in lives on the existing referrer surfaces.
- No schema is reserved here; a build row would add an additive migration after the design
  is accepted and the owner settles pricing/agreements.

## 6. Metrics and kill test

- **Metrics:** companies with an active programme, eligible roles, referrals through
  programmes, employer-reported source quality and time to hire, employee opt-in and
  leaderboard participation, 4-week retention of participating referrers.
- **Kill test:** if 4 weeks after a build no company activates a programme or no employee
  opts in, stop and revisit the employer pitch (D-553 kill test) rather than adding
  surfaces.

## 7. Risks and strongest counterargument

- **Employee surveillance:** a leaderboard can pressure unpaid helpers. Mitigation: off by
  default, individual opt-in, withdrawal, no employer-visible per-employee metrics outside
  the opted-in leaderboard, no SkipWait payout.
- **Legal and programme rules:** employers differ on whether referrals may be advertised
  publicly. Mitigation: the employer admin confirms its own policy before activation; the
  existing `/refer` employer-policy step stays for employees (D-508).
- **Data honesty:** employer-supplied analytics can be wrong. Mitigation: label the source
  and date, show unavailable rather than zero, keep the k=3 floor.
- **Strongest counterargument:** most employers already run an internal programme and may
  not need another dashboard; the value is only real if SkipWait brings them referred
  candidates they would not otherwise see. Rated 6/10 as a design: worth building only
  after the core referral loop and the desk pitch (D-553) show employer demand.
- **Owner-reserved:** pricing, agreements, legal text and any production employer contract.

## 8. Open owner questions (asked once, never blocking)

1. Is an employer programme a paid product, a free feature, or part of a later employer
   agreement? (Pricing and agreements stay with the owner, D-219 (7), D-434 (3).)
2. Does the owner approve the leaderboard as an opt-in, private-to-the-company feature, or
   should the first build ship without it?
3. Which legal text (if any) names the employer programme?

## 9. Proposed build rows (not registered by this packet)

If the owner accepts the design: `EMPLOYER-program-contracts` (Tier 1), `EMPLOYER-program-
migration` (Tier 1), `EMPLOYER-program-backend` (Tier 2), `EMPLOYER-program-ui` (Tier 2),
`EMPLOYER-program-qa` (Tier 2) and `EMPLOYER-program-release` (Tier 1, owner-gated on
pricing/agreements). Each lands dark behind `EMPLOYER_PROGRAM_ENABLED = false` until its
release row.

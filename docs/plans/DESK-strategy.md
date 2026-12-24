# DESK-strategy: a referral desk for employees and a warm-path finder for seekers (D-553)

Owner, Dec 17 2026, on why no referral marketplace has won:
- a referral's value is the referrer's own reputation, which no platform can manufacture;
- network effects are per company;
- referrals are low frequency;
- free incumbents (personal networks and paid internal referral programmes) are strong;
- verification is expensive.

His direction: "push the recommended solutions to be built".

## The frame

SkipWait is not a marketplace between strangers. It is two tools:
- **for employees, a referral desk:** the one place they send everyone who asks them for a referral;
- **for seekers, a warm-path finder:** who can actually refer them, people they already know first.

The referral always goes through the employer's own programme, and the employee earns that programme's bonus (D-323). SkipWait never sells a referral or pays a referrer (D-040, D-055). Seekers pay for finding, preparation and speed.

## Rows

### WARM-first-routing (Tier 2, P1)

When a seeker targets a company, on the company page and in the request composer, show the people who already know them before strangers:
- Warm Path Finder matches, which stay on the device and are never uploaded (D-475);
- members of the seeker's circles who work there, when Circles is on;
- a drafted, editable message to send directly.

The verified-insider request remains the next option. Every match is real; nothing is uploaded or invented.

Owns:
- `client/src/pages/explore/WarmFirst*.tsx`
- `client/src/components/warm-first/**`
- `shared/warmFirst.ts` and `shared/warmFirst.test.ts`
- `client/src/pages/explore/CompanyJobs.tsx` (mount only)
- `client/src/pages/explore/AskDrawer.tsx` (mount only)
- this packet and `docs/plans/assignments.json`

### FIT-packet (Tier 2, P1)

The referrer's review card becomes a 30-second decision:
- what is verified (identity, email, resume facts the platform checked) versus what is claimed;
- how the resume matches that exact role, computed deterministically and saying only what it measures (with `FIRSTVISIT-fit-honest`);
- the honest vouch choice at acceptance (`REFER-honest-vouch`, done).

No score is invented, and nothing ranks people (D-006, D-040, D-176).

Owns:
- `client/src/components/referrer-review/FitPacket*.tsx`
- `shared/fitPacket.ts` and `shared/fitPacket.test.ts`
- `server/fitPacket.ts` and `server/fitPacket.test.ts`
- the referrer review page (mount only, path named by the builder)
- this packet and `docs/plans/assignments.json`

### REFERRER-desk-pitch (Tier 3, P1)

Lead every referrer surface with the desk: "Getting referral requests in your DMs? Send them your SkipWait link." The surfaces are `/refer`, referrer home, the DM kit and the founder outreach script in `docs/GROWTH_STRATEGY.md`.

- Copy only, inside the D-323 positioning and D-153 writing rules: no payout, no employer endorsement, no promise of a yes.
- Legal text is untouched.

Owns:
- the referrer copy files (`client/src/pages/goal/referrer/**`, `client/src/components/referrer-home/**` copy strings)
- `docs/GROWTH_STRATEGY.md`
- this packet and `docs/plans/assignments.json`

### VERIFIED-history (Tier 1, P1)

The person's verified work history: each employer they proved by a work-email code, with the dates of that proof, built on referrer continuity (D-057).

- **Private by default.** The person can create a share link that they choose to create, can revoke at any time and that expires. Anyone holding the link sees only the employer names and the verified date ranges: no email, no colleagues, no requests and no outcomes.
- **Unchanged:** the founder-locked login rule, the referrer surfaces and the privacy floors.
- **Tests:** contract, privacy and cross-user tests, captures at 1280 and 390, and a live check (D-547).
- **D-437 precheck (10/10):** any signed-in person who proved a work email sees their own verified history on desktop and phone in any locale or location; a signed-out visitor gets the work-email sign-in; no proof shows an honest empty state with the verify action; loading, error and offline states keep the goal line and a retry. Before creating a link the page says exactly what a holder will see (employer names and verified date ranges only, never email, colleagues, requests or outcomes) and when it expires; revoking breaks it at once. Trust comes from showing the dates of each proof and a plain, revocable, expiring link, then a short honest page with no invented counts.

Depends on `D-057-referrer-continuity.integration`.

Owns:
- `shared/verifiedHistory.ts` and its test
- `server/verifiedHistoryRoutes.ts` and its test
- `client/src/pages/goal/verified-history/**`
- `server/_core/index.ts` (mount only)
- `client/src/App.tsx` (one route)
- this packet and `docs/plans/assignments.json`

### Raised to P1

- The open `D-057-referrer-continuity.*` chain: a verified record that follows the person across employers, so density re-seeds at the new company.
- `FIRSTVISIT-fit-honest`.

### Completeness additions (D-553 (3b))
- `WARM-sources` raised to P1: past-colleague and college matches beside LinkedIn connections, on the device.
- `OUTCOME-contracts` and `OUTCOME-tracking` raised to P1. "My referral record" shows the referrer's private hire rate (for example "3 of your 5 referrals were hired"), only from consented outcome reports and only to that referrer.
- `ATS-employer-submit` (P2, design and spike): send a referral into the employer's own applicant-tracking system (Greenhouse, Lever and others) as that employer's referral, using the employer's own credentials and consent (D-179). Employer agreements and spending stay with the owner.

## How it is judged

The weekly reach number (D-429), verified referrers and 4-week retention per side, on the Monday report.

**Kill test:** if 4 weeks of founder outreach with the desk pitch do not reach 10 companies with a reachable referrer, the frame is wrong. Then narrow to one corridor, or move towards employer programmes (applicant-tracking-system connections, D-179).

## Status

- WARM-first-routing: built — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch `agent/queue/warm-first-routing` — `shared/warmFirst.ts` + tests (exact-name matches at one company with own-employer exclusion, aggregate circle coverage at the k=3 floor, editable drafted messages that promise nothing), `client/src/components/warm-first/` + tests (local Connections.csv check in browser memory only, circle coverage when Circles is on, editable draft with copy, loading/empty/error/offline states, no goal-primitive import), mounted on the company page (`CompanyJobs.tsx`) and in the request composer (`AskDrawer.tsx`) above the verified-insider request. Required CI and the live check remain pending.
- FIT-packet: built — DeepSeek V4.1 Flash 1214 · 64b9 — 2026-12-17 — branch `agent/queue/fit-packet` — `shared/fitPacket.ts` + tests (strict contract, verified vs claimed facts, deterministic field match, no score), `server/fitPacket.ts` (`GET /api/company-referrals/:requestId/fit-packet`, session-gated, composes the claimed-request detail with the seeker's profile function signals and the locked file's type/size, never raw profile text or file name) + tests, `client/src/components/referrer-review/FitPacket.tsx` + tests (loading, error, offline, data), mounted in the claimed review card (`ClaimedReview.tsx`); the honest vouch choice stays in the card. Captures at 1280/390 in `design/goal-ui/captures/fit-packet/`; required CI and the live check remain pending.
- REFERRER-desk-pitch: done — f330386b4 — DeepSeek V4.1 Flash · b574 — 2026-12-18 — branch `agent/queue/referrer-desk-pitch` — copy-only desk lead (D-553) from one shared `shared/referralDesk.ts` sentence: `/refer` h1 (policy question, five points and sign-in unchanged), `/referrer` and `/referrer/impact` h1, referrer home and setup goal line, DM kit heading, and the `docs/GROWTH_STRATEGY.md` outreach hook; D-323/D-153 pins in `shared/referralDesk.test.ts` and the surface tests, e2e copy pins updated. Required CI and the live check remain pending.
- VERIFIED-history: done — 24abd651d — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 65e8 — 2026-12-18 — branch `agent/queue/verified-history` — `shared/verifiedHistory.ts` + tests (strict owner/public/share contracts; D-057 projection from continuity events, work-email aliases and the profile into deduplicated employer periods), `server/verifiedHistoryRoutes.ts` + tests (`GET /api/verified-history/me`, `POST /share` and `/share/revoke` session-scoped with same-origin JSON writes and rate limit; public `GET /api/verified-history/public/:token` with no-store/no-referrer/noindex and 404 on revoked/expired/unknown/inactive; one opt-in share row in additive `verifiedHistoryLinks` migration 0171, privacy erasure deletes it, token scrubbed), `client/src/pages/goal/verified-history/` (goal-native `/verified-history` and public `/history/:token`, all states), routes/coverage/system map updated; 1280/390 captures in `design/goal-ui/captures/verified-history/`. PR #3221; required CI and the live check remain pending.
- ATS-employer-submit: done — 7b1348e4e — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · d880 — 2026-12-18 — branch `agent/queue/ats-employer-submit` — design packet `docs/plans/ATS-employer-submit.md`: current official vendor docs read 2026-12-18 show Greenhouse Harvest v3 (`referrer_id`) and Ashby (`referral.create` + `creditedToUserId`) are the only two documented attributed-referral writes; Lever and Workable document no referral create (source tag only, never labeled a referral); employer consent and least-scope credential vault, two-sided consent, truthful referrer/seeker states, privacy and failure/reconcile paths; splits into seven queued build rows (`ATS-EMPLOYER-contracts`, `-store`, `-greenhouse`, `-ashby`, `-submit`, `-ui`, `-release`); no code, live ATS call, outreach or spending. Required CI and the live check remain pending.

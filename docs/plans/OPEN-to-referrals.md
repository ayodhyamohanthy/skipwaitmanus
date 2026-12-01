# OPEN-to-referrals: referrers find opted-in candidates for their own company's open roles (D-425)

Owner, Dec 1 2026 (D-425). A seeker who chooses to can be found by verified employees at the companies they pick. A referrer sees anonymous cards for their own company only, taps "Interested" for one of their company's open roles, and the seeker decides. Nothing is visible without the seeker's yes, nobody at the seeker's current employer ever sees them, and messaging opens under today's rule.

Why: the owner's growth question ("referrers can see all candidate profiles ... Interested in you / Pending / Shortlisted / Closed", "hrs are the bottlenecks now", "we would be democraticing candidate profiles"). Referrers get a reason to come back (pull, not only push, D-087), and every referral that comes out of it is tied to a real open role at that company, which is what HR acts on. The open, everyone-sees-everyone form was not adopted: it breaks "Your name and resume stay private until they accept" (D-019 (e)), exposes employed seekers to their own colleagues (the leak the own-employer guard exists to stop, D-414 (3), D-415 (2)), floods the scarce side with unsolicited messages (D-087, the DM referrer gate) and reads as outside recruiting at strict employers (D-323).

## Rules every row keeps

1. **Consent is its own.** A seeker opts in explicitly, at the moment after a request is sent ("Let other verified employees at <Company> find you too?") or from settings. Never pre-ticked, never inferred from the employer talent consent (`talentDiscoveryConsents` is for employers; this consent is for referrers at chosen companies). Versioned like that table; revocable at any time, effective at once.
2. **Targets.** The seeker picks up to 5 directory companies and, per company, up to 10 open roles from that company's job list (`catalogJobs`). Discovered (non-directory) companies have no referrers yet and are not targets.
3. **Never the own employer.** A card is never shown to any verified employee of a company that matches a verified work email on any account of the seeker's canonical person (the own-employer guard's person reads, `server/ownEmployerGuard.ts`, `shared/ownEmployer.ts`), at opt-in and again at every read. Blocked pairs never see each other (`server/blockedPairs.ts`).
4. **Anonymous card, fixed fields.** Job function, a level band, region or remote preference, and the target role at the referrer's company. No name, photo, resume, school, employer, free text or link. A card is shown only when at least 3 opted-in seekers at that company share its visible fields; otherwise it shows function and level band only (k = 3, changeable). The seeker sees an exact preview before opting in.
5. **Referrer scope.** Only a verified referrer (`isVerifiedReferrer`) sees cards, only for their own verified company, only while their work email is verified.
6. **Interest is role-tied and capped.** "Interested" requires picking one open role at the referrer's own company. At most 5 interests per referrer per ISO week (changeable, the D-087 link-cap pattern); at most one open interest per referrer-seeker pair.
7. **The seeker decides.** An interest appears in the seeker's **Interested in you** tab with one email (D-060: at most one such email per person per day, preferences respected). Accept turns it into a normal referral request to that referrer for that role through the existing creator and the D-050 personal-link routing; decline is silent to the referrer ("Closed"); no answer in 14 days closes it quietly.
8. **Money unchanged.** The request costs what any request costs under the banded spend (included at that level, then the free monthly allowance, then purchased; D-219), shown before Accept (`GET /api/company-referrals/quote`), charged once at first visibility (D-034), which is at once because the interested referrer can see it. Every decline keeps its charge spent (D-147). No new price. Open question for the owner below.
9. **Messaging unchanged.** Messaging opens only when that referrer accepts the resulting request (the existing DM referrer gate, `server/dmReferrerGate.ts`).
10. **Tabs.** The seeker's requests read as **Interested in you · Pending · Shortlisted · Closed**: Interested in you = open interests; Pending = sent requests waiting on a referrer; Shortlisted = a referrer accepted; Closed = referred, declined, withdrawn or closed.
11. **No paid placement.** Nobody buys visibility, order or interest in this pool (D-006, D-040).
12. **Switch off.** `OPEN_TO_REFERRALS_ENABLED = false` (shared, the D-193 pattern) plus a company allowlist for the pilot; off means 404 and no UI anywhere.

## The test (release row)

Pilot at a few directory companies for two weeks, decided up front. Pass: opt-in after a sent request at least 30%; opted-in seekers who receive an "Interested" at least 20%; of those, at least half accepted by the referrer faster than ordinary requests' median; referrer weekly activity up against the two weeks before. Kill at once on any privacy complaint, or if opt-out after an interest exceeds 10%. Below the pass bar, it stays off and the numbers go to the owner.

## Rows (each lands alone on green required CI; switch off until OPEN-release)

| Row | Tier | Depends on | Owns |
|---|---|---|---|
| OPEN-contracts | 1 | | `shared/openToReferrals.ts`, `shared/openToReferrals.test.ts` |
| OPEN-migration | 1 | OPEN-contracts | `drizzle/deploy/<next free number>_open_to_referrals.sql` (pin the exact path in the row), its real-MySQL apply-twice test |
| OPEN-schema | 1 | OPEN-migration | `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/openToReferralsSchema.test.ts` |
| OPEN-seeker-optin | 1 | OPEN-schema | `server/openToReferralsStore.ts`, `server/openToReferralsSeekerRoutes.ts`, `client/src/components/requests/OpenToReferralsPrompt.tsx`, `client/src/pages/explore/useAskComposer.tsx` (mount only), their tests |
| OPEN-referrer-cards | 1 | OPEN-schema | `server/openToReferralsCards.ts`, `server/openToReferralsReferrerRoutes.ts`, `client/src/components/referrer-home/OpenCandidates.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` (mount only), their tests |
| OPEN-interest-inbox | 1 | OPEN-seeker-optin, OPEN-referrer-cards | `server/openToReferralsInterest.ts`, `client/src/components/requests/InterestedInYou.tsx`, `client/src/pages/MyRequests.tsx` (tabs), their tests |
| OPEN-metrics | 2 | OPEN-schema | `server/openToReferralsMetrics.ts`, an admin read route and panel, their tests |
| OPEN-release | 1 | all above | `shared/openToReferrals.ts` (switch and allowlist only), captures under `design/goal-ui/captures/open-to-referrals/` |

Contracts first (AGENTS.md "Lock contracts before logic"): the contracts row writes the Zod schemas, the exact DDL blueprint the migration copies (consents, targets, interests; unique open interest per referrer-seeker pair; weekly cap enforced in the write transaction, race-safe), the card field list and the event names. The migration is additive with no backfill and is accepted in production before schema-dependent code lands. Every route: verified identity first, ownership predicates on every read and write, cross-user access tests, rate limits, `private, no-store`. Every UI: loading, empty, error and offline states, captures at 1280 and 390.

## Open questions for the owner (builds proceed on the defaults)

1. Should a request that starts from a referrer's interest be free to the seeker? Default: it costs what any request costs, shown before Accept.
2. "Shortlisted" could read as the company shortlisting the seeker. Recommended label: "Accepted". Default: the owner's "Shortlisted".
3. Pilot companies for the release row. Default: the owner names them at release.

## Status
- OPEN-to-referrals: contracts in progress — Cline GPT-6 · b421 — 2026-12-01 — branch `agent/queue/open-contracts`; tests and implementation pending.

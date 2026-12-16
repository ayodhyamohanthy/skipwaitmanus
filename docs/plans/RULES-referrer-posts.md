# RULES-referrer-posts: referrers post the roles they will refer for, with their rules; seekers read the rules and send one specific request; the referrer decides (D-517)

Status: RULES-ask in progress — DeepSeek V4.1 Flash · 9f8b (took over Buffy · d4fd's claim; PR #2594) — 2026-12-16 — branch agent/queue/rules-ask-20261214. Make-green done: three CI failures fixed — goal UI coverage catalogue line for `opportunities/PostRulesGate.tsx` (§3), the goalPagesBoundary AUDITED entry (goal-styled, goal tokens only), and `normalizePublicOpportunityPost` omits `rules`/`rulesVersion` for a no-rules post so no-rules JSON keeps today's D-022 shape; merged main (RULES-post landed). Acceptance wired on the branch: (1) company-page JSON `/api/companies/:slug/opportunities` now looks up stored rules by id with `listOpportunityAskRules` and projects validated `rules`/`rulesVersion` (rules read failure never hides the list); (2) the composer loads the selected post's rules from `fetchCompanyOpportunities`, mounts `PostRulesGate` as the first step on `/ask` and in `AskDrawer`, blocks Send until every rule is answered (cost line stays on the step), sends `askRulesVersion` + `askRuleAnswers`, and reloads rules on a `rules_changed` 409; (3) `shared/companyPageHtml.ts` + `functions/explore/[slug].ts` render posted roles and their rule count/rules in the plain-fetch company HTML, escaping rule text and dropping unparseable rows. Focused: askSend 12, postRulesGate 3, companyDirectoryRoutes 49, companyPageHtml 9, companyPageFunction 17, composer 86 passed; pnpm check 0. Remaining before landing: full gate on merged main, exact-head CI, PR ready + auto-merge, live check. PR #2594 still draft until then.

Status: done — cf53af9b2 — Hy4 flash Free · f740 — 2026-12-15 — branch agent/queue/rules-contracts-20261214. Evidence — red-first import failure before the module; 22/22 contract tests, 2,918 related tests; pnpm check 0, token audit OK, migration lint OK, deploy triggers OK, build 0; full vitest 18,494 pass with 4 unrelated flakes (no failure in owned files). No route, column, UI or activation. Gauge: intent 2 · win 1 · trust 2 · return 1 = 6/8 (contracts-only row). Human: the poster sets the terms before anyone asks; the seeker reads them before cost. Agent: read 2 · act 1 = 3/4 (public JSON and route land in later rows). Registered 2026-12-14 by a Claude Code session on the owner's instruction. P0 by the owner's word (`"priority": "P0"`, `"priorityBy": "D-517"` on every row).

Status: RULES-schema done — a51e1a040 — DeepSeek V4.1 Flash · 82c9 (takeover) — 2026-12-16 — branch agent/queue/rules-schema-20261214 — PR #2577. Merged main faf2df850; RULES-migration 0154 landed (a61ab2fa5), so schemaDeployGuard 21/21 passes; focused 5 files 179/179 pass (opportunityAskRulesSchema, schemaReconcile, schemaDeployGuard, drizzleSchemaSerializable, opportunityAskRules); pnpm check 0, token audit OK, migration lint OK, deploy triggers OK. Full gate/CI/live pending.

Status: done — a61ab2fa5 — Claude Code · 226f — 2026-12-15 — branch agent/queue/rules-migration-20261214 — PR #2582. 0154 and its 19 real-MySQL tests pass (`e2e-server prepare`: `apply 0154_opportunity_ask_rules.sql`, then `skip 0154 (already applied)`, run 1 83 applied, run 2 0 applied; 19/19 on MySQL 8.0.46); `pnpm check`, migration lint, token audit, deploy triggers, scope-check and `pnpm build` 0; CI run 49612915549 green on the head (run 2: first attempt failed installing Chromium before any job logic). Main CI, Deploy API 49615918729 (`migrate-db`: `apply 0154_opportunity_ask_rules.sql`, `migration gate passed: 1 applied`; deploy green) and Deploy Web catch-up green on a61ab2fa5; `/api/health/ready` `state=ready sha=a61ab2fa5…`, direct workers.dev 404. No runtime, route, UI or price change.

Status: done — a920fdad9 — Claude Code · 226f — 2026-12-15 — branch agent/queue/rules-post-20261214 — PR #2593 (took over the quiet claim, Claude Code · 2d2b). Evidence — red-first missing-module failure; focused 11 files / 209 tests pass; `pnpm check`, migration lint, token audit, deploy triggers, decision-id-check, scope-check (8 owned paths) and `pnpm build` 0; full vitest 19,135 pass with 2 unrelated failures (macOS `/var` syncTidy path; `devAuth.session` flake green 6/6 in isolation). PR required CI green including e2e journeys (run 49650487395); main CI run 49652205937 attempt 2 green on a920fdad9 (attempt 1 flaked on the unrelated `postSignInCompletion` seeker test, 30/30 alone). Deploy API run 49655841353 for 11cdbbbac (the next main commit, which includes this merge) timed out waiting for `00b09f4bb` and opened incident #2599; the runtime then converged on `11cdbbbac` and `verify-cloudflare-container-release.sh` printed `RUNTIME CONVERGED: release=11cdbbbac… state=ready direct_origin=closed`, so the canonical API now serves this change. 1280/390 captures, the seeker-side rules step and the decline reason are RULES-ask / RULES-decide.

## The owner's words

Dec 14 2026, in a Claude Code session: "let referrers(employees) post the roles they will actually refer for, plus the rules they want followed before anyone asks. job seekers read the rules, send one specific request, and referrers decide. push this to repo as p0".

## What exists today and what is new

D-022 (built, `ddd5d3da`) already lets a verified employee post a role at their company (`companyOpportunities`, `/post-opportunity`); the post shows on the company page (`/explore/:slug`) and on `/wall`, and an ask written from a post goes to the poster first (D-220: 24 hours, then the next eligible referrers; `server/firstLookRelease.ts`).

New with this packet:

1. **Rules on a post.** The poster adds up to 5 rules a seeker must follow before asking.
2. **Rules first for the seeker.** On a post with rules, the seeker reads them before the request form opens, and the request carries the seeker's answer to each rule.
3. **One specific request.** One request per seeker per post, tied to that post's role. No generic ask, no second try on the same post.
4. **The poster decides.** A request sent through a post with rules stays with the poster. It is not released to colleagues after 24 hours (amends D-220 for these requests only; see D-517 (4)).

## Human (D-454)

- **Referrer's moment:** they are willing to help but fear a flood of unqualified, generic "please refer me" messages, and fear being the person who forwarded someone embarrassing (D-511 fears). Wants: control over who reaches them and in what shape. Principle: *autonomy and control* (they set the terms before anyone asks) and *reduced cognitive load* (every request arrives already answering their questions).
- **Seeker's moment:** they want to know what this person needs before spending a request. Fear: a silent decline for a reason they never saw. Principle: *clear expectations* (the rules are the expectations, shown before the cost) and *fairness* (a decline names the rule, so a seeker learns instead of guessing).
- Nobody would feel played seeing how it works: rules are the poster's own words, shown in full before any spend; nothing is hidden or ranked.

## Rules for every row

1. **A rule** is either `check` (the seeker confirms "I meet this", for example "3+ years of backend work") or `ask` (the seeker answers in up to 280 characters, for example "Which team in the job post are you aiming for?"). Each rule's text is 8 to 140 characters. At most 5 rules on one post; zero rules keeps today's D-022 flow exactly.
2. **Suggested rules** at posting, one tap each, editable: "Meet every must-have in the job post", "Tell me in one line why this role", "Resume in English, 2 pages max", "Don't message me anywhere else", "One role per person". "Reuse my last rules" prefills from the poster's previous post.
3. **What a rule may not say** (validated in `shared/`, refused with the reason on the field, the same check on the server): no links, email addresses, phone numbers or handles; nothing about paying, fees, gifts or a cut (D-055: referring never pays or gets paid); no filter on a protected trait (age, gender, religion, caste, marital status, pregnancy, disability, ethnicity, nationality). Legal work authorization ("Already allowed to work in <country>") is allowed, because it is a job requirement. A rule is shown to seekers exactly as written; there is a Report link beside the rules (existing report route).
4. **Rules version.** A post's rules carry a version (hash of the ordered rules). A request stores the version the seeker answered and the answers. If the poster edits the rules while a seeker is writing, the server refuses with "The referrer changed their rules. Read them again." and the composer reloads them. Editing rules never changes requests already sent.
5. **Reading the rules.** On the company page and `/wall`, a post with rules shows "N rules before you ask" and the full rules in place. Request opens a composer whose first step is the rules: a tick per `check` rule and a field per `ask` rule. The Request button stays disabled until every rule is answered; the cost line (`GET /api/company-referrals/quote`) shows on the same step, before anything is spent.
6. **One request per post.** The server refuses a second request from the same canonical person on the same post, in any state (one unique key on `opportunityId` + canonical person; idempotent replays of the same request return the original). The composer, for a seeker who already asked, shows that request's status instead of a form.
7. **The poster decides.** A request through a post with rules goes to the poster alone and is never released to colleagues by `firstLookRelease` (D-517 (4)). Accept and decline are today's actions with today's identity rules (name, resume and note stay hidden until accept, D-022). Decline offers optional reason chips: "Didn't follow: <rule N text>" (one per rule) and "Not a fit for this role". The seeker sees the chosen line with the decline. A poster who closes the post leaves pending requests with them to decide.
8. **No answer.** A request the poster never decides follows the existing unanswered-request rules and timers unchanged (D-034, D-038), including what they return to the seeker. This packet changes no money rule: cost, quote, charge point and decline outcome are today's (D-219, D-034, D-147). No new price.
9. **Agent-ready (D-443).** Rules are in the public JSON (`GET /api/companies/:slug/opportunities`, each post gains `rules` and `rulesVersion`) and in the prerendered company page, readable without our JavaScript. An agent sends the same request body (answers plus `rulesVersion`) through the same route as a person, with the same one-per-post limit; an agent never gets more than its user.
10. **No paid ordering** of posts or requests (D-006, D-040). Sponsored posts (employer placement) keep their label and do not change rules or routing.
11. **Measured.** Field-free, consent-gated counts: posts with rules / without; requests per post; share of declines with a "Didn't follow" reason; poster time to decision. Reviewed at 200 requests through posts with rules, against posts without rules over the same weeks (`OPS` admin flow-health panel).

## Gauge (D-442)

Intent before they type: the rules are the referrer's intent, visible before the seeker types. Real win within 30 seconds: a referrer posts a role with two tapped rule chips in under 30 seconds; a seeker knows in seconds whether they qualify. Trust: rules in the poster's own words, shown before any cost, decline reasons named. Reason to come back: the referrer gets requests worth reading. Each PR writes its own `Gauge: … = n/8`, `Human: …` and `Agent: … = n/4`.

## Rows (each lands alone on green required CI; P0 via D-517)

| Row | Tier | Depends on | Owns |
|---|---|---|---|
| RULES-contracts | 1 | | `shared/opportunityAskRules.ts`, `shared/opportunityAskRules.test.ts`, `shared/companyOpportunities.ts`, `shared/companyReferralRequest.ts` |
| RULES-migration | 1 | RULES-contracts | `drizzle/deploy/0154_opportunity_ask_rules.sql`, `e2e/opportunity-ask-rules-migration.e2e.ts` |
| RULES-schema | 1 | RULES-migration | `drizzle/schema.ts`, `server/schemaReconcile.ts`, `server/opportunityAskRulesSchema.test.ts` |
| RULES-post | 1 | RULES-schema | `server/opportunityAskRulesStore.ts`, `server/opportunityAskRulesStore.test.ts`, `server/privateReferralRoutes.ts`, `client/src/pages/goal/post-opportunity/GoalPostOpportunity.tsx`, `client/src/pages/goal/post-opportunity/goalPostOpportunity.test.tsx`, `client/src/components/opportunities/MyOpenings.tsx` |
| RULES-ask | 1 | RULES-post | `server/companyReferralRequestRules.ts`, `server/companyReferralRequestRules.test.ts`, `server/companyDirectoryRoutes.ts`, `server/companyDirectoryRoutes.test.ts`, `client/src/components/opportunities/PostRulesGate.tsx`, `client/src/components/opportunities/postRulesGate.test.tsx`, `client/src/pages/explore/useAskComposer.tsx`, `client/src/pages/explore/AskDrawer.tsx`, `client/src/pages/explore/CompanyJobs.tsx`, `client/src/pages/goal/discovery/GoalWall.tsx`, `scripts/prerender-public-pages.tsx` |
| RULES-decide | 1 | RULES-ask | `server/firstLookRelease.ts`, `server/firstLookRelease.test.ts`, `client/src/components/opportunities/PostRulesReview.tsx`, `client/src/components/opportunities/postRulesReview.test.tsx`, `client/src/pages/MyCompanyInbox.tsx`, `client/src/pages/myCompanyInbox.postRules.test.tsx` |

Contracts first (AGENTS.md "Lock contracts before logic"): RULES-contracts writes the strict Zod schemas (rule, rules list, rules version, request answers, decline reason), the rule-text validator from rule 3, and the exact additive DDL blueprint the migration copies: `companyOpportunities.askRules` JSON NULL and `askRulesVersion` VARCHAR(64) NULL; `referralRequests.askRulesVersion` VARCHAR(64) NULL, `askRuleAnswers` JSON NULL and `declineRuleIndex` TINYINT NULL; and the one-request-per-post unique key on (`opportunityId`, the seeker's canonical person). The migration is additive with no backfill (existing posts have no rules and keep today's flow). If `0154` is taken when the migration row starts, take the next free number across `main` and every open branch and update this table in the same push. Each row covers loading, empty, error and offline states and captures 1280/390 for every screen it changes; cross-user tests prove a seeker cannot read another seeker's answers and a colleague cannot see a rules request before the poster accepts.

## Acceptance (the whole packet)

- A verified employee posts a role with two suggested rules and one typed `ask` rule; a rule with a phone number, a fee, or an age filter is refused with the reason.
- Signed out, the company page and `/wall` show the post's rules in the HTML without JavaScript and in the public JSON.
- A seeker cannot press Request until every rule is answered; the cost line shows on the rules step; the request stores the answers and the rules version.
- A second request from the same person on the same post is refused, on the page and through the API.
- The poster sees each rule beside the seeker's answer, accepts or declines with a "Didn't follow" reason, and the seeker sees that reason.
- After 24 hours with no decision, a rules request is still with the poster only; a request on a post without rules is released as today (D-220).
- No price, charge point, sign-in rule or identity-unlock rule changes.

## Explicitly not goals

- No change to posting eligibility (the shared verified-referrer rule), post expiry (30 days, one-tap renew) or the public job link rule (D-022, D-177).
- No referrer-level standing rules outside a post; "Reuse my last rules" covers it. A later decision may add them.
- No AI rewriting or ranking of requests against the rules.

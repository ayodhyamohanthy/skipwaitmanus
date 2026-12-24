# Referrers find candidates: both sides anonymous, interest never offers (D-460)

> Owner, Dec 3 2026: "dont you think that referrers should be able to search candidates with different filters and can refer if they are interested", then "let referrer search anonymously and send interest if its 8/10".

## Why: it grows both sides of the market

Owner, Dec 3 2026: "idea is to generate demand and supply". Each side becomes the other's reason to join:

- **Supply (more referrers).** An employee who opens SkipWait, or reads an outreach message, sees how many opted-in seekers match roles at their company ("12 people want to work at Stripe"). This shows counts only, at 3 or more, never who, following the k-anonymous rule of company demand (D-086). Finding people to help gives a new referrer something to do on day one, instead of an empty inbox, and gives them a reason to verify and to come back.
- **Demand (more seekers).** "Let verified employees find you" gives a seeker a reason to sign up and complete a profile even when no referrer exists yet at the company they want. It also reaches people who aren't actively applying but would take the right referral.
- **Retention and active users** (owner: "to get more users and usage of platform retention and active users"). Referrers get a reason to come back that is a real event, not a nudge (the D-455 hook): an opt-in weekly note when new opted-in seekers match roles at their company ("3 new people match roles at Stripe"). It carries counts only, is sent at most once a week within the D-060 email limits, and has one-click off. Seekers come back when an interest arrives, a real reply on their behalf. Success is weekly active seekers and referrers and their 4-week retention, not page views.
- **The loop.** More opted-in seekers make the referrer count bigger, which brings more employees to verify; more verified employees make opting in worth more, which brings more seekers. The weekly reach number (D-429) and two counts, referrers who verified after seeing candidate counts and seekers who opted in, show whether the loop turns.

## The flow

1. **A seeker opts in** ("Let verified employees find me"). It is off by default and can be turned off any time. The seeker picks what is shown and can exclude companies. They are always hidden from verified employees at their own current employer(s) (the D-414 own-employer rule, applied in reverse).
2. **A verified referrer searches** with job-relevant filters only: role or title, job function, level, years of experience, skills, location or remote, and notice period. Results are ranked by relevance; nobody can pay to rank higher (D-006, D-040).
3. **The referrer sees an anonymous card:** role, level, years, skills, location, the roles the seeker is open to (`openTo`), and a short pitch. There is no name, photo, email, current employer or résumé file; the existing request's name/file gate opens only when the referrer accepts that request, not when the seeker accepts interest.
4. **The referrer sends interest** for one job at their own company (from the job index or a pasted link), with a one-line note. Searching is invisible to seekers: there is no "someone viewed you" notice, ever. The seeker sees only "A verified employee at <Company> is interested in referring you for <role>", never the referrer's name, until the seeker accepts and the referrer then accepts the request as usual. Limits: at most 5 interests a UTC day per canonical referrer, one live interest per seeker per referrer, and none to a seeker who declined them in the last 90 days. The word is "interest", never "offer": it promises no referral (D-153).
5. **The seeker accepts or declines.** Accepting sends a normal referral request to that referrer through the existing request creator, with the existing quote shown first and charged exactly like any request (included, then the monthly free allowance, then purchased; D-034, D-219). It arrives already claimed by the interested referrer, so the name and files unlock only on their acceptance, exactly as today (D-019(e)). Declining is free and silent. An interest with no answer expires after 7 days and nobody is told.

## Why each guard exists

| Risk | Guard |
|---|---|
| An employed seeker is exposed to their own employer | Off by default; hidden from verified employees at the seeker's employer(s); company exclusions; anonymous until accepted |
| Bias and discrimination | Filters are an allow-list of job facts; no name, photo, age, gender or other protected attribute is shown or filterable |
| Revenue loss (D-457) | Accepting an interest spends a referral like any request; referrers stay free and unpaid (D-055) |
| Spam toward seekers | 5 interests a day per referrer, one live interest per pair, 90-day quiet after a decline |
| Referrer exposure or pressure | Searching is never shown to seekers; an interest names only the company until the referrer accepts the resulting request |
| Paid visibility | Relevance-only ranking; no paid boosts (D-006, D-040) |

**Human (D-454):** the referrer is a busy employee who wants to help good people and fears spam and wasted effort; they pick (autonomy) and see a short, relevant card (effort). The seeker is often employed and fears being seen; they choose to be found (consent) and stay anonymous until they say yes (trust). Principles: self-determination theory, Fogg B = MAP, reciprocity.

**Agent (D-443):** a seeker's agent can list interests and accept one under the seeker's grant, with the same quote and spend path; an agent never searches candidates for a referrer.

## RSEARCH-contracts checkpoint (D-475)

**Read receipt:** integrated main `7b3f60e91`; takeover `07bacd181`, GPT-6.1 Sol · 1560, 2026-12-07; decisions checked: D-460 and D-470–D-478. Prior repo-only outcome `961fa5f6b` on preserved [PR #2154](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2154) includes the implemented shared consent/card/filter/interest contracts and tests. Composed API/persistence/UI, required CI on this integration and runtime/release acceptance remain unverified. D-475 supersedes D-461's queue hold; `REFERRER_SEARCH_ENABLED=false` and release remain off.

**Contracts 10/10 precheck:** plain privacy language and consent; an anonymous job-facts allow-list only; no own-employer visibility across every verified employer alias of the canonical person; blocked or unknown proof stays hidden; the existing quote is shown before the existing request creator is called; decline is silent; replay is idempotent with no duplicate interest, delivery or charge; enforce the 7-day unanswered-interest expiry, 90-day post-decline quiet period and 5-interests-per-referrer-per-day bound. Contracts remain locale-neutral and UI work must later prove every supported screen, device, language and loading, empty, error and offline state. This is a source-contract precheck, not runtime or screen proof.

**Contract handoff:** `shared/referrerSearch.ts` exports strict versioned consent/revocation, a seeker-approved profile snapshot, separate card/filter projections, bounded opaque-reference result pages, safe aggregate counts, send/decision/withdraw inputs and distinct seeker/sender interest views. Job function and notice period are filter-only, not card fields. Unknown identity/protected fields and direct contact/markup are refused; free text can still identify someone, so the UI must show the exact snapshot and explain this limitation. These schemas cannot establish semantic anonymity.

`canViewReferrerSearchCandidate` needs complete server-derived canonical people, every verified work-email alias, all viewer-company directory domains, resolved exclusions and an explicit unblocked verdict; unknown proof hides the card. No client-supplied proof is trusted. Card references must be random, viewer/company/consent-bound and invalidated on revocation. The API must apply the same verdict before both search output and interest admission; matching counts are distinct people after these filters, exact only from three.

`canSendReferrerSearchInterest` pins five new interests per UTC day, one live pair and the exact 90-day decline boundary; `canTransitionReferrerSearchInterest` permits only seeker accept/decline, referrer withdraw and system expiry from sent, with no terminal mutation or late acceptance. These are pure rules, not durable enforcement. Migration/API must serialize canonical-person counters and pair admission, process idempotent replay before charging a new slot, and bind the request creator, accepted state and request id in the same transaction. No new email or view notification follows from these contracts.

Acceptance carries the existing creator's candidate-owned fields plus mandatory `expectedCost` from `acceptedAskCostSchema`; the server binds job/company/referrer from the stored interest, obtains a fresh quote and invokes the existing creator under the seeker's idempotency key. A schema-valid URL is not own-company or source-access proof. Existing job-link validation, ownership, blocks, quote/cycle changes and file-access gates must still pass. The shared contract cannot certify a runtime creator call or atomic delivery. No route or migration is introduced here.

Implementation targets: `shared/referrerSearch.ts`, its tests, source-switch documentation in `.env.example`, this task's own assignment row, and the required brief/product/instruction/decision-review receipts. D-370 permits these scoped documentation additions; no other task row, status or ordering changes. All composed UI, language/device/accessibility/slow/offline, database, creator and canonical release proof remains with the existing downstream rows.

## RSEARCH-privacy-draft: exact owner-approval handoff

**Approved by the owner on Dec 16 2026 (D-526); published in the same pull request as the switch flip by `RSEARCH-release`.** The sentence below is the approved wording, word for word. Official claim `da8badb82`,
`GPT-6.1 Sol · 9369`, December 9, 2026, on main `3bda1dc6c`.
Read D-345, D-434, D-460 and D-475–D-478/D-480, the current policy,
`shared/referrerSearch.ts`, the processor sources below and the earlier contract
checkpoint. No earlier privacy draft or pull request exists on this carrier.
The December 9 feedback and full-description rulings do not change this scope.
The existing session review is published at `cdfb819998` on #2304, not merged
main; this handoff neither imports that branch nor creates another policy decision.

### Exact proposed Privacy Policy sentence

> If you turn on “Let verified employees find me”, eligible verified employees can find the job-profile details you approve (role, level, experience, skills, location or remote preference, roles of interest and optional pitch, with job function and notice period used only for matching), excluding companies you select and employers linked to your verified work emails; you can turn discovery off at any time, search cards do not include your name, photo, email, current employer or resume, information you write may still identify you, and accepting an interest does not unlock your name or resume before that employee accepts your referral request.

**Exact placement:** a new `<p>` in `client/src/pages/TrustPrivacy.tsx`,
inside `<PolicySection number="05" title="What we collect">`, immediately after
the existing language-choice paragraph and before the paragraph beginning
“Service providers process information to run skipwait.me:”. Keep section IDs,
navigation, existing paragraphs and acceptance safeguards unchanged. The
`updated` date changes only when the approved policy is actually published.
This task does not edit that component, its tests, a translation or prerendered HTML.

### Visibility and consent check

| Proposed statement | Source / exact boundary | Release proof still required |
| --- | --- | --- |
| A person chooses discovery and its approved details | `referrerSearchVisibilityInputSchema` has separate true/profile/exclusions and false branches, with `referrer-search-v1` and an idempotency key. No existing account setting is consent. | Off by default; exact snapshot preview; successful persisted enable/disable, retry and conflict states. A failed disable never claims the profile is hidden. |
| Card facts and matching facts differ | `referrerSearchProfileSchema` defines the stated facts; `referrerSearchCardSchema` omits `jobFunction` and `noticePeriodDays`, and has only an opaque `cardRef` in addition. Null/empty values are not invented. | API responses, browser DOM, accessible text and analytics contain only the permitted projection; no hidden identity fields or file links. |
| Employer/exclusion protection is bounded by known proof | `canViewReferrerSearchCandidate` requires all canonical aliases, viewer-company domains, resolved exclusions and explicit unblocked proof; unknown fails closed. It uses verified work emails, not undisclosed employment history. | Own-employer aliases/subdomains, exclusions, blocks, unknown proof and changed verification suppress both search output and interest admission. Never promise protection from an employer the service cannot identify. |
| The card is not guaranteed anonymous | The fact validator rejects direct contact/markup but cannot detect every identifying name, skill combination or prose detail. | Preview and plain warning before consent; no automatic publication or claim of irreversible anonymization. |
| Turning discovery off stops discovery, not existing requests or retention | The contract supports consent false and requires invalidating consent-bound references; it does not supply erasure or cancel an already created referral request. | Re-check consent before response/interest admission; revoke old card references; discard stale UI results on refresh/account changes. Apply existing export/erasure and retention rules without inventing a new deletion deadline. |
| Interest is not request acceptance | The seeker's acceptance invokes the normal creator with the existing quote; D-019(e) still requires that employee's later acceptance for name/resume access, while authorization remains active. | Distinct seeker/referrer actions, current quote and block checks; no file/name access from an interest, claim or revoked grant alone. Referrer searches are not view notifications. |

### Processor and data-flow review

These are inspected source facts and implementation constraints, **not** a live
processor attestation: no candidate-search server module or route is present at
this main, and `REFERRER_SEARCH_ENABLED=false`. No new processor, model service,
tracking SDK, directory export or provider setting is authorized by the contracts.

| Boundary | Inspected evidence | Required disposition before publication/activation |
| --- | --- | --- |
| Database and hosting | `docs/ARCHITECTURE.md` §1 and `server/db.ts#getDb` identify Azure MySQL and Cloudflare hosting. Current Privacy §05 names Cloudflare but not Microsoft Azure as database provider. | Confirm the active deployment's processor inventory without exposing credentials; do not infer that the existing list is complete. If it matches the documented Azure architecture, the additional exact clause for founder approval in the existing provider paragraph is: “Microsoft Azure stores account and referral data in our database;”. No clause is applied here. |
| Identity and delivery | Current Privacy §05 already names WorkOS and ZeptoMail for sign-in and messages. Candidate-search contracts add neither a provider nor an email sender. | Keep work-email verification on existing identity rails; separately prove any D-460 weekly count-only notice under D-060, opt-in and one-click-off rules. Do not send profile/pitch/resume contents to a new recipient or treat this draft as email activation. |
| Error reporting and replay | Current Privacy §05 names Sentry and conditional Microsoft Clarity. `server/sentry.ts` disables incoming body capture; `client/src/lib/clarity.ts` excludes named sensitive paths but supplies no candidate-search-specific masking proof. | Test that card references, profile text, employer exclusions and interest content do not enter errors, breadcrumbs, URLs or replay unintentionally; preserve existing consent controls. Do not promise that “Essential only” disables all technical telemetry, or claim that a future candidate page is already masked. |
| Matching and external reads | The shared contract is job-fact filtering/consent, not an AI provider or a public candidate directory. Current Privacy §05's Wikimedia disclosure concerns company search text. | Candidate profile/filter data must not be sent to Wikimedia, an AI endpoint or a new third party by assumption. Any actual changed processing requires its own evidence and founder-reviewed legal wording before release. |

### Approval and implementation disposition

Recommendation **9/10**: explicit opt-in, a bounded employer safeguard and the
free-text caveat are more honest than an absolute “anonymous” promise. Strongest
counterargument: the sentence is dense and source contracts cannot prove that a
running service honors it; the exact preview, accessible consent flow and composed
proof remain release requirements, not reasons to publish it early.

**Human:** an employed seeker considering discovery wants useful opportunities,
fears exposure and expects control; the referrer expects a voluntary, private
decision. Autonomy (Ryan & Deci 2000) and uncertainty reduction (Hirsh, Mar &
Peterson 2012), cited in `docs/PSYCHOLOGY.md`, require the qualification and an
honest disable result. Both should be able to inspect exactly what is shared.

**10/10 bar, unverified:** understand the exact facts, audience and two acceptance
steps before opting in; keyboard/screen-reader, desktop/phone, supported-language,
direct-entry and slow/offline flows preserve the same choice and exclusions.
Empty/error states expose no card or false save. Existing RSEARCH API/UI/release
rows own those runtime tests/captures; this documentation supplies no Gauge,
Agent, signed-in or production pass.

Route one reserved approval batch through #2363 / `RSEARCH-privacy-text`: approve
the exact feature sentence and §05 placement, and, after inventory confirmation,
the exact Azure clause if applicable. Record the founder's actual answer and
approved bytes before applying legal text; silence is not consent. D-475 permits
dark builds now and supersedes the historical D-461 scheduling hold, but never
the founder's legal approval. At this checkpoint `RSEARCH-release` still depended on that owner row
and the runtime/CI/24-hour-watch gates; D-526/D-527 and `RSEARCH-release` later satisfied them. No switch, live legal text,
retention period, price, payment, identity or processor configuration changes here.

## RSEARCH-migration storage contract (D-460/D-475)

Read receipt: `Codex GPT-6 · f089`, December 9, 2026; current main
`464147b6690ea405d2ccb07319d85a6d52a096d3`, AGENTS/BRIEF/PRD,
BUILD_CONTINUITY, D-460/D-475 and newer entries through D-489 checked.
Prior carrier `09ff4bc7ad` contains a claim only; takeover `c14f116b4c`
and main integration `94c384f780` preserve it. Growth loops L1/L4/L6.

**10/10 bar:** opting in must be explicit and reversible; stale cards cannot
bypass the latest consent, own-employer/company exclusions or blocks. A seeker
must not become visible because a migration ran. An interest cannot duplicate,
exceed the daily cap or become an accepted request without the ordinary creator.
This slice proves storage, including Unicode facts, UTC millisecond timestamps,
replay, partial installation and refusal of incompatible schemas. It does not
prove anonymous prose, authorization, runtime transitions or the composed journey.

Reserve `0153_referrer_candidate_search.sql` in the December 11 takeover
(`GPT-6.1 Sol · cd0a`), replacing the earlier 0143 allocation now used by PUSH.
The integration handoff checked main `6b36b73110` (deploy migrations end at 0151)
and 62 distinct published `origin/agent/*` deploy trees with no prefix at or above
0153; `0152_feedback_upload_settlement.sql` is reserved at blob
`b9d8ff48fbb514b4867bf21d5cf706baff08b72e`. New tables are empty and additive:

- `referrerSearchConsents`: append-only canonical-person/actor receipts, versioned
  policy, unique person/operation key and payload digest, explicit opt-in/revoke,
  approved profile JSON only while opted in, and application-sampled `createdAt`.
  Highest consent id for the person is authoritative; the API locks that person's
  row and validates exact shared-contract bytes before inserting.
- `referrerSearchExclusions`: unique consent/company pairs; consent revocation
  never rewrites historical receipts. Current verified employers and blocks are
  rechecked live by the API and are never inferred from this table.
- `referrerSearchCardGrants`: opaque random card UUID bound by composite FK to
  consent/seeker and by restrictive FKs to viewer/company. Its finite validity
  is at most one hour. It is internal authorization evidence, never a public
  person id, page-view notification or a substitute for current access checks.
- `referrerSearchDailyCounts`: canonical referrer/UTC-date counter, 0–5, locked
  and incremented in the send transaction. Retries replay the existing interest.
- `referrerSearchInterests`: opaque interest UUID, bound card/seeker/referrer/
  company, original safe job JSON, role/note, unique sender/operation digest,
  seven-day expiry, and strict state/request/decision/withdraw receipts. A
  generated live-seeker key enforces one sent interest per canonical pair.
  Declines retain `closedAt` for the API's 90-day quiet check. Request acceptance
  references an existing referral request uniquely and runs only in the ordinary
  creator transaction; this table grants neither name nor document access.

All FKs restrict deletion/update, with no cascade into identity or business rows.
Rollback retains tables/receipts and leaves `REFERRER_SEARCH_ENABLED=false`.
No seed, backfill, email, flag, money, legal, provider or dependency change.
Strict profile/job JSON shape and scalar bounds are storage checks; ownership,
semantic anonymity, canonical replay serialization, state transitions and live
source validation remain API obligations under the shared contracts.

Exact target set: `docs/plans/REFERRER-search.md`, the 0153 reservation in
`docs/KIT_V4_BUILD_PLAN.md`, `drizzle/deploy/0153_referrer_candidate_search.sql`,
`e2e/referrer-search-migration.{config,fixture,e2e}.ts`,
`scripts/referrerSearchMigration.mjs`, `scripts/referrerSearchMigrationGuard.sql`
and `scripts/generate-referrer-search-migration.mjs`. The existing SQL source
pattern uses local MySQL's canonical metadata and Zod-validated records; generation
is reproducible and never runs at runtime. No package/lockfile changes or install.
The SQL source and database tests extend the row's short `owns` list under D-370
full edit rights; this is migration verification, not a separate feature.

The SQL preflights every existing target before any create, refuses disabled
integrity checks and schema drift, and supports compatible partial installs.
Run `E2E_DATABASE_URL=<local MySQL URL> pnpm exec playwright test -c e2e/referrer-search-migration.config.ts`
plus shared contract Vitest, `pnpm check`, migration lint and required CI. The
config has no web server and uses only throwaway local databases. Production
migration/checksum proof must precede runtime model/reconcile consumers; this
first carrier deliberately adds no schema-dependent server logic. The API child
adds those consumers only after that verified migration. Live privacy text and
release remain separate gates.

**Recorded CI-style prepare proof (December 11, 2026):**
`MIGRATION_BASE_SHA=6b36b73110 node scripts/e2e-server.mjs prepare` passed with
warnings on the owned local MySQL 8.0.46 (exit 0, 99.794 s): 82 migrations applied,
then 0 on replay. The 0153 ledger SHA-256
`e9ccdf3cd39dfc67706b107d69296d5d2878c4fe102fc16b324faa00627eab8d` matches the SQL.
Drift warnings remain: two existing enum-definition differences at
`reasonsCoachFundingPools.state` and `reasonsCoachReceipts.state`, 20 migration-only
tables and 130 migration-only keys; zero missing head tables, columns or keys.
The five RSEARCH additive tables are intentionally modelled later by `RSEARCH-api`.
Evidence: `/tmp/skipwait-rsearch-cd0a-mysql-sWV0Qp/schema-prepare-20261211T183138Z/`
(`prepare.log`, `summary.log`, `drift-counts.json`). The subsequent merge of main
`22a3b7328` onto checkpoint `e5cbe4956d` changes only docs/assignments; current
required CI and production application/checksum/schema/readiness remain unverified.


## Rows (released by `RSEARCH-release`; `REFERRER_SEARCH_ENABLED=true`, `false` is the rollback)

1. `RSEARCH-contracts` (Tier 1 privacy): Zod contracts for opt-in visibility, the anonymous card (allow-listed fields), the filter allow-list, and the interest state machine (sent, accepted, declined, expired, withdrawn). Red-first tests: no protected field can enter a card or filter; the own-employer exclusion; acceptance goes through the existing creator.
2. `RSEARCH-migration` (Tier 1): additive tables for seeker visibility (opt-in, exclusions) and referral interests, verified apply-twice; next free SQL number at build time.
3. `RSEARCH-api` (Tier 2): verified-referrer-only search with exclusions applied server-side, interest send/withdraw with limits, seeker list/accept/decline; acceptance calls the existing request creator under the seeker's idempotency key.
4. `RSEARCH-seeker-ui` (Tier 2): opt-in toggle with plain consent text, exclusions, and an Interests list with the quote before Accept.
5. `RSEARCH-referrer-ui` (Tier 2): Find candidates with filters, anonymous cards and Send interest, at 390, 320 and 1280.
6. `RSEARCH-privacy-draft` (draft prepared, D-475): exact Privacy Policy sentence and processor/visibility check are above; `RSEARCH-privacy-text` (done, D-526) records the owner's Dec 16 yes on that exact sentence.
7. `RSEARCH-release` (Tier 1): turns the switch on after signed-in seeker and referrer journeys on desktop and phone and required CI, and in the same pull request publishes the approved Privacy sentence word for word at its §05 placement in `TrustPrivacy.tsx`, pinned in `trustPrivacy.test.tsx`, with the `updated` date set (D-526). The 24-hour Sentry watch follows the flip.

**Metrics:** weekly active seekers and referrers and their 4-week retention, referrers who verify after seeing a candidate count (supply), seekers who opt in (demand), interests sent, interest acceptance rate, and the referral rate of accepted interests compared with seeker-initiated requests.

## Status

- RSEARCH-release: implemented — ZCode · 7a9f — 2026-12-18 — branch `agent/queue/rsearch-release` (takeover from DeepSeek V4.1 Flash 1214 · e3ce): `REFERRER_SEARCH_ENABLED=true` in `shared/referrerSearch.ts` (false is the rollback; source-only, no Worker setting); the exact D-526 Privacy sentence is published at §05 in `TrustPrivacy.tsx` with `updated` set to 18 Dec 2026 and pinned in `trustPrivacy.test.tsx`; `FindCandidatesEntry` mounts the count-only entry on referrer home and verify done; `/referrer/find-candidates` is wired behind the switch; `FindCandidatesEntry` tests and real-server Playwright journey pass at 1280 and 390 with captures, zero overflow and zero axe violations (`design/goal-ui/captures/rsearch-release/`, `e2e/referrer-search-release.e2e.ts`). Required CI, protected landing and live verification are recorded in the PR and report.
- RSEARCH-seeker-ui: done — 6c484c2b6 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 5dca — 2026-12-18 — branch agent/queue/rsearch-seeker-ui: FindMeToggle mounted in goal settings PrivacySection behind REFERRER_SEARCH_ENABLED (released by RSEARCH-release): off-by-default switch, approved snapshot preview, matching-only function and notice fields, company exclusions search, anonymous Interests list with exact quote, resume choice and optional note before Accept through the existing decision/creator contract, plus loading/error/empty/offline states; 6 UI tests, 88 focused/boundary tests, typecheck, token audit, migration lint, deploy triggers and build pass; full vitest 23,281 pass / 59 skipped with 3 macOS script flakes and 2 load flakes that pass alone; captures in design/goal-ui/captures/rsearch-seeker-ui/ at 390/320/1280.
- RSEARCH-referrer-ui: done via RSEARCH-release — ZCode · 7a9f — 2026-12-18 — branch `agent/queue/rsearch-release` — `client/src/pages/goal/referrer/FindCandidates.tsx` + `findCandidates.test.tsx`: renders nothing while `REFERRER_SEARCH_ENABLED` is off; shows the company aggregate count (3+ exact, few, none), job-fact filters (role, function, level, years, skills, location/remote, max notice) sent as the API query, anonymous cards (role, level, years, skills, location, openTo, pitch; no name/photo/email/employer/resume), Send interest with a job link and one-line note (idempotency key, server messages for quota/pair/declined/job errors), sent-interests list with Withdraw and accepted-request link, and loading/empty/error/offline/signed-out states. The release adds the `/referrer/find-candidates` route and the count-only entry on referrer home and verify done; captures at 390 and 1280 are in `design/goal-ui/captures/rsearch-release/`.
RSEARCH-api: done — 5111bcf9f — DeepSeek V4.1 Flash · e03e — 2026-12-17 — branch agent/queue/rsearch-api: salvaged ZCode · 674a's uncommitted service/routes/tests/models; wired `registerReferrerSearchRoutes` in server entry (work-email session + D-141/D-443 agent bearer under the agent portal gate), registered `referrer-search-weekly-note` and `referrer-search-expiry` in the scheduled registry, five Drizzle tables added; focused suites 129/129 + build/typecheck/static gates pass; full local suite green except three macOS-only process tests (branchHygiene/syncClone/syncTidy). Landing held while live release is red (D-212); REFERRER_SEARCH_ENABLED stays false.

PRIVACY-azure-processor: done — 997ce881b — [#2695](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2695) CI green. Live read on 2026-12-23 ([/privacy §05](https://skipwait.me/privacy#policy-05), web `bf8938515`) confirmed the exact D-527 clause “Microsoft Azure stores account and referral data in our database;” once between Cloudflare and Wikipedia. `trustPrivacy.test.tsx` passed 3/3 at `86b4b4baa`. The original 16 Dec 2026 policy date advanced to 18 Dec 2026 in `60151d109` (D-526).

RSEARCH-privacy-text: done — Claude Code (cloud session) — 2026-12-16 — D-526 records the owner's approval of the exact sentence above. Publication moves to `RSEARCH-release` (same pull request as the switch flip). See D-527 for the owner's approval of the separate Azure processor clause.

RSEARCH-migration: done — DeepSeek V4.1 Flash · 034d — 2026-12-16 — 0153; merged main and resolved DECISION-REVIEW conflict; SQL SHA-256 `e9ccdf3cd39dfc67706b107d69296d5d2878c4fe102fc16b324faa00627eab8d`; local typecheck, build, migration lint, migration/registry tests (98 + 31), shared contracts 38/38 bank; production application/checksum/readiness remain unverified; switch off.

Prior outcome — RSEARCH-migration: Codex GPT-6 · f089 — 2026-12-09 — [PR #2408](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2408), source `aa03a26a42`; integrated `681a52df36` passed [CI 48318497091](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48318497091), 372 journeys including 10 migration scenarios and apply-twice; local contracts 38/38/build/static/reproducibility pass; final docs-head `2f248c636c3440b180845f3944625b049df75e55` passed [CI 48321643270](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48321643270), as verified through GitHub API. Production checksum/readiness remain unverified, switch off.

- Dec 9 2026 (D-497): no `RSEARCH-*` row is parked behind the go-live gate (D-475 (4) had reopened D-461 (4); the stale sentence left the row notes). `RSEARCH-privacy-text` waits only for the owner's approval of the exact Privacy line. The 24-hour watch in `RSEARCH-release` follows the flip and keeps nothing open. — Claude Fable 5.2 · c904

RSEARCH-contracts: GPT-6.1 Sol · 1560 — 2026-12-07 — [PR #2154](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2154): source contracts complete at pushed `47cf783ac` ([required CI passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47807268536)); main `7b3f60e91` integrated; all 213 focused tests plus full local typecheck and design-token/migration/deploy-trigger checks pass; final documentation-merge CI and composed runtime/release acceptance unverified; `REFERRER_SEARCH_ENABLED=false`.
RSEARCH-privacy-draft: done, preparation only — GPT-6.1 Sol · 9369 — 2026-12-09 — [PR #2376](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2376) merged as `187b427fc`; integrated head `958c290ad` passed [complete CI 48197230710](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48197230710), local registry/decision/hash/Markdown checks and bounded scope/queue predicates. [Approval batch](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2363#issuecomment-7535926909) remains owner-reserved; no live policy, runtime or release acceptance claimed.

- Dec 3 2026: the owner approved the design ("let referrer search anonymously and send interest if its 8/10"): searching is invisible to seekers, an interest names only the company, and the word is "interest", not "offer".

- Dec 3 2026: registered by Claude Code · a746 (D-460). No switch is turned on by this packet.

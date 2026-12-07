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

## Rows (each behind `REFERRER_SEARCH_ENABLED`, off)

1. `RSEARCH-contracts` (Tier 1 privacy): Zod contracts for opt-in visibility, the anonymous card (allow-listed fields), the filter allow-list, and the interest state machine (sent, accepted, declined, expired, withdrawn). Red-first tests: no protected field can enter a card or filter; the own-employer exclusion; acceptance goes through the existing creator.
2. `RSEARCH-migration` (Tier 1): additive tables for seeker visibility (opt-in, exclusions) and referral interests, verified apply-twice; next free SQL number at build time.
3. `RSEARCH-api` (Tier 2): verified-referrer-only search with exclusions applied server-side, interest send/withdraw with limits, seeker list/accept/decline; acceptance calls the existing request creator under the seeker's idempotency key.
4. `RSEARCH-seeker-ui` (Tier 2): opt-in toggle with plain consent text, exclusions, and an Interests list with the quote before Accept.
5. `RSEARCH-referrer-ui` (Tier 2): Find candidates with filters, anonymous cards and Send interest, at 390, 320 and 1280.
6. `RSEARCH-privacy-draft` (`todo`, D-475): agents draft the exact Privacy Policy sentence and processor/visibility check in this packet; `RSEARCH-privacy-text` (`owner`, D-434) records the owner's yes and applies the approved line to `TrustPrivacy.tsx` before release.
7. `RSEARCH-release` (Tier 1): turns the switch on after signed-in seeker and referrer journeys on desktop and phone, the owner's Privacy text, required CI and a 24-hour Sentry watch.

**Metrics:** weekly active seekers and referrers and their 4-week retention, referrers who verify after seeing a candidate count (supply), seekers who opt in (demand), interests sent, interest acceptance rate, and the referral rate of accepted interests compared with seeker-initiated requests.

## Status

RSEARCH-contracts: GPT-6.1 Sol · 1560 — 2026-12-07 — [PR #2154](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2154): source contracts complete at pushed `47cf783ac` ([required CI passed](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47807268536)); main `7b3f60e91` integrated; all 213 focused tests plus full local typecheck and design-token/migration/deploy-trigger checks pass; final documentation-merge CI and composed runtime/release acceptance unverified; `REFERRER_SEARCH_ENABLED=false`.

- Dec 3 2026: the owner approved the design ("let referrer search anonymously and send interest if its 8/10"): searching is invisible to seekers, an interest names only the company, and the word is "interest", not "offer".

- Dec 3 2026: registered by Claude Code · a746 (D-460). No switch is turned on by this packet.

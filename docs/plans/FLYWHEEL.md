# FLYWHEEL: rewards that bring seekers and referrers, honestly (D-450)

> Owner, Dec 3 2026: "have a reward syste for getting more seekers and referrers make a fly wheel effect which get more and more users as more users join".

## 1. The wheel

Each turn of the wheel brings the next side in.

1. **A seeker asks at a company.** If nobody there has verified yet, the request waits free and is delivered to the first verified employee (D-363, D-439).
2. **The waiting request pulls an employee in.** The seeker gets one honest way to bring someone in: the one-time invite link (BYOR, D-090), the share post (SHARE-waiting-request, D-427) or the coverage invite (`/referrer?company=<domain>&invite=<code>`).
3. **The employee verifies and sees everyone already waiting at their company** (D-363 delivery is live), so a new referrer starts with real requests, never an empty inbox.
4. **They refer, and the seeker is referred.** A referred seeker tells friends (seeker invite, live) and the referrer's own link and impact card bring the next seekers (SHARE-impact-card-release).
5. **More seekers ask at more companies,** which pulls more employees. The more companies have a referrer, the more searches end at someone who can help (the D-429 reach number).

**Supply is the bottleneck** (2 of 39 directory companies had a verified referrer on Dec 1), so the biggest reward goes to whoever brings a referrer, not another seeker.

## 2. Who gets what

| Action | Reward | Status |
|---|---|---|
| A seeker's friend joins with their link and sends a first request | Each gets 1 extra referral request; the inviter's unlocks on their next sent request, the friend's on their first | Live (`PERSONAL_REFERRAL_REWARD_TOKENS = 1`, `GoalShareHub`) |
| A seeker brings an employee who verifies a work email at a company | Today 1 extra referral request. **Approved: 3, once per company, at most 3 companies a month** (owner's yes, D-457) | Live at 1 (`COMPANY_COVERAGE_REWARD_TOKENS = 1`); the change is `FLYWHEEL-supply-reward` |
| A referrer invites a colleague at the same company | **No credits, money or perks (D-055, employer rules).** What they get: the waiting requests are shared across more colleagues, and a private line on their impact page saying how many people their colleagues have since helped | `FLYWHEEL-colleague-invite` (new) |
| A referrer helps people | Private recognition only: impact stats, thank-yous, their own request link, the impact card they choose to share. Never ranked, never public (D-057) | Impact page live; card built and switched off (`SHARE-impact-card-release`) |
| A seeker brings people in | A private "people you brought in" line on the share hub: referrers who verified through them and how many people those referrers have helped | Part of `FLYWHEEL-supply-reward` |

## 3. Guardrails (each a test in its row)

- **Nobody is paid to refer** (D-055, D-323). No referrer-side credit, discount, rank, badge race or leaderboard; employers such as Google and Goldman police "refer strangers for bonuses" (GROWTH_STRATEGY rejected list).
- **A reward unlocks only on a real outcome:** for bringing a referrer, the invited employee's first decision on any request, after verifying a work email at a real company domain that isn't the seeker's own employer (D-414, D-457); for a friend, their first sent request. A sign-up alone never pays.
- **No revenue leak (D-457):** reward requests carry no cash value, can't be refunded, transferred or converted, and expire 90 days after unlock; the switch is reviewed if reward sends exceed 10% of paid extra-referral sends in a month.
- **One reward per canonical person per company**, keyed in the ledger (`invite_reward_pending` then `granted`), so a retry or second account never pays twice. The joiner-email hash rule for personal invites stays.
- **Caps**: at most 3 supply rewards a month per seeker; the BYOR weekly link cap (5) stays.
- **Honest copy** (D-153): say what unlocks and when, in one sentence, before the person shares. No countdowns, no false urgency, no "guaranteed referral".
- **Every invite is sent by the person**, from their own WhatsApp, LinkedIn or email. SkipWait never messages a contact the user typed in (D-087).

## 4. Build order (rows in `docs/plans/assignments.json`)

1. `BYOR-release`: built, release only.
2. `SHARE-impact-card-release`: built, release only.
3. `FLYWHEEL-colleague-invite` (new, Tier 2, switch `COLLEAGUE_INVITE_ENABLED` off): on the referrer home, one card "Bring a colleague at <Company>" with a link to `/referrer?company=<domain>`. When at least one request is waiting at the company, the card says how many (count only, never who). No reward, no ledger write.
4. `FLYWHEEL-supply-reward` (new, Tier 1 money, switch `SUPPLY_REWARD_V2_ENABLED` off; the amount was approved by the owner in D-457): raise the coverage reward to 3 once per company per canonical person, cap 3 a month, and add the "people you brought in" line. Built ahead behind its switch (D-399); the owner approved the amount (D-457); it turns on through its own release after acceptance proof.
5. The `SHARE-*` chain, already registered.
6. Measurement: the weekly reach report (`REACH-*`) gains two counts, verified referrers who arrived through an invite and seekers who arrived through one, so the wheel's speed is a number, not a feeling.

## 5. What the giants did, and what transfers (owner, Dec 3: "have all viral strategies all trillion dollar startups used to grow their network, which works as moat", "we should increase our moat")

Virality is distribution; a moat is what a copycat can't take. Features are copyable. What isn't: **who has verified at each company, and what happened to every request.** Every move below either feeds that or is rejected.

| Playbook (who) | SkipWait version | Rating | Where |
|---|---|---|---|
| Win one dense network at a time (Facebook: Harvard, then campus by campus; Slack and Zoom: one team, then the company) | Company by company: 3 verified referrers at one company before the next; colleague invite inside the company | 9 | GROWTH engine 1, `FLYWHEEL-colleague-invite`, `REACH-*` |
| Public pages that search indexes (LinkedIn profiles, Amazon product pages) | A public page per company with its jobs, readable without JavaScript and by AI assistants | 9 | Live (D-443, D-448) |
| Every artifact carries the brand (Hotmail's signature line, Calendly's booking link) | A referrer's own request link ("request a referral from me"), the impact card and the share post, each honest and sent by the person | 8 | Live link, `SHARE-impact-card-release`, `SHARE-*` |
| Two-sided invite bonus (PayPal, Dropbox) | 1 and 1 friend invite (live); 3 for bringing a referrer (approved, D-457) | 7 | `FLYWHEEL-supply-reward` |
| Data network effect (Google search, Amazon recommendations) | Private outcomes per request improve matching and show honest per-company response facts, aggregate only | 8 | OUTCOME-tracking (D-426) |
| Switching cost the user owns (LinkedIn connections, Apple's ecosystem) | A referrer's private track record travels with them across employers (D-057); a seeker's profile and requests stay theirs | 7 | D-057 rows |
| Be the platform others build on (Microsoft, Stripe) | Agent-ready APIs and the public MCP: AI assistants send people here | 8 | Live MCP (D-448), `AGENT-release` |
| Trust as the brand (Amazon's returns, Airbnb's reviews) | Verified employees only, private, nobody paid to say yes; never break it | 9 | D-323, D-055 |
| Supply subsidies (Uber's driver bonuses) | **Rejected:** paying referrers breaks employer rules and trust (D-055). Our version: make referring 10x easier than LinkedIn DMs | 2 as payment | GROWTH engine 1 pitch |
| Address-book import and auto-invites (LinkedIn's "people you may know" emails) | **Rejected:** SkipWait never messages contacts a user didn't choose to send to (D-087) | 2 | n/a |
| Cross-posting into other networks (Airbnb on Craigslist) | **Rejected as automation:** only the person shares, under each community's rules | 3 | GROWTH v3.1 |

**What a smart critic says:** none of these turns until a few companies have referrers. Facebook didn't go viral on day one; it went dense at one campus first. Our first move stays founder seeding at 5 companies, and the loops above keep the wheel turning once seeded.

## 6. Status
- FLYWHEEL-supply-reward: blocked — GPT-6.1 Sol · 2b87 — 2026-12-05 — [draft #2121](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2121), source audit `fdb10bb9da`; executable first-decision/dated-grant/spend/recovery contracts required; implementation and release unverified.


- Dec 3 2026: the owner approved the supply reward amount ("do whats recommended"): 3 extra referral requests once per company, at most 3 companies a month (D-457). `FLYWHEEL-supply-reward` moves from `owner` to `todo`. Monetization guardrails: the reward unlocks on the invited employee's first decision on any request, carries no cash value, expires 90 days after unlock, and the switch is reviewed if reward sends exceed 10% of paid extra-referral sends in a month.

- Dec 3 2026: registered by a Claude Code session (D-447); rows 3 and 4 added to the queue. No switch is turned on and no amount changes by this packet.

## 7. December 5 supply-reward build preflight

Read receipt: main `c5b761ecc830a717df4c54bb48c68d9ac092a685`, official
claim `22493988e20e54f51a2823555371ac28bc06214c`, BRIEF/AGENTS/PRD,
BUILD_CONTINUITY/COLLABORATION, current queue and decisions through D-468,
including D-450/D-457. The carrier previously contained only its claim; no
prior supply implementation or pull request was found. The shared coordination
thread #811 refuses new comments because it exceeds 2,500 comments; use this
task's PR and the official picker report instead. The colleague-invite row
retains its own work and ownership.

**User precheck:** a seeker bringing an employee expects a truthful explanation
before sharing and exactly the earned allowance after a qualifying decision,
without risking paid referrals. Referrers receive no reward. A 10/10 result
requires canonical-person/company deduplication, a concurrent monthly cap,
own-employer refusal, exact 90-day expiry and no refund or conversion through
any existing spend/recovery path. The private aggregate must remain scoped to
the signed-in person across aliases, account changes, empty/error/offline states,
keyboard/screen readers, supported languages, direct/returned entry paths and
desktop/phone sizes. These are acceptance requirements, not proof achieved.
Human: uncertainty reduction (`docs/PSYCHOLOGY.md`) means explaining the real
unlock and limits, not manufacturing progress or promising a referral.

### Source evidence and technical hold

Inspected at the main SHA above; no runtime check or code repair is claimed:

- `server/db.ts`, `completeWorkEmailOtpEnrollment` and
  `fulfillCompanyCoverageInvitation`, write the existing one-unit pending reward
  at verification. Their prior-inviter check is account-wide, not one per
  canonical person and company.
- `grantPendingActionRewardsTx` in the same file is called by the inviting
  seeker's request creation/first delivery. It grants into undated
  `tokenBalances.balance`; it is not the invited employee's first-decision hook.
- `server/bandedSpend.ts`, `readBandedAllocationTx`, allocates included, monthly
  free and per-level purchased referrals. It does not spend that undated balance.
  `refundBandedDebitTx` restores eligible sources; there is no supply-reward
  non-refundable source contract. `shared/acceptedAskCost.ts` validates only the
  existing source buckets from `shared/planFamily.ts`.
- `drizzle/schema.ts`: `promoCreditGrants` has a unique `(userId, role)`, so it
  cannot directly hold repeated company rewards; `planCreditGrants.source` is
  limited to carryover/welcome/trial. `companyCoverageRewards` has a unique
  joiner, but no canonical-person/company key, unlock, expiry or remaining units.
- `/api/personal-invites/me` in `server/privateReferralRoutes.ts` returns the
  personal invite/lock only. The private supply aggregate and its typed read
  boundary do not exist on the share hub.

**Release condition for this technical hold:** supply an executable end-to-end
packet under existing D-200/D-223 authority, without another amount approval.
Lock the durable pending/grant/expiry and canonical-company deduplication
contracts; the qualifying first-decision transaction and lock order; monthly
cap admission; banded quote/spend/source identity and non-refund/recovery
behavior; own-employer/alias checks; private aggregate API; and the reward-send
versus paid-extra-send measurement. Name all integration paths and deterministic
replay, concurrency, rollback, expiry and cross-user tests. If the selected
storage requires SQL, register its migration-first carrier before schema code;
do not reserve a number or mutate a schema in this audit. Retain a separate
release with exact CI, browser/live proof and the false switch until acceptance.

This hold is not an unapproved-amount, model, dependency-install or founder
approval hold. D-457 already approves three; the missing piece is a safe,
testable money-path design. Raising the existing constant or adding an isolated
helper/UI would silently omit spendability, expiry and recovery. No partial
feature, new allowance, production setting or activation is authorized by this
record; existing one-unit behavior is unchanged.

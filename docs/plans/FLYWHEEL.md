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
| A seeker brings an employee who verifies a work email at a company | Today 1 extra referral request. **Proposed: 3, once per company, at most 3 companies a month** (owner yes needed: free referrals are money, D-434 reserved list) | Live at 1 (`COMPANY_COVERAGE_REWARD_TOKENS = 1`); the change is `FLYWHEEL-supply-reward` |
| A referrer invites a colleague at the same company | **No credits, money or perks (D-055, employer rules).** What they get: the waiting requests are shared across more colleagues, and a private line on their impact page saying how many people their colleagues have since helped | `FLYWHEEL-colleague-invite` (new) |
| A referrer helps people | Private recognition only: impact stats, thank-yous, their own request link, the impact card they choose to share. Never ranked, never public (D-057) | Impact page live; card built and switched off (`SHARE-impact-card-release`) |
| A seeker brings people in | A private "people you brought in" line on the share hub: referrers who verified through them and how many people those referrers have helped | Part of `FLYWHEEL-supply-reward` |

## 3. Guardrails (each a test in its row)

- **Nobody is paid to refer** (D-055, D-323). No referrer-side credit, discount, rank, badge race or leaderboard; employers such as Google and Goldman police "refer strangers for bonuses" (GROWTH_STRATEGY rejected list).
- **A reward unlocks only on a real outcome:** a verified work email at a real company domain (not the seeker's own employer, D-414 own-employer guard), or a friend's first sent request. A sign-up alone never pays.
- **One reward per canonical person per company**, keyed in the ledger (`invite_reward_pending` then `granted`), so a retry or second account never pays twice. The joiner-email hash rule for personal invites stays.
- **Caps**: at most 3 supply rewards a month per seeker; the BYOR weekly link cap (5) stays.
- **Honest copy** (D-153): say what unlocks and when, in one sentence, before the person shares. No countdowns, no false urgency, no "guaranteed referral".
- **Every invite is sent by the person**, from their own WhatsApp, LinkedIn or email. SkipWait never messages a contact the user typed in (D-087).

## 4. Build order (rows in `docs/plans/assignments.json`)

1. `BYOR-release`: built, release only.
2. `SHARE-impact-card-release`: built, release only.
3. `FLYWHEEL-colleague-invite` (new, Tier 2, switch `COLLEAGUE_INVITE_ENABLED` off): on the referrer home, one card "Bring a colleague at <Company>" with a link to `/referrer?company=<domain>`. When at least one request is waiting at the company, the card says how many (count only, never who). No reward, no ledger write.
4. `FLYWHEEL-supply-reward` (new, Tier 1 money, switch `SUPPLY_REWARD_V2_ENABLED` off, parked at `owner` for the amount): raise the coverage reward to 3 once per company per canonical person, cap 3 a month, and add the "people you brought in" line. Built ahead behind its switch (D-399); it turns on only after the owner's one-line yes on the amount.
5. The `SHARE-*` chain, already registered.
6. Measurement: the weekly reach report (`REACH-*`) gains two counts, verified referrers who arrived through an invite and seekers who arrived through one, so the wheel's speed is a number, not a feeling.

## 5. Status

- Dec 3 2026: registered by a Claude Code session (D-447); rows 3 and 4 added to the queue. No switch is turned on and no amount changes by this packet.

# PERSONA-front-door — the first screen, per persona

Status: design packet, reference prototype only. Nothing in this packet is wired into the
app, and no switch is flipped. Prototype: [`design/persona-front-door/index.html`](../../design/persona-front-door/index.html).

## 0. Where this comes from

Owner, 21 Dec 2026, on his channel (relayed through the main agent):
- 12:53 "Everything should be win-win"
- 12:54 "Win-win personalised to the user and his persona and his needs"
- 12:55 "Personalize everything as per the persona and his needs"
- 12:55 "Ask him questions if needed at any point to personalise his profile"

Read with D-434 (start from a named seeker or referrer moment), D-442 (30-second gauge),
D-454 (human nature first), D-153 (intent first, promise only what works) and D-120/D-150
(goal UI, one next step, one black commit). This packet does not reopen any of them.

## 1. The four personas, from evidence

| Persona | What they came for | What makes them stay | What makes them leave |
|---|---|---|---|
| **Early-career seeker** (0–2 yrs) | A first job without a network | Proof that a verified person inside the company reads the request; a role they can actually get; nothing to pay before value | A card or price wall before value; jargon; a long form; senior roles in the list |
| **Mid-to-senior seeker** (5–12 yrs) | One specific company or role | Senior/Executive referrers there; their current employer never sees it; one link, one request | Mass-applicant framing; junior roles; any hint their employer can see; unclear cost |
| **Referrer** (verified employee) | To help without risk to their name or job | Control (choose every request, set capacity); privacy (name private until they accept); the employer-policy question answered first; no money | An auto-opened sign-in modal; a wall of requests; any sign their employer sees their activity; being asked to pay |
| **Institution** (placement cell, bootcamp, staffing) | Referrals for a cohort, one invoice | One order, one rate, candidates still in control | Per-seat drip pricing; a checkout that cannot grant their rate; a promise of placements |

### Evidence behind each

**Early-career.** The 19 Dec persona scorecard (`phonemsg-01MA6S9YN5JQDHMXBPBN26NC72`)
scores P1 Priya (India tier-2, early-career, price-sensitive, 7.0/6.5), P4 Chidi
(entry-level, low bandwidth, 6.8/6.4) and P9 Sophie (newcomer, 7.0/6.5). Their shared
frictions are price/pricing discovery and slow first results, not missing features. Product
facts: 3 free referrals a month at any level (D-219 (3)); the Early to Mid plan is ₹229 /
$4.49 with 3 Early + 1 Mid referrals (`docs/PRICING.md`).

**Mid-to-senior.** Same scorecard: P2 Ethan (mid-level PM, compares plans in tabs,
7.7/7.4), P6 Haruto (senior, risk-averse, 7.5/7.4), P7 Omar (mid-senior, job-link-first,
7.4/7.0). D-508/D-617 already made the homepage field link-first ("prioritize url pasting
for referral"), which is this persona's natural entry. Product facts: Mid to Senior ₹899 /
$17.99 with 3 Mid + 2 Senior; Senior to Executive ₹1,299 / $25.99 by application; extra
Senior ₹399 / $8 (D-219 (1)–(2)).

**Referrer.** Scorecard P3 Lena (privacy-first, work-email only, 7.0/6.8) and P10 Liam
(time-poor, opens a referral link, 6.8/6.5); both lose points to the auto-opened sign-in
modal and the dense accordions on `/referrer`. Rules: work-email-only sign-in (D-030),
the employer-policy question and the five employer-rules points before any work email
(REFER-door, D-508 (2)), referrers are never paid (D-055), and referrer priority plans
charge nothing until routing exists (D-219 (7)).

**Institution.** The Group Plan owner direction of 31 Oct (candidate email lists, initial
seats, later one-seat additions, institution-only 10%, payment-verified allocations;
`docs/plans/GROUP-plan-split.md`, D-413). Current state: `VITE_GROUP_PLAN = false`, so
`/groups` is dark, and there is no admin institution-approval store, so no buyer can be
approved today (GROUP-qa gap 3, 21 Dec).

### No fifth persona

The employer buyer (Team ₹4,999 / Growth ₹9,999, `docs/PRICING.md`) is a real audience but
not this front door: their goal is posting openings and finding candidates, they already
have a standalone sales page (`/for-companies`), and company plans charge nothing until
they are built and tested (D-219 (7)). Adding them here would put a fourth seller into a
screen built for two seekers, one referrer and one buyer of seats.

## 2. What changes on the three surfaces

Only the hero, the next step and the price line change. Nothing else does.

| | Early-career seeker | Mid-to-senior seeker | Referrer | Institution |
|---|---|---|---|---|
| **First screen: goal line** | "Get your first referral." | "Get referred where you actually want to work." | "Refer someone worth your name." | "Get referrals for your whole cohort." |
| **First screen: commit** | "Find early-career roles" (one field: title or company) | "Check who's open" (one field: job link or company) | "Set up your referral link" (work email) | "Get a cohort quote" (size chips) |
| **First screen: proof strip** | verified employees only; private until accept; no fees, no guarantees | current employer never told; name only after accept; no guarantees | employer policy first; no name or resume before accept; unlimited and free | candidates keep their own account; one invoice; no guaranteed hires |
| **Jobs list** | Level filter defaults to Early; entry-level roles first; "roles you can get" ordering | Level filter defaults to Mid+/Senior; company-first when a link was pasted; no junior roles | Not a jobs list: the request queue, with the capacity the referrer set | Cohort view: candidate list with each candidate's request status |
| **Price framing** | "3 free a month at any level; a plan starts at ₹229 only if you want more" | "₹899: 3 Mid + 2 Senior; extra Senior ₹399" | No price shown. "Free. Always." | "Quoted per order; volume steps on the order total; 10% if approved, never both" |

Two notes that are decisions, not styling:

1. **The referrer sees no price.** Referrer plans exist on paper (₹99 / ₹199 / ₹349) but
   charge nothing until routing is designed and tested (D-219 (7)). Showing a referrer
   price today would be a promise the product cannot take money for, so the surface shows
   "Free. Always." and nothing else.
2. **The jobs list is the referrer's request queue.** Saying "jobs list changes for
   referrers" would be inventing a surface. The equivalent is the queue, and what changes
   there is the capacity the referrer set and the honesty line above the list.

## 3. Qualifying questions

One per persona, asked where the value is, never at the door.

| Persona | Question | Where | What changes when they answer |
|---|---|---|---|
| Early-career seeker | "Which level are you going for?" (Early / Mid to Senior / Senior to Executive) | On the jobs list, at the first filter, after results are visible | The list re-filters to that band, the referrer level shown on each company changes, and the price card switches to that band's price and contents |
| Mid-to-senior seeker | The same question, same words | Same place | Same, with the default pre-set to Mid to Senior instead of Early |
| Referrer | "How many requests can you take this month?" (1 / 3 / 5) | In the request queue, above the list | Intake stops at that number and the queue's honest line says so ("you are taking 3 this month") |
| Institution | "How many candidates?" (5 / 10 / 25 / 50+) | Inside the next-step card, where the quote is | The volume step shown changes, and the path changes: self-serve seats at the low end, talk to us at the high end |

Rules applied: one question at a time; asked only when the answer changes the next screen;
never asked at the door; nothing already known is asked again (a pasted link or a typed
title sets the default first, and the question is then skipped if the answer is unambiguous).
The two seeker personas deliberately share one question. Inventing a second, different
question for each would be variety for its own sake.

**No question for the referrer at the door.** The work email is the only field and it is
the sign-in. Their question waits until they have a queue to shape.

## 4. What does not change for anyone

- The header and nav. Navigation consistency is the scorecard's lowest score (5.7) and its
  #1 High item; four headers would make it worse. One shell, four heroes.
- The trust rules: no referral fees, no job guarantees, name and resume private until a
  referrer accepts (D-019 (e), D-012 (3)).
- The words: "referral", never "credit" or "ask" (D-173, D-180).
- One black commit per screen (D-120, `design/goal-ui/DOCTRINE.md`).
- No numbers we do not have. The prototype shows no counts, no logos and no proof metrics
  (D-086/D-087).

## 5. Build shape (for the executor)

- **Switch:** `VITE_PERSONA_FRONT_DOOR`, default `false` in `.env.example`, set only in the
  Pages build env after review. `false` is the rollback and restores today's landing exactly.
- **Picker:** variant comes from the route (`/refer` → referrer, `/for-companies` →
  institution), then an explicit campaign param (`?for=early|senior|referrer|institution`),
  then the stored answer, then today's global landing. A visitor who matches nothing sees
  today's page; nothing changes for them.
- **Files:** `client/src/pages/goal/home/personaFrontDoor.ts` (the variant table and picker,
  pure, unit-tested), `PersonaHero.tsx` (renders one variant through the existing
  `LandingHeader` and `LandingBar`), and a mount in `GoalLandingV9` / `GoalMobileLanding`
  behind the switch. Copy lives in one table so the test can pin it.
- **Acceptance:** unit tests for the picker and the copy table; the level question changes
  the list filter and the price card in the same interaction; a11y: one `h1`, the skip link
  target present, 44px minimum targets; captures at 1280 and 390 per variant; the Gauge line
  (D-442) with evidence.
- **Copy that follows a switch:** the free line must not mention a card while
  `FREE_CREDITS_REQUIRE_CARD_VALIDATION` is off (D-079, off in production today), and must
  add it the day that switch is turned on.

## 6. What I would not ship

**The institution screen.** It is analysed above and deliberately not built in the
prototype: the first version drew it, and it was pulled back on 21 Dec 2026 rather than put
in front of the owner or the landing lane.

Two reasons, both current:
1. Its price line promises an approved institution 10%. There is no admin
   institution-approval store, so no buyer can be approved today (GROUP-qa gap 3). That is
   a promise the product cannot keep, which breaks D-153.
2. Its commit, "Get a cohort quote", has nowhere live to go: `/groups` is behind
   `VITE_GROUP_PLAN = false`.

Ship it after dropping the 10% sentence and pointing the commit at the live `/for-companies`
page; put the 10% back when the approval store exists.

**Next closest:** the early-career screen. It is honest, but it is the one that has to say
"a plan starts at ₹229" to the least-funded persona on the same screen as "free". If the
free allowance is ever reduced or gated, this screen becomes the price wall it is trying to
avoid, and it should be re-reviewed before that happens, not after.

## 7. Proposed decision entry (D-1000, for the executor to land)

> **D-1000 (owner, 21 Dec 2026): personalise the first screen by persona, and ask for the
> one answer that changes it.** The owner: "Everything should be win-win", "Win-win
> personalised to the user and his persona and his needs", "Personalize everything as per
> the persona and his needs", "Ask him questions if needed at any point to personalise his
> profile". Four personas: early-career seeker, mid-to-senior seeker, referrer, institution.
> One header for all four. One qualifying question per persona, asked where it changes the
> next screen and never at the door. The referrer surface shows no price while referrer
> plans charge nothing (D-219 (7)). The institution surface shows no 10% until an admin
> approval store exists. Ships behind `VITE_PERSONA_FRONT_DOOR = false`.

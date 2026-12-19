# The 30-second gauge (D-442)

> **Owner, Dec 2 2026:** "Our great product, like other great ones, should: know the user's intent before they type it; give dopamine ~instantly; build trust from the first interaction; give them a reason to come back tomorrow. If it takes 5 min to feel magical we probably already lost them. In 30 seconds they should get the dopamine wow."

Every agent reads this before it designs, builds or reviews anything a user sees, and scores the work against it.
It adds to the D-437 10/10 precheck. It never overrides the truth, money, privacy or sign-in rules: a "wow" that bends one of them fails the gauge.

## The four checks

### 1. Know the intent before they type
The page already knows why the person came, from things they gave us or that are plainly public, and opens on that.
- **Pass:** each entry path opens on what it implies, with no typing.
  - A company page from search shows that company's jobs and a request button.
  - A pasted job link shows the role and company resolved.
  - A referrer's invite link opens the request it is for.
  - A returning seeker sees their waiting request first.
  - A chosen location is remembered.
- **Pass:** every guess can be seen and changed in one tap (for example "Showing jobs in Bengaluru · Show all locations").
- **Fail:** an empty search box when the URL, the referring page or the last visit already told us what they want. Asking for something we already know.
- **Never:** guess from private or unverified signals, infer someone's employer, pre-tick a consent, or hide a guess.

### 2. A real win within 30 seconds
Within 30 seconds of a cold first visit on a mid-range phone, the person sees real progress toward a referral.
- **Pass:** these all hold.
  - Useful content (real jobs, a real company, their own request) is visible within 2.5 s.
  - No sign-in comes before the first win: browsing needs no account.
  - Every tap answers within 100 ms (pressed state, optimistic update or progress).
  - A first-time seeker can go from landing to a sent request in about 2 minutes.
- **Pass:** the win is named in plain words: "Sent. It goes to OpenAI employees as they join; nothing is spent until one can see it."
- **Fail:** walls of text, legal blocks or forms before the first useful thing; a spinner with no content; a dead end such as "No referrers yet" with no next step.
- **Never:** manufactured dopamine. No confetti for nothing, no invented counts, no false urgency or scarcity, no streaks that punish (D-430, AGENTS.md "no dark patterns").

### 3. Trust from the first interaction
In their first minute, the person can answer from the screen they are on: who sees my resume, what does this cost, and is this real?
- **Pass:** these all hold.
  - The cost is shown before every request.
  - The privacy line sits where they share something.
  - Verified marks appear only on verified people.
  - Empty states are honest.
  - Errors say what happened and what to do next.
  - Every sentence is true today (D-153, D-430).
- **Fail:** a claim the product cannot back; a surprise charge or step; a cookie or consent layer that hides the first win on a phone; small print that contradicts the headline.

### 4. A reason to come back tomorrow
The first session leaves something real that will change, and the person knows how they will hear about it.
- **Pass:** they leave with something pending, such as a waiting request, a company they watch or a location they saved. The page says when and how they will hear (one email at most a day, D-060, preferences respected). The next visit opens on what changed.
- **Fail:** a session that ends with nothing pending. A "come back" that exists only as a nag.
- **Never:** reminder spam, guilt copy, or pressure on referrers.

## How to score
Score each check **0** (fails), **1** (partly) or **2** (passes) for the audience the change serves: seeker, referrer or admin.
- Every pull request that changes a user surface writes its score as `Gauge: intent n · win n · trust n · return n = n/8` in the pull request body, with one line of evidence each (a capture, a timing or a test).
- **8/8** is the bar, and only 8/8 ships (D-528, owner, Dec 16 2026). The one exception is a P0 fix for live breakage or a money, privacy, safety or sign-in defect: it ships at once and its row stays open until the surface is back at 8/8. A score without an evidence link counts as 0. The full 10/10 definition is in [`plans/QUALITY-ten.md`](./plans/QUALITY-ten.md).
- Prove timings on a cold load at 390 px and at 1280 px (D-437 captures). "It feels fast" is not evidence.
- Instrument the first win: each new surface fires its consent-respecting `journey_*` event, so time to first win can be measured, not guessed.

## Where we stand (Dec 2 2026 captures; fix through the queue)
These are known gaps from this session's captures. They are not ranked.
- **Win:** the request drawer shows a long refund-terms paragraph before the send button (trust and win both suffer). It needs one plain cost line, with the details one tap away.
- **Win:** on a phone, the cookie banner covers the first search results on a first visit.
- **Intent:** /explore opens on an empty search with no location. Location is remembered only after the seeker types it (D-441).
- **Return and trust (fixed by MAGIC-sent-followup):** every sent state now ends with "You'll see every update in My referrals and in your notifications." A waiting request adds "We'll notify you the moment one can see it", which is the in-app notice the server writes. The text no longer says "credit" or "your ask" (D-180). Email on every update is not claimed, because it is not verified.
- **Won:** D-439 removed the "No referrers yet" dead end. D-440 cut sign-in to two choices up front. D-441 shows nearby jobs first.

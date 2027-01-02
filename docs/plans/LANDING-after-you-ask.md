# LANDING-after-you-ask: the page answers what happens after a request is sent

Three reviews of the public landing page arrived within minutes of each other on 2 Jan 2027, and all three landed on
the same gap: a seeker cannot see how a referrer is verified, how long a request takes, or what happens after it is
sent. Two of the three were half-answered on the page already; the third was not answered anywhere a seeker reads.

## What the page said before

- Verification: "Only employees who verified a company email at that employer can see your request" (fair rules) and
  "Every referrer proves their company email before they can see a single request" (FAQ). How, and what that check
  does not prove, was not stated.
- Timing: "Requests may wait" and "Companies with a verified employee · Referrer availability varies". Nothing about
  reply time anywhere. There is no public count of companies with a verified referrer: `/api/landing/wordmarks`
  answers for the six hero logos only, and `/api/public-proof` (accept rate, response time, completed referrals) sits
  behind k-anonymity floors and answers a different question.
- After you ask: nothing on the landing. `/how-employees-refer-candidates` explains the employee side, and the
  product's own status copy is precise (`client/src/components/thread/threadModel.ts`), but the landing carried none
  of it.
- There is no matching step in the product. Two reviewers assumed one exists, so the copy names its absence.

## What this adds

`client/src/pages/goal/home/LandingAfterAsk.tsx`, under the black story band, in the same register:

1. "What happens after you ask." with the four steps a request moves through: it reaches verified employees at that
   company only; they read the role and the note with the seeker's name and résumé hidden; an employee accepts or
   passes, and a pass leaves it open for the others; an accept opens a private conversation and a referral through the
   company's own process.
2. The waiting branch, set apart so a company with no referrer does not read as broken: the request waits without
   spending anything, goes to one when they join, and can be withdrawn any time (D-034/D-047, D-363).
3. Four facts: how a referrer is verified (a six-digit code to a work address at that company's domain, personal
   inboxes refused, and what that does not prove - a job title, a team or seniority), how long it takes (no matching
   queue; a request reaches a verified employee when one exists), where it works (coverage is uneven; a few companies
   have a verified employee today and most do not), and what it costs (`ASK_COST_SENTENCE` from
   `shared/moneyCopy.ts`, never a new money sentence).
4. Three links: plans and pricing, privacy (linked, not restated), and suggest a company.

Copy lives in `shared/landingContent.ts` with es and pt-BR twins, so the prerendered snapshot and the mounted page
render the same words in all three locales. The desktop snapshot composes its sections by hand, so
`scripts/prerender-public-pages.tsx` renders the section itself; the phone snapshot already goes through
`GoalMobileLanding`.

## What is deliberately not here

- **A live count of companies with a verified referrer.** Buildable, but today's number would read as roughly two, and
  two next to a search box is worse than the honest sentence for someone who has not tried the product. The sentence
  carries it until the count is worth showing. Recorded here so nobody adds the count later thinking it was an
  oversight.
- **An example of a referral.** There is no accepted referral to show, and a mocked-up one on a trust block is what
  makes the rest of the block unbelievable. The marked place in the component is where a real one goes. It needs four
  things that do not exist yet, in this order: **the seeker's consent to publish it** (a person who agreed to be
  referred did not agree to appear on a landing page, and this is the one that will be forgotten), the company and
  role, the two dates (sent, accepted), and one sentence from the referrer in their own words. The consented-outcome rows
  (`shared/referralOutcomes.ts`, `/api/public-proof`) already carry the first two; the copy for the rest is the
  owner's decision.
- **Any average, median or reply time**, and the words "usually" or "typically".
- **Anything about a job title, seniority or employment check being verified**, because the code proves the inbox.
- **A restatement of the privacy policy.** The section links `/privacy`.

## Open question: the verified-card condition in front of the free allowance

The cost line is `ASK_COST_SENTENCE`, which carries "with a verified card": a card goes in before the first free
request. Four reviewers on 2 Jan 2027 said they would not commit before seeing value, and a card is the largest
commitment the page asks for, so the sentence is doing real work at the top of the funnel.

It is stated here exactly as it is, and not softened: the wording is frozen pricing copy shared by every surface
(`FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD`, `shared/planFamily.ts`; D-400000 / D-219 (3)), and changing it on the landing
alone would desynchronise the product from its own money copy.

Recorded for the owner as an open question rather than a copy change: the conversion risk is a card wall in front of
the first free request. The options - a first request with no card, the card at the second, or keeping the card and
saying plainly why it is there - are pricing decisions, not landing decisions.

## Proof

- `client/src/pages/goal/home/globalLanding.test.tsx`: the section renders the heading, four steps, the waiting line
  and all four facts; `/privacy` and `/pricing` are linked; the two claims the reviews got wrong are named; no
  "usually", "typically" or "within N days" appears. The served island HTML carries the same section.
- `client/src/pages/home.snapshotParity.test.tsx`: every new line is in both the snapshot and the page.
- `shared/landingContentEs.test.ts`, `shared/landingContentPtBr.test.ts`: the twins exist and stay translated.

## Phone hero follow-up in this change

The 390 capture showed the top company card sitting on the header rule, which reads as a mistake. The globe stage
takes a 14px top gap below the phone breakpoint so the card sits on the globe's edge instead; the doors still end
inside an 844 fold.

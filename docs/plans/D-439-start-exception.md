# D-439 exception at `/start`: the waiting line says nobody can review it yet

| Field | Value |
|---|---|
| Reads with | D-439 (owner, 2 Dec 2026), #99 (owner, 23 Sep 2026), D-153, D-174 |
| Row | `ACTIVATION-coverage-before-resume` (packet `docs/plans/ACTIVATION-coverage-before-resume.md`) |
| Landed | PR #5896, 27 Dec 2026 |

## What D-439 says, and where it still holds

D-439 replaced a bare "No referrers yet" label with "Request now · goes to <Company> employees as they
join", because the bare label read as a dead end and seekers dropped. It is still the line on the company
page, the ask drawer and `/ask`, and `client/src/pages/explore/coverageNeutral.test.tsx` pins those surfaces
against "No verified employee" and "Not open yet". None of that changes.

## The one exception: `/start`, before the resume

At `/start` the same line sits directly above a step that asks for a resume and a sign-in. Read by a skimmer
it says "Airbnb employees will see it"; the only words that say otherwise are "as they join". The person then
spends a resume and an account before learning nobody can review the request. That is the defect #99 was
opened for, in the owner's own words for this state: "No verified employee yet. You can still send; it waits
privately."

So at `/start` only, the waiting state renders:

- **"Nobody at <Company> can review your request yet."**
- "You can still send it. It waits privately, and nothing is spent until a verified <Company> employee joins
  SkipWait."
- and beneath it, up to three companies where a verified employee can review the request today, with their
  matching open jobs (SEEKER-meanwhile, D-456), so the warning is a path and not a dead end.

## If you are here because you are about to change that line

Restoring D-439's wording at `/start` re-opens #99. Changing the sentence "nothing is spent until a verified
<Company> employee joins SkipWait" turns a warning into a pitch and breaks the free-until-seen rule
(D-034/D-047, D-363). Neither is a copy tweak; both are decisions for the owner.

No new D-number: the owner evidence for this exception is the #99 issue text, not a fresh ruling. If the owner
rules on it, record it as its own decision and point this file at it.

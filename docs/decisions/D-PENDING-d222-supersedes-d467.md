---
id: D-PENDING-d222-supersedes-d467
date: 2026-12-30
status: active
affects: d222-referral-count-on-referrer-surfaces
---
**D-222 governs over D-467: the referral count is shown on referrer surfaces, and the purchase affordance is not (owner, 30 Dec 2026; recorded with the #7128 merge; changeable by the owner only)**

## (1) The conflict

Two recorded decisions answered the same question differently.

- **D-222 (owner, 27 Oct 2026)** in his own words: "we should show the no. of referrals right", "Anytime", "To user". It named the form that would not confuse a referrer: plain non-linked text, no plan name, no purchase affordance.
- **D-467 (agent decision, 4 Dec 2026)** hid the allowance on referrer surfaces instead of relabelling it, and recorded its own cost in doing so.

Neither is a mistake on its facts. They disagree on which fact governs when a person is acting as a referrer: whether the count is a fact about the **person** or about the **surface**.

## (2) Ruling

**D-222 governs.** The count follows the person onto referrer surfaces. An agent decision does not outlive the owner's instruction that it overrode.

What D-467 was protecting is still protected, and the same change keeps asserting it: on every referrer route there is no plan link, no "Open plan details", no Retry control and no plans/pricing/premium/upgrade/buy wording in the banner, and the count is plain text rather than a link. `client/src/components/appShell.test.tsx` ("D-222: the person's allowance follows the person") pins all of it, per route.

## (3) Why this is recorded here and not only in the test

A conflict settled only inside a test file is a conflict the next agent re-litigates: they will read D-467, find a test that contradicts it, and either restore D-467 or weaken the test. The register is where the decision lives; the test is where it is enforced.

## (4) Not changed

No price, plan, money, login, identity, privacy, legal or ranking-order change. No new affordance: the count is text, and the purchase path stays exactly as unreachable from a referrer surface as D-467 made it.

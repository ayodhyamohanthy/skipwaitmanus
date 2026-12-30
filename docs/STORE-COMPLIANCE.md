# Store compliance: the checklist a lane checks while building

Owner, 23 Dec 2026: "Make sure whatever we are building , meets apps store play store apple and google guidelines" and "Maintain play store App Store sandards guidelines".

Read this before building a surface that ships inside an app, and again before any store
submission. Each line has a pass condition. A line that cannot be checked before submission
says so instead of pretending. This file records the rules; it does not change a price, a
payment, a legal text or an account (D-434 (3)).

## 1. Selling digital goods

- **Rule.** Play requires Play Billing for digital goods sold inside an Android app; Apple
  requires In-App Purchase for digital goods sold inside an iOS app. Both take a cut.
- **Pass condition:** no in-app purchase flow for credits, plans or unlocks anywhere in the
  app; every buy button opens the web checkout in the browser (today
  `https://skipwait.me/plans` and the billing page); the store listing says checkout happens
  on the web; and no store screenshot shows a price list that implies an in-app purchase.
- **Check it:** search the app surfaces for a price or a buy action, and confirm each one
  either opens the web checkout or is not a purchase. A price shown next to an in-app
  action is a fail even if the button only navigates.

## 2. Account deletion

- **Rule.** Play: a way to request deletion from inside the app, plus a web link, declared
  in Data safety. Apple 5.1.1(v): the person must be able to initiate deletion in the app.
- **Pass condition:** a signed-in person can start deletion in the app and the flow states
  what is deleted, what is kept and for how long; a signed-out reviewer can open a public
  web page that explains the same path; the store declaration names it.
- **Status today:** fails the self-serve part. `/settings` > Delete account creates a review
  request, and its own copy says it does not delete. Tracked as
  `docs/plans/PRIVACY-self-serve-account-deletion.md`.

## 3. Copy that tells the truth

- **Rule.** Both stores refuse apps whose listing or UI promises something the app does not
  do; misleading claims are a policy violation, not a style issue.
- **Pass condition:** every claim in the listing and in the app maps to a live surface on
  the commit being submitted; no "coming soon" presented as available; no outcome promise
  (an interview, a job, a hire); every price equals the live price; a "beta" label is
  honest about what is still changing.
- **Check it:** walk the listing line by line against the build, not against the roadmap.

## 4. Data declaration completeness

- **Rule.** Play Data safety and Apple App Privacy must name every data type and every SDK,
  and must match the privacy policy.
- **Pass condition:** an SDK inventory exists (every dependency that collects, transmits or
  stores anything: analytics, crash reporting, push, payments, maps) and each is declared;
  deletion and encryption are answered; the policy matches both declarations word for word
  where it makes a claim.
- **A wrapper is not exempt:** a Trusted Web Activity declares the website's collection,
  not "nothing collected".
- **Inventory:** [`docs/STORE-DATA-SAFETY.md`](./STORE-DATA-SAFETY.md) lists every third-party host
  the enforced CSP allows and every client script loader, each with its configuring variable, live
  state, consent gate, data received and `/privacy` naming, plus the server-side processors and the
  deletion and encryption answers. `scripts/storeDataSafety.test.ts` fails when a CSP host, loader
  host, configuring variable or either answer is missing.
- **Status (30 Dec 2026):** meets the inventory and the two answers — the inventory exists, deletion
  (request/review today, self-serve is `PRIVACY-self-serve-account-deletion`, owner-held) and
  encryption (in transit and at rest, with the facts it rests on) are answered, and the live read is
  dated with the bundle path and commit sha. **Does not yet meet the policy match:** the live
  `/privacy` names Microsoft Clarity (not configured live) and does not name Mixpanel or Google One
  Tap (both configured live), `cdn.usefathom.com` is allowed with no loader, Web Push and the Resend
  fallback are unnamed; the Privacy wording that fixes the mismatches is legal text and stays with
  the owner (D-434 (3)); the store declaration forms are unfilled (D-1237). Findings 1–9 are in
  `docs/STORE-DATA-SAFETY.md`.

## 5. Permissions

- **Rule.** Request only permissions the app needs, each with a user-visible feature behind
  it.
- **Pass condition:** the manifest requests the minimum (a TWA needs `INTERNET`; add
  `POST_NOTIFICATIONS` only when push ships) and every extra permission has a written
  reason in the PR plus a surface a reviewer can reach.

## 6. Reviewer access

- **Rule.** Play's App access declaration requires working credentials when content is
  behind sign-in, or the review is refused.
- **Pass condition:** a demo account exists that reaches every gated surface a reviewer
  needs, its credentials are in the store console, it exposes no real user's data, and it is
  re-verified before each submission (a changed sign-in flow breaks it silently).

## 7. Apple minimum functionality (4.2)

- **Rule.** Apple rejects an app that is a repackaged website.
- **Pass condition:** an iOS build ships native capability the web cannot provide, or there
  is no iOS build. A WebView or TWA-style wrapper is refused; do not plan one.

## 8. Store gates that set the date

- **Rule.** Play requires new apps to target Android 16 (API 36). A new personal developer
  account cannot publish to production without a closed test of 12+ testers opted in for 14
  consecutive days.
- **Pass condition:** the built artifact's `targetSdkVersion` is verified at 36 or above, and
  the closed test is scheduled before any date is promised to anyone.

## 9. Owner decisions before submission

- **Rule.** Fees, account type and public identity are his, not an agent's.
- **Pass condition:** the 25 USD Play fee, the personal-versus-organisation choice (personal
  shows his legal name publicly; organisation needs the D-U-N-S number) and the 99 USD/year
  Apple membership are decided by him in writing before an agent touches the form. No agent
  pays a store fee.

## Cannot be checked before submission

- The store's own review outcome, and a reviewer's judgement on 4.2 or on whether a claim is
  misleading.
- Whether a third-party SDK's actual data collection matches its own documentation. The
  declaration can only be as honest as the inventory; say so rather than implying certainty.
- A policy change after the submission date. Re-read the store's rules at each submission,
  not once.

## Where the rules come from

Checked 23 Dec 2026 against Play's TWA and payments requirements, Play's data-deletion and
target-API requirements, and Apple's App Review Guidelines 4.2 and 5.1.1(v). If a rule here
and the store's own text disagree, the store's text wins and this file gets corrected in the
same change that found it.

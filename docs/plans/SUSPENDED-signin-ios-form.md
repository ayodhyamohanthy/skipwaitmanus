# SUSPENDED-signin-ios-form

**On the iPhone the suspended-account journey finds the home page instead of the reviewer sign-in form, so the notice a suspended reviewer is owed is unproved on that device.**

## What was seen

Live QA run `51806660160` (25 Dec 2026, 15:24Z, page meta `git-commit=2737201df`) ran the quick tier on an iPhone 16 Pro Max and a Galaxy S23 Ultra.

On the iPhone the suspended step failed at `getByLabel('Review account email')` - `Element not found or stale`, 45,000 ms - and the device was showing `https://skipwait.me/`, the home page, with the ordinary signed-out header. The ask-and-accept journey in the same file passed on that device, so the session itself worked.

On the Galaxy the form was reached and submitted, and the app refused the credential. That refusal is an authentication question (the reviewer reset that shipped in `2737201df`), not this row.

## What is not known

Which side sent the device to the home page:

- the journey's own navigation - `signOut(page)` followed by `page.goto('/reviewer-sign-in')` - did not complete on that session; or
- the product redirected a reviewer away from the sign-in form.

The mechanism is unmeasured. The first task is to decide it from the run's own artifacts (`e2e/devices/.results/.../error-context.md` and the BrowserStack session recording) rather than from the assertion, because a journey that navigates badly and a product that redirects are different defects with different fixes.

## Then

- If it is the journey: make the navigation deterministic - wait for the form rather than the document, and treat a redirect as a retryable step, not a failure.
- If it is the product: the sign-in form must not redirect a reviewer, and the notice must render on the page the reviewer reaches.

Either way the proof is a Live QA run on the iPhone whose suspended-account step reaches the form and reads the rule, the call and the appeal date, with the run id.

No product, route, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change beyond that.

## Related

D-1165 requires both real-device runners to verify the no-show state and, when the ladder is on, the suspended-account test on both platforms. This row is the iPhone half of that requirement failing before the assertion it was written for.

# TECH-mobile-fill-race

**Status:** todo · **Lane:** tech-mobile-fill-race · **Branch:** agent/instinct/mobile-fill-race

## Problem

`e2e/mobile-app-shell-release.e2e.ts` fails on main, deterministically, in the phone 320x568 journey
"referrer: home, Queue by tab, accept to the conversation, back". The commit button "Find your company"
stays `aria-disabled="true"` for the full 60s wait. Because this job is red on main's own head, the release
gate refuses every Deploy API run, so nothing ships to the API container while it stays red.

The test's own diagnostic names the cause. On failure it prints the button's `aria-describedby` reason and the
field's value: the search field is empty at that moment. `sendRequestFromFind` fills it once and then waits on the
button; the panel re-renders while the company directory is still loading and clears the field, so the button has
nothing to enable against and never will, however long the wait.

## Live behaviour

Checked on production at 320x568 with mobile emulation: typing a company name into a settled `/explore` produces
"Still checking that name." while the search runs, then "Pick a company from the suggestions.", and the button
enables as soon as a suggestion is picked (no `aria-disabled` at all, solid primary action, "Jobs at Stripe in
India" below it). `/api/companies` answers in 0.62s and `/api/companies/search` in 0.95-1.46s. So the control
works for a visitor; what is broken is the test's setup.

## Fix

Test only. In `sendRequestFromFind`, after filling the search field, read the field back, fill again once if the
panel cleared it, and assert the field holds the name before the existing 60s wait on the button. The assertion
itself is untouched, and the component is untouched.

## Proof

The e2e job that fails on main (`mobile-app-shell-release.e2e.ts:326`, job 154173198951) is the one this changes.
The PR carries the change and the CI e2e job is the proof: it must go green on this branch and then on main.

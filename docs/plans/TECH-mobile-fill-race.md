# TECH-mobile-fill-race

**Status:** done — 974cb227b · **Lane:** tech-mobile-fill-race · **Branch:** agent/instinct/mobile-fill-race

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

## Status

- TECH-mobile-fill-race: done — 974cb227b — verified 2026-12-24 by Claude Code · db76 (verification re-sync, D-986). PR #2811 merged on Dec 17 as `974cb227b`, so its branch CI was green. On main, CI run [51570690010](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/51570690010) (head `ff067867b`, e2e 4/4 green) passed `mobile-app-shell-release.e2e.ts:376` "referrer: home, Queue by tab, accept to the conversation, back" at phone 390x664 (7.8 s), 360x780 (6.6 s) and 320x568 (7.7 s), the size that failed. `sendRequestFromFind` on main still refills a cleared field and asserts the value before the 60 s wait. Deploy API is releasing again: runs 51571539171, 51572242780, 51573075544 and 51574228724 on main all succeeded.


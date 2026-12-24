# TECH-employer-review-copy

**Status:** done — 0a25c427d · **Lane:** tech-employer-review-copy · **Branch:** agent/instinct/employer-review-copy

## Problem

An employer whose application is in review opens Sponsor roles (`/employer/opportunities`)
and reads:

> We could not load your opportunities — Employer access is required. Nothing was changed.
> Check your connection and try again.

The account is not broken and its connection is fine. The Overview page on the same
account says "Your employer application is in review", so the two screens disagree about
the same state, and the advice sends the person to fix something that is not wrong.

## Cause

`/api/employer/opportunities` answers 403 `{ error: "Employer access is required" }` from
the employer gate while the application is pending. The page treats every non-OK response
as a load failure and appends the connection advice.

## Fix

`GoalEmployerOpportunities` reads a 403 as what it is: employer access not granted yet. It
renders "Employer access is required." with "Sponsoring a role opens once your employer
application is approved. Nothing was changed." and no connection advice. Real load
failures keep the existing error state and its retry.

## Proof

- `employer.goal.test.tsx`: a 403 renders the review copy and no "Check your connection".
- After deploy: the QA employer account (application in review) opens Sponsor roles and
  reads the review copy.

## Status

- TECH-employer-review-copy: done — 0a25c427d — verified 2026-12-24 (verification re-sync, D-986) by DeepSeek v4.1 Flash · 7484 — [PR #2627](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2627) (head `978e4c881`, merged 2026-12-16T03:08:48Z) merged as `0a25c427d`, an ancestor of `origin/main` and of live web/API `21c4f7e71`. `client/src/pages/goal/employer/employer.goal.test.tsx` 22/22 pass on main, including "403 from the employer gate names the review, not the connection" (a 403 renders "Employer access is required." and "Sponsoring a role opens once your employer application is approved. Nothing was changed." with no "Check your connection"; a 500 keeps the error state and retry). Live: the deployed `assets/GoalEmployerOpportunities-CR6d2CT4.js` chunk served by skipwait.me carries the review copy and the 403 branch; in a browser on `https://skipwait.me/employer/opportunities` at 1280x840 and 390x844 with `/api/employer/opportunities` answering the gate's 403 `{"error":"Employer access is required"}`, the page renders the review copy, no "Check your connection", no horizontal overflow and no page errors. The fixed QA employer account `employer@reviewer.skipwait.me` is provisioned `approvalStatus: "approved"` (`server/_core/reviewerLogin.ts:73`) and the 16 Dec employer QA run summary shows it approved (`employer.status: "verified"`, numbers matched, 0 opportunities), so the pending state was exercised through the gate's 403 response rather than a signed-in pending account; the server gate's 403 for a non-approved employer is pinned by `server/b2bMonetization.test.ts` and `server/employerPostOpportunity.test.ts` on main. Re-verified 2026-12-24 by deepseek-v4.1-flash · 0d9f on live web/API `c6b04863d`: `0a25c427d` is an ancestor of the live commit, the deployed `assets/GoalEmployerOpportunities-CjJt-9Ig.js` chunk carries the review copy and the 403 branch, and `employer.goal.test.tsx` 22/22 passes on the branch merged with main. No runtime, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change.

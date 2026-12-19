# TECH-employer-review-copy

**Status:** todo · **Lane:** tech-employer-review-copy · **Branch:** agent/instinct/employer-review-copy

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

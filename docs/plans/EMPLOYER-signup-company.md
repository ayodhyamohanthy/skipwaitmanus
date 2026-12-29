# EMPLOYER-signup-company: the employer sign-up names a real company, so the first urgent post can land

| Field | Value |
|---|---|
| Task / tier | `EMPLOYER-signup-company` / Tier 2 |
| Lane / branch | `employer-signup-company-pick` / `agent/queue/EMPLOYER-signup-company-pick` |
| Depends on | none |
| Checked | main `8bb870a` (23 Dec 2026), `server/employerPosting.ts` `employerPostingDomain` |

## Why

Employer sign-in and urgent posting both exist and are live. The seam between them breaks: the open-account
form took a free-text company name, while `employerPostingDomain` accepts only a directory company (matched by
billing-email domain, then exact company name) or a name that is itself domain-shaped. The billing email is
forced to the verified sign-in email, so an employer on a personal address opens an account, is approved, and
then has every post refused with "Your employer account is not linked to a company domain yet" — with no way to
add a domain afterwards.

## What changed (`owns`)

- **`client/src/pages/goal/employer/EmployerCompanyField.tsx`** (new): the company field offers the platform's own
  directory companies through the existing `GET /api/companies/search` (200 ms debounce, 6 results), and picking
  one fills the exact directory name the server already resolves. Typing a name stays available for a company the
  directory does not hold, which keeps today's honest refusal rather than inventing a domain.
- **`GoalEmployer.tsx`**: opens the account with the picked company.
- **`GoalForCompanies.tsx`**: a quiet self-serve door to `/employer` beside the demo request (not a second black
  commit; the goal contract still sees exactly one `data-g-primary`).
- **Tests**: `employerCompanyPick.goal.test.tsx` (pick reaches the POST body, typed fallback, directory failure
  path, pure helpers) and a new case in `forCompanies.goal.test.tsx`.

Client only. No server, schema, migration, login, price, money or switch change.

## Status

- EMPLOYER-signup-company: in progress — Instinct · 23 Dec 2026 — branch
  `agent/queue/EMPLOYER-signup-company-pick`; patch from the employer lane applied cleanly to main `8bb870a`;
  focused tests 13/13 green and scoped `tsc` clean on the three changed client files. Full CI, 1280/390 captures
  and the live check remain.

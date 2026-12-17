# EXPLORE-slug-leftovers: the twenty companies that kept a hash suffix after the rename

Status: todo. Registered 2026-12-11 by the SkipWait build session under D-200 (2).

## What is wrong

`EXPLORE-clean-slugs` (0149) renamed 102 company slugs and the deploy that followed switched new admissions
to readable slugs. Twenty companies were admitted in the window between those two events, while the old code
was still running, so they still carry the sha256 tail.

Evidence, 2026-12-11 after both deploys:

- `GET https://skipwait.me/api/companies` returns 204 companies; 20 slugs still match `-[0-9a-f]{16}$`,
  including `appsflyer-com-b4d196de0eaa2691`, `attentive-com-23e51bb8f4a23119` and `checkr-com-1fbb26373b837edb`.
- Each of their clean slugs is free in the directory, so no manual row owns the readable address.
- New admissions no longer produce hashed slugs, so the set is fixed at twenty and does not grow.

## Fix

Migration 0151 renames those twenty to their readable slug and records each retired address in
`companySlugAliases`, the same table the Pages Function reads to answer a 301. Renames keep 0149's guard: a
taken clean slug leaves that row untouched, and the alias insert only covers renames that happened.

## Acceptance

- No listed company slug matches `-[0-9a-f]{16}$`.
- `GET /explore/appsflyer-com-b4d196de0eaa2691` answers 301 to `/explore/appsflyer`.
- `GET /explore/appsflyer` answers 200 with a self-canonical link.

## Explicitly not goals

- No change to how companies are admitted (already fixed in `EXPLORE-clean-slugs`).
- No content, blurb or domain edits.

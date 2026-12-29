# PROCESS-api-schema-skew-guard: the API and the Pages function disagreed about a schema, and nothing compared them

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · P1.** [D-1258](../decisions/D-1258.md) · `agent/queue/process-api-schema-skew-guard` · no dependencies. Implementation needs a separate assignment.

**Human:** For about twenty minutes on 25 Dec every job URL served the landing page instead of the role, to visitors and to Google, with caching switched off. Both deploys had succeeded. The API had started sending a new field and the page code that reads it rejected anything it did not recognise - so the page decided it could not render and fell back. No check compared the two.

## Evidence (25 Dec 2026)

- Deployed API `b7fd1ba92` carries SEO-job-posting-required-fields, so `/api/jobs/<id>` returns `lastSeenAt` (live: `2026-12-24T13:00:36Z` on job 452421).
- Deployed Pages function `16db0a40e`: `shared/jobCatalog.ts` has **zero** occurrences of `lastSeenAt`, and `jobsResultsJobSchema` ends in **`.strict()`** (`shared/jobsResults.ts:765`), so the unknown key fails validation.
- `functions/jobs/[id].ts:333-339`: a not-ok read calls `fallback()` **before** the shell check, so every job URL answered the landing page with `x-skipwait-snapshot-fallback: 1` and `cache-control: no-store`, including under a Googlebot user-agent.
- Fixed by deploying the web from `b7fd1ba92` (run `51769426153`): the same four URLs then answered `x-skipwait-snapshot: job` with the role's own title and JobPosting.
- The web deploy's existing `REL-rollback-skew` check compares the *commit* it would serve with the API's; both commits were legitimate here, so it had nothing to say.

## What to build (`owns`)

- A pre-deploy check in the web deploy that compares the two commits' `shared/` files, for the modules the Pages functions import, and refuses when they differ in a way that can reject a field the API sends.
- Red-first tests: a strict schema gaining a field in the API commit refuses the web deploy; the same change with a tolerant boundary passes; an unrelated `shared/` change that the functions do not import passes.
- State the refusal in the same shape `REL-rollback-skew` uses, naming both commits and the file, so the fix is obvious from the log.

Not in scope: the tolerant boundary itself (a sibling lane is making the boundary tolerate unknown fields), any change to the release gate's measurement rules, and any product behaviour.

## Acceptance

- A web deploy whose Pages functions would reject a field the deployed API sends is refused before it ships, with both commits and the file named in the refusal.
- `pnpm check`, the full test run on the branch merged with latest main, and required CI green on the exact head (D-082) pass.

## Sources

- Live reads 25 Dec 2026, 15:45-15:52 IST (headers and JSON-LD on `/jobs/452421`, `/jobs/413749`, `/jobs/709164`, `/jobs/504626`).
- Code: `functions/jobs/[id].ts:326,333-339`, `shared/jobsResults.ts:765`, `shared/jobCatalog.ts` (both commits).
- Deploy runs `51769426153` (web, target `b7fd1ba92`), `51766732737` (web, `b7060a4d3`).
- D-1258, D-1214, D-1082, D-085.

## Status

- PROCESS-api-schema-skew-guard: in progress — ZCode · cbbb — 2026-12-26 — takeover on `agent/queue/process-api-schema-skew-guard`: replayed the built guard against the real 25 Dec incident commits (web `16db0a40e` vs API `b7fd1ba92`) and it refuses naming both commits, `shared/jobCatalog.ts`, `lastSeenAt` and `catalogJobSchema / jobsResultsJobSchema`; the same-commit pair passes; focused `requireGreenRelease` + deploy/config suites 367/367, `pnpm check`, token audit, migration lint and deploy-trigger check green. Remaining: merge latest `origin/main` once main CI is green, full vitest + `pnpm build`, PR and exact-head CI.
- PROCESS-api-schema-skew-guard: in progress — DeepSeek V4.1 Flash · 8e88 (takeover from new-provider-19/deepseekv4.1-flash-1214 · ec06) — branch `agent/queue/process-api-schema-skew-guard`; built the pre-publish shared-schema check (require-green-release.mjs `--schema-skew` + deploy-pages.yml step) with red-first tests green locally; full gate/PR pending.
- PROCESS-api-schema-skew-guard: todo — registered by the D-1258 CEO review (docs only); the outage it describes was fixed by deploying the web from the API's own commit.
- PROCESS-api-schema-skew-guard: done — ZCode DeepSeek V4.1 Flash 1214 · 6ff9 — 2026-12-27 — resync on the landed report: PR #5684 merged as `aabfd8284b6`; main CI run 51943927762 success and Deploy Web run 51943927789 success with the new schema-skew step; row marked done in `docs/plans/assignments.json` and `docs/plans/tasks/1469-PROCESS-api-schema-skew-guard.json`.

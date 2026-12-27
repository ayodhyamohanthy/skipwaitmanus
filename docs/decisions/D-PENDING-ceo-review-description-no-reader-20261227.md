---
id: D-PENDING
date: 2026-12-27
status: active
affects: JOBS-description-no-reader
---
**Register `JOBS-description-no-reader`: on every job from a provider SkipWait has no description reader for (Workday, SuccessFactors, Phenom, Workable, Personio, Teamtailor, Recruitee, JobTech, careers pages) the job page's "Full description" says "We couldn't reach <Company>'s careers site just now." and offers a `Try again` that can never succeed — 7,392 open jobs at six employers — because `postingRequestFor` returns `null` and the route answers `source_unavailable`, which the client treats as transient and retryable; report the permanent no-reader state and drop the retry (changeable; rated 8/10).**

CEO review under D-085, D-515 (stand-in, seeker journey focus: search, request, pay), D-430, D-437, D-153, D-434 and D-200. Registers [JOBS-description-no-reader](../plans/JOBS-description-no-reader.md) only. Registration is not a release or a change in authority.

No row or open pull request covers it: the board (1,589 rows on main `077798b86`) and the open pull requests checked 27 Dec 2026 show no row or PR for the full-description no-reader state. `JOBS-smartrecruiters-description` (D-1256) adds the SmartRecruiters reader and its packet records workable, personio and teamtailor as out of scope; it does not cover the providers without a reader or the permanent-versus-transient state. `052c3acfa` did the same retry-removal for the company-SEO `unsupported_source` card (#5801) on a different surface. `SEARCH-full-description` (D-465) is the description panel itself. No issue names this.

## (1) Evidence, 27 Dec 2026 10:45–11:05 IST (live web/API `b05c337c0`, main `077798b86`)

**The API answers `source_unavailable` deterministically for a provider with no reader.** `GET https://skipwait.me/api/jobs/747442/description` (Cisco, `provider: "phenom"`) → 200 `{"state":"unavailable","jobId":747442,"reason":"source_unavailable"}` twice in a row (0.79 s, 0.78 s; no read is attempted). Same for `748707` (Salesforce, `workday`), `776908` (Genpact, `workday`), `602554` (Deloitte, `successfactors`), `745139` (Adobe, `phenom`) and `746842` (Mastercard, `phenom`). Controls in the same read: `769443` (Bosch, `smartrecruiters`) → `available`, 12 blocks; `750316` (Human Archive, `ashby`) → `available`, 9; `748155` (EWOR, `lever`) → `available`, 15; `694967` (Stripe, `greenhouse`) → `available`, 15.

**The job page shows the seeker a transient failure and a retry that cannot work.** Signed out, fresh context, 390×844 and 1280×900, rendered browser DOM on `/jobs/747442-software-engineer`: the page carries `data-skipwait-job-description` `{"state":"unavailable","jobId":747442,"reason":"source_unavailable"}` and renders "Summary … This is a stored summary, not the full job description. Full description / We couldn't reach Cisco's careers site just now. / Try again". Clicking `Try again` (390 and 1280) sends `GET /api/jobs/747442/description` again → the same 200 `source_unavailable`; the same sentence and button remain. On `/jobs/602554-assistant-manager-income-tax-laws-bengaluru-business-tax` (Deloitte) the summary directly above reads "The careers site has the full job description." and then "Full description / We couldn't reach Deloitte's careers site just now. / Try again".

**How many jobs this covers.** The six employers tested carry 7,392 open jobs: Cisco 1,210 (`phenom`, company-SEO total), Adobe 277 (`phenom`), Mastercard 465 (`phenom`), Deloitte 2,281 (`successfactors`), Salesforce 1,158 published (`workday`), Genpact 2,001 published (`workday`). The catalog carries 13 providers (`shared/jobCatalog.ts:27-48`) and only four have a description reader.

**Code read on main `077798b86` (these files are identical at the live web/API commit `b05c337c0`).**

- `shared/jobCatalog.ts:27-48` — providers: greenhouse, ashby, lever, workable, personio, teamtailor, recruitee, successfactors, workday, jobtech, careers_page, smartrecruiters, phenom.
- `server/jobDescriptionSources.ts:55-81` (`postingRequestFor`) builds a request only for greenhouse (`:56-60`), lever (`:61-69`), smartrecruiters (`:70-76`) and ashby (`:80`); `:80` `if (record.provider !== "ashby") return null;` for every other provider.
- `server/jobDescriptionSources.ts:280` `if (!request) return { ok: false, reason: "source_unavailable" };` — no reader and a failed read collapse into one retryable reason; `:156` repeats the same mapping in `descriptionFromPayload`.
- `client/src/pages/jobs/JobDescription.tsx:35` `case "source_unavailable": return { text: \`We couldn’t reach ${site} just now.\`, retry: true };` and `:119` renders the `Try again` control when `copy.retry`, calling `query.refetch()` — a retry for a state where the server will never make a request.
- Tests pin today's behaviour: `server/jobDescriptionSources.test.ts:542-559` expects `source_unavailable` for workable/personio/teamtailor (and no request); `client/src/pages/jobs/jobDescription.test.tsx:151-159` expects the retry copy and button for `source_unavailable`; `shared/jobDescription.test.ts:27` lists the eight reasons.

## (2) Ruling

Register Tier 2 row `JOBS-description-no-reader` (lane `jobs-description-no-reader`, branch `agent/queue/jobs-description-no-reader`, packet `docs/plans/JOBS-description-no-reader.md`, task row `docs/plans/tasks/1489-JOBS-description-no-reader.json`, `syncedTo: D-1295`, `dependsOn: []`, owns `server/jobDescriptionSources.ts`, `server/jobDescriptionSources.test.ts`, `shared/jobDescription.ts`, `shared/jobDescription.test.ts`, `client/src/pages/jobs/JobDescription.tsx`, `client/src/pages/jobs/jobDescription.test.tsx`, the packet, its task row file and `docs/plans/assignments.json`):

- Give "there is no reader for this provider" its own permanent reason in `shared/jobDescription.ts` (recommended `unsupported_source`, matching the company-SEO vocabulary; the exact name is the implementation's) and return it at `server/jobDescriptionSources.ts:280` and `:156` when `postingRequestFor` answers `null`; keep `source_unavailable` only for a request that was made and failed.
- In `client/src/pages/jobs/JobDescription.tsx`, map the new reason to a non-retry copy that says SkipWait does not read that careers site here and points to the posting link above ("Read it on {site}"), with `retry: false` so no `Try again` renders.
- Update the pinned tests red-first: no-reader providers return the new reason and make no request; a failed greenhouse/lever/ashby/smartrecruiters read still returns `source_unavailable` with the retry copy and button; the client renders no retry for the new reason.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change. Adding a reader for any provider is separate supply work, not this row.

## (3) Why 8/10, and the case against

Six of the largest employers' job pages (7,392 open jobs) present a permanent limit as a transient failure and put a `Try again` control on it that can only ever return the same sentence; the summary right above can even say "The careers site has the full job description." while the panel says the site could not be reached. It is the same class the owner has had removed on the company pages (#5801, `052c3acfa`): whether a retry can succeed should decide whether the retry exists. The cause is one `null` mapped to the wrong reason and one client case; the tests that pin it are named. **Strongest counterargument:** the stored summary and the posting link above still work, so the seeker can still read the role and request a referral — this is a truthfulness and dead-end defect, not a blocked journey, which is why it is 8 and not a P0. Not higher because the fix needs a live readback on the affected job pages at 390 and 1280 after release, and because the same class recurs wherever a provider has no reader until that provider's own row lands.

## (4) Unchanged

No scope, branch, status, runtime, switch, schema, price, money, login, identity, privacy, legal-text or ranking-order change beyond registering the row. No report is rewritten; no block is lifted.

Affects tasks: JOBS-description-no-reader

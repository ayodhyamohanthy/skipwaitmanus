# JOBS-smartrecruiters-description: the boards this reader cannot read at all

**Registration only · 25 Dec 2026 · `todo` · Tier 2 · P2.** [D-1256](../decisions/D-1256.md) · `agent/queue/jobs-smartrecruiters-description` · no dependencies. Implementation needs a separate assignment.

**Human:** Every Bosch posting on the site has no description. Until this afternoon the page also said the posting had been removed, which was wrong and is fixed separately (PR #5566). What is left is the honest gap: our description reader knows Greenhouse, Lever and Ashby, and Bosch is on SmartRecruiters.

## Evidence (25 Dec 2026)

- Bosch job `747646`, `applyUrl` `https://jobs.smartrecruiters.com/BoschGroup/744000168971898`, published `2026-12-25T08:59:31Z`. The employer's page answers **200** (117,372 bytes) and `api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168971898` answers **200** with the posting's name and its `jobAd.sections`.
- `server/jobDescriptionSources.ts` `postingRequestFor` had branches for `greenhouse` and `lever` only, then fell through to the Ashby board endpoint for every other provider; `api.ashbyhq.com/posting-api/job-board/boschgroup` answers **404**.
- `failureReason` maps `404 || 410` to `posting_removed`, so the page rendered "This posting is no longer on Bosch's careers site" for a live posting.
- After **PR #5566** the page reports `source_unavailable` instead: true, but it still has no description to show or to put in `JobPosting.description`.
- The same gap exists for **workable**, **personio** and **teamtailor**, which `jobCatalogProviderSchema` carries and no reader implements. No live board of those three is running today.

## Read `source_unavailable` as "there is no reader", not "the network hiccuped"

Since PR #5566 a Bosch page carries `data-skipwait-job-description` with `state: unavailable` and `reason: source_unavailable`, and the seeker-facing copy for that reason is *"We couldn't reach Bosch's careers site just now."* with a retry offered (`client/src/pages/jobs/JobDescription.tsx:35`). That copy is honest about what the page knows, but the retry will keep failing until this row is built: the employer's site is reachable - it answered 200 with the posting's own name - and what is missing is a reader for the provider. Anyone who reads the reason as a transient failure will look in the wrong place.

## What to build (`owns`)

- Add a `smartrecruiters` branch to `postingRequestFor` that builds `https://api.smartrecruiters.com/v1/companies/<companyIdentifier>/postings/<postingId>` from the stored record only, validated the same way the Greenhouse and Lever branches validate their token and id.
- Add the `descriptionFromPayload` case: reduce `jobAd.sections` (`companyDescription`, `jobDescription`, `qualifications`, `additionalInformation`) to the existing text blocks, keeping the same guarantees - only text nodes leave, a payload for a different posting is `invalid_content`, an empty section set is `no_description`, and a 404 stays `posting_removed` **only when the request was the employer's own posting**.
- Red-first tests in `server/jobDescriptionSources.test.ts`: the request URL and host for a SmartRecruiters record; a real-shaped `jobAd.sections` payload becoming blocks; a payload for another posting refused; a 429 backing off; and the guard from #5566 still returning `null` for workable, personio and teamtailor.
- Prove it on Bosch: a job page whose `data-skipwait-job-description` state is `available` with the posting's own text, and a `JobPosting.description` that is the description rather than a stub.

Not in scope: readers for workable, personio or teamtailor (recorded as a known gap, not built here), any change to the Ashby, Greenhouse or Lever readers, and any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

Build-scope note (26 Dec 2026, session `DeepSeek V4.1 Flash 1214 · e7a4`): the two supporting changes the acceptance needs are part of this row and added to its `owns`: `server/jobSources/fetch.ts` (the single-posting path allow-list in `fetchGuardedJobPostingJson` gains only the SmartRecruiters posting path; its Greenhouse and Lever branches are unchanged, plus `server/jobSources/fetch.test.ts`) and `functions/jobs/[id].ts` (`JobPosting.description` uses the read description's text when `state` is `available`, otherwise D-871's snippet string, plus `scripts/jobPageFunction.test.ts`).

## Acceptance

- A SmartRecruiters posting's page carries its own description, and `JobPosting.description` is that text rather than the 50-character stub.
- A 404 from the employer's own posting URL still reads as `posting_removed`; a provider with no reader still makes no request at all.
- `pnpm check`, the full test run on the branch merged with latest main, and required CI green on the exact head (D-082) pass.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Live 25 Dec 2026: `https://skipwait.me/jobs/747646`, `https://jobs.smartrecruiters.com/BoschGroup/744000168971898`, `https://api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168971898`.
- Code read on main: `server/jobDescriptionSources.ts:51-66,118-121`, `shared/jobCatalog.ts:27-33`.
- D-1256, D-465, D-452, D-437, D-153, D-085.

## Status

- JOBS-smartrecruiters-description: todo — registered by the D-1256 CEO review (docs only); the false-removal half landed as PR #5566.
- JOBS-smartrecruiters-description: todo — verification re-sync (D-986) — DeepSeek V4.1 Flash 1214 · b6a9 — 2026-12-26 — against main `bedae088c` and live web/API `522b08f05`: PR #5567 (merge `ed67bf8e6`, this row's own branch) is the D-1256 registration only (docs: D-1256, packet, assignments, task file), not the build. **Not passed:** `server/jobDescriptionSources.ts` on main has no `smartrecruiters` branch in `postingRequestFor` or `descriptionFromPayload` (only greenhouse, lever and ashby; the PR #5566 guard still returns `null` / `source_unavailable` for any other provider); `server/jobDescriptionSources.test.ts` has no SmartRecruiters reader tests (only the no-reader guard at :433-448); live `GET https://skipwait.me/jobs/747646` (200, final slug URL) carries `data-skipwait-job-description` `{"state":"unavailable","jobId":747646,"reason":"source_unavailable"}` and `JobPosting.description` "Read the full description on Bosch's careers site." (the stub), while `api.smartrecruiters.com/v1/companies/BoschGroup/postings/744000168971898` answers 200 with `jobAd.sections` (companyDescription, jobDescription, qualifications, additionalInformation). **Remaining leg:** the build the packet names — the `smartrecruiters` branch in `postingRequestFor` and `descriptionFromPayload`, red-first tests, and proof on a Bosch page whose `data-skipwait-job-description` state is `available`. Row stays `todo` on fresh carrier `agent/queue/jobs-smartrecruiters-description-20261226` (D-1209); `dependsOn` stays empty (no other row owns the leg).
- JOBS-smartrecruiters-description: build — DeepSeek V4.1 Flash 1214 · e7a4 — 2026-12-27 — branch `agent/queue/jobs-smartrecruiters-description-20261226` merged with origin/main `c07b7d374`: added the `smartrecruiters` branch in `postingRequestFor` (validated `boardToken`/`externalId` only, URL `https://api.smartrecruiters.com/v1/companies/<token>/postings/<id>`), the `descriptionFromPayload` `jobAd.sections` case (companyDescription, jobDescription, qualifications, additionalInformation in order, each title as a level-3 heading, HTML reduced to text nodes, wrong posting `invalid_content`, blank/empty `no_description`), the SmartRecruiters single-posting path in `fetchGuardedJobPostingJson`, and `JobPosting.description` from the available description blocks in `functions/jobs/[id].ts`; focused `server/jobDescriptionSources.test.ts` (60) + `server/jobSources/fetch.test.ts` (68) + `scripts/jobPageFunction.test.ts` (23) = 151 pass and `pnpm check` passes; `owns` updated with `server/jobSources/fetch.ts`, `server/jobSources/fetch.test.ts`, `functions/jobs/[id].ts`, `scripts/jobPageFunction.test.ts`. **Not yet proven:** the full test run and required CI on the exact head, and the live Bosch page check (`data-skipwait-job-description` state `available`, `JobPosting.description` carrying the posting text), which waits on deploy.

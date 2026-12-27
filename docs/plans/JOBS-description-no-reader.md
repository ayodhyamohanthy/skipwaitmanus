# JOBS-description-no-reader: the job page says "We couldn't reach the careers site. Try again" for boards SkipWait has no description reader for

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1301.md) · `agent/queue/jobs-description-no-reader` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a Cisco job page at 390 or 1280, reads the stored summary, then "Full description — We couldn't reach Cisco's careers site just now. Try again." The site is reachable and SkipWait reads its jobs; what is missing is a description reader for that provider, so tapping Try again returns the same sentence. A permanent limit is dressed as a bad connection, and the only control is a dead end. On a Deloitte page the summary directly above even says "The careers site has the full job description."

## Evidence (27 Dec 2026 10:45–11:05 IST; live web/API `b05c337c0`, main `077798b86`)

- **The description API answers `source_unavailable` deterministically when there is no reader.** `GET https://skipwait.me/api/jobs/747442/description` (Cisco, `provider: "phenom"`) → 200 `{"state":"unavailable","jobId":747442,"reason":"source_unavailable"}` on two consecutive calls (0.79 s, 0.78 s; no read attempted). Same for `748707` (Salesforce, `workday`), `776908` (Genpact, `workday`), `602554` (Deloitte, `successfactors`), `745139` (Adobe, `phenom`), `746842` (Mastercard, `phenom`). Controls in the same read: `769443` (Bosch, `smartrecruiters`) → `available`, 12 blocks; `750316` (Human Archive, `ashby`) → `available`, 9; `748155` (EWOR, `lever`) → `available`, 15; `694967` (Stripe, `greenhouse`) → `available`, 15.
- **The job page shows a transient failure and a retry that cannot work.** Signed out, fresh browser context, 390×844 and 1280×900, rendered DOM on `/jobs/747442-software-engineer`: `data-skipwait-job-description` carries `{"state":"unavailable","jobId":747442,"reason":"source_unavailable"}` and the page renders "Summary … This is a stored summary, not the full job description. Full description / We couldn't reach Cisco's careers site just now. / Try again". Clicking `Try again` at either width sends `GET /api/jobs/747442/description` again → the same 200 `source_unavailable`, and the same sentence and button remain. `/jobs/602554-assistant-manager-income-tax-laws-bengaluru-business-tax` (Deloitte) renders "The careers site has the full job description." above "Full description / We couldn't reach Deloitte's careers site just now. / Try again".
- **Scale.** The six employers tested carry 7,392 open jobs: Cisco 1,210 (`phenom`), Adobe 277 (`phenom`), Mastercard 465 (`phenom`), Deloitte 2,281 (`successfactors`), Salesforce 1,158 published (`workday`), Genpact 2,001 published (`workday`). The catalog carries 13 providers (`shared/jobCatalog.ts:27-48`), of which four have a description reader.
- **Code read on main `077798b86` (the same files at live `b05c337c0`).**
  - `shared/jobCatalog.ts:27-48` — greenhouse, ashby, lever, workable, personio, teamtailor, recruitee, successfactors, workday, jobtech, careers_page, smartrecruiters, phenom.
  - `server/jobDescriptionSources.ts:55-83` (`postingRequestFor`) builds a request only for greenhouse (`:56`), lever (`:60`), smartrecruiters (`:68`) and ashby (`:80`); `:80` `if (record.provider !== "ashby") return null;` for every other provider.
  - `server/jobDescriptionSources.ts:280` `if (!request) return { ok: false, reason: "source_unavailable" };` — no reader and a failed read collapse into one retryable reason; `:156` repeats the same mapping in `descriptionFromPayload`.
  - `client/src/pages/jobs/JobDescription.tsx:35` `case "source_unavailable": return { text: \`We couldn’t reach ${site} just now.\`, retry: true };`; `:119` renders `Try again` when `copy.retry`, calling `query.refetch()` — a retry for a state where the server will never make a request.
  - Tests pin today's behaviour: `server/jobDescriptionSources.test.ts:542-559` expects `source_unavailable` for workable/personio/teamtailor and no request; `client/src/pages/jobs/jobDescription.test.tsx:151-159` expects the retry copy and button for `source_unavailable`; `shared/jobDescription.test.ts:27` lists the eight reasons.

**Not covered:** the board (1,589 rows on main `077798b86`) and open pull requests checked 27 Dec 2026 show no row or PR for this state. `JOBS-smartrecruiters-description` (D-1256) adds the SmartRecruiters reader only and marks workable/personio/teamtailor out of scope. `052c3acfa` removed the retry for the company-SEO `unsupported_source` card (#5801) on a different surface. `SEARCH-full-description` (D-465) is the panel itself. No issue names it.

## What to build (`owns`)

- **`shared/jobDescription.ts`**: give "no description reader for this provider" its own permanent reason in `jobDescriptionUnavailableReasonSchema` (recommended `unsupported_source`, matching the company-SEO vocabulary; the exact name is the implementation's), distinct from `source_unavailable`.
- **`server/jobDescriptionSources.ts`**: return the new reason where `postingRequestFor` answers `null` (`:280`) and where the provider guard in `descriptionFromPayload` rejects a non-reader provider (`:156`); keep `source_unavailable` only for a request that was actually made and failed.
- **`client/src/pages/jobs/JobDescription.tsx`**: map the new reason to non-retry copy that says SkipWait does not read that careers site here and points to the posting link above ("Read it on {site}"), with `retry: false` so no `Try again` renders.
- **`server/jobDescriptionSources.test.ts`** (red first): a workable/personio/teamtailor record returns the new reason and makes no request; a failing greenhouse/lever/ashby/smartrecruiters read still returns `source_unavailable` with the retry copy and button.
- **`shared/jobDescription.test.ts`** (red first): the new reason round-trips in an unavailable response next to the existing eight.
- **`client/src/pages/jobs/jobDescription.test.tsx`** (red first): the new reason renders the honest no-reader copy with no `Try again`; `source_unavailable` still renders the retry copy and button and recovers on retry.
- **`docs/plans/JOBS-description-no-reader.md`**, **`docs/plans/tasks/1489-JOBS-description-no-reader.json`**, **`docs/plans/assignments.json`** — row state only.

Not in scope: adding a description reader for any provider (separate supply work); changing the stored summary, the title's posting link, `JobPosting` structured data, the company-SEO card, or any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any seeker on a job page:** a Workday, SuccessFactors, Phenom, Workable, Personio, Teamtailor, Recruitee, JobTech or careers-page job says plainly that SkipWait does not read that careers site here and points to the posting; no "couldn't reach just now" and no dead-end retry.
- **Every provider with a reader:** greenhouse, lever, ashby and smartrecruiters behave unchanged — an actual transient failure still offers `Try again` and recovers when the source answers.
- **Truth (D-153):** the page claims a reachability failure only when a read was attempted and failed; a provider with no reader is reported as such.
- **Empty, error, offline, accessibility:** unchanged landmarks and roles; the honest copy is a `role="status"` paragraph; no new interactive control, and removing an unusable one leaves no keyboard dead end.

## Acceptance

- Red-first tests fail before the change and pass after; `pnpm vitest run server/jobDescriptionSources.test.ts shared/jobDescription.test.ts client/src/pages/jobs/jobDescription.test.tsx` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release: `GET /api/jobs/747442/description` answers the new permanent reason (not `source_unavailable`); `/jobs/747442-software-engineer` at 390 and 1280 shows the no-reader line and no "We couldn't reach Cisco's careers site just now." and no `Try again`; `/api/jobs/602554/description` likewise; a supported provider control (`/api/jobs/694967/description` and `/jobs/769443-jmp-system-engineer`) is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 27 Dec 2026 10:45–11:05 IST (web/API `b05c337c0`): `/api/jobs/747442|748707|776908|602554|745139|746842|769443|750316|748155|694967/description`, `/jobs/747442-software-engineer` and `/jobs/602554-assistant-manager-income-tax-laws-bengaluru-business-tax` rendered browser DOM at 390×844 and 1280×900, `/api/company-seo/directory/cisco|adobe|mastercard|deloitte`, `/api/companies/salesforce|genpact/jobs`.
- `server/jobDescriptionSources.ts:55-83,156,280`; `shared/jobCatalog.ts:27-48`; `shared/jobDescription.ts`; `client/src/pages/jobs/JobDescription.tsx:35,119`; `server/jobDescriptionSources.test.ts:542-559`; `shared/jobDescription.test.ts:27`; `client/src/pages/jobs/jobDescription.test.tsx:151-159`.
- D-1256, D-465, D-452, D-430, D-437, D-153, D-434, D-200, D-085.

## Status

- JOBS-description-no-reader: in progress — DeepSeek V4.1 Flash 1214 · fdaf — 2026-12-27 — branch agent/queue/jobs-description-no-reader.
- JOBS-description-no-reader: todo — re-sync (D-202): `syncedTo` set to `D-1301` (its own registration decision; the row was first stamped D-1295) — DeepSeek · d1ee — 27 Dec 2026 — no scope change.
- JOBS-description-no-reader: done — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 6082 — 2026-12-27 — resync on the landed report: PR #5933 merged as `4bb731c8d`; live API/web `b2d9be4eb`: `/api/jobs/747442|602554|748707|745139/description` answer `unsupported_source`, controls `694967` (greenhouse) and `769443` (smartrecruiters) answer `available`; `/jobs/747442-software-engineer` carries `data-skipwait-job-description` reason `unsupported_source`; row marked done in `docs/plans/assignments.json` and `docs/plans/tasks/1489-JOBS-description-no-reader.json`.

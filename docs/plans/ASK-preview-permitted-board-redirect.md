# ASK-preview-permitted-board-redirect: a catalog job link on the employer's own domain that redirects to a permitted job board previews as unreachable

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1359.md) · `agent/queue/ask-preview-permitted-board-redirect` · no dependencies. Implementation needs a separate assignment.

**Who it is for:** a job seeker who finds a TransPerfect job in SkipWait's own search or `/jobs` list and opens or pastes its job link, or clicks Ask for a referral on its card.

## Evidence (27 Dec 2026; main `b145e9257`, live API `d0864f95f`)

- **The catalog holds the job and search answers it.** `GET https://skipwait.me/api/search?q=https%3A%2F%2Ftransperfect.com%2Fo%2Fsoftware-engineer-3` answers `kind: "job-link"`, company `TransPerfect`, job `523350` ("Software Engineer", applyUrl `https://transperfect.com/o/software-engineer-3`); `GET https://skipwait.me/api/jobs/523350` answers 200 with `Software Engineer`, Bengaluru, workMode onsite, and the same applyUrl. TransPerfect's jobs come from the Recruitee source, whose feed stores `careers_url` (`https://transperfect.com/o/software-engineer-3`) as the apply URL (`server/jobSources/careerJson.ts:72-89`; `parseRecruiteeBoard`).
- **The public preview cannot answer it.** `POST https://skipwait.me/api/job-link/preview` for that URL returns, three times in a row: `{"canonicalUrl":"https://transperfect.com/o/software-engineer-3","status":"unreachable","employerConfidence":"unreachable","fetched":true,"reason":"We could not reach this job link.","recoveryAction":"Check the link and try again."}` (no company domain, no role title).
- **What the seeker sees at 390×844, signed out.**
  - `/start?jobUrl=<that link>` (settled): role="status" "We could not reach this job link. Check the link and try again."; the Continue button is `aria-disabled="true"` with reason "Paste the job link to continue" — a dead end on a link from SkipWait's own catalog.
  - `/ask?jobUrl=<that link>`: "Pick the company for this link. If it isn't listed yet, search its name on Find, pick it there, then paste the link here." and "We could not reach this job link. You can still send it; we check the company when you send." — no company or role confirmation.
- **The redirect chain.** `curl -sI -L` on the link: `301 https://transperfect.com/o/software-engineer-3` → `301 https://www.transperfect.com/o/software-engineer-3` → `301 https://transperfect.recruitee.com/o/software-engineer-3` → `200`; the Recruitee page carries a `JobPosting` JSON-LD and the role name.
- **Why the fetch fails.** `fetchPublicJobLink` (`server/jobLinkPreview.ts:37-55`) follows redirects manually and at `:43` throws `hosted_redirect_blocked` when a hop lands on any `isHostedJobPlatform` host unless `allowedHostedApi` allows it (only LinkedIn's guest job-posting API and Greenhouse boards). `transperfect.recruitee.com` is a permitted board host (`isPermittedJobBoardHost`, `shared/jobLinkHosts.ts:38-44`; `permittedJobBoardFromUrl` reads `*.recruitee.com/o/<id>` at `:140-143`) and is already fetchable as a top-level link, yet the guard blocks it as a redirect hop; `previewJobLink` catches the throw, sets `reachable = false` and answers `unreachable` (`server/jobLinkPreview.ts:295-345`).
- **Scope.** Recruitee, Teamtailor, Workable, Personio, Ashby, Lever and Greenhouse are all `isPermittedJobBoardHost`; any employer-domain link that redirects to its permitted board hits the same guard. D-452 (4) stays: Workday, LinkedIn, Indeed, SmartRecruiters and every other forbidden host remain never fetched.
- **No row or open pull request covers it** (27 Dec 2026, main `b145e9257`): board rows and open pull requests checked; `START-smartrecruiters-preview` (D-1296) covers SmartRecruiters catalog links; `START-workday-catalog-preview` and the SuccessFactors link (D-1317, D-1328) are separate rows; `START-catalog-preview` (D-754) covers a permitted board's own job URL when the catalog row matches, not an employer-domain redirect.

## What to build (`owns`)

- **`server/jobLinkPreview.ts`** — in `fetchPublicJobLink`'s redirect loop (`:43`), let a hop onto a permitted job board host continue: allow when `isPermittedJobBoardHost(current.hostname)` (in addition to `allowedHostedApi`), keeping the public-address pinning (`pinnedDispatcher`), protocol check, the 8-hop limit, size cap and timeout unchanged; forbidden hosts (Workday, LinkedIn, Indeed, SmartRecruiters, all other `HOSTED_JOB_PLATFORMS`) stay blocked (`hosted_redirect_blocked`), and no other host is allowed. Also allow the resolved final URL onto a permitted board to keep the existing role-title extraction/direct-domain answer (the Recruitee page carries a `JobPosting` JSON-LD).
- **`server/jobLinkPreview.test.ts`** — red-first tests: a public company URL that 301/302s to `acme.recruitee.com/o/role` (and one other permitted board, e.g. `acme.teamtailor.com/jobs/1`) is fetched and answered fresh with the company domain and role title; a redirect to a forbidden host (Workday/LinkedIn/Indeed/SmartRecruiters) stays blocked and never fetched; redirect chains stay bounded by 8, unsafe destinations are still refused, and existing SSRF/redirect pins keep their results.
- **`docs/SYSTEM_MAP.md`** — the job-link preview row notes that a redirect onto a permitted job board host is followed; every forbidden host stays never fetched.
- **`docs/plans/ASK-preview-permitted-board-redirect.md`** — this packet; **`docs/plans/rows/1624-ASK-preview-permitted-board-redirect.json`** — row state only.

Not in scope: changing `shared/jobLinkHosts.ts` classification (`permittedJobBoardFromUrl`, `isForbiddenJobLinkHost` unchanged), fetching any forbidden host (D-452 (4), D-469, D-1099), catalog URL matching for Recruitee, the Recruitee feed's apply URL, any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking change.

## 10/10 precheck (D-437)

- **Any seeker, desktop and phone:** a job link shown in SkipWait's search or `/jobs` list that redirects to its permitted board previews as fresh with the company and role, so `/start` Continue is enabled and `/ask` shows "From the posting: …"; a forbidden-host link keeps today's honest answer and is never fetched.
- **Truth (D-153):** the preview follows the company's own public redirect to its permitted board; no claim that a forbidden or unchecked host was reached; the response still says where the company came from.
- **Legal boundary:** D-452 (4) and D-469 stand — Workday, LinkedIn, Indeed, SmartRecruiters and every other forbidden platform stay never fetched; permitted board readers were already fetchable as top-level links.
- **Privacy, reversible, no cost:** public job page only; no new stored field, no new provider call beyond the already permitted board page, no schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal text or ranking change.

## Acceptance

- Red-first `server/jobLinkPreview.test.ts` fails before the change and passes after; focused `server/jobLinkPreview.test.ts`, `server/jobLinkPreviewSuggestion.test.ts` and `server/jobLinkUrlAny.test.ts` pass on the branch merged with latest main.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- Live after deploy: `POST /api/job-link/preview` for `https://transperfect.com/o/software-engineer-3` answers `status: "fresh"`, `companyDomain: "transperfect.com"`, a `roleTitle` for the posting, `fetched: true`; `/start?jobUrl=…` shows the company and role with Continue enabled; `/ask?jobUrl=…` shows `From the posting: …`; forbidden-host links keep today's answer.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `b145e9257`: `server/jobLinkPreview.ts:24-25,37-55,295-345`; `shared/jobLinkHosts.ts:38-44,140-143`; `shared/referralUrl.ts:105-122` (`HOSTED_JOB_PLATFORMS` includes recruitee.com); `server/jobSources/careerJson.ts:72-89`.
- Live 27 Dec 2026 (API `d0864f95f`): `POST /api/job-link/preview` for the TransPerfect link; `GET /api/search?q=<the link>`; `GET /api/jobs/523350`; Playwright 390×844 signed-out `/start?jobUrl=…` and `/ask?jobUrl=…`; `curl -sI -L` redirect chain (301 → 301 → 200 on transperfect.recruitee.com).
- Decisions: D-452 (4), D-465, D-754, D-1095, D-1296, D-1317, D-1328, D-469, D-1099, D-153, D-437, D-434, D-200, D-085.

## Status

- ASK-preview-permitted-board-redirect: todo — registered by CEO review (D-085, D-515 stand-in, seeker journey: search, request, pay) on 2026-12-27 from main `b145e9257`; no implementation yet.
- in progress — DeepSeek V4.1 Flash 1214 · e12f — 2026-12-27 — branch agent/queue/ask-preview-permitted-board-redirect
- done — bb71b3bd5 — DeepSeek V4.1 Flash 1214 · e12f — 2026-12-27 — branch agent/queue/ask-preview-permitted-board-redirect; merged with origin/main 528dbfaa9. fetchPublicJobLink allows a redirect hop onto a permitted job-board host (isPermittedJobBoardHost) beside allowedHostedApi, keeping pinnedDispatcher, protocol, 8-hop, size and timeout bounds; forbidden hosts stay hosted_redirect_blocked and never fetched. Red first: 2 new tests in server/jobLinkPreview.test.ts failed (Recruitee and Teamtailor redirects answered unreachable) and pass after; focused 115/115 (jobLinkPreview, jobLinkPreviewSuggestion, jobLinkUrlAny) and related 723/723; pnpm check, design-token audit, migration lint, deploy triggers and build pass; full local vitest 33,927 passed / 70 skipped / 10 failed in pre-existing host, pending-decision and main load/billing-prefetch cases (none in jobLinkPreview). No schema, migration, switch, env key, dependency, price, money-movement, login, identity, privacy, legal or ranking-order change.

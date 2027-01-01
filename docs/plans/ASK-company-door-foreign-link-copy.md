# ASK-company-door-foreign-link-copy: the company-door ask drawer promises "You can still send it" beside the error that blocks Send

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-10000000000000000000000000000000000000000000000.md) · `agent/queue/ask-company-door-foreign-link-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a company page (`/explore/block`) opens “Ask for a referral” and pastes a job link from a domain we could not reach that is neither the company's own nor a hosted job board (`https://example.com/careers/job/123`). The Job link field shows the crimson error `This link isn’t from Block. Paste a job link from Block’s own careers page.` and, directly below it, the muted line `We could not reach this job link. You can still send it; we check the company when you send.` The second sentence is false on that screen: Send stops on the error, and the server would refuse the pair. One field, two contradictory instructions, at the moment of sending a referral request.

## Evidence (1 Jan 2027; origin/main `9683ebdb8a`; live probe ~19:30 UTC; code and tests read)

- **Live, 390x844 and 1280x900 (signed out, `GET https://skipwait.me/explore/block`).** Click “Ask for a referral”, fill `https://example.com/careers/job/123` into Job link. Rendered pair: `This link isn’t from Block. Paste a job link from Block’s own careers page.` (field error) and `We could not reach this job link. You can still send it; we check the company when you send.` (line under the field). The same pair renders at 1280x900; the send control reads `Sign in and send`.
- **Preview answer.** `POST https://skipwait.me/api/job-link/preview` with `{"url":"https://example.com/careers/job/123"}` returns `status: "unreachable"`, `employerConfidence: "unreachable"`, `fetched: true`, `reason: "We could not reach this job link."`, `recoveryAction: "Check the link and try again."`.
- **Controls (same drawer, 390x844).** `https://boards.greenhouse.io/robinhood/jobs/8477136` (a catalog-listed Robinhood role on Block's page) shows one crimson line `This posting looks like Robinhood’s, not Block’s.` and no still-send line; a hosted board link for the door's own company shows `We’ll check whether this job link belongs to a Block role before creating your request.` with Send enabled; a link on Block's own domain answers `Matches Block’s careers site` with no reachability line (D-921).
- **Cause.** `jobLinkLine` (`client/src/pages/explore/jobLinkPrefill.ts:81-106`) returns `null` only when the link host belongs to the company's domains (`:102`); a foreign non-hosted host falls to `:103-105`, which appends `You can still send it; we check the company when you send.` to the reason (or alone when preview is null). `linkHint` (`client/src/pages/explore/findModel.ts:87-101`) returns the error at `:96` for the same link because `jobLinkFitsCompany` is false (`shared/referralUrl.ts:148-155` allows company domains or `HOSTED_JOB_PLATFORMS` at `:129-146`). `useAskComposer`: `linkOk` false at `:735`; `missing` set to the hint error at `:789-790`; `send()` returns at `:955` before any request. Server: `createCompanyReferralRequest` throws `CompanyLinkMismatchError` (`server/db.ts:2959`, thrown `:3135`) when the selected company's domains do not match the link's resolved domain.
- **A test pins the wrong promise.** `client/src/pages/explore/jobLinkPrefill.test.tsx:187-190` expects the fallback for `https://jobs.example.com/42` with company WIPRO; it exercises the pure `jobLinkLine` only and never checks `linkHint`/Send in the same state.
- **Not covered.** No row, packet, decision or open PR names this line on a company door; no open PR touches `jobLinkPrefill.ts` or `JobLinkFromPosting.tsx`. Related done rows: `P1-ask-link-reachability-line` (1407, D-921), `ASK-preview-permitted-board-redirect` (1624, D-1359), `ASK-jobs-list-known-employer` (9675, D-9675).

## What to build (`owns`)

`client/src/pages/explore/jobLinkPrefill.ts`, `client/src/pages/explore/jobLinkPrefill.test.tsx`, this packet and its row file `docs/plans/rows/10000000000000000000000000000000000000000000000-ASK-company-door-foreign-link-copy.json`.

- **`client/src/pages/explore/jobLinkPrefill.ts`** — in `jobLinkLine`, when `company !== null` and `!jobLinkFitsCompany(url, company.domains)`, return `null` instead of the reachability reason and the still-send sentence: the field error already says what to do and Send is blocked. Keep the company-domain suppression (`:102`), the hosted-board and jobs-list cases, the safe-preview branches (`:85-97`), the closed-catalog branch (`:89-93`) and the no-company case unchanged. Import `jobLinkFitsCompany` from `@shared/referralUrl`.
- **`client/src/pages/explore/jobLinkPrefill.test.tsx`** (red first) — update the `https://jobs.example.com/42` + company WIPRO pin at `:189` to expect `null`; add a company-door drawer case: `https://jobs.example.com/42` shows the field error `This link isn’t from Wipro. Paste a job link from Wipro’s own careers page.`, no `You can still send it` text and no `job-link-from-posting` node, and the Send control is blocked; keep `:174-175`, `:190`, the company-domain test, the jobs-list test (`:195-197`) and the hosted-board drawer tests green.
- **This packet** and its row file.

**Not in scope:** the preview route or server resolution, `linkHint` copy, `useAskComposer` send logic, any other copy, other flows, ranking, schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy or legal text.

## 10/10 precheck

- **Any user, any device:** the change suppresses a contradictory muted line on the two known widths; the error line, focus order, labels and controls are unchanged.
- **Empty, error, old answer:** no preview, invalid link, hosted-board link, company-domain link, jobs-list link and another company's verified posting keep their current lines; no new empty state.
- **Trust and truth:** the screen no longer promises that Send will work when the same field's error blocks it; no job, company or count is invented.

## Acceptance

- Red first: the changed `jobLinkPrefill.test.tsx` pin fails before the change and passes after; the new drawer case fails before and passes after.
- Focused `client/src/pages/explore/jobLinkPrefill.test.tsx`, `client/src/pages/askHostedLink.test.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/explore/findModel.test.ts` pass; `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after the web deploy: signed-out `/explore/block` ask drawer at 390x844 and 1280x900 with `https://example.com/careers/job/123` shows `This link isn’t from Block...` and no `You can still send it` text; the hosted-board controls above are unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `9683ebdb8a`: `client/src/pages/explore/jobLinkPrefill.ts:81-106`; `client/src/pages/explore/JobLinkFromPosting.tsx:8-19`; `client/src/pages/explore/findModel.ts:87-101`; `client/src/pages/explore/useAskComposer.tsx:731-735,789-796,955`; `client/src/pages/explore/CompanyAskDrawer.tsx:26`; `client/src/pages/Ask.tsx:285`; `shared/referralUrl.ts:129-155`; `server/db.ts:2959,3135`.
- Tests: `client/src/pages/explore/jobLinkPrefill.test.tsx:174-197`.
- Live probe (1 Jan 2027, ~19:30 UTC): signed-out `/explore/block` ask drawer at 390x844 and 1280x900 with `https://example.com/careers/job/123`; `POST https://skipwait.me/api/job-link/preview` on that URL and the controls above.
- Related rows and packets: `P1-ask-link-reachability-line` (1407), `ASK-preview-permitted-board-redirect` (1624), `ASK-jobs-list-known-employer` (9675).
- Decisions: D-437, D-153, D-921, D-754, D-9675, D-1359, D-434, D-200, D-085, D-515.

## Status

- ASK-company-door-foreign-link-copy: registered by CEO review (D-085, D-515 stand-in, the seeker journey (search, request, pay) on desktop and phone) on `docs/ceo-review-ask-company-door-foreign-link-20270101`, decision D-10000000000000000000000000000000000000000000000; `todo`, no implementation yet.
- ASK-company-door-foreign-link-copy: done — 09f59826be — DeepSeek · 290c — 2027-01-01 — branch agent/queue/ask-company-door-foreign-link-copy. `jobLinkLine` now returns null on a company door when the link fails `jobLinkFitsCompany` (neither the company's own domain nor a hosted board), so the field error ("This link isn’t from Wipro…") stands alone without "You can still send it"; company-domain, hosted-board, jobs-list, safe-preview, closed-catalog and no-company lines unchanged. Red-first pin in `client/src/pages/explore/jobLinkPrefill.test.tsx` failed at `b00f2d96e5` (expected null, got the still-send sentence; drawer still rendered `job-link-from-posting`) and passes at `09f59826be`; focused `jobLinkPrefill`, `askHostedLink`, `ask`, `findModel` tests 103/103; `pnpm check`, `pnpm build`, design-token-audit, lint-deploy-migrations and check-deploy-triggers pass on the merged tree. Live readback after the web deploy.

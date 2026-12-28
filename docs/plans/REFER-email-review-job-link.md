# REFER-email-review-job-link: the review email page shows no link to the job posting

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-5700.md) · `agent/queue/refer-email-review-job-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens the private review email link `/email-review/:linkToken` to decide whether to refer. The page shows the role title and company as plain text, with no link to the job posting — while the queue detail, the claimed review and the conversation all link it. The review email itself carries only the role title and the review URL, so the email reader has no way to open the posting from the review page.

## Evidence (28 Dec 2026, origin/main `04c05b5cb`; code read and a vitest probe on the real `GoalEmailReviewAction` and `buildReferrerReviewAskSummary`)

- **What the review page shows.** `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:392-413` renders the `Referral request summary` section: Role (`:396-397`, `ask.roleTitle ?? "Role not stated"`), Company (`:400-401`, `ask.companyDomain ?? "Company not stated"`), Note (`:404-405`) and Files (`:408-409`) — all plain text, no anchor. The rest of the page renders rules, evidence, no-show consequence, vouch, ethics tick and the decision buttons; no job posting link anywhere.
- **The payload has no URL.** `shared/referrerAskView.ts:68-74` `referrerReviewAskSummarySchema = z.strictObject({ roleTitle, companyDomain, note, lockedFileCount })`; `server/referrerAskView.ts:110-116` `reviewSummaryRowSchema` has `id, title, companyDomain, candidateMessage, attachments` — no `targetRoleUrl`; `:123-133` `buildReferrerReviewAskSummary` builds `{ roleTitle, companyDomain, note, lockedFileCount: data.attachments.length }`; `server/db.ts:3737-3743` `resolveReferrerReviewEmailLink` selects `title`, `companyDomain`, `candidateMessage` (no `jobs.targetRoleUrl`) and calls the builder; `server/privateReferralRoutes.ts:2061,2067` strict-parses `link.ask` with `referrerReviewAskSummarySchema` and returns it as `review.ask`. Because the schema is strict, adding `targetRoleUrl` on the server alone would make the whole `review` parse fail on the client (`ReviewReadySchema` at `GoalEmailReviewAction.tsx:33-39`), so both sides change together.
- **The sibling review surfaces all link the job posting.** `client/src/pages/MyCompanyInbox.tsx:667-668` "Job posting <a href={preview?.targetRoleUrl ?? item.targetRoleUrl} target=\"_blank\" rel=\"noreferrer\">"; `client/src/components/referrer/ClaimedReview.tsx:125-126` the role link `<a href={request.targetRoleUrl} target="_blank" rel="noreferrer">`; `client/src/pages/conversation/ReferrerConversation.tsx:259-260` "Official job posting <a href={request.targetRoleUrl} ...>". The review email itself carries only `Role: <title>` and the review URL (`server/referrerReviewEmail.ts:20-22`), so the review page is the only place the email reader can reach the posting.
- **The summary is on in production.** `wrangler.jsonc:139` `"FIRSTVISIT_EMAIL_STEPS_ENABLED": "true"`; `server/referrerAskView.ts:152` `emailStepsEnabled()` gates the summary.
- **Probe (28 Dec 2026, origin/main `04c05b5cb`, temporary vitest file, 2/2 passed):**
  1. `EmailReviewAction` with `GET /api/referrer-review-links/tok-1` → `{ review: { ready: true, requestId: 42, ask: { roleTitle: "Product Designer", companyDomain: "acme.com", note: "I led two launches.", lockedFileCount: 2 } } }`: the `Referral request summary` region renders "Product Designer" and has **0** anchors; `container.querySelector('a[href*="careers.acme.com"]')` is `null`.
  2. `buildReferrerReviewAskSummary` on a row carrying `targetRoleUrl: "https://careers.acme.com/jobs/design"` returns a view with no `targetRoleUrl` (keys `["companyDomain", "lockedFileCount", "note", "roleTitle"]`), and `referrerReviewAskSummarySchema.safeParse({ ...summary, targetRoleUrl })` is `false`.
- **Not covered** (28 Dec 2026, origin/main `04c05b5cb`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): no row, packet, decision or open PR names the email-review page missing the job posting link. Sibling email-review rows cover other parts (`REFER-email-review-rules` D-893, `REFER-email-review-evidence` D-908, `REFER-email-review-no-show` D-1344, `REFER-email-review-post-accept` D-1366, `REFER-email-review-decision-error-title` D-3101, `REFER-email-review-deciding-state` D-5600, `REFER-review-link-dead-end` D-952); `REFER-claimed-review-note` (D-1820) and `REFER-claimed-review-decision-deadline` (D-4700, PR #6607) are the claimed review page; open PRs #6614, #6613, #6612, #6611, #6608, #6607, #6594, #6557, #6545, #6544, #6539, #6538, #6532, #6529, #6523, #6522, #6521, #6519, #6508, #6504, #6501, #6500, #6497, #6491, #6487, #6482, #6479, #6476, #6473, #6472, #6468, #6458, #6450, #6449, #6439, #6437, #6436, #6430, #6428, #6426 touch none of these files for this defect (PR #6607 touches `server/referrerAskView.ts` for `decisionDueAt` only).

## What to build (`owns`)

`shared/referrerAskView.ts`, `server/referrerAskView.ts`, `server/db.ts`, `server/firstVisitSeekerEmailSteps.test.ts`, `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx`, `client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx`, this packet and its row file.

- In `shared/referrerAskView.ts`, add `targetRoleUrl: z.string().max(2048).nullable()` to `referrerReviewAskSummarySchema` (still strict; never the seeker's name or file names).
- In `server/referrerAskView.ts`, add `targetRoleUrl: z.string().nullish()` to `reviewSummaryRowSchema` and carry a safe http(s) URL (or null) through `buildReferrerReviewAskSummary`; in `server/db.ts:3737-3743` select `targetRoleUrl: jobs.targetRoleUrl` and pass it to the builder.
- In `GoalEmailReviewAction.tsx`, render the job posting link in the `Referral request summary` next to the Role (for example "View job posting", `target="_blank" rel="noreferrer"`, with a 44px phone target) only when `ask.targetRoleUrl` is a safe http(s) URL; render nothing when absent, null or invalid (no dead link).
- Red-first tests: `server/firstVisitSeekerEmailSteps.test.ts` (the summary carries a safe `targetRoleUrl`; a non-http(s) value becomes null; the strict schema still rejects extra fields such as `candidateName`/`fileName`; update the pinned `allowListed` and key list) and `client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx` (a summary with `targetRoleUrl` renders the job posting link with `href`, `target="_blank"` and `rel="noreferrer"`; absent/null/invalid renders no link; the existing role/company/note/files and switch-off cases stay green).
- **Not in scope:** no change to the review email template, the decision POST, the queue, the claimed review, the conversation, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** the link opens the seeker's own job posting in a new tab; absent, null or invalid values render nothing, never a dead link.
- **Any referrer, any device:** 390, 320 and 1280 on `/email-review/:linkToken` with a summary carrying `targetRoleUrl`; the link sits in the existing summary and adds no control.
- **Accessibility and phone rules:** the link is a real anchor with a 44px phone target, `target="_blank"` and `rel="noreferrer"`; the summary keeps its existing heading and order.
- **Empty, error, offline:** the switch-off (no summary), load-error, code-required, deciding, approved and passed states are unchanged.

## Acceptance

- Red-first pins in `server/firstVisitSeekerEmailSteps.test.ts` and `client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx`: fail before (the summary drops `targetRoleUrl`; the page renders no link) and pass after; both files stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run server/firstVisitSeekerEmailSteps.test.ts client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/email-review/:linkToken` with a summary carrying `targetRoleUrl`: the summary shows the job posting link with the URL, `target="_blank"` and `rel="noreferrer"`; with `targetRoleUrl` absent or null it shows no link; 0 horizontal overflow.
- No review email template, decision POST, route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `04c05b5cb`: `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:33-39,392-413`; `shared/referrerAskView.ts:68-74`; `server/referrerAskView.ts:110-133,152`; `server/db.ts:3737-3743`; `server/privateReferralRoutes.ts:2061,2067`; `client/src/pages/MyCompanyInbox.tsx:667-668`; `client/src/components/referrer/ClaimedReview.tsx:125-126`; `client/src/pages/conversation/ReferrerConversation.tsx:259-260`; `server/referrerReviewEmail.ts:20-22`; `wrangler.jsonc:139`.
- Vitest probe: real `EmailReviewAction` and `buildReferrerReviewAskSummary`, 28 Dec 2026.
- Related rows: D-893, D-908, D-1344, D-1366, D-952, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-email-review-job-link: in progress — DeepSeek V4.1 Flash 1214 · aa66 — 2026-12-28 — branch agent/queue/refer-email-review-job-link

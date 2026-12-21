# FIRSTVISIT-seeker-email-steps evidence — Refs packet §2.4

Status: implementation merged in [PR #2956](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2956) behind the default-off switch. **Released by `FIRSTVISIT-email-steps-release` (D-619):** `FIRSTVISIT_EMAIL_STEPS_ENABLED` is `"true"` in `wrangler.jsonc` vars; `.env.example` stays false and setting the production value back to false is the rollback. Focused suites, the extended Testmail reader and 1280/390 captures pass; the manual `live-qa.yml` `mode=inbox` dispatch on the deployed release stays unverified until it is run with the protected secrets (D-516).

## What the row ships

One switch, **`FIRSTVISIT_EMAIL_STEPS_ENABLED`**, starts off:

- `.env.example`: `FIRSTVISIT_EMAIL_STEPS_ENABLED=false`
- `wrangler.jsonc` vars: `"FIRSTVISIT_EMAIL_STEPS_ENABLED": "false"`
- `src/worker.ts`: forwarded to the API container (`CONTAINER_ENV_KEYS`)
- `emailStepsEnabled()` reads only the exact string `"true"` (`server/referrerReviewEmail.ts`); every part stays inert otherwise.

### 1. Seeker email when a referral is marked Referred (D-060)

`POST /api/company-referrals/:requestId/progress` (the existing referrer notify path in `server/privateReferralRoutes.ts`) sends the seeker one transactional email when:
- the shared switch is on;
- the milestone is `intro_made` (the UI's **Referred**);
- the transition changed (`changed === true`, never a replay);
- the actor is not the seeker themself.

The email has a direct link to `${publicOutboundOrigin}/conversation/:requestId`, names the company and optional role, uses HTML escaping, and contains no credit/ask wording. Its internal recipient/company fields are stripped from the progress response, which keeps the existing `{ progress: { status, changed, ... } }` shape.

### 2. Daily direct-message outbox digest (D-060)

New scheduled job **`dm-notification-digest`** (`server/dmNotificationDigest.ts`, registered in `server/scheduledJobRegistry.ts` and `shared/scheduledJobs.ts`, hourly, 5-minute job lease, inert while the switch is off):

- Reads due `directMessageNotificationOutbox` rows joined to unread `messages` and non-suspended `users`.
- Groups unread rows by recipient and sends **one email per recipient per UTC day** with only the unread count and a direct link to `${origin}/messages`; no message body, sender name or subject appears.
- Uses the outbox row itself as the idempotency unit: rows are claimed with a short lease (`status=leased`, `attemptCount+1`), marked `sent` with the sent instant in `nextAttemptAt` after provider acceptance, and skipped rows (already read or no usable address) are closed as `sent` with `nextAttemptAt=null` so they neither loop nor consume the daily cap. The next UTC day's receipt check lets a later same-day message wait and be picked up after midnight UTC.
- A provider refusal or thrown error marks the claimed rows `failed` with a one-hour retry time and calls `captureServerError` with `{ job: "dm-notification-digest", recipientId }`; the scheduled-job runner also records the failed window and captures it.
- Bounded 200 outbox rows per run; missing database throws `JobRunStoreUnavailableError`; missing public origin fails loudly before sending.

### 3. Pre-acceptance request summary on `/email-review/:linkToken` (D-019(e))

- `shared/referrerAskView.ts` adds the strict allow-list schema `referrerReviewAskSummarySchema` (`roleTitle`, `companyDomain`, `note`, `lockedFileCount`; strict object rejects extra fields and negative counts).
- `server/referrerAskView.ts` `buildReferrerReviewAskSummary` reads the existing title, company domain, seeker note and attachment metadata, normalizes the role title, and returns only those four fields. Candidate name, file names, file ids, storage keys and links never enter the view.
- `server/db.ts` `resolveReferrerReviewEmailLink` builds the summary only while the switch is on; a summary-read failure is captured to Sentry and leaves the review link usable. The route validates the summary again with the shared strict schema and adds it as `review.ask` only while `emailStepsEnabled()` is true; `private, no-store` is preserved. Switch off returns the exact prior `{ review: { ready, decisions } }` shape.
- `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx` parses optional `review.ask` and renders a `Referral request summary` region before the decision controls, showing role, company, note and locked-file wording (`No files attached`, `1 file stays locked until you accept`, `N files stay locked until you accept`). With no summary (switch off) the page is unchanged; one `h1` and one primary commit remain.

## Red-first tests

Written first and run against the unmodified branch (before `server/dmNotificationDigest.ts`, the switch, the summary contract or the page section existed):

```
pnpm vitest run server/dmNotificationDigest.test.ts server/firstVisitSeekerEmailSteps.test.ts \
  client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx \
  server/scheduledJobsContract.test.ts server/configContract.test.ts --maxWorkers=1
```

Red run: 5 files failed, 11 tests failed / 44 passed — missing `./dmNotificationDigest`, missing `emailStepsEnabled`, missing `buildReferrerReviewAskSummary` / shared schema, old progress response carrying internal fields or missing mail, old review-link response with no `ask`, old scheduled-jobs list, missing `.env.example` switch, and the page's missing summary region.

After implementation the same command passed **5 files / 66 tests** (`/tmp/fv-email-green1.log` on the work host):
- `server/firstVisitSeekerEmailSteps.test.ts` (9): switch exactness; switch-off no mail and response-shape pin; switch-on Referred email with direct link and referral-only copy; replay / other milestone / seeker-actor no mail; HTML escaping; summary builder allow-list and strict schema; GET summary switch-off/on gating and no-store.
- `server/dmNotificationDigest.test.ts` (11): job name/registry/interval; switch-off no reads; one digest per recipient grouping unread rows and skipping read rows; one per UTC-day receipt with next-day retry; no-email skip; empty claim; provider refusal and throw mark `failed` + one-hour retry + Sentry capture; missing origin; digest copy escaping and count-only content.
- `client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx` (3): summary rendered before decision controls with role/company/note/locked count; singular/zero file wording; switch-off response keeps prior ready card.
- `server/scheduledJobsContract.test.ts` (12) and `server/configContract.test.ts` (31) pin the job name/order and default-off switch wiring.

Existing related suites also passed **10 files / 59 tests**: `server/alertWords.test.ts`, `server/referrerOneClickReview.test.ts`, `server/referralConversation.test.ts`, `server/scheduledJobRegistry.test.ts`, `shared/scheduledJobs.test.ts`, `client/src/pages/goal/email-review/goalEmailReview.test.tsx`, `goalEmailReview.stepUp.test.tsx`, `server/referralTransitionIntegrity.test.ts`, `server/referrerReviewEmail.test.ts`, `server/hiredEnding.test.ts`.

## Checks and limits

- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build`: passed on the branch merged with current `origin/main` (`400d92fa3`).
- Scope check: `node scripts/scope-check.mjs FIRSTVISIT-seeker-email-steps` → `24 owned path(s), every change inside them` (after the docs-only owns expansion PR #2933).
- Full local `pnpm vitest run --maxWorkers=1` and required CI on PR #2956: running at the time of this line; update with the final result. Deployment and live proof remain later: the switch stays off in production until the separate release phase, and real inbox captures remain with `QA-test-inbox` (D-516). No owner testing is requested.

## Release: FIRSTVISIT-email-steps-release (D-619, packet docs/plans/FINAL-dark-releases.md §1)

**The flip.** `wrangler.jsonc` vars now set `"FIRSTVISIT_EMAIL_STEPS_ENABLED": "true"`; `.env.example` stays `FIRSTVISIT_EMAIL_STEPS_ENABLED=false` and `src/worker.ts` still forwards the switch, so setting the one production value back to false is the rollback. The red-first config pin in `server/configContract.test.ts` expects the production value true and the local example false; it failed against the off manifest (`1 failed`) before the flip and passed after (`1 passed`).

**Reader contract (owned files).** `scripts/liveQaInbox.mjs` now proves four steps: `signin` (`/sign-in#email-link`), `export`, `referred` (one direct `https://skipwait.me/conversation/:id` link and referral-only words: no "credit" or noun "ask") and `digest` (subject `You have N unread message(s) on SkipWait`, one `https://skipwait.me/messages` link, same safe-copy rule). `scripts/liveQaInbox.test.ts` passes 26 tests. `.github/workflows/live-qa.yml`'s manual `inbox` job now reads the D-516 transport's deterministic `qa-seeker` tag instead of an unused run tag, so the dispatch can read the sandbox seeker's real step emails.

**Focused suites on the branch (`1c369fd8a` + `db1105345`).** `server/firstVisitSeekerEmailSteps.test.ts` (9), `server/dmNotificationDigest.test.ts` (11), `client/src/pages/goal/email-review/goalEmailReview.summary.test.tsx` (3), `server/scheduledJobsContract.test.ts` (12), `server/configContract.test.ts` (35) and `scripts/liveQaInbox.test.ts` (26): 6 files / 96 tests passed. Together they cover the Referred email once with one `/conversation/:id` link and no credit/ask words, replay/other-milestone silence, the digest's one-per-person-per-UTC-day count-only copy, retry and Sentry capture, and the allow-listed review summary (role, company, note, locked-file count; never seeker name or file names).

**Captures.** `design/goal-ui/captures/firstvisit-email-steps/README.md` documents `email-review-1280x900.png` and `email-review-390x844.png`, produced from the local production build with fictional fixtures: the summary fields render before the decision controls, no seeker/file name appears, no console or page errors, and the page has zero horizontal overflow at both widths.

**Still unverified.** The real Testmail inbox arrival is a manual `Live QA` workflow dispatch (`mode=inbox`, protected `TESTMAIL_API_KEY`/`TESTMAIL_NAMESPACE`, and a recent sandbox Referred/DM flow) on the deployed release; missing secrets fail closed and no body, link, code or address reaches logs or artifacts. No inbox dispatch has run for this release yet, so real arrival and the 24 h Sentry watch stay unverified and are reported in the release `--report` note. Follow-up row `QA-email-steps-inbox` (D-706, packet `docs/plans/QA-email-steps-inbox.md`) carries that live dispatch.

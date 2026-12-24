# FEEDBACK-release — Give Feedback activation proof

2026-12-16 · `DeepSeek V4.1 Flash · a92d` · branch `agent/queue/feedback-release` · `GIVE_FEEDBACK_ENABLED = true` (false is the rollback).

## What changed

- `shared/feedback.ts` flips `GIVE_FEEDBACK_ENABLED` to `true`; the feedback route gate, `GoalMoreMenu`, `AccountMenu`, `Settings → App` and `/admin/feedback` follow it.
- Five pre-existing schema-readiness suites isolate non-feedback schema contracts from the shipped switch (`vi.doMock("../shared/feedback", () => ({ GIVE_FEEDBACK_ENABLED: false }))`), and `feedbackMigration.test.ts` passes the switch explicitly when testing the switch-off path.
- **320 px defects found by the captures and fixed:** the signed-in `Send feedback as <email>` label overflowed the feedback modal by 36 px (`min-w-0` + `break-all` on the email); the admin header nav (`Overview`, `Review queue`, `Feedback`) overflowed `/admin/feedback` by 12 px at 320 px (header now wraps at narrow widths).

## Replay

```sh
# focused feedback/schema suites
LANG=en_US.UTF-8 pnpm vitest run server/bandedSchemaValidation.test.ts server/feedbackMigration.test.ts server/groupPlanSchema.test.ts server/openToReferralsSchema.test.ts server/schemaReconcile.test.ts --maxWorkers=1
LANG=en_US.UTF-8 pnpm vitest run shared/feedback.test.ts server/feedbackRoutes.test.ts server/feedbackStore.test.ts server/feedbackScreenshots.test.ts client/src/components/goal/goalFeedbackModal.test.tsx client/src/components/goal/goalMoreMenu.test.tsx client/src/pages/goal/admin/adminFeedback.goal.test.tsx --maxWorkers=1

# local e2e database, same base + deploy migrations as CI
MIGRATION_BASE_SHA=$(git rev-parse origin/main) E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait node scripts/e2e-server.mjs prepare

# release proof (Playwright starts/stops the real server itself)
E2E_DATABASE_URL=mysql://root:e2e@127.0.0.1:3306/skipwait FEEDBACK_CAPTURE_DIR=design/goal-ui/captures/feedback pnpm exec playwright test -c e2e/playwright.config.ts e2e/feedback-release.e2e.ts
```

## Results

- Focused schema suites: **5 files / 340 tests passed**.
- Feedback suites: **7 files / 167 passed, 7 MySQL-only skipped** without `E2E_DATABASE_URL`.
- E2E prepare: base schema `4c98a5968186`, deploy migrations run 1: 90 applied, run 2: 0 applied, `[e2e-server] database ready`.
- `e2e/feedback-release.e2e.ts`: **1 passed (9.6s)** against the real server bundle, real client and MySQL.
  - Captured the modal's Bug Report, Feature Request and General Feedback states at 1280, 390 and 320; each state has one primary action, fits its dialog width and the page has zero horizontal scroll.
  - Submitted a **Bug Report** with `Steps to Reproduce` and an attached PNG screenshot. The browser upload request sent the raw 16-byte PNG fixture with `X-Feedback-Request-Id` / `X-Feedback-Send-As-User`; CI has no R2 credentials, so the test wrote the same stored `feedbackScreenshotUploads` receipt the settlement store writes after provider completion, and the real `POST /api/feedback` transaction consumed it. Stored row: verified account email, steps, `image/png`, 16 bytes, upload `state = consumed`.
  - Submitted a **Feature Request** (no Steps field, stored verified account).
  - Submitted **General Feedback** as the same signed-in seeker with `Send feedback as <email>` unticked: stored row has `contactEmail = null`, `contactEmailVerified = 0`, `userId = null`, `canonicalPersonId = null`.
  - Signed in with the seeded administrator session, opened `/admin/feedback`, saw the Bug Report detail (description, Steps to Reproduce, verified account contact, `image/png · 16 B` screenshot metadata), set status **Triaged** and a note, saved, and verified both `userFeedback.status/adminNote/reviewedAt` and the immutable `feedbackStatusWrites` receipt. The anonymous row renders `Anonymous — no contact shared`.
  - Captured `/admin/feedback` at 1280, 390 and 320 with zero horizontal scroll.
  - Cleaned up every row the run created (`feedbackStatusWrites`, `feedbackScreenshotUploads`, `userFeedback`)
- `receipt.json` beside the captures names the run's synthetic public references and capture dimensions.

## Not claimed here

- The real Cloudflare R2 multipart provider path was not called (no credentials in local/CI); it remains covered by `server/feedbackScreenshotR2.test.ts`, `server/feedbackScreenshotStore.test.ts` and `server/feedbackRoutes.test.ts`.
- Full repository gate, required CI on the PR head, the post-deploy live check on the exact deployed SHA and the 24 h Sentry watch (monitoring only, D-497) are tracked in the release PR and status line.

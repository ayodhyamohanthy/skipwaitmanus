# CLARIFY-release proof (2026-12-18)

Session: `new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · bc03`
Branch: `agent/queue/clarify-release` (takeover of `new-provider-10/… · 5dca`'s status-only draft)
Switch: `PRE_ACCEPT_QUESTION_ENABLED = true` in `shared/preAcceptQuestion.ts`; `false` is the one-line rollback (every route answers 404 before body parsing or identity work, and `PreAcceptQuestionPanel` renders nothing and fetches nothing).

## Environment

- Real Express server built from this branch (`pnpm build`), real client bundle, real MySQL 8.0.46 on a local isolated e2e schema (`scripts/e2e-server.mjs prepare` at current `origin/main`), Node 22.21.1, `NODE_ENV=test`, `TZ=UTC`, local dev-auth plane, no WorkOS keys, no email provider, no real person, payment or employer.
- The seeded e2e referrer (`qa.referrer@acme.example`, `acme.example`) is a real verified work-email account with the D-057 in-session step-up proof (`scripts/e2e-server.mjs start`); each run creates its own fictional seeker, request, canonical-person links and referral rows and removes them in a `finally` block. No global sweep and no other journey's rows are touched.
- Local run used its own database `skipwait_clarify_bc03` on `127.0.0.1:3306` and `E2E_PORT=3277` so other sessions' `skipwait` runs were untouched; CI runs the same file through `pnpm e2e` against its `skipwait` database.

## Reproduce

```bash
export PATH="/Users/ayodhya/.local/node22/bin:$PATH"
export E2E_DATABASE_URL="mysql://root:e2e@127.0.0.1:3306/skipwait_clarify_bc03" E2E_PORT=3277
export MIGRATION_BASE_SHA="$(git rev-parse origin/main)"
node scripts/e2e-server.mjs prepare   # once: base schema + deploy migrations twice + drift gate
pnpm build
CLARIFY_CAPTURE_DIR=design/goal-ui/captures/pre-accept-question \
  pnpm exec playwright test -c e2e/playwright.config.ts e2e/pre-accept-question.e2e.ts
```

## What `e2e/pre-accept-question.e2e.ts` proves at 1280, 390 and 320

1. **Seeker sends one real request** through `/ask` to `acme.example`; the row lands in MySQL, one referral is spent at send, and the seeded referrer claims it through the real preview + claim routes (`POST /api/company-referrals/:id/claim`), leaving `pending` status and a current claim event whose deadline is the exact claim lapse.
2. **Referrer reads `can_ask` and asks one anonymous question** from `/queue?request=:id`: the panel shows the privacy line, the question box enforces the 280-character bound and the ask POST returns `{ replayed: false, clarification: { state: "awaiting_reply", question, askedAt, replyDeadlineAt } }` with `replyDeadlineAt` exactly the claim event's `claimLapseAtMs` (no new grace, no extended window).
3. **Seeker opens `/conversation/:id`** and sees only the anonymous question ("The employee reviewing your request asked one factual question before deciding."), never the referrer's name or email. Typing an email address into the reply shows the advisory contact warning (`an email address`); replacing it clears the warning. The reply POST answers `{ replayed: false, clarification: { state: "answered", …, reply, repliedAt } }`.
4. **Referrer reloads the same review** and reads the seeker's reply; the question composer is gone.
5. **Anonymity on the wire:** every read and mutation JSON is walked as a value tree: no email (seeker or referrer), no `canonicalPersonId`, `jobSeekerId`, `referrerId`, `fileKey` or `/api/documents/` key, no account id value, and no `claimEventId` outside the referrer's own `can_ask` read. The referrer page's DOM contains no seeker email.
6. **MySQL invariants:** exactly one `preAcceptQuestions` row for the request with both canonical owners, both idempotency keys and the exact claim deadline; exactly two `preAcceptQuestionOutbox` rows (`ask` → seeker, `reply` → referrer); exactly two notices (`pre_accept_question` → seeker, `pre_accept_question_reply` → referrer); request `status`, `referrerId` and `revision` unchanged; no new `referralTransitionEvents`; no new credit spend after the send.
7. **Replays and refusals on the real routes:** same-key ask and reply replay return `replayed: true` without duplicates; a second question answers `409 question_already_sent`; a second reply answers `409 reply_already_sent`; another signed-in seeker reads `{ state: "unavailable" }` and its reply attempt answers `404 not_found`; outbox and notice counts stay at two.
8. **Every state passes:** 0 px horizontal overflow and 0 axe WCAG 2.2 AA findings at 1280, 390 and 320; no page error or 5xx anywhere (shared e2e fixture guard).

## Results

- `pnpm exec playwright test -c e2e/playwright.config.ts e2e/pre-accept-question.e2e.ts`: **3 passed** (26.9 s local), one test per width.
- 18 captures, 6 states × 3 widths; `results.json` records `overflow: 0` and `a11y: []` for all 18:
  `referrer-can-ask`, `referrer-compose`, `referrer-asked`, `seeker-question`, `seeker-answered`, `referrer-answered` at 1280, 390 and 320.
- Focused contract, route, store, UI and schema tests: shared `preAcceptQuestion.test.ts`, server `preAcceptQuestion.test.ts`, client `preAcceptQuestionPanel.test.tsx` (103 tests) pass with the released switch and its rollback gate test.
- Full gate (check, token audit, migration lint, deploy triggers, full Vitest, production build) and required CI on the exact merged head are recorded in the pull request; the 24 h Sentry watch follows the release flip as monitoring only (D-497).

## Captures (`design/goal-ui/captures/pre-accept-question/`)

- `referrer-can-ask-{1280,390,320}.png` — the review card offers "Ask one anonymous question".
- `referrer-compose-{1280,390,320}.png` — the question composer with privacy line and 280-character count.
- `referrer-asked-{1280,390,320}.png` — waiting state with the exact deadline and "Waiting for the seeker's reply."
- `seeker-question-{1280,390,320}.png` — the seeker's anonymous question card and reply box.
- `seeker-answered-{1280,390,320}.png` — the seeker's recorded reply, no composer.
- `referrer-answered-{1280,390,320}.png` — the referrer's closed exchange ("Seeker's reply").
- `results.json` — per-state width, overflow and axe results.

## Unverified

- Canonical deploy of the flip and the live readback on `https://skipwait.me` (pending landing and deploy; the live release light is being watched as required by D-212).
- The 24 h Sentry watch is post-flip monitoring only and keeps nothing open (D-497).

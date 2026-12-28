# AGENT-ACT-feedback: an agent acting for a person cannot send product feedback (D-443)

| Field | Value |
|---|---|
| Task / tier | `AGENT-ACT-feedback` / Tier 2 |
| Lane / branch | `agent-act-feedback` / `agent/queue/agent-act-feedback` |
| Packet | `docs/plans/AGENT-ACT-feedback.md` |
| Depends on | none |
| Tracked issue | none open (D-443 gap, filed with this packet) |
| Checked | main `47ef8d2ae` (live API `0b9d700029`), D-981 |

## Why

D-443 (2) sets one rule for acting: "every action a signed-in person can take, such as searching,
sending a referral request, withdrawing it, paying and managing requests, has an agent path."
Give Feedback (`FEEDBACK-*`, D-472, released `FEEDBACK-release`) is a live signed-in (and signed-out)
action: every signed-in person opens it from the bottom-left **More** menu, the **Account** menu and
**Settings → App**, picks a type, writes the note (with optional steps for a bug report, an optional
screenshot, scrubbed diagnostics and a "Send feedback as \<email\>" choice) and submits. The routes
check the browser session only, and the grant API has no feedback route, so an assistant acting for
the person cannot file a bug report, feature request or billing/referral issue on their behalf.

Live evidence, 21 Dec 2026 (main `47ef8d2ae`, live API `0b9d700029`), sending a well-formed but
unknown `swa_…` grant key as the Bearer token:

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/agent/v1/requests` | `401 {"error":"This agent key is not valid"}` (agent API live, key checked) |
| `POST https://skipwait.me/api/feedback` (same Bearer, `{}`) | `400 {"error":"Check your feedback and try again."}` (the route ignores the grant bearer and treats the call as an anonymous visitor) |
| `GET https://skipwait.me/api/agent/v1/feedback` | `404 {"error":"Not found"}` (no agent feedback route) |

Code facts on `47ef8d2ae`:

- `shared/feedback.ts:4` is `GIVE_FEEDBACK_ENABLED = true` (released; `false` is the one-line
  rollback), `:5` the five `FEEDBACK_TYPES` (`bug_report`, `feature_request`, `auth_and_billing`,
  `referral_or_company_issue`, `general_feedback`), and `:153-162` `feedbackSubmissionSchema`
  (strict: `clientRequestId` UUID, `feedbackType`, `description`, `stepsToReproduce?`, `sendAsUser`,
  `contactEmail?`, `diagnostics`, `screenshotUploadId?`).
- The live modal `client/src/components/goal/GoalFeedbackModal.tsx:182,218,247` calls
  `GET /api/feedback/session` (the HttpOnly retry nonce), `POST /api/feedback/screenshot` (raw image
  bytes with `X-Feedback-Request-Id` and `X-Feedback-Send-As-User`) and `POST /api/feedback`. Its
  entries are `client/src/components/AccountMenu.tsx:229,258`,
  `client/src/components/goal/GoalMoreMenu.tsx:119,142` and
  `client/src/pages/goal/settings/AppSection.tsx:25,30`.
- `server/feedbackRoutes.ts:120,125,149` mount `GET /api/feedback/session`, `POST /api/feedback` and
  `POST /api/feedback/screenshot` with `deps.resolveIdentity(req)` (session only) and
  `feedbackActorFor` (`server/feedbackIdentity.ts:23`), which derives the actor digest from the
  browser's acknowledged nonce (`feedbackActorDigest`, `server/feedbackSession.ts:94`) and the
  session's verified email. `createFeedbackStore().submit` (`server/feedbackStore.ts:97-165`) keeps
  the 20-per-24h canonical-person cap (`:112` `checkCap`), the verified-account contact rule
  (`:110-111`: `contactEmail` must be null when the account is present, and `sendAsUser: true`
  requires a verified email), the idempotent `clientRequestId` replay and the content-conflict
  check, and consumes a bound screenshot upload atomically. The screenshot service
  (`server/feedbackScreenshotStore.ts`) and the private R2 provider
  (`feedbackScreenshotR2.ts`, `configuredFeedbackR2Provider`) validate the image magic bytes, cap
  it at 5 MB and settle the upload against the same actor digest.
- The grant surface (`server/seekerAgentRoutes.ts:269` deps, `:813` register, 85 `/api/agent/v1/*`
  routes) has no feedback route and `AGENT_SCOPES` (`shared/seekerAgents.ts:35`) is `lookup`,
  `draft`, `send`; `server/mcpServer.ts:33` has no feedback tool; `client/public/llms.txt:51,66`
  describe acting and the grant REST surface without feedback.
- `docs/plans/AGENT-ACT-dms.md:80` wrongly lists "feedback" among actions "covered by other rows or
  open pull requests": no queue row or pull request covers it (board and open PRs checked 21 Dec
  2026). The other AGENT-ACT rows (D-620 … D-889) added the other seeker actions; notifications are
  `AGENT-ACT-notifications` (open PR #3700), and account deletion and safety reports stay
  person-only on purpose.

What a person hits: the person tells their assistant "report this bug to SkipWait" or "send
feedback that billing failed when I tried to buy Early to Mid". The assistant can send a referral
request, update their profile and export their data, but cannot open a feedback submission; the
person must leave the conversation, find More → Give Feedback and type it by hand.

## What to build (`owns`)

- **`server/feedbackSession.ts`**: export
  `agentFeedbackActorDigest(grantId: number, clientRequestId: string, options: FeedbackSessionOptions = {}): string`.
  It uses the same `context(options)` secret and clock, validates `grantId` as a positive
  safe-integer id and `clientRequestId` through the same UUID schema (`feedbackScreenshotUploadRequestSchema.shape.clientRequestId`
  or `requestIdSchema`, lowercased), and returns `mac(secret, "skipwait.feedback.agent.v1", `${grantId}:${requestId.data}`).toString("hex")`
  — 64 lowercase hex, domain-separated from the browser nonce digest (`"skipwait.feedback.actor.v1"`),
  deterministic per grant and request id so an exact retry replays the same feedback and different
  content under the same request id conflicts exactly as the person's own route does. Keep
  `feedbackActorDigest` and its browser-nonce behaviour unchanged.
- **`server/feedbackIdentity.ts`**: export
  `agentFeedbackActor(grantId: number, clientRequestId: string, account: { userId: number; canonicalPersonId: number | null; verifiedEmail: string | null } | null, options: FeedbackSessionOptions = {}): FeedbackActor`
  returning `{ actorDigest: agentFeedbackActorDigest(grantId, clientRequestId, options), account }`.
  Never read identity from the body. Keep `feedbackActorFor` and `verifiedEmailOf` unchanged.
- **`server/seekerAgentRoutes.ts`**: add an optional `feedback` dep to `SeekerAgentRouteDeps` (`:269`):
  - `enabled?: () => boolean` — defaults to `GIVE_FEEDBACK_ENABLED` from `shared/feedback.ts`;
  - `account: (userId: number) => Promise<{ userId: number; canonicalPersonId: number | null; verifiedEmail: string | null } | null>`
    — the grant owner's own account row (`users.id`, `users.canonicalPersonId`, and the canonical
    person's `canonicalPeople.normalizedVerifiedEmail` as the verified account email, null when none);
  - `submit: (input: FeedbackSubmission, actor: FeedbackActor, now: Date) => Promise<FeedbackSubmissionResult>`
    — the same `createFeedbackStore().submit`;
  - `screenshots?: FeedbackScreenshotService | null` — the same `upload`/`adminUrl` service the
    person's route uses.

  Then add two routes on the existing grant surface, each behind `deps.enabled()` (404 when false)
  and the feedback switch (`deps.feedback?.enabled?.() ?? GIVE_FEEDBACK_ENABLED`, 404 before any
  identity, parse or store work when false), each with `agentGuard` and an explicit route-level
  `rateLimit` limiter (`paymentLimit` 429 handler) beside the per-grant caps:
  - `POST /api/agent/v1/feedback`: needs the existing `send` scope (`grant.canSend`); without it
    answer `403 { error: AGENT_ERROR.feedbackScope }` and never touch the store. Parse the body with
    `feedbackSubmissionSchema` (strict, same five types and fields as the modal); invalid input
    answers 400 with the schema's first plain issue message. Build the actor with `agentFeedbackActor`
    from `grant.id`, the input `clientRequestId` and `await deps.feedback.account(grant.userId)`;
    call `deps.feedback.submit(input, actor, now())` and answer `201 feedbackSubmissionResultSchema`
    (`{ ok: true, publicRef }`). Map `FeedbackStoreError` exactly as `server/feedbackRoutes.ts`
    does (`invalid_submission` 400, `identity_required` 401 with the verified-email sentence,
    `account_unavailable` 403, `conflict` 409, `rate_limited` 429 with `Retry-After: 60`,
    `invalid_screenshot` 400, `storage_unavailable` 503); a missing dep or unexpected failure
    answers 503 with the plain fallback sentence. `contactEmail` stays null on this surface (the
    caller is the grant owner, not a signed-out visitor); `sendAsUser: true` uses the grant owner's
    verified account email, `sendAsUser: false` stores it anonymous (null owner and contact),
    exactly as the person's signed-in flow and the store's own guards decide.
  - `POST /api/agent/v1/feedback/screenshot`: needs `send`; read raw bytes with the same
    `express.raw({ type: () => true, limit: 5_242_880 })` bound as `feedbackRoutes.ts`, accept only
    `image/png`, `image/jpeg` or `image/webp` (magic-byte validation through
    `validateFeedbackScreenshot`), read `X-Feedback-Request-Id` (required) and
    `X-Feedback-Send-As-User` (`"true"` → true, anything else false) through
    `feedbackScreenshotUploadRequestSchema`, build the same actor with `agentFeedbackActor` and
    call `deps.feedback.screenshots.upload(input, bytes, mimeType, actor, now())`; answer
    `201 feedbackScreenshotUploadResultSchema` (`{ uploadId }`), 400/413 with the same plain
    messages as `feedbackRoutes.ts` and 503 when the service is unavailable.
  - Record one audit event per call (`agent.feedback_submit`, `agent.feedback_screenshot`) with
    outcome `success` / `denied` / `failure`; the detail names only the public reference (for the
    submit) and never the description, steps, diagnostics, contact email or screenshot.
- **`server/seekerAgentDeps.ts`**: wire the `feedback` dep in `createSeekerAgentSourceDeps()` (add
  `"feedback"` to its return `Pick`): `enabled: () => GIVE_FEEDBACK_ENABLED`; `account` reads the
  grant owner's `users` row joined to `canonicalPeople` for `normalizedVerifiedEmail` (null when
  absent) through `getDb()`; `submit` uses `createFeedbackStore` on the same database; `screenshots`
  reuses `configuredFeedbackR2Provider()` and `createFeedbackScreenshotStore` exactly as
  `server/_core/index.ts` wires the person's route (extract a small shared factory only if both
  callers can use it without changing the person's behaviour). `server/_core/index.ts` already
  spreads this object into `registerSeekerAgentRoutes` and needs no change.
- **`shared/seekerAgents.ts`**: add `feedbackScope: "This agent cannot send feedback"` to
  `AGENT_ERROR`; reuse `feedbackSubmissionSchema`, `feedbackSubmissionResultSchema`,
  `feedbackScreenshotUploadResultSchema` and `FeedbackSubmission` from `shared/feedback.ts` instead
  of duplicating a submission schema.
- **`server/feedbackSession.test.ts`** and **`server/feedbackIdentity.test.ts`**: add red-first
  tests for `agentFeedbackActorDigest` and `agentFeedbackActor` — deterministic for one grant and
  request id; different for another grant or request id; never equal to the browser nonce digest
  for the same request id; invalid grant id or request id throws/rejects; 64 lowercase hex; the
  actor carries the supplied account and never the body identity.
- **`server/seekerAgentFeedback.test.ts`**: red-first route tests — either switch off answers 404
  before identity or store work; a missing/revoked/expired/paused grant and a call over the
  per-grant cap are refused as the existing routes refuse them; a grant without `send` answers 403
  on both routes and never calls the store; invalid bodies answer 400; `sendAsUser: true` submits
  with the grant owner's `userId`, `canonicalPersonId` and verified email and `contactEmail: null`;
  `sendAsUser: false` submits anonymous with the same actor digest; a `sendAsUser: true` grant owner
  without a verified email answers 401 `identity_required`; an exact retry with the same
  `clientRequestId` and content returns the same `publicRef`, and changed content under the same id
  answers 409; `rate_limited` answers 429 with `Retry-After`; store unavailable answers 503; the
  screenshot route accepts only PNG/JPEG/WebP within 5 MB, answers 413/400 with the plain messages,
  binds the upload to the same grant actor digest and answers 201 `{ uploadId }`; each outcome
  records its audit event with the public reference only.
- **`client/public/llms.txt`**: list `POST /api/agent/v1/feedback` and
  `POST /api/agent/v1/feedback/screenshot` on the grant REST surface (`:66`), describing the `send`
  scope, the same five feedback types and strict body, the optional screenshot, the same 20-per-day
  cap, verified-account attribution vs anonymous choice, and the idempotent `clientRequestId`
  replay; and make line 51 (`:51`) truthful: an assistant also sends the person's own product
  feedback under their own live grant.
- **`scripts/llmsTxt.test.ts`**: pin the new route lines and the corrected acting sentence.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`** and
  **`docs/plans/tasks/1329-AGENT-ACT-feedback.json`**: row state only.

No other files are in this row. No new scope, switch, environment key, MCP tool, schema, migration,
dependency, price, money, refund, login, identity rule, privacy rule or legal-text change; the
person's own feedback routes, session nonce, store, rate limiter and admin inbox stay unchanged.
Notifications, company alerts, saved roles, resume upload, circles, verified employers, referral
proof, open to referrals, safety reports and account deletion are out of scope.

## 10/10 precheck (D-437)

- **Any signed-in person who uses a connected assistant**, keyboard and screen-reader users
  included: the assistant can submit the same five feedback types, steps on a Bug Report, an
  optional screenshot, scrubbed diagnostics and the same identity choice the person can make in the
  Give Feedback modal, and gets the same public reference and plain errors.
- **Truth:** the public reference and error sentences are the store's own; the agent is told
  plainly whether its grant lacks the `send` scope, whether the person's account has no verified
  email for account attribution, and whether the switches are off.
- **Money and consent:** feedback is free and changes no price; the routes need the existing `send`
  scope (no new scope) and act only on the grant owner's own canonical person; the person can
  revoke or pause the grant at `/agents` and the 20-per-day cap stays enforced.
- **Failures stay honest:** missing scope, invalid body, missing verified email, conflict, rate
  limit, either switch off, a revoked/expired/paused grant and an unavailable store each answer a
  typed error with the next step; a screenshot that fails magic-byte or size checks answers the
  same plain message as the modal.
- **Privacy:** only the grant owner's own submission is created; the description, diagnostics,
  contact email and screenshot never enter the audit log; an anonymous choice stores no owner and
  no contact exactly as the person's own anonymous choice does.

## Acceptance

- Red-first `server/seekerAgentFeedback.test.ts`, `server/feedbackSession.test.ts` and
  `server/feedbackIdentity.test.ts` fail before the routes and helpers and pass after; the
  affected suites (`seekerAgentFeedback`, `feedbackRoutes`, `feedbackSession`, `feedbackIdentity`,
  `feedbackStore`, `feedbackScreenshots`, `seekerAgents`, `seekerAgentRequests`,
  `seekerAgentCompanySuggestions`) and `scripts/llmsTxt.test.ts` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with
  current `main`.
- Required CI green on the exact head; after deploy, live `POST
  https://skipwait.me/api/agent/v1/feedback` with an unknown valid-shaped key answers 401 (route
  exists, key checked) instead of 404 and `/llms.txt` names the routes; a signed-in sandbox grant
  journey (with the D-393 sandbox accounts, no real user contact) submits one Bug Report with a
  screenshot and one anonymous General Feedback, replays the same `clientRequestId` to the same
  `publicRef`, and the administrator inbox shows both with the right contact kind (`e2e` or route
  test on the real server/MySQL path, D-547).
- No new scope, switch, environment key, MCP tool, schema, migration, dependency, price, money,
  login, identity, privacy or legal-text change.

## Sources

- Live reads 21 Dec 2026 (API `0b9d700029`, main `47ef8d2ae`): `GET
  https://skipwait.me/api/agent/v1/requests` with a well-formed `swa_` bearer (401 `This agent key
  is not valid`); `POST https://skipwait.me/api/feedback` with the same bearer and `{}` (400
  `Check your feedback and try again.`); `GET https://skipwait.me/api/agent/v1/feedback` (404 `Not
  found`).
- `shared/feedback.ts:4-5,153-162`; `server/feedbackRoutes.ts:120,125,149`;
  `server/feedbackIdentity.ts:13,23,42`; `server/feedbackSession.ts:75,94`;
  `server/feedbackStore.ts:97,110-111,112`; `server/feedbackScreenshotStore.ts`;
  `server/feedbackScreenshotR2.ts`; `server/_core/index.ts:462-487`;
  `server/seekerAgentRoutes.ts:269,813`; `server/seekerAgentDeps.ts:244`;
  `server/mcpServer.ts:33`; `shared/seekerAgents.ts:35,573`;
  `client/src/components/goal/GoalFeedbackModal.tsx:182,218,247`;
  `client/src/components/AccountMenu.tsx:229,258`;
  `client/src/components/goal/GoalMoreMenu.tsx:119,142`;
  `client/src/pages/goal/settings/AppSection.tsx:25,30`; `client/public/llms.txt:51,66`;
  `docs/plans/AGENT-ACT-dms.md:80`; `docs/AGENT_READY.md:17`.
- D-443 (2), D-444, D-472, D-178, D-141, D-153, D-437, D-434, D-200, D-085.

## Status

- AGENT-ACT-feedback: built — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/agent-act-feedback — `agentFeedbackActorDigest`/`agentFeedbackActor` added in `server/feedbackSession.ts`/`server/feedbackIdentity.ts`; `POST /api/agent/v1/feedback` and `POST /api/agent/v1/feedback/screenshot` added in `server/seekerAgentRoutes.ts` behind the agent and feedback switches with the `send` scope, the strict submission schema, the store's 20-per-day cap, verified-account vs anonymous choice, idempotent `clientRequestId` replay, the screenshot magic-byte/5 MB checks and audit details naming only the public reference; `feedback` dep wired in `server/seekerAgentDeps.ts`; `AGENT_ERROR.feedbackScope` added; `client/public/llms.txt` and `scripts/llmsTxt.test.ts` updated. Red-first tests in `server/feedbackSession.test.ts`, `server/feedbackIdentity.test.ts` and `server/seekerAgentFeedback.test.ts` (93 pass) plus the affected suites (10 files, 344 pass); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 1636 files / 28,712 tests passed with 5 unrelated failures (4 pass alone; 3 scripts tests fail on a temp-dir ENOENT in this environment). Live readback (`POST /api/agent/v1/feedback` 401 with an unknown key, `/llms.txt` routes, signed-in sandbox grant journey) remains after deploy.

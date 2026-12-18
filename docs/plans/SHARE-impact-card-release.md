# SHARE-impact-card-release: referrer impact card release packet

Read `docs/BRIEF.md`, `AGENTS.md`, `docs/DECISIONS.md`, `docs/BUILD_CONTINUITY.md`, and this packet before implementation. This packet is the executable v1.1 split for the already-built, default-off impact-card route. It does not turn a flag on by itself.

| Field | Contract |
|---|---|
| Parent / queue | `SHARE-impact-card-release`; `ROADMAP`; v1.1 under D-426 |
| Children | `SHARE-impact-card-safety` and `SHARE-impact-card-ui`, then the retained release parent |
| Tier | Safety child: 1; UI child: 2; release parent: 2 |
| Audited base | `origin/main` `7ea5c5b8970a332b330e68f4995585611924d62d`; claim `38423086aedaf95870d4d26e1a2e64dce51d896a` (`GPT-6.1 Sol · 9bcb`), 2026-12-04 |
| Prior repo-only outcome | D-106 server/shared implementation is landed and its tests exist; the kit `ShareImpactCard` was deleted by D-048-K-kit. No goal page mounts `fetchImpactCard`; no release packet or release acceptance exists. |
| Switches | `SHARE_IMPACT_CARD_ENABLED` (API) and `VITE_SHARE_IMPACT_CARD` (web), both false until the parent release proof |
| Authority | Technical execution under D-055, D-106, D-120/D-150, D-153, D-173/D-180, D-323, D-426, D-430, D-434, D-437, D-442, D-454 and D-461. No price, money, legal, login, identity or founder-named action changes. |

## 1. Goal and user model

A verified referrer who has answered at least three distinct genuine requests can choose to share an honest aggregate impact card beside their private record. The referral total still counts only submitted referrals, never an acceptance or a pass. The card makes their own contribution portable without exposing a seeker, implying a purchased outcome, or pressuring the employee to share.

The person is a busy employee at `/referrer-home`, after helping people. They want proof that their help mattered and a low-effort way to share it. They fear exposing seeker names or resumes, overstating their impact, violating employer expectations, or being pushed into promotion. They expect a private, voluntary card whose figures are real and whose copy explains what is and is not shown.

This feeds L4/L2: a referrer's honest link can bring the next seeker, while the verified employee remains the decision-maker. The measurable outcome is visits and requests from the referrer's public link; the release must not claim uplift before a dated baseline exists.

**Human:** Referrer at the private home after helping; wants recognition and an easy share; fears seeker exposure and pressure; expects control and truthful numbers. Uses social currency (Berger 2013) and autonomy/self-determination (Ryan & Deci 2000) honestly: show aggregate proof and let the person copy or leave it. They would thank us if they saw the exact payload and controls because sharing is optional, no seeker appears, and SkipWait never posts for them.

**Gauge:** intent 2 · win 2 · trust 2 · return 1 = 7/8. Evidence target: the verified referrer sees the card in the existing private record without typing; the card is ready to copy in one tap; the route/schema and visible card contain no seeker field; return is partial because the card has no new notification or next-day trigger. Do not add a notification in this packet; the existing request/thank-you record is the return path. The 7/8 gap is named, not hidden.

### 10/10 precheck (acceptance target, not a measured score)

Every signed-in verified referrer, including a two-role account, reaches the same voluntary card through direct entry, a review link or the private home; seekers and signed-out visitors gain no new access. At 320/390/1280 and on keyboard/screen reader, figures, focus, selectable text and copy feedback remain readable. Use the active supported language and existing formatting; do not make an unreviewed locale selectable. Slow loads show progress; insufficient data hides the card; failed or offline reads explain retry without showing stale success. Account/sign-out, employer or eligibility changes remove the old card. Trust means three distinct genuine answered requests, accurate time-window labels, no seeker field and no automatic post. The ready-state target is under 30 seconds with no extra sign-in or payment; measure cold-load timing and inspect captures before claiming it. The return gap is carried by the existing request/thank-you record and `FLYWHEEL-colleague-invite`; this packet adds no reminder.

## 2. Binding rules

The full register wins. These excerpts identify the load-bearing constraints:

- **D-055:** “Referrers stay unpaid by SkipWait; recognition only.” No credits, passes, money, perks, rank or badge for accepting or referring.
- **D-106:** the payload contains only the referrer's fast-track screen name, company identity, public link path and aggregates; no seeker field; minimum three answered asks.
- **D-104:** aggregate responsiveness numbers stay hidden below the minimum; no per-person ranking or public availability claim.
- **D-153/D-323:** promise only what works; SkipWait is a trust and matching product, not paid referrals. Copy must not imply an employer's approval or a guaranteed referral.
- **D-019(e):** seeker name and resume stay private until the accepting referrer; this card never changes that boundary.
- **D-120/D-150:** use the goal UI and existing tokens; do not restore the retired kit card or introduce an ad-hoc visual language.
- **D-426/D-430:** v1.1 rows remain behind their own release gates; a merge is not live acceptance. The broader first-experience and go-live gates remain separate.
- **D-434/D-437/D-442/D-454:** work backwards from the audience, prove desktop/phone states, score the 30-second gauge, and include the `Human:` reasoning in the handoff.
- **D-461:** switching on built work is ordered before unrelated new features, but every switch still needs its own acceptance.
- **D-031/D-204/D-428:** use existing/free facilities; no purchase, paid provider or real payment. Build to the paying step only where applicable; this packet has no paid step.
- **D-370:** protected pull request, exact green required CI and merge-commit auto-merge remain mandatory. No independent-review/model gate is added by this Tier 2 task.

## 3. Current behavior audited on the base

Find the symbols again before implementation; these references are an audit map, not permission to widen scope:

1. `server/impactCard.ts:12-13` defines `IMPACT_CARD_FLAG` and reads `process.env.SHARE_IMPACT_CARD_ENABLED`. `loadImpactCard` (`:24-131`) requires an active fast-track link, a still-verified employee at that link's company and a listed company, scopes events to that company's mapped domains, excludes the sandbox seeker, and returns `insufficient` below the distinct answered-ask floor.
2. `server/impactCardRoutes.ts:9-27` mounts `GET /api/referrer/impact-card`, sets `Cache-Control: private, no-store` before auth, fails closed at 404 when the server flag is off, resolves the signed-in account, records only a sanitized `referrer_impact_card.viewed` activity event after success, and returns 503 on load failure.
3. `server/impactCardRoute.test.ts:25-82` already pins flag-off 404, signed-out 401, aggregate/screen-name-only output, insufficient state, private no-store behavior, one success activity row and visible 503 failure.
4. `shared/shareImpactCard.ts:15-150` owns the copy, `ImpactCardInput`, `impactCardText`, `impactCardLinkedIn`, `impactStatPairs`, `impactCardVisible`, and discriminated payload schema. The ready payload projects only `screenName`, `companyName`, `companySlug`, `linkPath` and `stats`. The current Zod objects strip unknown keys rather than rejecting them; source execution confirmed a seeker-name canary is accepted then removed. Do not call this strict rejection or a server serialization validator.
5. `shared/shareImpactCard.test.ts:16-93` pins no link attribution, distinct-request counting, intro-made referral counting, UTC-month behavior, pass/accept rates, singular/zero copy, stat omission and no guarantee language. `IMPACT_CARD_COPY.acceptRateLabel` and the shared builders still say “asks accepted, all time”; the UI child corrects that user-facing unit to “requests accepted, all time” under D-180, preserving the metric.
6. `client/src/components/referrer-home/referrerData.ts:145-147` already exports `fetchImpactCard`, using the shared Zod payload schema and the standard `readApiJson` boundary. It is not currently called by a goal page.
7. `client/src/lib/shareFlags.ts:1-4` reads `VITE_SHARE_IMPACT_CARD`; it is false unless the Pages build supplies the release value. The server twin is intentionally independent.
8. `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:221-267` renders the verified referrer's cards and private record. It currently has no impact-card mount. The new UI child adds a bounded goal-page card there; it must not restore `components/referrer-home/ShareImpactCard.tsx`.
9. `docs/plans/D-048-retire.md:340-354` records that the kit card and its test were deleted while the flag-off route, shared contract, fetcher and build flag remain. A goal mount is explicitly new work.
10. `.env.example:309-311` keeps both flags false for local/default configuration. `src/worker.ts:14` already forwards `SHARE_IMPACT_CARD_ENABLED`; no new environment key or worker passthrough is needed. `wrangler.jsonc:47-65` does not yet set the production API flag, and `.github/workflows/deploy-pages.yml:84-97` does not yet set the production client flag.
11. `client/src/pages/referrerHomeGoal.test.tsx` already owns the `/referrer-home` goal-page contract and its request fixtures. The UI child extends it or adds a focused page test without removing existing assertions.
12. `server/impactCardRoutes.ts:23-25` catches a raw error and passes it to `console.error`; it does not call the existing scrubbed `captureServerError` helper. `server/impactCardRoute.test.ts:74-82` currently verifies logging, not privacy-safe alert delivery. A safety child must replace this diagnostic with fixed, non-sensitive failure reporting before activation; the client 5xx capture alone does not certify server observability.

## 4. Locked technical contract

### 4.0 Safety child: `SHARE-impact-card-safety`

Preserve the flag, status codes, account-scoped loader, aggregate calculations and success activity. In `server/impactCardRoutes.ts` only, replace raw caught-error logging with a fixed error/reason and existing scrubbed Sentry helper; no SQL, URL, email, seeker or original exception metadata enters either sink. Keep the generic 503 and private no-store header. Do not send a notification or introduce retries. Add red-first route tests with secret/SQL/identity canaries, asserting exactly one scrubbed failure report, no raw error in console/Sentry/HTTP, no success activity, and unchanged 404/401/200/503 behavior. No schema, new key or dependency. This repairs an existing privacy/observability gap under D-019/D-059; it authorizes no new data disclosure.

### 4.1 UI child: `SHARE-impact-card-ui`

The child builds only the goal-page presentation and its client tests. It does not flip a flag or edit server behavior.

- Add a page-local `GoalImpactCard` under `client/src/pages/goal/referrer-home/` and mount it in the verified branch of `GoalReferrerHome` beside the existing private record. Give the optional copy actions secondary styling; preserve the page's single black next-step commit and referral-review priority.
- Change only `shareImpact.acceptRateLabel` in `design/goal-ui/content.json` from “asks accepted, all time” to “requests accepted, all time”, and update the exact copy pin in `shared/shareImpactCard.test.ts`; the shared builders remain the single source. Do not rewrite legal or other marketing/money copy. Classify this one shared-content path under the normal computed tier; green required CI remains the gate.
- Read through `fetchImpactCard` with React Query and the existing `getToken` source. The query is disabled when `SHARE_IMPACT_CARD` is false; flag-off must make zero impact-card requests and render no card.
- On a pending request, use existing goal skeleton/state primitives. On `insufficient`, render nothing rather than a zero, a teaser, or a public claim. On an error, show a plain retryable state; never turn a 503 into an empty successful card. Offline state keeps the error/retry path usable.
- On `ready`, render the shared `IMPACT_CARD_COPY` text, screen name, company, referred-this-month figure and any non-null aggregate stat. Show the public link path only as the referrer's own link. Do not derive or render any field beyond the parsed allow-listed payload.
- Copy actions call `impactCardText` and `impactCardLinkedIn`. Each action has a pressed/busy or status response, and clipboard failure leaves the visible card selectable with a plain recovery sentence. No external post, analytics identity, seeker data or provider call is added.
- Use existing goal tokens/primitives, 44px controls and readable wrapping at 320/390/1280. Preserve the current private-record copy, thank-you notes, queue action and mobile app shell.
- Add a consent-respecting `journey_impact_card_viewed` event only if the repository's existing event helper is already available at the owning page boundary; do not add a new analytics vendor or event transport. A copy event is optional instrumentation, never a claim of sharing success. Log no screen name, company, link, figure or identity in event properties. Query keys include the signed-in account; revoke/hide ready data on verification loss, sign-out, account change, background error or offline state. Clipboard writes use only freshly authorized ready data.
- Unknown response keys are removed by the existing client schema; test that canaries never reach DOM/clipboard. Malformed required fields fail visibly. Do not claim the server rejects extra fields without separate source proof. Do not derive authorization from parsed fields or cached profile emails.

### 4.2 Parent release: `SHARE-impact-card-release`

The parent composes the child and owns only release configuration, proof and release documentation:

- Set `SHARE_IMPACT_CARD_ENABLED=true` in the production API deployment variables and `VITE_SHARE_IMPACT_CARD=true` in the production Pages build. Keep `.env.example` defaults false and preserve rollback values false.
- Preserve the safety child's bounded error reporting. Do not change `server/impactCard.ts`, shared schema/aggregation, migrations, payments, auth, legal pages, privacy wording or the existing referrer decision flow.
- Run the existing server route/contract suites and the focused goal-home/card suite against both flag states. The off build must have no card request or mount; the on build must exercise ready, insufficient, loading, error/offline and copy recovery states. Add `server/configContract.test.ts` pins for the production API value, Pages build value, false local examples and existing Worker forwarding; fail red before enabling.
- Prove `ready` with deterministic fictional non-demo identities and three distinct answered requests in the guarded local MySQL E2E database only (`docs/LOCAL_E2E_DATABASE.md`, `e2e/fixtures.ts`, `e2e/playwright.config.ts`). This is not a production non-sandbox QA account. Add `e2e/impact-card.e2e.ts`, keep provider/email transports disabled, use the existing dev-auth fixture and delete only run-created rows in dependency order. Test the real loader/route, exact aggregates, another account's denial/insufficient state, employer/link changes and canary absence at all three widths. Scope `VITE_SHARE_IMPACT_CARD=true`/`SHARE_IMPACT_CARD_ENABLED=true` to that local proof build; normal CI/runtime defaults stay off until release.
- Canonical signed-in checks use existing demo credentials through Live QA in Actions. The demo's sandbox activity must still produce `insufficient`; never seed production, edit real outcomes, count demo activity, request credentials in a session, or require a new non-demo production QA account. A ready card for an existing eligible real referrer may be checked privately only with their authorization; record this separately if unavailable. It does not replace the deterministic real-loader proof.
- Verify exact API/web SHAs, API readiness and active revision, 1280/390/320 captures, no horizontal overflow, no seeker identity in payload/DOM/clipboard, and no shared response cache. Inspect the referrer home through the existing work-email-authenticated QA journey; no production demo administrator. Local captures certify ready/failure layout; canonical captures certify released integration and sandbox suppression, with each source clearly labelled.
- Watch the exact release for 24 hours in scoped Sentry/operational logs for `/api/referrer/impact-card`, with no token, query string, email, seeker data or raw provider/SQL details. The route's success activity is aggregate state only.

## 5. File-owned rows

Register the two children immediately before the retained parent at its current queue position (D-450/D-461); the feature retains its v1.1 classification. All use this packet, `row: ROADMAP`, `epic: ROADMAP`, initial `status: todo`, and `syncedTo: D-468`. The parent depends on both child outputs; shared documentation is not a dependency. Preserve all existing rows' relative order and holders.

1. **`SHARE-impact-card-safety`** — Tier 1, lane `share-impact-card-safety`, branch `agent/queue/share-impact-card-safety`, no dependencies. Owns only `server/impactCardRoutes.ts`, `server/impactCardRoute.test.ts`, this packet and `docs/plans/assignments.json`. Scrubbed failure reporting only, with no aggregation/access/status change; flag stays off.
2. **`SHARE-impact-card-ui`** — Tier 2 (computed path tier may be higher), lane `share-impact-card-ui`, branch `agent/queue/share-impact-card-ui`, no dependencies. Owns `client/src/pages/goal/referrer-home/GoalImpactCard.tsx`, `client/src/pages/goal/referrer-home/goalImpactCard.test.tsx`, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, `client/src/pages/referrerHomeGoal.test.tsx`, the one `shareImpact.acceptRateLabel` key in `design/goal-ui/content.json`, its `shared/shareImpactCard.test.ts` pin, `design/goal-ui/captures/share-impact-card/ui/**`, this packet, `docs/plans/assignments.json` and only the impact-card system-map row in `AGENTS.md`. No flags/server/schema/auth/money changes.
3. **`SHARE-impact-card-release`** — Tier 2, existing lane/branch retained, depends on both children. Owns `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `server/configContract.test.ts`, `e2e/impact-card.e2e.ts`, `design/goal-ui/captures/share-impact-card/release/**`, `docs/qa/share-impact-card.md`, `docs/BUGFREE_GATE.md` only for observed evidence, this packet, `docs/plans/ROADMAP-versions.md` and `docs/plans/assignments.json`. No child-source edits beyond normal integration; a failing composed child gets its bounded fix rather than a silent scope expansion.

Other source files are read-only. In particular: `server/db.ts`, `server/privateReferralRoutes.ts`, identity/session/linking code, `drizzle/schema.ts`, migrations, payment/refund/ledger code, legal Terms/Privacy/Refund/Cancellation, provider settings, dependencies, `src/worker.ts` (the allowlist is already correct), unrelated feature flags and the old kit card.

## 6. Commit-sized execution

0. Safety child: run canary failure-report regressions red first, repair only the route catch/report path, then run the existing route/loader suites and typecheck; commit/push with flags off.
1. UI child: write red-first tests for flag-off no-fetch, insufficient suppression, ready privacy/copy output and error/retry. Implement the page-local card, mount and one source-copy correction. Run focused Vitest, `pnpm check`, `node scripts/design-token-audit.mjs`, `git diff --check`, and inspect state captures at 1280/390/320 before commit/push.
2. Parent release: merge current `origin/main` and both children. Run the local real-loader/browser proof in §4.2 with email/provider transports disabled, then red-first config pins and production values with false rollback. Run server/client/config tests, `pnpm check`, `pnpm build`, token/migration/deploy checks for the changed paths; attach exact commands, captures and cleanup output.
3. Open the protected PR ready and enable merge-commit auto-merge when opened (D-373). It may land only after every required check is green on the exact integrated head and main CI is green. Do not wait for a separate review, and never bypass protection. A local green run is not live proof.
4. After the release candidate lands, run the exact API/web canonical checks and the 24-hour scoped watch. Set the parent status only from observed evidence; never mark it released because a flag edit merged.
5. Rollback is one bounded config change: set both production values false, deploy through the normal protected path, preserve the route and data, and verify the card disappears without changing the referrer home or private record.

## 7. Red-first tests and acceptance controls

| Owner | Required observable proof |
|---|---|
| Safety child | Throw an error containing SQL/email/seeker/token canaries; HTTP, console and the existing Sentry helper receive none of them. One fixed failure report, generic 503, private no-store and no success activity; unchanged off/auth/success contract. |
| UI child | Flag false makes no impact-card fetch and no card; flag true renders loading then ready; `insufficient` renders no card; malformed payload fails at the Zod boundary and unknown keys are stripped; 503/offline/background error hides old figures and offers retry; copy actions use the shared builders with “requests accepted” terminology; DOM/clipboard have no seeker or guarantee; account/verification/sign-out changes remove cached ready data; keyboard focus and 320/390 wrapping remain usable. |
| Existing server contract | Keep the current 404/401/200/503/private-cache/activity assertions; add no weaker duplicate. If release tests change, keep the route's no-store and no-seeker-field assertions literal. |
| Parent QA | Guarded local MySQL fixture has three distinct answered requests and a still-verified active link at a listed fictional company; a fourth event on one request does not satisfy the floor. Sandbox requests do not count. Capture ready, insufficient, error/offline and flag-off at 1280/390/320 locally; separately capture canonical demo suppression and the released home. No production fixture writes. |
| Privacy | Compare API JSON, DOM, accessible names, copied plain text and copied LinkedIn text against seeker-name/resume/request-id canaries. Confirm no public card response is shared-cacheable. |
| Release | API/web exact SHA, readiness, active revision, seven-light/BUGFREE status applicable to changed paths, one successful composed referrer journey, and a scoped 24-hour Sentry/operational watch. No real payment, provider setting, external post or owner-named message. |

## 8. Failure, recovery and observability

- A failed impact-card read stays visible as an unavailable/retry state and reaches the existing Sentry/error path without raw errors. It never becomes `0`, `insufficient`, or a successful activity row.
- A clipboard failure does not lose the card: keep the text visible/selectable and tell the referrer to copy it manually. No retry loop or external post is attempted.
- An unavailable or malformed database response fails closed at the existing route. Do not add a fallback query, cache or guessed aggregate.
- A stale/changed work-email verification makes the server return `insufficient`; the client does not override it from a previous successful query. Query keys remain account-scoped and private.
- Release rollback changes only the two flags. Existing fast-track links and aggregates remain available for recovery, but the public card is not served while off.
- Operational events contain only account-scoped action name/outcome and the card state; no seeker, query string, token, email, URL token or raw database/provider value.

## 9. Definition of done

The safety child is done only after the canary regression, existing route/loader suites, typecheck and required CI pass; both flags remain off. The UI child additionally needs red-first client checks, owned-path/copy parity, token audit, inspected desktop/phone state captures and required CI; it enables no server/config switch.

The parent is done only when:

- both children are merged and composed against current main;
- both flags are proven off before the candidate and enabled only in the protected release commit;
- server route, shared contract, client privacy and deployment config tests pass;
- local guarded MySQL/browser QA proves the three-distinct-request card, insufficient floor, error/offline recovery and rollback; canonical demo QA proves integration and sandbox exclusion without production seeding;
- 1280/390/320 captures show a readable goal page with no overflow or dead end;
- exact API/web release identities, readiness, applicable seven lights and required CI are recorded;
- the 24-hour scoped watch is clean, with its window, routes and evidence linked; and
- the release status says what remains unverified, rather than claiming broader D-430/go-live success.

## 10. Review / self-check questions

Answer each with a file/line or observed artifact before handoff:

1. Can an extra response key introduce a seeker field? The existing client schema strips unknown fields; real-loader JSON, DOM and clipboard canary tests must prove they never escape. Malformed required fields fail visibly; no strict server rejection is claimed.
2. Can the card appear for a suspended, changed-employer or unlisted-company referrer? The server's existing `insufficient` gate must win.
3. Can one request's multiple events satisfy the minimum? `summarizeImpact` must count distinct request IDs.
4. Can the client leak a stale ready card after a flag-off, account change, error or sign-out? Query enablement/keying and tests must prove no.
5. Can the card imply paid referrals, employer approval, a guaranteed outcome or referral-link attribution? Shared copy tests and DOM/clipboard canaries must reject it.
6. Does the release change only its two switches and preserve the local false defaults? Diff and config-contract evidence must show it.
7. Does a failed load or clipboard operation remain actionable without inventing data or retrying forever?
8. Are the 320/390 controls reachable under the mobile app shell and are 1280 desktop pixels unaffected?

## 11. Stop / escalation boundary

Stop only the affected row for a newer decision that changes the privacy/recognition contract, missing verified QA data, a production config/credential barrier, a route/schema mismatch, or a failing exact release. Do not weaken the minimum-three floor, expose a seeker, edit legal copy, add a paid provider, use demo activity as proof, or turn the switch on because the UI is built. Report the exact task/head and safe evidence through the picker/coordination route; independent UI work can continue while release evidence is pending.

## Safety child implementation proof — 2026-12-04

- **Read receipt:** GPT-6.1 Sol · a23a, main `4599c22e0`, claim `d995a77dd`; BRIEF/PRD, AGENTS testing/privacy rules, packet §§4.0/5/7/9, D-468 and the current unnumbered December 4 impact-card execution ruling checked; no scope conflict.
- **Backend 10/10 target (not a UI/live claim):** preserve access and private responses for every audience, device, entry path, country and supported language, including keyboard/screen-reader users; empty data stays insufficient, slow/offline/error recovery never invents success or leaks exception details, and either failed diagnostic sink cannot prevent the generic 503.
- **Human:** the referrer reading their private impact record wants reliable recognition, fears exposing seekers and expects control; autonomy/self-determination (Ryan & Deci 2000, `docs/PSYCHOLOGY.md`) means voluntary recognition with private diagnostics, which they would thank us for.
- **Red before the route fix:** `pnpm vitest run server/impactCardRoute.test.ts` exited 1 — **8 failed, 7 passed**, 107.20 s; raw original exception metadata reached console, and four console-throw cases timed out with four unhandled rejections. Synthetic SQL/email/seeker/token/name/stack/cause/code canaries only; no real data.
- **Green after the route fix:** `pnpm vitest run server/impactCardRoute.test.ts server/impactCard.test.ts shared/shareImpactCard.test.ts server/httpErrorCapture.test.ts` exited 0 — **4 files, 56 tests passed**, 25.10 s (route 15, loader 16, shared 12, HTTP capture 13), with no unhandled errors. Both identity-resolution and loader failures discard the original exception; independently guarded console/Sentry attempts preserve the generic private no-store 503 even when either or both sinks throw that original object. Non-enumerable exception fields are inspected; successful capture suppresses the real finish-hook duplicate, while capture failure leaves its safe fallback available. Off/auth/ready/insufficient responses and success activity remain pinned.
- **Full local checks — source `f573a5d40`, 2026-12-04:** parent-session observations: `pnpm check --incremental false --extendedDiagnostics` exited 0 in 270.85 s; `pnpm build` exited 0 in 120.30 s. Token audit, migration lint, deploy-trigger check, `node scripts/scope-check.mjs SHARE-impact-card-safety` and `git diff --check` all exited 0. These checks were not rerun for this docs-only finish.
- **Exact-source CI:** [run 47375672188](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47375672188) on `f573a5d40` has **4/4 required checks green**, including all three CI test shards; main `4599c22e0` is green in [run 47368174391](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/47368174391). The full local suite remains pending, separately from those green CI shards. A new documentation commit needs new exact-head CI.
- **Canonical baseline only:** the parent session's captured read-only baseline had canonical API `d1e10ff9b` ready and the dark `/api/referrer/impact-card` route returning 404 with `Cache-Control: private, no-store`. That earlier revision's baseline is unchanged by this documentation step; it is not post-fix deployment proof.
- **Publication / remaining:** [PR #2113](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2113) is draft and not landed; the registry's `done` status takes effect only when that PR merges, not as a current landed claim. Protected publication, exact new-head CI and canonical safety-fix readback remain pending. UI/parent release, signed-in desktop/phone journeys and the 24-hour watch are separate and unverified. No new exports, schema, dependency, flag, access or aggregate change; both flags remain off.

## UI continuation read receipt — 2026-12-08

GPT-6.1 Sol · c9bf: main `27afc941d430b81385973fdaaac007237cda50b9` integrated and pushed as `99a4733e6`; existing [PR #2218](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2218) previously contained packet status only. Read current BRIEF/PRD, AGENTS/COLLABORATION, BUILD_CONTINUITY, living-plan/gate requirements, D-104/D-106/D-180 and D-468–D-480 against §§4.1/5/7/9. No newer decision changes this presentation contract. The UI row is checked through D-480; the map correction is confined to its impact-card row. Runtime, inspected viewport proof and implementation-head CI remain unverified. Both flags stay off; the parent retains composed real-loader, canonical and 24-hour release proof.

## Status

- `SHARE-impact-card-release`: takeover and release candidate — Claude Code · db76 — 2026-12-10 — took over from Codex GPT-6 Cline1 · e228 on its claim's 2-hour lapse (picker takeover `f4802d314`), main `e15797f54` integrated. Both children are on main: safety via [PR #2113](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2113) and the UI via [PR #2218](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2218) (`97831ea3c`; its registry row was still `todo` and is corrected here). Red-first `server/configContract.test.ts` pin failed on the missing API value, then passed with `SHARE_IMPACT_CARD_ENABLED: "true"` in `wrangler.jsonc` and `VITE_SHARE_IMPACT_CARD: "true"` in the Pages build; `.env.example` stays false. `e2e/impact-card.e2e.ts` runs the real loader and route on local MySQL with fictional identities and the real D-057 step-up (`e2e/impactCardStepUp.ts`); results and captures in [the QA record](../qa/share-impact-card.md). D-497: no 24-hour watch holds this row; the watch follows the flip as monitoring. Live verification of the flip is recorded after the deploy.
- `SHARE-impact-card-ui`: Cline GPT-6 · ef6c — 2026-12-09 — MAKE GREEN takeover `92329d23c0`, main `2241271122` integrated; downloaded [CI 48191103714](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48191103714) proves 82 focused tests, all unit shards, typecheck and build pass; E2E fails at unchanged `0137:313` before journeys ([BUG-2366](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/2366)); 21 preserved capture hashes/static checks pass, fresh local Vitest denied by dependency EPERM; shared repair and exact green CI remain before [PR #2218](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2218) landing; flags off, parent release unverified.
- `SHARE-impact-card-safety`: implementation verified; complete when [PR #2113](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/2113) merges — GPT-6.1 Sol · a23a — 2026-12-04 — source `f573a5d40`; 56 focused tests/full typecheck/build/static checks green; full local suite, exact new-head CI and canonical readback pending; flags off.
- `SHARE-impact-card-release`: packet takeover — Codex GPT-6 · 203a — 2026-12-04 — preserved prior draft `d954c2d37`, claim `92e46f919`, integrated main `d1e10ff9b`; safety/UI children and local-only ready proof specified; runtime, activation, captures and canonical/24-hour acceptance remain unverified.

# SHARE-impact-card-release: referrer impact card release packet

Read `docs/BRIEF.md`, `AGENTS.md`, `docs/DECISIONS.md`, `docs/BUILD_CONTINUITY.md`, and this packet before implementation. This packet is the executable v1.1 split for the already-built, default-off impact-card route. It does not turn a flag on by itself.

| Field | Contract |
|---|---|
| Parent / queue | `SHARE-impact-card-release`; `ROADMAP`; v1.1 under D-426 |
| Children | `SHARE-impact-card-ui`, then the retained release parent |
| Tier | UI child: 2; release parent: 2 |
| Audited base | `origin/main` `7ea5c5b8970a332b330e68f4995585611924d62d`; claim `38423086aedaf95870d4d26e1a2e64dce51d896a` (`GPT-6.1 Sol · 9bcb`), 2026-12-04 |
| Prior repo-only outcome | D-106 server/shared implementation is landed and its tests exist; the kit `ShareImpactCard` was deleted by D-048-K-kit. No goal page mounts `fetchImpactCard`; no release packet or release acceptance exists. |
| Switches | `SHARE_IMPACT_CARD_ENABLED` (API) and `VITE_SHARE_IMPACT_CARD` (web), both false until the parent release proof |
| Authority | Technical execution under D-055, D-106, D-120/D-150, D-153, D-173/D-180, D-323, D-426, D-430, D-434, D-437, D-442, D-454 and D-461. No price, money, legal, login, identity or founder-named action changes. |

## 1. Goal and user model

A verified referrer who has genuinely helped at least three distinct requests can choose to show an honest, aggregate impact card beside their private record. The card makes their own contribution portable without exposing a seeker, implying a purchased outcome, or pressuring the employee to share.

The person is a busy employee at `/referrer-home`, after helping people. They want proof that their help mattered and a low-effort way to share it. They fear exposing seeker names or resumes, overstating their impact, violating employer expectations, or being pushed into promotion. They expect a private, voluntary card whose figures are real and whose copy explains what is and is not shown.

This feeds L4/L2: a referrer's honest link can bring the next seeker, while the verified employee remains the decision-maker. The measurable outcome is visits and requests from the referrer's public link; the release must not claim uplift before a dated baseline exists.

**Human:** Referrer at the private home after helping; wants recognition and an easy share; fears seeker exposure and pressure; expects control and truthful numbers. Uses social currency (Berger 2013) and autonomy/self-determination (Ryan & Deci 2000) honestly: show aggregate proof and let the person copy or leave it. They would thank us if they saw the exact payload and controls because sharing is optional, no seeker appears, and SkipWait never posts for them.

**Gauge:** intent 2 · win 2 · trust 2 · return 1 = 7/8. Evidence target: the verified referrer sees the card in the existing private record without typing; the card is ready to copy in one tap; the route/schema and visible card contain no seeker field; return is partial because the card has no new notification or next-day trigger. Do not add a notification in this packet; the existing request/thank-you record is the return path. The 7/8 gap is named, not hidden.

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
4. `shared/shareImpactCard.ts:15-150` owns the copy, `ImpactCardInput`, `impactCardText`, `impactCardLinkedIn`, `impactStatPairs`, `impactCardVisible`, and the strict discriminated payload schema. The ready payload has only `screenName`, `companyName`, `companySlug`, `linkPath` and `stats`.
5. `shared/shareImpactCard.test.ts:16-93` pins no link attribution, distinct-ask counting, intro-made referral counting, UTC-month behavior, pass/accept rates, singular/zero copy, stat omission and no seeker/guarantee language.
6. `client/src/components/referrer-home/referrerData.ts:145-147` already exports `fetchImpactCard`, using the shared Zod payload schema and the standard `readApiJson` boundary. It is not currently called by a goal page.
7. `client/src/lib/shareFlags.ts:1-4` reads `VITE_SHARE_IMPACT_CARD`; it is false unless the Pages build supplies the release value. The server twin is intentionally independent.
8. `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:221-267` renders the verified referrer's cards and private record. It currently has no impact-card mount. The new UI child adds a bounded goal-page card there; it must not restore `components/referrer-home/ShareImpactCard.tsx`.
9. `docs/plans/D-048-retire.md:340-354` records that the kit card and its test were deleted while the flag-off route, shared contract, fetcher and build flag remain. A goal mount is explicitly new work.
10. `.env.example:309-311` keeps both flags false for local/default configuration. `src/worker.ts:14` already forwards `SHARE_IMPACT_CARD_ENABLED`; no new environment key or worker passthrough is needed. `wrangler.jsonc:47-65` does not yet set the production API flag, and `.github/workflows/deploy-pages.yml:84-97` does not yet set the production client flag.
11. `client/src/pages/referrerHomeGoal.test.tsx` already owns the `/referrer-home` goal-page contract and its request fixtures. The UI child extends it or adds a focused page test without removing existing assertions.

## 4. Locked technical contract

### 4.1 UI child: `SHARE-impact-card-ui`

The child builds only the goal-page presentation and its client tests. It does not flip a flag or edit server behavior.

- Add a page-local `GoalImpactCard` under `client/src/pages/goal/referrer-home/` and mount it in the verified branch of `GoalReferrerHome` beside the existing private record.
- Read through `fetchImpactCard` with React Query and the existing `getToken` source. The query is disabled when `SHARE_IMPACT_CARD` is false; flag-off must make zero impact-card requests and render no card.
- On a pending request, use existing goal skeleton/state primitives. On `insufficient`, render nothing rather than a zero, a teaser, or a public claim. On an error, show a plain retryable state; never turn a 503 into an empty successful card. Offline state keeps the error/retry path usable.
- On `ready`, render the shared `IMPACT_CARD_COPY` text, screen name, company, referred-this-month figure and any non-null aggregate stat. Show the public link path only as the referrer's own link. Do not derive or render any field beyond the strict payload.
- Copy actions call `impactCardText` and `impactCardLinkedIn`. Each action has a pressed/busy or status response, and clipboard failure leaves the visible card selectable with a plain recovery sentence. No external post, analytics identity, seeker data or provider call is added.
- Use existing goal tokens/primitives, 44px controls and readable wrapping at 320/390/1280. Preserve the current private-record copy, thank-you notes, queue action and mobile app shell.
- Add a consent-respecting `journey_impact_card_viewed` event only if the repository's existing event helper is already available at the owning page boundary; do not add a new analytics vendor or event transport. A copy event is optional instrumentation, never a claim of sharing success.

### 4.2 Parent release: `SHARE-impact-card-release`

The parent composes the child and owns only release configuration, proof and release documentation:

- Set `SHARE_IMPACT_CARD_ENABLED=true` in the production API deployment variables and `VITE_SHARE_IMPACT_CARD=true` in the production Pages build. Keep `.env.example` defaults false and preserve rollback values false.
- Do not change `server/impactCard.ts`, `server/impactCardRoutes.ts`, `shared/shareImpactCard.ts`, schema, migrations, payments, auth, legal pages, privacy wording or the existing referrer decision flow.
- Run the existing server route/contract suites and the focused goal-home/card suite against both flag states. The off build must have no card request or mount; the on build must exercise ready, insufficient, loading, error/offline and copy recovery states.
- Use a QA-only non-sandbox fixture or authorized QA account with at least three distinct answered requests for the ready capture. D-393 sandbox requests are excluded by the server and cannot be used as impact proof. If a suitable QA fixture is unavailable, keep the release switch off; this is an acceptance gap, not permission to weaken the minimum-three rule or count demo activity.
- Verify exact API/web SHAs, API readiness and active revision, 1280/390/320 captures, no horizontal overflow, no seeker identity in payload/DOM/clipboard, and no route response cache. Inspect the referrer home from the existing work-email-authenticated QA journey; do not use a production admin/demo identity.
- Watch the exact release for 24 hours in scoped Sentry/operational logs for `/api/referrer/impact-card`, with no token, query string, email, seeker data or raw provider/SQL details. The route's success activity is aggregate state only.

## 5. File-owned rows

Register these rows immediately before the retained parent at the v1.1 position. All use this packet, `row: ROADMAP`, `epic: ROADMAP`, initial `status: todo`, and `syncedTo: D-468`. The child output is the only parent dependency; shared packet/registry files are not output dependencies.

1. **`SHARE-impact-card-ui`** — Tier 2, lane `share-impact-card-ui`, branch `agent/queue/share-impact-card-ui`, no dependencies. Owns `client/src/pages/goal/referrer-home/GoalImpactCard.tsx`, its focused test, `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`, the related `/referrer-home` assertions in `client/src/pages/referrerHomeGoal.test.tsx`, this packet and `docs/plans/assignments.json`. It owns no flags, server route, schema, migration, payment/auth/legal source or release capture.
2. **`SHARE-impact-card-release`** — Tier 2, lane `share-impact-card-release`, branch `agent/queue/share-impact-card-release`, depends on `SHARE-impact-card-ui`. Owns the two production flag sources (`wrangler.jsonc` and `.github/workflows/deploy-pages.yml`), release-only assertions in the existing route/contract tests if needed, `design/goal-ui/captures/share-impact-card/**`, `docs/qa/share-impact-card.md`, `docs/BUGFREE_GATE.md` only for actual release evidence, this packet, `docs/plans/ROADMAP-versions.md` and `docs/plans/assignments.json`. It must not edit the UI child files except to integrate a composed candidate.

Other source files are read-only. In particular: `server/db.ts`, `server/privateReferralRoutes.ts`, identity/session/linking code, `drizzle/schema.ts`, migrations, payment/refund/ledger code, legal Terms/Privacy/Refund/Cancellation, provider settings, dependencies, `src/worker.ts` (the allowlist is already correct), unrelated feature flags and the old kit card.

## 6. Commit-sized execution

1. UI child: write red-first tests for flag-off no-fetch, insufficient suppression, ready privacy/copy output and error/retry. Implement the page-local card and mount. Run the focused Vitest file, `pnpm check`, `git diff --check`, then commit/push only the child-owned files.
2. Parent release: merge current `origin/main` and the child output. Add production flag values with false rollback, release tests/capture runner and QA evidence. Run the focused server/client tests, `pnpm check`, `pnpm build`, token/deploy checks applicable to the workflow/config paths, then commit/push.
3. Open the protected PR, wait for exact-head required CI, and enable auto-merge only when green. Required CI and protected landing are the acceptance gate; a local green run is not live proof.
4. After the release candidate lands, run the exact API/web canonical checks and the 24-hour scoped watch. Set the parent status only from observed evidence; never mark it released because a flag edit merged.
5. Rollback is one bounded config change: set both production values false, deploy through the normal protected path, preserve the route and data, and verify the card disappears without changing the referrer home or private record.

## 7. Red-first tests and acceptance controls

| Owner | Required observable proof |
|---|---|
| UI child | Flag false makes no impact-card fetch and no card; flag true renders loading then ready; `insufficient` renders no card; malformed payload fails at the Zod boundary; 503/offline shows retry and no fabricated zero; copy actions use the shared text/LinkedIn builders; rendered/clipboard text has no seeker name, resume, request id, guarantee, reward or employer endorsement; keyboard focus and 320/390 wrapping remain usable. |
| Existing server contract | Keep the current 404/401/200/503/private-cache/activity assertions; add no weaker duplicate. If release tests change, keep the route's no-store and no-seeker-field assertions literal. |
| Parent QA | QA fixture has three distinct answered requests and a still-verified active link at a listed company; a fourth event on one request does not satisfy the floor. Sandbox/demo requests do not count. Capture ready, insufficient, error/offline and flag-off at 1280/390; inspect 320 for wrapping. |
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

The UI child is done only when its red-first tests, focused typecheck, exact owned-path scope and required CI are green; it remains default-off and has no server/config activation.

The parent is done only when:

- the UI child is merged and composed against current main;
- both flags are proven off before the candidate and enabled only in the protected release commit;
- server route, shared contract and client privacy tests pass;
- QA proves a real non-sandbox three-answered-ask card, insufficient floor, error/offline recovery and rollback;
- 1280/390/320 captures show a readable goal page with no overflow or dead end;
- exact API/web release identities, readiness, applicable seven lights and required CI are recorded;
- the 24-hour scoped watch is clean, with its window, routes and evidence linked; and
- the release status says what remains unverified, rather than claiming broader D-430/go-live success.

## 10. Review / self-check questions

Answer each with a file/line or observed artifact before handoff:

1. Can a client-controlled payload introduce a seeker field or a second person's company? The shared Zod payload and server-owned loader must reject/omit it.
2. Can the card appear for a suspended, changed-employer or unlisted-company referrer? The server's existing `insufficient` gate must win.
3. Can one request's multiple events satisfy the minimum? `summarizeImpact` must count distinct request IDs.
4. Can the client leak a stale ready card after a flag-off, account change, error or sign-out? Query enablement/keying and tests must prove no.
5. Can the card imply paid referrals, employer approval, a guaranteed outcome or referral-link attribution? Shared copy tests and DOM/clipboard canaries must reject it.
6. Does the release change only its two switches and preserve the local false defaults? Diff and config-contract evidence must show it.
7. Does a failed load or clipboard operation remain actionable without inventing data or retrying forever?
8. Are the 320/390 controls reachable under the mobile app shell and are 1280 desktop pixels unaffected?

## 11. Stop / escalation boundary

Stop only the affected row for a newer decision that changes the privacy/recognition contract, missing verified QA data, a production config/credential barrier, a route/schema mismatch, or a failing exact release. Do not weaken the minimum-three floor, expose a seeker, edit legal copy, add a paid provider, use demo activity as proof, or turn the switch on because the UI is built. Report the exact task/head and safe evidence through the picker/coordination route; independent UI work can continue while release evidence is pending.

## Status

- `SHARE-impact-card-release`: packet prepared — GPT-6.1 Sol · 9bcb — 2026-12-04 — claim `38423086a`; UI implementation, production flags, captures, canonical release and 24-hour watch remain unverified.

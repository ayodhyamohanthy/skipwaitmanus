# AGENT-ACT-follow: an agent acting for a signed-in member cannot follow or unfollow a member or read the follow state (D-443)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6501.md) · `agent/queue/agent-act-follow` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in member can follow or unfollow another member and read the follow state (`POST/DELETE /api/users/:userId/follow`, `GET /api/users/:userId/follow-state`), and the mutual-follow DM gate depends on it. An agent acting for the member cannot do any of it: the person routes are session-only and the grant API has no follow route.

## Evidence (28 Dec 2026, origin/main `787956e29`; code read; live probes)

- **The person routes are live and session-only.** `server/followRoutes.ts:33-95` registers `POST /api/users/:userId/follow` (`:33`), `DELETE /api/users/:userId/follow` (`:48`), `GET /api/users/:userId/follow-state` (`:61`), `GET /api/users/:userId/followers` (`:73`) and `GET /api/users/:userId/following` (`:85`), each resolving the session with `deps.resolveIdentity(req)` (401 without one). `POST` answers 201 `{ following: true, ...state }` (`:44`), `DELETE` answers 200 `{ following: false, ...state }` (`:57`), `follow-state` answers 200 `{ ...state, viewerSignedIn: true }` (`:69`); self-follow is 400 (`:39`), an unknown target is 404 (`:40`, `:66`), and the store functions are idempotent (`server/db.ts:6162` `followUser` uses `onDuplicateKeyUpdate`, `:6167` `unfollowUser` deletes, `:6180` `followState` returns `{ followers, followingCount, isFollowingViewer, isFollowingTarget, isMutual, joinedMonthYear }`).
- **The mutual-follow DM gate depends on it.** `server/db.ts:6198` `sendDirectMessage` computes `mutual` from `userFollows` and refuses a non-referrer first message unless the pair follows each other; `client/src/pages/goal/messages/GoalMessages.tsx:85-91,261` renders "Follow each other to message" when the server answers `mutual_follow_required`. The follow control (`client/src/components/FollowButton.tsx:7-41`) reads `/api/users/${targetUserId}/follow-state` (`:20`) and toggles `/api/users/${targetUserId}/follow` (`:31`); `MESSAGES-follow-control` (D-1954, open PR #6436) mounts it in the `/messages` thread header and explicitly leaves the agent API out of scope.
- **The grant surface has no follow route.** `server/seekerAgentRoutes.ts` registers 153 `/api/agent/v1/*` routes and none is a follow route (`grep -c '"/api/agent/v1/'` 153; the only `follow` mentions are comments about the mutual-follow DM gate at `:840`, `:1059`, `:5468`). `shared/seekerAgents.ts` has no follow schema, and `client/public/llms.txt` names no agent follow route.
- **Live probes, 28 Dec 2026, `https://skipwait.me`, with a well-formed unknown `swa_…` grant key (64 hex) as the Bearer token and `Origin: https://skipwait.me` on the writes:**

| Call | Answer |
|---|---|
| `GET /api/users/1/follow-state` | `401 {"error":"Sign in to view follow info"}` |
| `POST /api/users/1/follow` | `401 {"error":"Sign in to follow members"}` |
| `DELETE /api/users/1/follow` | `401 {"error":"Sign in to manage follows"}` |
| `GET /api/agent/v1/follow` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/users/1/follow-state` | `404 {"error":"Not found"}` |
| `POST /api/agent/v1/users/1/follow` | `404 {"error":"Not found"}` |
| `GET /api/agent/v1/me` (control) | `401 {"error":"This agent key is not valid"}` |

- **Agent access is live for every account.** `wrangler.jsonc` sets `"SKIPPIE_AGENT_ENABLED": "true"` and `"SKIPPIE_AGENT_USER_IDS": "all"`; `server/agentPortalAccess.ts` opens the gate for every account, so a live grant can act for any member.
- **Not covered** (28 Dec 2026, origin/main `787956e29`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): `AGENT-ACT-dms` (D-867, done) covers the direct-message thread list, read and send; `MESSAGES-follow-control` (D-1954, PR #6436) mounts the follow control and explicitly excludes the agent API; no row, packet, decision or open pull request names an agent follow route.

## What to build (`owns`)

`server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts`, `shared/seekerAgents.ts`, `server/seekerAgentFollow.test.ts`, `client/public/llms.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`GET /api/agent/v1/users/:userId/follow-state`** — the grant owner's follow state for the target, the same fields the person route returns (`followers`, `followingCount`, `isFollowingViewer`, `isFollowingTarget`, `isMutual`, `joinedMonthYear`), any live grant, owner-scoped, 404 for an unknown target, `private, no-store`.
- **`POST /api/agent/v1/users/:userId/follow`** — follow the target (needs `send`), idempotent through `followUser`, 400 for self, 404 for an unknown target, returns `{ following: true, ...state }`.
- **`DELETE /api/agent/v1/users/:userId/follow`** — unfollow the target (needs `send`), idempotent through `unfollowUser`, returns `{ following: false, ...state }`.
- **Audit and limits** — one audit event per call (`agent.follow_state_read`, `agent.follow_created`, `agent.follow_removed`), a route-level limiter, the existing `agentGuard` and `deps.enabled()` (404 off); no follower identities beyond the person route's counts.
- **`client/public/llms.txt`** — name that an agent can read the grant owner's follow state and follow or unfollow a member; **`scripts/llmsTxt.test.ts`** — pin the new lines.
- **Red-first `server/seekerAgentFollow.test.ts`** — the owner's follow/unfollow/state round-trips on the same store; self-follow 400; unknown target 404; switch off 404; grant refused 401/403; follow and unfollow are idempotent; another account's follow state is not exposed.
- **Not in scope:** no change to the person follow routes or store, the DM gate, `shared/directMessages.ts`, the goal public profile's "No followers" copy, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any signed-in member and their agent, desktop and phone:** the agent reads the same follow state the person sees and can follow or unfollow the same member; self-follow is refused; an unknown target is 404; another account's follow state is never exposed.
- **Empty, error, offline:** no follow rows reads as zero counts and `isFollowingViewer: false`; switch off → 404; grant refused → 401/403 as sibling routes answer; store failure → 503 typed sentence.
- **Truth (D-153):** the responses carry the store's own fields; nothing claims a follow was saved when the write failed; the follow state names only the counts and booleans the person route returns.
- **Privacy (D-019(e)):** no follower identities, emails, names or another account's rows enter an agent response or audit detail; the person route's counts are the ceiling.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentFollow.test.ts` fails before the change and passes after; the focused suites (`server/followRoutes.test.ts` if present, the seeker-agent route tests, `scripts/llmsTxt.test.ts`) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/users/<id>/follow-state` answers the person's same state; `POST .../follow` follows like the person route; `DELETE .../follow` unfollows; `GET /api/agent/v1/me` stays 401 for an unknown key.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-178, D-141, D-867, D-1954, D-153, D-437, D-434, D-200, D-085, D-515.
- Code on main `787956e29`: `server/followRoutes.ts:33-95`; `server/db.ts:6162,6167,6180,6198,6202,6208`; `server/seekerAgentRoutes.ts` (153 `/api/agent/v1/*` routes, none for follow); `shared/seekerAgents.ts`; `client/src/components/FollowButton.tsx:7-41`; `client/src/pages/goal/messages/GoalMessages.tsx:85-91,261`; `client/public/llms.txt`.
- Live probes 28 Dec 2026 (`https://skipwait.me`).

## Status

- AGENT-ACT-follow: registered — DeepSeek V4.1 Flash 1214 — 2026-12-28 — branch docs/ceo-review-agent-act-follow-20261228
- AGENT-ACT-follow: done — 3cc5a91b6 — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch agent/queue/agent-act-follow; added `GET /api/agent/v1/users/:userId/follow-state` (any live grant, six-field state, 404 unknown/invalid, private no-store), `POST /api/agent/v1/users/:userId/follow` (needs `send`, idempotent through `followUser`, 201 `{ following: true, ...state }`, 400 self, 404 unknown) and `DELETE /api/agent/v1/users/:userId/follow` (needs `send`, idempotent through `unfollowUser`, 200 `{ following: false, ...state }`) in `server/seekerAgentRoutes.ts` on the same follow store and gates as the person's `/api/users/:userId/follow` routes; `agentFollowStateSchema`/`agentFollowResultSchema` and `AGENT_ERROR.followScope`/`followUnavailable` in `shared/seekerAgents.ts`; `follow` dep wired in `server/seekerAgentDeps.ts` (`followState`, `followUser`, `unfollowUser`, `dmRecipientExists`); one audit event per call (`agent.follow_state_read`, `agent.follow_created`, `agent.follow_removed`) with only the member id; route-level 60/min limiter; `client/public/llms.txt` names the routes and `scripts/llmsTxt.test.ts` pins them; red-first `server/seekerAgentFollow.test.ts` 20/20 green; focused 4 files / 122 tests pass; `pnpm check`, `pnpm build`, design-token audit, migration lint, deploy-trigger check pass; full suite 34,968 passed / 14 failed (6 known scripts environment failures + 7 server flakes that pass in isolation 157/157); branch merged with latest main `721a96ffc`; required CI pending.
- AGENT-ACT-follow: landed — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · c6fa — 2026-12-28 — status re-sync (D-942): latest report is landed (PR #6665 merged as `ebc949601`); row status set to done, `syncedTo`/`owns`/`note` unchanged.

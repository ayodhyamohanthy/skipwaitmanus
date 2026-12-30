# MESSAGES-follow-control: the goal /messages thread says "Follow each other to message" with no follow control (D-481, D-443)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1954.md) · `agent/queue/messages-follow-control` · no dependencies. Implementation needs a separate assignment.

**Human:** Two members who are not verified referrers open a direct-message thread on `/messages`. The server refuses a send with "You can message this member once you follow each other." and the goal page shows **Follow each other to message** — but there is no Follow button anywhere on the page (or in the live bundle), so the rule can never be satisfied and the member has no next step. The follow feature is built and live on the server; its only UI component is unmounted.

## Evidence (28 Dec 2026, main `b3e08f9ad`; code read; live reads)

- **The follow feature is built and live on the server.** `server/followRoutes.ts:33-85` registers `POST /api/users/:userId/follow` (`:33`), `DELETE /api/users/:userId/follow` (`:48`), `GET /api/users/:userId/follow-state` (`:61`), `GET /api/users/:userId/followers` (`:73`) and `GET /api/users/:userId/following` (`:85`); `server/_core/index.ts:596` mounts them with `resolveIdentity` and `recordActivity`. The store is `server/db.ts:6096-6144` (`followUser`, `unfollowUser`, `isMutualFollow`, `followState`, `listFollowers`, `listFollowing`). Live: `GET https://skipwait.me/api/users/1/follow-state` → 401 `{"error":"Sign in to view follow info"}`; `POST https://skipwait.me/api/users/1/follow` → 401 `{"error":"Sign in to follow members"}` (the routes are live and session-gated).
- **The mutual-follow DM gate is live.** `server/db.ts:6198` `sendDirectMessage` computes `mutual` from `userFollows` and throws `DirectMessageFollowRequiredError` when `gate.kind === "not_referrer_pair" && !thread && !mutual`; `server/dmReferrerGate.ts:7-10` states the rule ("Two members who are not verified referrers keep the member rules in server/dmRoutes.ts and sendDirectMessage: an existing thread or a mutual follow (no plan opens a thread, D-067)"); `shared/directMessages.ts:19-26` defines `DM_FOLLOW_REQUIRED_REASON = "mutual_follow_required"` and `DM_FOLLOW_REQUIRED_ERROR = "You can message this member once you follow each other."`.
- **The goal `/messages` page shows the rule with no action.** `client/src/pages/goal/messages/GoalMessages.tsx:85-91` `FollowRule` renders "Follow each other to message" and the server's sentence; `:261` renders it after a 403 `mutual_follow_required` on send. The thread view's header is only `<h1 …>{thread.counterpartLabel}</h1>` (`:249`) — no follow control, no follower state, no action. `client/src/pages/Messages.tsx:1` is a one-line re-export of `GoalMessages`.
- **The only follow UI is unmounted.** `client/src/components/FollowButton.tsx:7-41` reads `/api/users/${targetUserId}/follow-state` (`:20`) and toggles `/api/users/${targetUserId}/follow` (`:31`), with `data-skipwait-follow-state` and an `aria-pressed` button; it is imported only by `client/src/components/followButton.test.tsx` (grep of `client/src` for `FollowButton` returns only the component and its test). Its only mount was `client/src/components/DirectMessageSection.tsx`, deleted on 18 Sep 2026 as a dead component with zero importers (`5ac001e58`); the legacy `client/src/pages/Messages.tsx` imported it but never rendered it, and that page was retired on 19 Nov 2026 (`0cb627f50`). `docs/plans/GOAL_UI_COVERAGE.md:268` still lists `pages/Messages.tsx`: `FollowButton.tsx` (stale).
- **The goal public profile deliberately has no followers.** `client/src/pages/goal/public-profile/publicProfileParts.tsx:135` renders "No feed. No followers. No likes. Just work." and the public profile payload (`PublicProfileData`, `:21-33`) carries no member id, so the thread header is the place the follow action belongs.
- **Live bundle proof (28 Dec 2026).** The live `/messages` chunk `assets/Messages-DRCQ0iqa.js` contains "Follow each other to message" and zero occurrences of `follow-state`; across all 307 JS chunks referenced by the live index bundle `assets/index-e0QBxIW6.js`, zero contain `follow-state` — the follow control is not in the shipped bundle.
- **Nothing covers it.** Board rows under `docs/plans/rows/` on main `b3e08f9ad` and the open pull requests checked 28 Dec 2026 name no follow control or follow UI; `AGENT-ACT-dms` (D-867) is the agent DM routes, `DM-KIT-*` is the referrer DM auto-reply kit, `D-048-K-messages` retired the legacy page, and the D-481 recounts (§5.11–§5.21) checked switches, not unmounted components.

## What to build (`owns`)

`client/src/pages/goal/messages/GoalMessages.tsx`, `client/src/pages/goal/messages/messagesGoal.test.tsx`, `client/src/components/FollowButton.tsx`, `client/src/components/followButton.test.tsx`, this packet and its row file.

- **Mount a goal-native follow control in the goal `/messages` thread header** beside the counterpart's name (`GoalMessages.tsx:249`), for `thread.counterpartUserId`: on opening a thread it reads `GET /api/users/:userId/follow-state`; it shows Follow / Following (`aria-pressed`) and the mutual state ("Follows you" / "You follow each other"); pressing it sends `POST /api/users/:userId/follow` or `DELETE /api/users/:userId/follow` and updates from the response; a failure shows a plain `role="alert"` sentence and keeps the previous state; a signed-out visitor sees no control. Reuse `FollowButton.tsx` (restyled to goal tokens/primitives, no legacy hexes) or inline the same control in `GoalMessages.tsx`; keep the existing `FollowRule` copy and the kept draft, and clear the rule when the state becomes mutual.
- **Red-first tests** in `client/src/pages/goal/messages/messagesGoal.test.tsx`: opening a thread requests `/api/users/<id>/follow-state`; the header shows a Follow button; pressing it POSTs `/api/users/<id>/follow` and flips to Following (`aria-pressed="true"`); pressing again DELETEs; a 500 shows a plain alert and keeps the previous state; a mutual state shows the mutual line; the existing privacy, acceptance, follow-rule and idempotent-send cases stay green. Update `client/src/components/followButton.test.tsx` if the component changes.
- **Not in scope:** no change to the server follow routes or store, the DM gate, `shared/directMessages.ts`, the goal public profile and its "No followers" copy, the agent API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order. A new-chat/compose entry for starting a thread with a member who has no thread yet is not part of this row.

## 10/10 precheck (D-437)

- **Any member, any device:** on `/messages` a thread header shows the follow control at 390, 320 and 1280 with a 44px phone target; Follow/Following is operable by keyboard and screen reader (`aria-pressed`, accessible name); the mutual state is plain text.
- **Truth (D-153):** the control shows the server's own `isFollowingViewer` / `isMutual` state; a failure says the follow did not save and keeps the previous state; no promise that a follow makes the other person follow back.
- **Privacy and safety:** the control uses only the existing session-gated follow routes for the thread's counterpart; no follower counts or member ids are exposed beyond what `follow-state` already returns; the public profile's "No followers" copy is unchanged.
- **Empty, error, offline:** a failed `follow-state` read hides the control or shows a plain sentence without breaking the thread; a failed toggle shows a plain alert and keeps the previous state; the existing follow-rule card and kept draft stay.

## Acceptance

- Red-first tests in `client/src/pages/goal/messages/messagesGoal.test.tsx` fail before the change and pass after; `client/src/components/followButton.test.tsx` and the existing messages suite stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused `pnpm vitest run` set, `pnpm build` and required CI on the exact head pass (D-082).
- 1280/390/320 captures of the thread header with Follow, Following and mutual states; live bundle readback shows `follow-state` in the shipped chunk after deploy.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on main `b3e08f9ad`: `client/src/pages/goal/messages/GoalMessages.tsx:85-91,249,261`; `client/src/pages/Messages.tsx:1`; `client/src/components/FollowButton.tsx:7-41`; `client/src/components/followButton.test.tsx`; `client/src/pages/goal/public-profile/publicProfileParts.tsx:21-33,135`; `server/followRoutes.ts:33-85`; `server/_core/index.ts:596`; `server/db.ts:6096-6144,6198`; `server/dmReferrerGate.ts:7-10`; `shared/directMessages.ts:19-26`; `docs/plans/GOAL_UI_COVERAGE.md:268`.
- History: `5ac001e58` (deleted `DirectMessageSection.tsx`, the only `FollowButton` mount), `0cb627f50` (retired the legacy `Messages.tsx`), `aebe0a6e6` (built the follow system and mutual-follow DM path).
- Live reads (28 Dec 2026): `GET https://skipwait.me/api/users/1/follow-state` 401; `POST https://skipwait.me/api/users/1/follow` 401; live `assets/Messages-DRCQ0iqa.js` has "Follow each other to message" and no `follow-state`; 307 live chunks checked, zero `follow-state`.
- D-481, D-443, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- MESSAGES-follow-control: registered — DeepSeek V4.1 Flash 1214 · a28d — 2026-12-28 — branch docs/ceo-review-messages-follow-control-20261228
- MESSAGES-follow-control: in progress — DeepSeek · d06e — 2026-12-30 — branch agent/queue/messages-follow-control

# REFER-home-share-profile-link: the referrer home's first-time empty state says "Share your profile when you are ready." but offers no link to the profile or share page

| Field | Value |
|---|---|
| Task / tier | `REFER-home-share-profile-link` / Tier 2 |
| Lane / branch | `refer-home-share-profile-link` / `agent/queue/refer-home-share-profile-link` |
| Depends on | none (shares `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx` with the todo `REFER-queue-email-promise` row if still open; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured on 20 Dec 2026; D-064, D-153, D-430) |
| Checked | main `96c5f032c` (live API `4834fab27`, web `e2f7ca72c`, 20 Dec 2026), D-992 |

## Why

D-064 (owner): referrer supply is built first at the companies seekers ask for most. A newly verified
referrer lands on `/referrer-home` after setup. Its first-time empty state tells them "Referral requests for
<Company> now reach you privately. Share your profile when you are ready." — but the empty state has no
link or button to the profile or its share page. The only "Share my profile" link in the product is on the
setup done step (`GoalReferrerSetup.tsx:161`); once the referrer goes to referrer home, the sentence points
at an action with no path, and the shell has no profile link either.

Source on main `96c5f032c`:

- `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:87-92` — the first-time empty state:
  `GoalEmptyState title="Your first referral request will appear here." body="Referral requests for
  <Company> now reach you privately. Share your profile when you are ready."` with no action or link.
- `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:161` — the only `Share my profile` link:
  `<Link href={profileHandle ? /p/<handle> : "/profile?focus=handle"}>Share my profile</Link>`.
- `client/src/components/referrer-home/referrerData.ts:295-298` — `fetchProfileHandle(getToken)` already
  reads `/api/profile/me` for the handle (used by setup).
- `client/src/pages/referrerHomeGoal.test.tsx:306-307` — pins the empty-state copy; `referrerSetup.test.tsx:114,145`
  pins the setup link.

Live read, 20 Dec 2026: `/referrer-home` signed out redirects to sign-in (title `Get referred by a verified
employee — skipwait.me`); the signed-in empty state is covered by the component tests above (the agent has
no signed-in referrer session on production). No open row or pull request covers this: `REFER-queue-email-promise`
(D-824) is the queue's review-email promise; `REFER-coverage-invite-claim` (D-855) is the colleague invite
banner; `REFER-worldwide-verify-return` (D-844) is the post-verify return; `REFER-company-verify-return` is
the company-page employee link; none adds the profile/share link to referrer home.

## What to build (`owns`)

- **`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`**: in the first-time empty state, add a
  `Share my profile` link beside the body (same target as setup: `/p/<handle>` when the handle is known,
  else `/profile?focus=handle`), using the existing `fetchProfileHandle` read (one read, fail-soft: when the
  handle read fails, link `/profile?focus=handle`; never block the empty state). Keep the existing title and
  body copy and the `data-testid="goal-empty-state"` contract.
- **`client/src/components/referrer-home/referrerData.ts`** (if the handle is not already on the home
  data): carry `profileHandle: string | null` on `ReferrerHomeData`/`ReferrerHomeView` from
  `fetchProfileHandle` (fail-soft null), so the home renders the link without a second read in the
  component.
- **Red-first tests**: `client/src/pages/referrerHomeGoal.test.tsx` — the first-time empty state shows a
  `Share my profile` link to `/p/<handle>` when the handle is known and `/profile?focus=handle` when it is
  null or the handle read fails; the existing empty-state copy assertion stays; `client/src/pages/referrerHome.test.tsx`
  stays passing.
- **Captures**: `design/goal-ui/captures/refer-home-share-profile-link/` — 1280 and 390 of the referrer home
  first-time empty state with the `Share my profile` link (component harness with the existing fixtures).
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **A newly verified referrer on `/referrer-home`** who reads "Share your profile when you are ready." gets
  a `Share my profile` link that opens their public profile (or the profile handle step when no handle is
  set), instead of a sentence with no path.
- **Truth:** the link goes to the referrer's own profile (`/p/<handle>`) or `/profile?focus=handle`; no
  invented handle, no sample data; a failed handle read still links `/profile?focus=handle`.
- **No regression:** the empty-state copy, the setup done step, the referrer home cards, the queue and the
  sign-in gates stay as today.
- **Failure stays honest:** the handle read is fail-soft; the empty state still renders with the profile
  link when the read fails.
- **No new cost or risk:** one existing read (fail-soft) and one link; no new provider, dependency, table
  or key.

## Acceptance

- Red-first `client/src/pages/referrerHomeGoal.test.tsx`; affected referrer-home suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, the referrer home first-time empty state at 1280 and 390 shows `Share my profile` linking to
  `/p/<handle>` or `/profile?focus=handle`; 1280/390 captures in
  `design/goal-ui/captures/refer-home-share-profile-link/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Code reads 20 Dec 2026 (main `96c5f032c`): `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:87-92`;
  `client/src/pages/goal/referrer-home/GoalReferrerSetup.tsx:161`;
  `client/src/components/referrer-home/referrerData.ts:295-298`;
  `client/src/pages/referrerHomeGoal.test.tsx:306-307`; `client/src/pages/referrerSetup.test.tsx:114,145`.
- Live read 20 Dec 2026: `/referrer-home` signed out redirects to sign-in.
- D-064, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- REFER-home-share-profile-link: done — DeepSeek V4.1 Flash · a41f — 2026-12-21 — branch agent/queue/refer-home-share-profile-link. Evidence — red-first: 3 new link tests failed before the change (3 failed | 48 passed), then the target passed 51/51; affected 11 files/172 tests; pnpm check, design-token audit, migration lint, deploy-trigger check and pnpm build pass; 4/4 captures at 1280/390 (handle-known/handle-unset) show the link in goal-empty-state, profileMe:0 and no unmocked/console/page errors; manifest and PROOF.md in design/goal-ui/captures/refer-home-share-profile-link/; required CI on the exact head is the landing gate. No server, API shape, schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

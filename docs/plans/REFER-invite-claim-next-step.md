# REFER-invite-claim-next-step: the /r/:token invite page dead-ends after a referrer claims the request

| Field | Value |
|---|---|
| Task / tier | `REFER-invite-claim-next-step` / Tier 2 |
| Lane / branch | `refer-invite-claim-next-step` / `agent/queue/refer-invite-claim-next-step` |
| Packet | `docs/plans/REFER-invite-claim-next-step.md` |
| Checked | main `a18e50931`, D-1001 |
| Depends on | none |

## Why

The seeker's one-time private invite link (`/r/:token`, D-090 BYOR, `BYOR_LINK_ENABLED=true`)
is the direct supply loop for a company with no verified referrer: the seeker sends it to one
colleague, who signs in with a work email and takes the referral request. `AskInviteLink`
(`client/src/pages/AskInviteLink.tsx`) renders the landing, the claim and the outcome, and
both post-claim states dead-end:

- **After a successful claim** (`claimOutcome` set, `:223-225`): the page shows "You have a
  next step." and `claimOutcomeCopy` (`:68-72`) — "You have this referral request. It is now in
  your company inbox." / "This referral request is held for you. No credit was available, so it
  has not been delivered yet." / "This referral request is reserved for you and will be
  delivered when you have room." — with no link or button anywhere except the brand lockup.
- **On a revisit** (`invite.state === "claimed_by_you"`, `:227,241,246`): the page shows "You
  have this referral request. Finish it when you are ready." (`shared/askInvites.ts:86`) and
  renders the claim block only for `invite.state === "open"` (`:246`), so there is no action.

The referrer's next step exists: `/inbox` (the referrer's inbox, whose next step opens the
request) and `/queue` (the referral queue, where the at-capacity empty state offers **Open
referral capacity**). The sibling `/request-share/:token` page already gives the referrer a
next step on its outcome ("Open your inbox" → `/inbox`, `client/src/pages/RequestShare.tsx:165`).
The tests pin the copy and "without offering another claim" (`client/src/pages/AskInviteLink.test.tsx:123-130,162-170`)
but never a next-step link.

A colleague who just claimed the request is at the highest-intent moment of the supply loop;
the page tells them the request is in their inbox and offers no way to open it (D-153 zero
dead ends, D-437, D-064).

## What to build (`owns`)

- **`client/src/pages/AskInviteLink.tsx`**:
  - On the `claimOutcome` view (`:223-225`), add the next-step link: a primary `GoalButton`
    `asChild` link to `/inbox` labelled "Open your inbox" for `delivered` and `held`; for
    `reserved` a primary link to `/queue` labelled "Open your referral queue" (where the
    at-capacity empty state offers "Open referral capacity"), or both links. Keep the existing
    copy and `role="status"` line unchanged.
  - On the `claimed_by_you` state (`:227-257`), add a primary link to `/inbox` labelled "Open
    your inbox" (the request is in the referrer's inbox when delivered; when reserved, the
    queue is where capacity is opened — a `/queue` link is also acceptable). Keep the state
    copy and the no-claim-button rule.
  - Keep the terminal states (`used`, `expired`, `revoked`, `closed`, `unavailable`) and the
    `open` state unchanged.
- **`client/src/pages/AskInviteLink.test.tsx`** (red first): add cases for the `delivered`,
  `held` and `reserved` claim outcomes showing the next-step link (`/inbox` or `/queue`), and
  for the `claimed_by_you` landing showing the next-step link; the existing copy and
  no-claim-button assertions stay unchanged.
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1339-REFER-invite-claim-next-step.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price,
money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** after taking a private invite request, the page gives
  one clear next step to the inbox/queue instead of a dead end; a returning claimer sees the
  same next step.
- **Truth:** the link goes to the page that actually holds the request or the capacity control;
  no claim button is offered for `claimed_by_you`.
- **Known states unchanged:** terminal states and the `open` landing keep today's copy and
  actions.
- **No new cost or risk:** two links and their tests.

## Acceptance

- Red-first `client/src/pages/AskInviteLink.test.tsx`; affected invite suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI
  green on the exact head (D-082).
- After deploy, a signed-in referrer who claims a `/r/:token` invite sees the next-step link to
  `/inbox` (delivered/held) or `/queue` (reserved), and a returning claimer sees the next-step
  link on the `claimed_by_you` state.
- No schema, migration, switch, environment key, dependency, price, money, login method,
  identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `a18e50931`): `client/src/pages/AskInviteLink.tsx:68-72,96-101,223-257`;
  `shared/askInvites.ts:84-92`; `client/src/pages/AskInviteLink.test.tsx:117-130,162-170`;
  `client/src/pages/RequestShare.tsx:165`; `server/askInvites.ts:310-380`;
  `server/db.ts:3680-3720`; `wrangler.jsonc:102`; `.github/workflows/deploy-pages.yml:102`.
- D-064, D-090, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-invite-claim-next-step: todo — registered by CEO review (D-1001) — 2026-12-21.

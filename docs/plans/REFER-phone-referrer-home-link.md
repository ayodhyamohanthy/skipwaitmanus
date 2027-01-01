# REFER-phone-referrer-home-link: on a phone a verified referrer has no navigation link to /referrer-home

| Field | Value |
|---|---|
| Task / tier | `REFER-phone-referrer-home-link` / Tier 2 |
| Lane / branch | `refer-phone-referrer-home-link` / `agent/queue/refer-phone-referrer-home-link` |
| Packet | `docs/plans/REFER-phone-referrer-home-link.md` |
| Checked | main `194643ed1`, D-894 |
| Depends on | none |

## Why

`/referrer-home` is the verified referrer's desk home: the waiting list, private thank-you notes,
the colleague invite card, the referral link panel, the DM kit, the impact card, pause/resume,
Open to referrals cards and candidate search (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`).
On desktop the 240px sidebar gives a verified referrer a "Refer" item that opens `/referrer-home`
(`client/src/components/goal/nav.ts:23` `GOAL_SIDEBAR_EXTRAS.refer.verifiedHref = "/referrer-home"`,
rendered at `client/src/components/goal/GoalShell.tsx:249-256`). On a phone that item has no
counterpart:

- `client/src/components/goal/nav.ts:29-33` — `goalNavFor(verifiedReferrer)` returns only
  `[find, wall, asks, queue, inbox]`; there is no refer item in `GOAL_NAV`.
- `client/src/components/goal/GoalShell.tsx:343-359` — the phone bottom bar maps `items`
  (`goalNavFor`) plus `GoalMoreMenu`; no `/referrer-home` link.
- `client/src/components/goal/GoalMoreMenu.tsx:15-20` — the More menu lists Help & safety, Terms,
  Privacy, Support (plus notifications, install, feedback and appearance); no referrer home.
- `client/src/components/AccountMenu.tsx:81-93` — `ReferrerMenuItems` renders only "My Company
  Inbox" (`/inbox`), "My impact" (`/referrer/impact`) and "Share a referral drive" (`/drives/new`,
  added by `ENTRY-live-pages`, D-891); no referrer home.
- `client/src/components/goal/SignedInAs.tsx:96-101` — `roleSwitchFor` shows "Go to asking"
  (`/explore`) on every referrer surface (`/queue`, `/inbox`, `/referrer`, `/verify`,
  `/post-opportunity`), so the account menu's only switch link on those pages leads away from the
  referrer side; "Go to referring" (`/referrer-home`) appears only on a non-referrer surface.
- `client/src/components/goal/SignedInWelcome.tsx` — the welcome line is one-time per sign-in, not
  persistent navigation.
- `client/src/pages/MyCompanyInbox.tsx:341-345` — the queue header links Impact (`/referrer/impact`)
  and Settings (`/referrer?view=setup`); `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:47`
  renders `GoalWorkspaceNav` (Overview `/referrer`, Request queue `/queue`, Setup & capacity
  `/referrer?view=setup`); neither links `/referrer-home`.

What a referrer hits on a phone: after signing in they land on `/referrer-home`, then move to
`/queue` or `/inbox`; from there the bottom bar has Find, Referrals offered, My referrals, Queue,
Inbox and More, and the avatar menu offers My Company Inbox and My impact. There is no direct way
back to `/referrer-home` (waiting list, thank-you notes, colleague invite, referral link, DM kit,
impact card, pause/resume, open candidates, candidate search) except a two-step detour through the
seeker side (avatar → Go to asking → `/explore` → avatar → Go to referring) or typing the URL.
Desktop keeps the sidebar "Refer" item, so the gap is phone-only.

No open row or pull request covers it: `REFER-verify-company-search` (D-887) is the `/verify`
company picker, `REFER-conversation-rules` (D-886) is rules on the conversation page,
`REFER-email-review-rules` (open PR #4026) is the review-email rules summary, `REFER-home-public-ref`
(D-879) is the home ref format, `REFER-impact-verify-link` (D-882) is the impact page verify link,
`ENTRY-live-pages` (D-891, landed `194643ed1`) added account-menu entries for `/referral-proof`,
`/verified-history` and `/drives/new` but not `/referrer-home`, and `SHELL-sidebar-240` (D-477) is
the desktop sidebar (board and open PRs checked 20 Dec 2026).

## What to build (`owns`)

- **`client/src/components/AccountMenu.tsx`**: in `ReferrerMenuItems` (the server-verdict gate for
  `verified` and `code_required`), add a `MenuItem` labelled "Referrer home" that navigates to
  `/referrer-home` (use an already imported icon such as `Users` or `BriefcaseBusiness`), beside
  "My Company Inbox", "My impact" and "Share a referral drive". Keep the existing gate, order of the
  other items and every other menu entry unchanged. This gives phone and desktop one direct entry
  without adding a seventh slot to the phone bottom bar at 320px.
- **`client/src/components/accountMenu.test.tsx`** (red first): a server-verified referrer sees
  "Referrer home" and selecting it lands on `/referrer-home`; an unverified account (and a failed
  access check) does not see it; the existing "My Company Inbox", "My impact" and sign-out tests
  stay green.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

Keep the phone bottom bar's five tabs plus More unchanged, and keep every other menu item, copy,
API call and route unchanged. No server, API shape, schema, migration, switch, environment key,
dependency, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on a phone or desktop:** the avatar menu offers "Referrer home" on every signed-in
  screen, so the desk home is one tap away from `/queue`, `/inbox` and `/referrer/impact`.
- **Truth:** the entry appears only when the server verdict says verified or code_required, the
  same gate as "My Company Inbox" and "My impact" (D-153 zero dead links).
- **Keyboard and screen reader:** a normal Radix menu item with its accessible name; focus and
  Escape behavior are unchanged.
- **No new cost or risk:** one client menu item; no fetch, no layout change at 320px.

## Acceptance

- Red-first `client/src/components/accountMenu.test.tsx`; affected account-menu suites pass;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, a signed-in verified referrer at 390 opens the avatar menu on `/queue` and reaches
  `/referrer-home` in one tap; 1280 keeps the sidebar "Refer" item and the menu entry.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 20 Dec 2026 (main `194643ed1`): `client/src/components/goal/nav.ts:20-33`;
  `client/src/components/goal/GoalShell.tsx:249-256,341-361`;
  `client/src/components/goal/GoalMoreMenu.tsx:15-20`;
  `client/src/components/AccountMenu.tsx:81-93`;
  `client/src/components/goal/SignedInAs.tsx:90-101`;
  `client/src/components/goal/SignedInWelcome.tsx`;
  `client/src/pages/MyCompanyInbox.tsx:341-345`;
  `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:47`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx`.
- D-477, D-435, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-phone-referrer-home-link: in progress — new-provider-19/deepseekv4.1-flash-1214 · a289 — 2026-12-20 — branch agent/queue/refer-phone-referrer-home-link.
- 20 Dec 2026 (new-provider-19/deepseekv4.1-flash-1214 · a289): implemented in 00ca1bd6b — `client/src/components/AccountMenu.tsx` `ReferrerMenuItems` renders a "Referrer home" `MenuItem` (`/referrer-home`) beside "My Company Inbox", "My impact" and "Share a referral drive", under the same server-verdict gate (`verified` / `code_required`). Red-first `client/src/components/accountMenu.test.tsx` (2 new: verified referrer sees it and lands on `/referrer-home`; unverified and failed-check accounts do not) pass; accountMenu 21/21 and related account-menu/shell/boundary suites 186/186 pass. `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` pass; full vitest 27,568 passed / 70 skipped with 7 failures that pass alone (3 known macOS script flakes: branchHygiene, syncClone, syncTidy; 4 load flakes: locationRoutes, opportunityRoutes, preAcceptQuestion x2). Live readback pending the merge and deploy.
- 20 Dec 2026: registered by CEO review (D-894) — 2026-12-20.

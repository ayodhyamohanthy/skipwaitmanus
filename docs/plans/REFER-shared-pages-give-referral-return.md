# REFER-shared-pages-give-referral-return: the shell's Give a referral link on /inbox and /conversation/:id drops the page's return target

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2600000.md) · `agent/queue/refer-shared-pages-give-referral-return` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-out referrer on `/inbox` or a `/conversation/:id` link has two ways into the work-email door on the same screen: the page's own "sign in with your work email" link keeps the page (`/refer?returnTo=%2Finbox`, `/refer?returnTo=%2Fconversation%2F999999%3Ffrom%3Dinbox`), while the shell's **Refer** (desktop rail) and **Give a referral · Work email only** (phone bar) control opens bare `/refer` with no `returnTo`. After the work-email sign-in they land on `/referrer-setup` instead of the inbox or conversation they came from.

## Evidence (30 Dec 2026, origin/main `4917c61c7e4db94c86271d6ee2261f9824fa8e7b`; live API `6745e7a5672786eda5bf76f079957145a4bb7ee0`, web `42454bf71d44a64673b6dadcd80efdc34e3463f7`; live Playwright probes ~17:45 UTC at 390x844 and 1280x840, signed out)

| Page (signed out) | Shell give-referral link(s) `[data-testid="goal-give-referral"]` | Page's own work-email link |
|---|---|---|
| `/inbox` (HTTP 200) | `/refer` (both widths: rail **Refer** and phone **Give a referral · Work email only**) | `/refer?returnTo=%2Finbox` |
| `/conversation/999999?from=inbox` (HTTP 200) | `/refer` (both widths) | `/refer?returnTo=%2Fconversation%2F999999%3Ffrom%3Dinbox` |
| `/conversation/999999` (HTTP 200) | `/refer` (both widths) | `/refer?returnTo=%2Fconversation%2F999999` |
| `/queue` (HTTP 200, control referrer surface) | `/refer?returnTo=%2Fqueue` | — |

- **What the shell code does.** `client/src/components/AppShell.tsx:56` computes `onReferrerSurface = isReferrerSurfaceLocation(path, search)`; `:61` computes `referrerDoorHref = referDoorHref(referrerDoorReturnTo(...))`; `:117` passes `giveReferralHref={onReferrerSurface ? referrerDoorHref : undefined}` to `GoalShell`; `GoalShell.tsx:208` defaults `giveReferralHref = REFER_DOOR_ROUTE` (`/refer`), rendered as the rail **Refer** link (`:307`) and the phone bar **Give a referral · Work email only** link (`:367`), both `data-testid="goal-give-referral"` (`:109`, `:124`).
- **Why these two pages fall through.** `isReferrerSurfacePath` (`client/src/lib/referrerSignIn.ts:205-206`) matches `/queue`, `/referrer`, `/verify`, `/post-opportunity`, `/drives/new` and `/verified-history` only; `STANDALONE_REFERRER_PAGES` (`:74-83`) names neither `/inbox` nor `/conversation`; `referrerDoorReturnTo` (`:182`) has no branch for them and returns `/referrer-setup`. `/inbox` (`client/src/App.tsx:347`, `UnifiedInbox` → `GoalInbox`) and `/conversation/:requestId` (`App.tsx:302`, `ReferralConversation` → `ConversationSignInGate` inside `GoalAppShell`, `SeekerConversation.tsx:341`) are therefore `onReferrerSurface === false`, and AppShell passes no `giveReferralHref`.
- **The same screens already keep the page on their own referrer links.** `GoalInbox.tsx:158` renders "Give referrals? You can `<a href={referDoorHref("/inbox")}>`sign in with your work email`</a>`." → `/refer?returnTo=%2Finbox`; `SeekerConversation.tsx:336-339,352,362` builds `conversationPath = pathname + search` (D-716: "keep the exact conversation URL (with its ?from=inbox) so the work-email sign-in comes back to it") and `workEmailHref = referDoorHref(conversationPath)` → `/refer?returnTo=%2Fconversation%2F999999%3Ffrom%3Dinbox`.
- **What the lost target costs.** `GoalSignInPage` reads the door's `returnTo` and lands the referrer there after work-email sign-in; with the bare `/refer` link the destination is the `/referrer-setup` default, so a referrer who opened a conversation link (`/conversation/<id>?from=inbox`, the path D-716 preserves for sign-in) or their `/inbox` and then tapped the prominent shell give-referral control ends the sign-in on the setup wizard instead of the inbox or the waiting conversation.
- **No test pins it.** `client/src/components/appShell.test.tsx` covers the header Sign in and referrer-surface links (D-1322/D-1340); `goalAppShell.giveReferral.test.tsx` covers GoalAppShell; no test names the shell give-referral href on `/inbox` or `/conversation/:id`.
- **Not covered** (30 Dec 2026, origin/main `4917c61c7e`; `docs/plans/rows/`, `docs/decisions/` and the open pull requests' files checked): D-1340 and D-1378 cover the give-referral return on referrer surfaces only ("seeker surfaces keep today's /refer"); D-1322 covers the AppShell header Sign in on non-referrer routes (fixed: header Sign in on `/inbox` is `/sign-in?returnTo=%2Finbox`); D-1281/D-1356/D-1362/D-1375/D-1389/D-1391 cover `/referrer`, `/queue`, `/verify`, standalone pages and `/invite`; D-716 is the conversation page's work-email sign-in return; open PRs #4852, #4161 and #5315 touch shell/sign-in files for unrelated rows; no row, packet, decision, PR or open issue names the shell give-referral link on `/inbox` or `/conversation/:id`.

## What to build (`owns`)

`client/src/lib/referrerSignIn.ts`, `client/src/lib/referrerSignIn.test.ts`, `client/src/components/AppShell.tsx`, `client/src/components/appShell.test.tsx`, this packet and its row file.

- **`client/src/lib/referrerSignIn.ts`** — add `sharedPageReferrerReturnTo(currentPath): string | null` beside the sibling return helpers, guarded by `safeReturnTo`: `/inbox` (query and hash dropped) → `/inbox`; `/conversation/<n>` where `<n>` is a positive safe integer in base-10 digits (`referDoorRequestId`'s acceptance) → `/conversation/<n>`, keeping `from=inbox` only when the query's `from` is exactly `inbox` (the D-716/D-853 URL that returns the referrer to the Inbox) and dropping every other query parameter and the hash; any other path (including `/requests`) or unsafe value → `null`.
- **`client/src/components/AppShell.tsx`** — keep `giveReferralHref={onReferrerSurface ? referrerDoorHref : undefined}` for referrer surfaces and seeker routes as today; when `onReferrerSurface` is false and `sharedPageReferrerReturnTo(`${path}${search}`)` is non-null, pass `referDoorHref(thatReturn)` as `giveReferralHref`, so the rail **Refer** and phone bar **Give a referral · Work email only** on `/inbox` and `/conversation/:id` open the same door with the same return target as the page's own work-email link.
- **Red-first tests:** in `client/src/lib/referrerSignIn.test.ts` (`/inbox` → `/inbox`, `/inbox?x=1#h` → `/inbox`, `/conversation/12` → `/conversation/12`, `/conversation/12?from=inbox` → `/conversation/12?from=inbox`, `/conversation/12?from=other&x=1` → `/conversation/12`, `/conversation/abc` → `null`, `/conversation/0` → `null`, `/requests` → `null`, `//evil.example/inbox` → `null`) and in `client/src/components/appShell.test.tsx` (signed out on `/inbox` and `/conversation/12?from=inbox`, the shell's `goal-give-referral` link points at `/refer?returnTo=%2Finbox` / `/refer?returnTo=%2Fconversation%2F12%3Ffrom%3Dinbox`; `/requests` and a seeker route keep bare `/refer`; `/queue?request=7` and `/referrer?request=901` unchanged).
- **This packet** and its row file.

**Not in scope:** the AppShell header **Sign in** on shared pages (already keeps the page through `signInRedirectTarget`, D-1322), the pages' own inline work-email links (`GoalInbox.tsx:158`, `SeekerConversation.tsx:352,362`), `/requests` and every other seeker surface (D-1340: "seeker surfaces keep today's /refer"), the referrer surfaces' give-referral return (D-1340/D-1378, done), `GoalShell.tsx` defaults and `GoalAppShell.tsx`, `referrerDoorReturnTo`'s existing branches, the login rule (work-email only, D-030/D-494), or any route, API, server, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any signed-out referrer on a shared page:** the shell's give-referral link and the page's own work-email link open the same door with the same return target on `/inbox` and `/conversation/:id`; after the work-email sign-in the referrer lands on the inbox or the conversation (with `?from=inbox` kept).
- **Truth (D-153):** two links on one screen no longer promise different destinations; no new copy.
- **Any phone / any device:** same href at 390 and 1280; no layout or control change.
- **Privacy and login rule:** the door still opens the work-email sign-in only (D-030/D-494); no account, token, scope or data change; no request content is revealed by the link.
- **Empty, error, offline:** invalid or unknown paths return `null` and keep today's `/refer`; no new fetch, runtime state or error path.

## Acceptance

- Red-first `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx` fail before and pass after; existing `client/src/components/goal/goalAppShell.giveReferral.test.tsx` and the shell tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on `client/src/lib/referrerSignIn.test.ts` and `client/src/components/appShell.test.tsx`, `pnpm build`, and required CI on the exact head pass (D-082).
- Readback once released at 390 and 1280, signed out: on `/inbox` and `/conversation/<id>?from=inbox` the shell's `goal-give-referral` link carries the same `returnTo` as the page's own work-email link; `/requests`, `/queue` and other surfaces unchanged.
- No change to the AppShell header Sign in, the pages' own inline links, `/requests` or other seeker surfaces, referrer surfaces, the login rule, account access, routes, API, server, schema, migration, switch, environment key, dependency, price, money, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `4917c61c7e`: `client/src/components/AppShell.tsx:56,61,117`; `client/src/components/goal/GoalShell.tsx:109,124,208,307,367`; `client/src/lib/referrerSignIn.ts:74-90,182,205-206`; `client/src/pages/goal/inbox/GoalInbox.tsx:158`; `client/src/pages/conversation/SeekerConversation.tsx:336-339,341,352,362`; `client/src/App.tsx:302,347`.
- Live probes, 30 Dec 2026 ~17:45 UTC, 390x844 and 1280x840, signed out: href table above; live API `6745e7a5672786eda5bf76f079957145a4bb7ee0`, web `42454bf71d44a64673b6dadcd80efdc34e3463f7` (builtAt `2026-12-30T17:27:30.568Z`).
- Decisions: D-2600000, D-716, D-853, D-1322, D-1340, D-1378, D-1281, D-1356, D-1362, D-1375, D-1389, D-1391, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- REFER-shared-pages-give-referral-return: todo — registered by CEO review (D-085, D-515 stand-in, referrer journey focus: sign-in) — 30 Dec 2026, origin/main `4917c61c7e4db94c86271d6ee2261f9824fa8e7b`.

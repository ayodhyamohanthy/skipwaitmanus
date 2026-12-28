# REFER-invite-copy-false-copied: the personal invite link's copy button says "Copied" even when the clipboard write failed

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-3002.md) · `agent/queue/refer-invite-copy-false-copied` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer opens `/invite?mode=invite` ("Invite someone inside.") to send their personal invite link to a colleague. They tap the copy button beside the link. The page says "Copied" for a moment, so they paste into their message — and nothing is there, because the browser refused the clipboard write. The link is still visible on the page, but the page told them it had been copied. Every other copy control in the product (company coverage invite, colleague invite card, one-time ask invite, referral link panel) already says plainly when the copy failed; this one claims success.

## Evidence (28 Dec 2026, origin/main `e63838ee2`; code read and a jsdom probe)

- **The copy path flashes unconditionally.** `client/src/pages/goal/invite/GoalInvite.tsx:108-150` `InvitePanel` holds `copied` (`:110`), `flash()` sets it true and clears it after 1.5 s (`:117`), and `shareOrCopy` (`:119-127`):
  - when `canShare` (`:118`, `typeof navigator.share === "function"`): `try { await navigator.share(...) } catch { /* share sheet dismissed */ } return;` (`:121-123`);
  - otherwise: `try { await navigator.clipboard.writeText(link); } catch { /* clipboard unavailable: the link stays visible to copy by hand */ } flash();` (`:125-126`). `flash()` sits after the `try/catch`, so a missing `navigator.clipboard`, a missing `writeText`, or a rejected write still sets `copied` true.
- **What the user sees.** The icon button (`:142`) is labelled "Copy invitation link" when `canShare` is false and calls `shareOrCopy`; `:144` renders `{copied ? <p role="status" className="text-g-meta text-g-ink-3">Copied</p> : null}`. A referrer on a browser where clipboard write fails sees "Copied" for 1.5 s and pastes an empty clipboard.
- **The existing test passes on the bug.** `client/src/pages/goal/invite/goalInvite.test.tsx:197-210` stubs only `fetch`, clicks "Copy invitation link" (`:203`) and expects "Copied" (`:204`). jsdom has no `navigator.clipboard`, so the click takes the `catch` branch and `flash()` still shows "Copied". Probe on origin/main `e63838ee2` (temporary test, removed): rendered the real page with `navigator.clipboard` undefined, clicked "Copy invitation link", "Copied" appeared (1/1 passed).
- **Every sibling copy control reports failure honestly.** `CoverageInviteSheet.tsx:35-45` sets "Copy isn’t available here. The link is still visible above so you can select it."; `ColleagueInviteCard.tsx:44-57` sets "We could not copy the link. Copy the link below instead."; `AskInviteSheet.tsx:63-74` sets "Copy isn’t available here. The one-time link is still visible above so you can select it."; `GoalReferralLinkPanel.tsx:120-129` sets "Copy is unavailable in this browser. Select the link above and copy it." Only `/invite?mode=invite` claims success on failure.
- **Not covered** (28 Dec 2026, origin/main `e63838ee2`; rows on main and the files of the open pull requests checked): `REFER-invite-copy-target` (D-1470) only gave the icon button a 44x44 phone target; `REFER-copy-failure-message` (D-998) covered `GoalWallLink` and `GoalCreateDrive`; `INVITE-request-mode-signin-return` (D-1802) covered the mode/URL; `REFER-invite-mode-shell-entry` (D-1391) covered the shell entry; no row, packet, decision or open PR names the false "Copied" on `/invite?mode=invite`.

## What to build (`owns`)

`client/src/pages/goal/invite/GoalInvite.tsx`, `client/src/pages/goal/invite/goalInvite.test.tsx`, this packet and its row file.

- In `InvitePanel`'s `shareOrCopy`, call `flash()` only after `navigator.clipboard.writeText(link)` resolves; when the clipboard is missing or the write rejects, do not set `copied` and show an honest failure line (for example "Copy isn’t available here. Select the link above and copy it.") in a `role="status"` line; clear the failure line on a later successful copy and when the link changes.
- Keep the native share path unchanged (a dismissed share sheet stays silent) and keep the button's existing label, icon, 44px phone target and the "Email invite" link unchanged.
- Red-first tests in `client/src/pages/goal/invite/goalInvite.test.tsx`: update the existing success test (`:197-210`) to stub `navigator.clipboard.writeText` resolving and keep asserting "Copied"; add a failure test where `writeText` rejects (or the clipboard is absent) and clicking "Copy invitation link" shows no "Copied" and shows the failure line (fails before); a later successful copy clears the failure line and shows "Copied"; keep the native share test (`:212-228`) and the locked-payload error test green.
- **Not in scope:** no change to the server, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no change to the invite link format, the native share path or `/invite` routing.

## 10/10 precheck (D-437)

- **Truth (D-153):** "Copied" appears only when the clipboard write actually resolved; a failure says the copy is unavailable and points to the visible link, matching the sibling copy controls.
- **Any device:** the button keeps its 44x44 phone target and label; the failure line is plain text in the existing card layout at 390x844 and 1280x900.
- **Accessibility:** the feedback stays a `role="status"` line; the button keeps its accessible name ("Copy invitation link" / "Share invitation link").
- **Empty, error, offline:** no fetch is added; the failure line covers a missing clipboard, a rejected write and an insecure context; offline behaves as today.
- **Trust:** no false confirmation; the referrer knows whether the link is on the clipboard and can select the visible link by hand.

## Acceptance

- Red-first pin in `client/src/pages/goal/invite/goalInvite.test.tsx`: fails before (no failure line, "Copied" shown on a rejected write) and passes after; the success and native-share cases stay green.
- `pnpm check`, `pnpm vitest run client/src/pages/goal/invite/goalInvite.test.tsx`, `node scripts/design-token-audit.mjs` and required CI on the exact head pass (D-082).
- Live readback after release: `/invite?mode=invite` with a blocked clipboard shows the failure line and no "Copied"; with a working clipboard shows "Copied".
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `e63838ee2`: `client/src/pages/goal/invite/GoalInvite.tsx:108-150`, `client/src/pages/goal/invite/goalInvite.test.tsx:197-228`, `client/src/components/requests/CoverageInviteSheet.tsx:35-45`, `client/src/components/referrer-home/ColleagueInviteCard.tsx:44-57`, `client/src/components/requests/AskInviteSheet.tsx:63-74`, `client/src/components/referrer-home/GoalReferralLinkPanel.tsx:120-129`.
- Related rows and decisions: D-064, D-153, D-437, D-434, D-200, D-085, D-515, D-538, D-561, D-998, D-1391, D-1470, D-1802.

## Status

- REFER-invite-copy-false-copied: registered — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch docs/ceo-review-refer-invite-copy-false-copied-20261228
- REFER-invite-copy-false-copied: in progress — ZCode · e1ad — 2026-12-28 — branch agent/queue/refer-invite-copy-false-copied
- REFER-invite-copy-false-copied: done — ZCode · e1ad — 2026-12-28 — branch agent/queue/refer-invite-copy-false-copied: `InvitePanel`'s `shareOrCopy` now calls `flash()` only after `navigator.clipboard.writeText(link)` resolves and shows “Copy isn’t available here. Select the link above and copy it.” in a `role="status"` line when the clipboard is missing or the write rejects (cleared on a later successful copy and when the link changes); native share path, labels and Email invite unchanged. Red-first `goalInvite.test.tsx`: the failure case failed before (no failure line), 19/19 green after; fixture probe at 390x844 and 1280x900 failed/blocked clipboard → failure line and no “Copied”, working clipboard → “Copied”, no sideways overflow; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with origin/main 1c78e7362. Live readback UNVERIFIED live: production e285bb7e8 predates this branch; deploy pending.

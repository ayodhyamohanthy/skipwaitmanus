# REFER-copy-failure-message: referrer copy buttons fail silently when the clipboard is unavailable

| Field | Value |
|---|---|
| Task / tier | `REFER-copy-failure-message` / Tier 2 |
| Lane / branch | `refer-copy-failure-message` / `agent/queue/refer-copy-failure-message` |
| Packet | `docs/plans/REFER-copy-failure-message.md` |
| Checked | main `8b7e3208d`, D-998 (newest decision on main) |
| Depends on | none |

## Why

Two referrer surfaces copy a link with `navigator.clipboard.writeText` and swallow a failure, so the
button appears to do nothing (D-019: silent failure is a defect; D-437: every screen handles error
states):

- **`/referrer/wall-link`** — `client/src/pages/goal/wall-link/GoalWallLink.tsx:75-77`:
  `try { await navigator.clipboard.writeText(value); setCopied(kind); } catch { setCopied(null); }`.
  The "Copy link" (`:108`) and "Copy share line" (`:119`) buttons then render no message at all; the
  `copied === "link"` / `copied === "line"` status lines (`:109`, `:120`) stay absent.
- **`/drives/new`** — `client/src/pages/goal/drives/GoalCreateDrive.tsx:190-199`:
  `try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }`.
  The "Copy drive link" button (`:241`) stays "Copy drive link" with no message.

What a referrer hits: on a browser or context where `navigator.clipboard.writeText` rejects (denied
permission, insecure context, older browser, or `navigator.clipboard` missing), the referrer presses
Copy and nothing happens — no "copied" and no explanation. The sibling `GoalReferralLinkPanel` already
answers this case with a plain sentence: "Copy is unavailable in this browser. Select the link above
and copy it." (`client/src/components/referrer-home/GoalReferralLinkPanel.tsx:124`).

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-wall-link-gate` (D-935) gated `/referrer/wall-link`; `DRIVE-referrer-gate` (D-936) gated the
drive pages; `REFER-shell-surface-routes` (D-947) fixed the shell; `REFER-verify-company-default`
(D-997) is `/verify`; `REFER-report-block-entry` (D-984) is the conversation report link; no row or
PR touches the copy buttons in `GoalWallLink.tsx` or `GoalCreateDrive.tsx`.

This row is registered **without a new decision row**: the register's next free ID is D-1000, which
`parseDecisionRegister` rejects until `PROCESS-decision-id-4digit` lands (`docs/plans/PROCESS-decision-id-4digit.md`);
its `syncedTo` is the newest decision on main, D-998. The next CEO review after that parser fix can
record the decision.

## What to build (`owns`)

- **`client/src/pages/goal/wall-link/GoalWallLink.tsx`**: add a `copyError` state (`"link" | "line" | null`);
  in `copy(kind, value)` clear `copyError` before the attempt, set `copied(kind)` on success, and on
  failure set `copied(null)` and `copyError(kind)`. Render a plain message beside the buttons:
  "Copy is unavailable in this browser. Select the link and copy it." for the link and "Copy is
  unavailable in this browser. Select the line and copy it." for the share line (`role="status"`).
  Keep the existing "Link copied." / "Line copied." success messages and every other control unchanged.
- **`client/src/pages/goal/drives/GoalCreateDrive.tsx`**: add a `copyFailed` state; in `copyLink()`
  clear it before the attempt, set `copied(true)` on success, and on failure set `copied(false)` and
  `copyFailed(true)`. Render "Copy is unavailable in this browser. Select the drive link and copy it."
  beside the "Copy drive link" button (`role="status"`). Keep the "Link copied" success label and the
  rest of the composer unchanged.
- **`client/src/pages/goal/wall-link/GoalWallLink.test.tsx`** (red first): verified state with an
  enabled link; stub `navigator.clipboard.writeText` to reject; click "Copy link" and "Copy share
  line" and expect the plain unavailable message; stub it to resolve and expect "Link copied." /
  "Line copied." with no error message.
- **`client/src/pages/goal/drives/referralDrives.test.tsx`** (red first): in the published-drive
  result state, stub `navigator.clipboard.writeText` to reject and click "Copy drive link" → the
  plain unavailable message; stub it to resolve → "Link copied".
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1337-REFER-copy-failure-message.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any referrer on desktop or phone:** pressing Copy on `/referrer/wall-link` or `/drives/new` either
  copies and says so, or says plainly that copy is unavailable and tells them to select and copy it.
- **Truth:** the message appears only when the copy actually failed; a successful copy keeps its
  existing confirmation.
- **Keyboard and screen reader:** the message is a `role="status"` line next to the button; the
  buttons keep their names and focus order.
- **Failure stays honest:** no silent no-op remains; the existing load/save/revoke errors are
  unchanged.
- **No new cost or risk:** two local state flags and two plain sentences.

## Acceptance

- Red-first `GoalWallLink.test.tsx` and `referralDrives.test.tsx`; affected wall-link and drive suites
  pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- After deploy, on a browser where clipboard write rejects, `/referrer/wall-link` Copy link / Copy
  share line and `/drives/new` Copy drive link show the plain unavailable message.
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `8b7e3208d`):
  `client/src/pages/goal/wall-link/GoalWallLink.tsx:75-77,108-109,119-120`;
  `client/src/pages/goal/drives/GoalCreateDrive.tsx:190-199,241`;
  `client/src/components/referrer-home/GoalReferralLinkPanel.tsx:124`;
  `client/src/pages/goal/wall-link/GoalWallLink.test.tsx`;
  `client/src/pages/goal/drives/referralDrives.test.tsx`.
- D-019, D-437, D-153, D-434, D-200, D-085.

## Status

- REFER-copy-failure-message: done — 86aec0a81 — DeepSeek V4.1 Flash 1214 · 2223 — 2026-12-21 — branch agent/queue/refer-copy-failure-message. `GoalWallLink.tsx` adds a `copyError` state (`"link" | "line" | null`) and shows "Copy is unavailable in this browser. Select the link and copy it." / "Select the line and copy it." when `navigator.clipboard.writeText` rejects or is missing; `GoalCreateDrive.tsx` adds a `copyFailed` state and shows "Copy is unavailable in this browser. Select the drive link and copy it." beside "Copy drive link"; red-first `GoalWallLink.test.tsx` and `referralDrives.test.tsx` (30 tests pass); `pnpm check`, design-token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,936 passed with only the 3 known macOS script failures and 2 parallel-env flakes that pass alone (`passwordReset` 12, `talentOwnEmployer` 22). PR #4288 open; landing held while live release 52855520 has red light 7 (D-212).

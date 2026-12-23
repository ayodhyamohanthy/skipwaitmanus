# ASK-touch-targets: the /ask page's text actions (Add a piece of work, Add one in Settings, Sign in, Try again) are below the 44x44 phone target rule

| Field | Value |
|---|---|
| Task / tier | `ASK-touch-targets` / Tier 2 |
| Lane / branch | `ask-touch-targets` / `agent/queue/ask-touch-targets` |
| Packet | `docs/plans/ASK-touch-targets.md` |
| Checked | main `23fbcf47c`, D-1092 |
| Depends on | none |

## Why

`docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (owner, 21 Dec 2026) says every interactive target on a
phone is at least 44x44 CSS px, "including chips, icon buttons, the currency toggle and anything
inside a list row", and its check is to measure each target's box on the route and report the count.
On the seeker request page `/ask` signed out, the text actions break that rule:

- "Add a piece of work" link (`client/src/components/ask/PinnedWorkPicker.tsx:56`) is **121x16** at
  390x844 and **222x36** at 320x568.
- "Sign in" button (`client/src/components/ask/EvidenceChoices.tsx:67`) is **42x44** (2px narrower
  than 44) at 390x844 and 320x568.
- The same class on "Try again" (`PinnedWorkPicker.tsx:52`, `EvidenceChoices.tsx:76`) and "Add one
  in Settings" (`EvidenceChoices.tsx:80`) has no 44px hit area either; "Add one in Settings" is a
  16-20px tall text link in the no-verified-employers state.

Live 22 Dec 2026 (web `ed5a98ad1`), measured with Playwright on `https://skipwait.me/ask` signed
out at 390x844 and 320x568:

| route / viewport | target | box |
|---|---|---|
| `/ask`, 390x844 | Add a piece of work | 121x16 |
| `/ask`, 390x844 | Sign in | 42x44 |
| `/ask`, 320x568 | Add a piece of work | 222x36 |
| `/ask`, 320x568 | Sign in | 42x44 |

No horizontal overflow on either viewport. The AI-summary checkbox sits inside a 324x122 `<label>`,
so the label is the tap target and needs no change.

Code read (main `23fbcf47c`): `client/src/components/ask/PinnedWorkPicker.tsx:52,56`;
`client/src/components/ask/EvidenceChoices.tsx:67,76,80`. The repo's 44px mechanisms are `.g-hit`
(`client/src/index.css:473-474`, `--g-touch: 44px`) and `min-h-11` / `min-w-11`.

No open row or pull request covers these `/ask` text actions (board and open PRs checked 22 Dec
2026): `SEEKER-dialog-trigger-state` (D-1083, PR #4606) is dialog triggers;
`REFER-signin-touch-targets` (D-1084, PR #4594) and `REFER-workspace-nav-touch-targets` (D-1092,
PR #4645) are referrer surfaces; `ASK-evidence-signed-out` (done) added the signed-out evidence
line; `COPY-referral-words` is copy only.

## What to build (`owns`)

- **`client/src/components/ask/PinnedWorkPicker.tsx`**: give the "Add a piece of work" link and the
  "Try again" button a 44px phone target (`g-hit` or `min-h-11 inline-flex items-center`), keeping
  copy, href and behaviour unchanged.
- **`client/src/components/ask/EvidenceChoices.tsx`**: give the "Sign in" button, the "Try again"
  button and the "Add one in Settings" link a 44px phone target (`g-hit` or
  `min-h-11 inline-flex items-center` / `min-w-11`), keeping copy, href and behaviour unchanged.
- **`client/src/pages/explore/ask.pinnedWork.test.tsx`** and
  **`client/src/components/ask/evidenceChoices.test.tsx`**: red-first assertions that the link and
  buttons carry `g-hit` (or the 44px class), keeping the existing tests green.
- **`design/goal-ui/captures/ask-touch-targets/`**: the 320x568, 390x844 and 1280x900 captures, the
  measurement script and `PROOF.md` with the measured target counts.
- **This packet**, **`docs/plans/tasks/1379-ASK-touch-targets.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No server, API shape, schema, migration, route, switch, environment key,
dependency, price, money, login method, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker on a phone:** the `/ask` text actions are at least 44x44 CSS px (box or `g-hit` hit
  area) at 320x568 and 390x844; the desktop 1280 layout is unchanged.
- **Truth:** no copy changes; labels, hrefs and behaviour stay word for word.
- **Failure stays honest:** no new error path.
- **No new cost or risk:** CSS/classes and tests only; no new dependency, provider, table, key or
  paid service; no price, legal, login, privacy or ranking-order change.

## Acceptance

- Red-first tests fail before the classes and pass after; affected ask suites stay green;
  `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass;
  required CI green on the exact head (D-082).
- Captures/measurements at 320x568 and 390x844 of `/ask` (signed out) showing "Add a piece of work"
  and "Sign in" >= 44x44 (box or `g-hit`), and a 1280 capture showing the desktop layout unchanged
  (D-547).
- No schema, migration, switch, environment key, dependency, price, money, login method, identity,
  privacy, legal or ranking-order change.

## Sources

- Live 22 Dec 2026 (web `ed5a98ad1`), Playwright on `https://skipwait.me/ask` at 390x844 and
  320x568.
- Code read 22 Dec 2026 (main `23fbcf47c`): `client/src/components/ask/PinnedWorkPicker.tsx:52,56`;
  `client/src/components/ask/EvidenceChoices.tsx:67,76,80`; `client/src/index.css:473-474`;
  `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2; D-1084, D-1092, D-437, D-153, D-434, D-200, D-085.

## Status

- ASK-touch-targets: done — 4f05b254f — DeepSeek V4.1 Flash 1214 · 9291 — 2026-12-22 — branch agent/queue/ask-touch-targets.
- Implementation: the "Add a piece of work" link and the "Try again" button in `PinnedWorkPicker.tsx`, and the "Sign in" button, "Try again" button and "Add one in Settings" link in `EvidenceChoices.tsx` carry `.g-hit` (the repo's 44px hit area, `client/src/index.css:473-474`), keeping copy, hrefs and behaviour unchanged.
- Red-first tests: the new cases in `client/src/pages/explore/ask.pinnedWork.test.tsx` and `client/src/components/ask/evidenceChoices.test.tsx` failed before the change (missing `g-hit`) and pass after (16/16).
- Captures and measured boxes (`design/goal-ui/captures/ask-touch-targets/PROOF.md`, `results.json`): at 320x568 and 390x844 "Add a piece of work" (222x36 / 121x16 + `g-hit` -> 44px tall) and "Sign in" (42x44 + `g-hit` -> 44x44) pass 44x44, 0 failures, 0 overflow; at 1280x900 the boxes stay 36px/16px and 42x44 (desktop layout unchanged).
- Gate: `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 30,798 passed / 70 skipped with 10 failed files that are the 4 known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and 6 load flakes that pass alone (`bothRolesSheet`, `explore`, `jobAsk`, `myCompanyInbox.pendingStates`, `seekerAgentReferralProof`, `skippieRedteam`).

# REFER-queue-phone-decision: the /queue request detail puts the decision dock after the whole evidence section

| Field | Value |
|---|---|
| Task / tier | `REFER-queue-phone-decision` / Tier 2 |
| Lane / branch | `refer-queue-phone-decision` / `agent/queue/refer-queue-phone-decision` |
| Packet | `docs/plans/REFER-queue-phone-decision.md` |
| Checked | main `f7130e37f` (code read at `ce2b215ee`), D-1027 |
| Depends on | none |

## Why

The referrer's primary review surface is `/queue`: a verified referrer opens a request from the list or
from a `/referrer-home` waiting row (`client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:104`
links to `/queue?request=:id`), and the detail pane carries the one decision: `Pass privately` and
`Accept & connect`. On a phone the decision block is the last block of the page, after the whole
request and evidence:

- `client/src/pages/MyCompanyInbox.tsx:486-501` renders `GoalDetailPane` with the pending request's
  decision block as `dock` (`:501-556`).
- `client/src/components/goal/GoalDetailPane.tsx:44-45` renders `children` first
  (`<div className="mt-6 flex-1">{children}</div>`) and then `dock`
  (`<div className="mt-auto pt-8 max-gdesk:pt-7">{dock}</div>`).
- The children include the job posting, Why me, `PostRulesReview`, `VouchEvidence`
  (`MyCompanyInbox.tsx:579`; `VOUCH_EVIDENCE_ENABLED = true` at `shared/vouchEvidence.ts:11`) and
  Request quality.

The committed VOUCH-evidence release captures show the result:

- `design/goal-ui/captures/vouch-evidence/referrer-queue-evidence-390.png` is 780×3904
  (390×1952 CSS px); the "Your next step" dock with Pass privately / Accept & connect sits at the
  bottom, about 2.1 viewport heights down on a 390×844 phone.
- `design/goal-ui/captures/vouch-evidence/referrer-queue-evidence-1280.png` is 1280×1495; the dock
  starts about 1,180 px down, below the 900 px first screen.
- `design/goal-ui/captures/vouch-evidence/referrer-queue-evidence-320.png` is 320×2242; the dock is
  at the bottom.

D-585 (`REFER-review-phone-decision`, done) fixed the same pattern on the claimed review
(`ClaimedReview.tsx`): on 390×844 `Approve referral` moved from 1,801.6 px to 724–768 px by putting
the decision block in a `GoalNextStep` directly under the title with the evidence below, while
desktop kept its two-column layout. Its owns did not include `MyCompanyInbox.tsx` or
`GoalDetailPane.tsx`, so the queue detail was left behind. D-414 (1) asks for one goal per screen
with the one primary action in thumb reach.

No open row or pull request covers it (board and open PRs checked 21 Dec 2026):
`REFER-queue-pass-sheet-radiogroup` (D-1023) is the pass sheet ARIA role;
`REFER-queue-routing-unknown` (D-996, PR #4275) is the empty state;
`REFER-queue-decline-race-copy` (D-1013, merged) is the race copy; `REFER-queue-email-promise`
(D-824) is the empty state email; `REFER-door-remaining-entries` (D-1017) is the employer-policy
door; `REFER-review-phone-decision` (D-585) owns only `ClaimedReview.tsx`. Open PRs touching
`MyCompanyInbox.tsx` are #4275 and #4221 (`PERF-phone-budget-2500-next`), neither about the dock
placement.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`** and **`client/src/components/goal/GoalDetailPane.tsx`**:
  put the pending request's decision block within the first phone screen (390×844) — for example
  directly under the title in a `GoalNextStep` block before the evidence, as D-585 did on
  `ClaimedReview`, or a phone-first dock placement — while keeping the evidence (Job posting, Why me,
  `PostRulesReview`, `VouchEvidence`, Request quality) below on phones. Keep the decision reachable
  within the first screen on desktop 1280×900 too (for example a sticky dock or the same
  first-screen placement) while keeping the desktop reading layout. Keep the unchanged "Your next
  step" heading, locked panel, accept note, Pass privately / Accept & connect buttons,
  `PreAcceptQuestionPanel`, accept step, keyboard shortcuts (J/K/P/A), pass sheet, vouch/ethics rules,
  D-019(e) privacy gate, route and API calls. Do not change the D-1023 pass-sheet role fix.
- **`client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (or a focused sibling): red-first
  checks that the decision block (Pass privately, Accept & connect, locked panel) renders before the
  evidence on phones and that the existing queue, accept, pass, keyboard and privacy tests stay
  green.
- **`design/goal-ui/captures/refer-queue-phone/`**: before/after 1280, 390 and 320 captures with
  committed fictional fixtures and a receipt measuring the first-screen control positions (390×844:
  Pass privately and Accept & connect both within 844 px with the locked panel visible; 1280×900:
  the decision controls inside the first screen; 320×568: no horizontal overflow).
- **This packet** and **`docs/plans/tasks/1355-REFER-queue-phone-decision.json`** and
  **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. `REFER-queue-pass-sheet-radiogroup` (D-1023),
`REFER-queue-routing-unknown` (D-996, PR #4275) and `REFER-door-remaining-entries` (D-1017) also
touch `MyCompanyInbox.tsx`; whoever lands second merges main and keeps both changes.

## 10/10 precheck (D-437)

- **Referrer on a phone** opens a request on `/queue` and sees the decision and its reason in the
  first screen; Pass privately and Accept & connect are visible before any evidence scroll, with the
  locked panel and accept note intact. On desktop the decision stays inside the first screen and the
  reading layout stays.
- **Any entry path and audience:** `/queue`, `/queue?request=:id` from `/referrer-home`, 390×844,
  1280×900 and 320×568; keyboard and screen-reader names stay on every control; loading, error,
  offline, empty, paused and at-capacity states still work.
- **Truth and privacy:** no copy, price, money, login, identity or legal-text change; the locked
  document count stays the only pre-acceptance document fact; no request is sent before the explicit
  vouch answer and official-process tick.
- **Failure stays honest:** a save refusal keeps the error alert, the chosen answer and the entered
  note.
- **No new cost or risk:** layout only; no schema, migration, route, filter, ranking-order, switch,
  key, dependency, price, money, login, identity, privacy or legal-text change.

## Acceptance

- Red-first tests fail before the fix and pass after; affected queue, accept, pass, keyboard and
  privacy suites stay green; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- Captures and receipt show 390×844 Pass privately and Accept & connect within the first 844 px with
  the locked panel visible, 1280×900 decision controls inside the first screen, 320×568 zero
  horizontal overflow; every existing copy string and privacy state verified.
- PR body carries `Gauge: ... = 8/8`, `Agent: ... = 4/4` and `Human:` evidence lines (D-528); live
  signed-in referrer check on desktop and phone after deploy (D-547).

## Sources

- Code read 21 Dec 2026 (main `ce2b215ee`): `client/src/pages/MyCompanyInbox.tsx:486-501,501-556,579`;
  `client/src/components/goal/GoalDetailPane.tsx:21-46`; `shared/vouchEvidence.ts:11`;
  `client/src/pages/goal/referrer-home/GoalReferrerHome.tsx:104`.
- Captures: `design/goal-ui/captures/vouch-evidence/referrer-queue-evidence-{1280,390,320}.png`
  (1280×1495, 780×3904 = 390×1952 CSS px, 320×2242).
- `docs/plans/REFER-review-phone-decision.md` (D-585),
  `docs/plans/REFER-queue-pass-sheet-radiogroup.md` (D-1023).
- D-414, D-585, D-572, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-queue-phone-decision: review — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-22 — branch agent/queue/refer-queue-phone-decision — built ahead of the hold (D-399): `GoalDetailPane` gains `dockPlacement` (`"start"` renders the dock directly under the title/meta; default `"end"` unchanged) and `MyCompanyInbox` passes `dockPlacement="start"` with the dock's outer margin removed so the decision block (unchanged "Your next step" heading, locked panel, accept note, Pass privately / Accept & connect, PreAcceptQuestionPanel, accept step, keyboard help) sits before the evidence on phone and desktop; evidence (Job posting, Why me, PostRulesReview, VouchEvidence, Request quality) stays below; desktop two-pane list/detail layout kept. Red-first `myCompanyInbox.pendingStates.test.tsx` test failed before (decision after evidence) and passes after; 13 focused suites 134/134; `pnpm check`, design-token audit pass. Captures and receipts in `design/goal-ui/captures/refer-queue-phone/`: 390×844 Pass privately / Accept & connect 680.5–724.5 (before 1,814.5–1,858.5), locked panel 466.5–556.5 visible; 1280×900 controls 512.5–552.5 (before 1,472.5–1,512.5); 320×568 zero horizontal overflow; `decisionBeforeEvidence` true at all widths. Draft pull request #4451 only; never landed, row not marked done, block not cleared. Required CI green on `1b1b29093` (typecheck, unit shards 1-3, unit+component+route, e2e shards 1-4, production build, queue gate); full local vitest 29,456 passed / 70 skipped with only the known macOS script flakes (`branchHygiene`, `classifyCiChange`, `syncClone`, `syncTidy`) and three load flakes that pass alone (`insiderPrepNote`, `referrerStepUp.seedFixture`, `authPostGuard`: 48/48). Live signed-in referrer check on desktop and phone remains pending until the row lands.
- Merged main `5d2497377` into the branch on 22 Dec 2026: only this packet's Status conflicted (both notes kept); code, tests and captures auto-merged cleanly.
- REFER-queue-phone-decision: todo — registered by CEO review (D-1027), 2026-12-21.
- Unblocked 22 Dec 2026: the latest `landed` report `013f84efc` names the docs-only registration PR #4389 (merge `8aa1664f0`), not a build; the fix is not on main (`GoalDetailPane.tsx:44-45` still renders children then dock; `MyCompanyInbox.tsx:501-556` passes the decision block as dock after the evidence). The row stays `todo` for the build; the unblocker's `review` report supersedes the mislabeled landed report. See the D-200 unblock ruling in `docs/DECISIONS.md`.

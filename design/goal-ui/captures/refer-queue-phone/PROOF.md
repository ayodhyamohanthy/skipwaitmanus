# Queue phone decision: before/after captures and measurement (D-414, D-585, D-1027)

Task row `REFER-queue-phone-decision` (session `DeepSeek V4.1 Flash 1214 · e3ce`, 22 Dec 2026),
packet `docs/plans/REFER-queue-phone-decision.md`. Fictional fixture data only (Quillmint /
quillmint.example; no real person, company or file).

## What is captured

`/queue?request=7` pending request detail at 1280×900, 390×844 and 320×568, before and after the
decision block moved directly under the title/meta (before the evidence):

| Viewport | Before | After |
|---|---|---|
| 1280×900 | `before/queue-pending-1280.png` | `after/queue-pending-1280.png` |
| 390×844 | `before/queue-pending-390.png` | `after/queue-pending-390.png` |
| 320×568 | `before/queue-pending-320.png` | `after/queue-pending-320.png` |

Fixtures: `fixtures/queue__pending.json` (fictional; mocks `/api/company-referrals/access`,
`/inbox`, `/7/preview`, `/7/evidence`, `/7/pre-accept-question`, `/api/referrer/home`,
`/api/referrer-preferences`, `/api/credits/summary`, `/api/account/preferences`,
`/api/notifications`, `/api/auth/passkey/availability`, `/api/skippie/access`, `/api/health` and
`/api/account/signup-language`). The fixture sets the per-tab welcome mark
(`skipwait_signed_in_welcome_v1`) so the capture is a returning referrer; the first-landing welcome
line is a one-time shell line outside this surface.

## Reproduce

Use Node >= 22.12 (`.nvmrc` is 22). Serve the before build (branch base `935c38b34`) on 48746 and
the after build (this branch) on 48745:

```sh
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48746 --strictPort   # before
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 48745 --strictPort   # after

node design/goal-ui/captures/refer-queue-phone/measure.mjs \
  --base http://127.0.0.1:48746 --out design/goal-ui/captures/refer-queue-phone/before/measure-receipt.json \
  --shots design/goal-ui/captures/refer-queue-phone/before
node design/goal-ui/captures/refer-queue-phone/measure.mjs \
  --base http://127.0.0.1:48745 --out design/goal-ui/captures/refer-queue-phone/after/measure-receipt.json \
  --shots design/goal-ui/captures/refer-queue-phone/after
```

## Measured result (`measure-receipt.json`)

| Viewport | Before | After | Pass |
|---|---|---|---|
| 390×844 | doc 2,028 px; decision top 1,547.5; locked panel 1,600.5–1,690.5; Pass privately / Accept & connect 1,814.5–1,858.5; evidence top 457.5; `decisionBeforeEvidence` false | doc 2,000 px; decision top 413.5; locked panel 466.5–556.5; Pass privately / Accept & connect 680.5–724.5; evidence top 893.5; `decisionBeforeEvidence` true | locked panel visible and both actions bottom ≤ 844 ✅ |
| 1280×900 | doc 1,590 px; decision top 1,285.5; locked panel 1,338.5–1,388.5; Pass privately / Accept & connect 1,472.5–1,512.5; evidence top 369.5 | doc 1,550 px; decision top 325.5; locked panel 378.5–428.5; Pass privately / Accept & connect 512.5–552.5; evidence top 681.5 | decision controls inside the first screen ✅ |
| 320×568 | doc 2,378 px; overflow 0; decision top 1,707.5; Pass privately 2,094.5–2,138.5; Accept & connect 2,144.5–2,188.5 | doc 2,290 px; overflow 0; decision top 433.5; locked panel 486.5–636.5; Pass privately 760.5–804.5; Accept & connect 810.5–854.5 | zero horizontal overflow ✅ |

All three viewports report `horizontalOverflowPx: 0` and one primary action (`primaryActions: 1`)
before and after. The only console entry is the local `VITE_WORKOS_CLIENT_ID is not set` fallback
warning; no API 404s.

Visual inspection of the after captures: on 390 the first screen shows the title/meta, the "Your
next step" block with the locked panel ("Identity and resume are shared after you accept", 2
documents), the accept note, `Pass privately` and `Accept & connect`, with the evidence (Job
posting, Why me, Evidence, Request quality) directly below. On 1280 the two-pane layout is kept
(list left, detail right) and the decision block is the first block in the detail pane. On 320 the
two actions stack full width with no horizontal overflow.

## Automated proof

- Red first: the new test in `client/src/pages/myCompanyInbox.pendingStates.test.tsx` failed before
  the change (decision section after the evidence); after the change the 10 `myCompanyInbox.*`
  suites, `goalComposites`, `goalDesignRatchet` and `goalBoundary` pass (13 files / 134 tests).
- `pnpm check` and `node scripts/design-token-audit.mjs` pass.
- Required CI, landing and live signed-in acceptance remain unverified here (build-ahead of a hold,
  D-399; draft pull request only).

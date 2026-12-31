# REFER-policy-no-signin: respect No across the whole `/refer` page

Tier 2 · row/epic `ROADMAP` · lane `refer-policy-no-signin` · branch `agent/queue/refer-policy-no-signin` · `todo` · `syncedTo: D-1131` · `dependsOn: []`. Append in the existing queue order, no priority override. [Task and owned paths](tasks/1404-REFER-policy-no-signin.json).

## Why this row

[Decision and live reproduction](../decisions/D-1131.md) · D-508 (5), D-511 (1), [TRUST lines 32–33](../TRUST.md#how-the-design-answers-and-where). On main `dab551d94`, `ReferDoor.tsx:37,51` always supplies `referrerSignInHref()` to the frame. `PolicyCheck.tsx:24–32,68–85` owns the answer locally and removes only the main action. `referDoor.test.tsx:62–67,87–98` checks the initial header and No separately, missing the surviving link.

No duplicate: D-909 chose the header destination, D-1121 covers touch targets, and [PR #4722](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4722) changes arrival content in `ReferDoor`, not the No state. Reconcile shared files with current main before building; preserve those changes if landed.

**Human / 10/10 target (L1):** An employee protecting their job can decline without another invitation, hear the guidance and change their answer without losing their place. Respect autonomy ([Ryan & Deci, 2000](../PSYCHOLOGY.md#principles-we-use-and-what-each-means-here)). At 200 recorded answers review the share of `/refer` visitors starting work-email sign-in (D-508 (5), D-511); keep the existing consent-gated counts unchanged.

## Contract

- Make `ReferDoor` the single owner of `ReferDoorAnswer | null` (initially `null`). Pass the answer and a typed change callback to `PolicyCheck`. Keep its guidance, live announcement and existing answer and start events; no duplicate telemetry.
- Only for `no`, omit the main action and opt in to omitting the header link through `GoalStaticFrame` → `PublicHeader` in `PublicNav.tsx`. Render no sign-in control, not a CSS-hidden link or an undefined href that defaults to seeker sign-in. Preserve navigation, account overrides and other static pages.
- Initial, Yes and Not sure retain their guidance and original links: D-909 work-email header, D-973 safe `returnTo` on the main action with `/referrer-setup` fallback. No persistence, new I/O, session reads, auth or route changes. Keep the no-JS initial HTML and all guidance. No schema, deployment switch, money or legal change.

## Proof before closing

1. Red first in `referDoor.test.tsx`: initial links; No shows the pass guidance and removes **every** sign-in href, accessible action and keyboard target across the document, including Site. Change by keyboard to Yes and Not sure; check both destinations, safe/unsafe return targets, focus, guidance, event counts and no fetch. In `goalStaticFrame.test.tsx` pin opt-in omission and unchanged default and employee links for other pages.
2. Run `pnpm vitest run client/src/pages/referDoor.test.tsx client/src/components/goal/goalStaticFrame.test.tsx client/src/pages/loginRule.test.tsx`, `pnpm quality:gate` and the [full gate](../BRIEF.md#how-to-ship), including exact-head required CI.
3. Capture before/after at 1280, 390 and 320 under `design/goal-ui/captures/refer-policy-no-signin/`. Repeat on the exact deployed web SHA at `https://skipwait.me/refer` for direct and return visits. Check touch, keyboard, screen reader, supported languages, slow/offline after load, no-JS markup and layout. Record DOM, focus and screenshot evidence, Gauge and Agent scores. No outreach. Implementation and live acceptance remain pending.

## Status

- REFER-policy-no-signin: done — 354040c90f — DeepSeek V4.1 Flash 1214 · 90c4 — 2026-12-29 — branch agent/architect/refer-policy-no-signin (verification re-sync, D-986), PR #6864 merged (bc018ada31). Focused vitest 42/42 on the merged tree (referDoor, goalStaticFrame, loginRule). Live readback on deployed web+API 354040c90f (descends from bc018ada31): at 1280/390/320 initial 2 referrer sign-in links + commit; keyboard and touch No → 0 sign-in links or targets, commit gone, pass guidance shown, focus stays No, no fetch; Yes/Not sure restore both destinations; return visit `?returnTo=%2Fverify%3Fx%3D1` keeps safe returnTo and No removes all; no-JS HTML keeps both initial sign-in hrefs; offline after load, aria-live "Then pass. Your policy wins." and lang en (no localized /refer route) pass. No remaining leg.

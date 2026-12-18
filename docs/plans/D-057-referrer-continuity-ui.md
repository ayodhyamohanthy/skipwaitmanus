# D-057 continuity UI: keep your record, add a login, update work privately

> Read `docs/BRIEF.md`, [the parent](D-057-referrer-continuity.md), contracts and integration packets. No new visual system or sign-in method.

| Field | Value |
|---|---|
| Task / tier | `D-057-referrer-continuity.ui` / 1 |
| Lane / branch | `d057-continuity-ui` / `agent/queue/d057-continuity-ui` |
| Depends on | `D-057-referrer-continuity.integration` |
| Checked | main `00eb6acb5f94d4dba933c7c726c10b7334ac7296`, D-424 |

## Goal, authority and current entry points

D-057: personal login and private history survive an employer change or gap; personal sessions do not confer referrer powers. D-153: "promise only what works today". D-414: one mobile goal in one screen. D-400 founder access, D-406/D-408 methods and D-245 step-up remain unchanged. D-370 removes independent review, not behavior proof or required CI.

- `client/src/pages/goal/settings/AccountSection.tsx:9-40` currently offers work-email verification, device sessions and deletion review, not personal linking or employer/gap management.
- `GoalSettings.tsx:54-95` owns account-section authentication and offline handling.
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx:45-97` gates the whole record behind current employment/session proof. The new aggregate-only private record must be readable by its signed-in owner before step-up and during a gap; existing actions and sensitive conversation/document paths stay gated.
- `client/src/pages/goal/sign-in/GoalResetPassword.tsx:21-24,38-66` currently reads an ordinary reset token. Its linking-purpose branch must never call the ordinary reset/login finalizer.

## Exact ownership

- New `client/src/components/continuity/ReferrerContinuityPanel.tsx`, `PersonalLoginSheet.tsx`, `EmploymentSheet.tsx`, `PrivateReferrerHistory.tsx`, `LinkPersonalPassword.tsx`, and dedicated `*.test.tsx` files in this directory.
- New `client/src/hooks/useReferrerContinuity.ts`, `client/src/lib/referrerContinuityApi.ts` and their dedicated tests.
- `client/src/pages/goal/settings/AccountSection.tsx` (mount/current-next-step selection only).
- `client/src/pages/goal/referrer/GoalReferrerImpact.tsx` (private-history versus active-action branches only) and new `referrerImpactContinuity.test.tsx` beside it.
- `client/src/pages/goal/sign-in/GoalResetPassword.tsx` (explicit linking-fragment dispatch only).
- `design/goal-ui/captures/d057-continuity/account/**`; this packet.

Do not edit login methods, global navigation, the Find nudge, existing password completion, legal text, work-email step-up semantics, tokens or D-421 switches. Do not restore retired Kit bodies. The Find child owns shell mounts; this row exports a reusable personal-login sheet.

## Reference lock and state flow

Existing-product target: `DESIGN.md`, the live goal Settings account section, `GoalWorkEmailStepUp.tsx`'s labeled single-code flow and D-414's one-goal sheet. Preserve white/hairline surfaces, Instrument Sans, mono server counts, ink focus, exactly one black commit, goal primitives and 44/48px phone controls. WorkOS's [identity-linking guide](https://workos.com/docs/authkit/identity-linking) supplies the inbox-proof sequence, not new visual tokens. The Refero craft rules contribute semantic labels, password-manager autocomplete, inline errors and focus return only; repository rules win disagreements. No image, font, dependency or redesign exploration is needed.

1. With `REFERRER_CONTINUITY_ENABLED=false`, mount no panel, make no continuity read, and preserve current account/impact/reset behavior. When on, use React Query keyed by authenticated user; status is checking, actionable state, error or offline, never fabricated zero/absence. Invalidate on commit, sign-out, account switch, employment/step-up change and reconnect.
2. Account next step is chosen, not stacked: absent personal login -> "Keep your referral record" / "Add a personal login"; linked and eligible -> current work-email or gap action; otherwise the existing useful step. Additional device/delete controls remain outline/ghost. Do not add a second black primary beside the existing Switch control.
3. Personal sheet offers personal email/password and Google. Password: email -> purpose-bound inbox link -> explicit password setter -> same-account confirmation. Google: explain the personal account -> existing-provider chooser -> same-account result. Preserve source identity, return destination and selected company/job across redirects. Cancellation leaves everything unchanged. No personal method appears on a referrer-facing sign-in page.
4. New linking fragments are read/cleared before render, network or telemetry and held in memory only. An ordinary reset is never interpreted as linking; a link missing its original source session asks for a new ceremony, not a target-account sign-in. Explicit submission consumes the proof; a scanner/open alone changes nothing. State recovery reads the owner-bound committed result after response loss.
5. Private history uses only the new aggregate projection, visible to its owner in personal sessions and gaps. Do not unlock current queues, requests, names, files, DMs, public ratings or share cards. Existing active-session impact actions may continue through their existing endpoint/gate; the new private record is not an alternate sensitive-data path.
6. Employer/gap controls are absent while `REFERRER_EMPLOYMENT_CHANGE_ENABLED=false`. When on, show current company, consequences and one confirm step. A gap requires a usable personal login. Verify a replacement through the authenticated in-portal receipt, not standalone login. Stale version re-reads state; owner-policy refusal says the change is unavailable while active referrals require review, with no invented refund/document promise. Never perform a partial optimistic employer change.
7. Every pending, empty, error, offline, expired, conflict, rate-limited, provider-cancelled and recovered state has plain words and a useful next action. Errors do not expose another account/email. Trap sheet focus, Escape cancels, restore trigger focus; keep paste/autocomplete. At 390x664/320x568 each step fits the viewport; keyboard must not cover its commit. Desktop is 1280.

## Red-first proof

Drive real component/API consumers: off means no read or UI; successful password and Google remain the same canonical account; state/session or malformed-link refusal; no ordinary password finalizer for a linking fragment; replay/response-loss recovery; foreign alias conflict without account disclosure; gap history visible but active action still requires employment proof; stale employment and policy hold; no two black commits; cancel/focus return; pending/offline/retry and account-switch cache clearing. Existing login-rule, sign-in, reset and step-up controls remain green without re-pinning wording.

After implementation run dedicated continuity UI tests plus the affected existing Settings/impact/reset controls and `pnpm check` once; use the token audit and runtime build/required CI. Open the actual local surface in a browser, not only jsdom, with explicitly labeled fictional/provider-simulated accounts. Capture/inspect 1280, 390 and 320 mobile step states; commit only sanitized approved capture paths, never credentials/fragments. Real WorkOS/inbox acceptance belongs to QA/release; do not label a simulated ceremony real.

Commit/push `feat(account): add private referrer continuity controls`, update this Status and protected auto-merge. Done is complete disabled UI and pixel/behavior proof, not activation. Stop only the affected action for a missing server contract or undecided owner policy; never fill the gap with a client-only success.

## Status

D-057-referrer-continuity.ui: done — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 8b6b — 2026-12-18 — branch `agent/queue/d057-continuity-ui`; private aggregate history, purpose-bound password setter (`/reset-password` linking dispatch), Google return recovery/confirmation, personal-login and employment/gap sheets mounted behind `REFERRER_CONTINUITY_ENABLED`/`REFERRER_EMPLOYMENT_CHANGE_ENABLED` (both false), with AccountSection chosen-next-step selection (one black primary), GoalSettings linking-return section dispatch and GoalReferrerImpact gap/pre-step-up record; 34 continuity tests + settings/sign-in/boundary regressions pass, `pnpm check`/token audit/build clean, 21 local browser captures at 1280/390/320 in `design/goal-ui/captures/d057-continuity/account/`; real WorkOS/Google/inbox/MySQL acceptance and activation remain with QA/release.

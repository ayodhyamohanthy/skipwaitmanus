# REFER-wall-policy-no-alert: the employer-policy refusal alert is never shown in "Roles you refer for"

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4001.md) · `agent/queue/refer-wall-policy-no-alert` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer on `/referrer-home` or `/referrer-setup` answers the employer-policy question, ticks a role in **Roles you refer for**, and the server refuses the tick with `employer_policy_no`. The panel sets "Your employer’s policy comes first. Nothing was posted." but never renders it — the policy gate switches to "No" with its general guidance, and the specific "Nothing was posted." sentence is lost.

## Evidence (28 Dec 2026, origin/main `f3d3ffd2a`; code read and a vitest probe on the real `WallCareersPicksPanel`)

- **The handler.** `client/src/components/wall-picks/WallCareersPicksPanel.tsx:72-75`: `if (code === "employer_policy_no") { setPolicyAnswer("no"); setAlert("Your employer’s policy comes first. Nothing was posted."); return; }` — the server refused the tick because the stored policy answer is "no".
- **Where the alert renders.** `:182` `{policyAnswer === "no" ? null : canTick ? (<>...{alert ? <p data-testid="wall-picks-alert" role="alert" ...>{alert}</p> : null}...</>) : null}` — the alert line (`:206`) sits inside the `canTick` branch, so when `handleError` sets `policyAnswer("no")` the branch renders `null` and the alert is never shown.
- **Probe.** A vitest probe on the real `WallCareersPicksPanel` with `GET /api/wall/careers-jobs` → one open job and `POST /api/wall/careers-jobs/101/tick` → 409 `{ code: "employer_policy_no" }`: after choosing "Yes" and ticking the role, the policy gate's `data-answer` became `"no"` and the page showed the gate's "Then pass. Your policy wins." and "Pass. Nothing to sign up for, and nothing you owe anyone.", with **0** `role="alert"` elements — the "Your employer’s policy comes first. Nothing was posted." sentence is lost.
- **Why it matters.** The panel sets a specific failure sentence for the refusal and never shows it; the user sees the policy gate's general "no" guidance but not that the tick they just pressed posted nothing (D-019: silent failure is a defect; D-437: failures shown in plain words; D-153: plain words about what happened).
- **Not covered** (28 Dec 2026, origin/main `f3d3ffd2a`; `docs/plans/rows/`, `docs/decisions/` and open pull requests checked): `WALL-refer-from-careers` (D-568) built the panel; `wallCareersPicksPanel.test.tsx` covers the policy step, tick/untick, cap, closed-job and step-up/error/offline states but not `employer_policy_no`; no row, packet, decision or open pull request names the lost alert.

## What to build (`owns`)

`client/src/components/wall-picks/WallCareersPicksPanel.tsx`, `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx`, this packet and its row file.

- In `WallCareersPicksPanel.tsx`, render the `alert` line (`data-testid="wall-picks-alert"`, `role="alert"`) outside the `canTick` branch — for example right after `WallPolicyGate` — so the `employer_policy_no` sentence shows when `policyAnswer === "no"`, while keeping the gate, its "no" guidance, the tick list, the cap/closed-job alerts and the other states unchanged; clear the alert when the person answers the gate again (`onAnswer` already clears it).
- Red-first test in `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx`: tick POST 409 `{ code: "employer_policy_no" }` → the policy gate shows `data-answer="no"` and the alert "Your employer’s policy comes first. Nothing was posted." is shown (fails before: no alert), and the existing policy/tick/untick/cap/closed-job/step-up/error/offline cases stay green.
- **Not in scope:** no change to the API, server, copy outside this alert, routes, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a refused tick says the employer's policy comes first and nothing was posted; the gate's "no" guidance stays.
- **Any referrer, any device:** 390, 320 and 1280 on `/referrer-home` and `/referrer-setup` with the panel loaded; the alert wraps in the existing panel and adds no control.
- **Accessibility and phone rules:** the alert is `role="alert"` with plain words; the gate chips and tick boxes keep their existing phone boxes.
- **Empty, error, offline:** the policy, empty, error, step-up and offline states are unchanged.

## Acceptance

- Red-first pin in `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx`: fails before (no alert after the `employer_policy_no` refusal) and passes after; the file stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/components/wall-picks/wallCareersPicksPanel.test.tsx` and required CI on the exact head pass (D-082).
- Readback at 390x844 and 1280x900 on `/referrer-home` with a tick refused `employer_policy_no`: the gate shows "No" and the alert "Your employer’s policy comes first. Nothing was posted."; 0 horizontal overflow.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `f3d3ffd2a`: `client/src/components/wall-picks/WallCareersPicksPanel.tsx:72-75,182,206`; `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx:107-251`.
- Vitest probe: real `WallCareersPicksPanel` with a tick POST 409 `{ code: "employer_policy_no" }`, 28 Dec 2026.
- Related rows: D-568 (`WALL-refer-from-careers`), D-508, D-019, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REFER-wall-policy-no-alert: done — ecf7bf72c — DeepSeek V4.1 Flash 1214 · 5b73 — 2026-12-28 — branch agent/queue/refer-wall-policy-no-alert. Built: `client/src/components/wall-picks/WallCareersPicksPanel.tsx` renders the `alert` line (`data-testid="wall-picks-alert"`, `role="alert"`) right after `WallPolicyGate` instead of inside the `canTick` branch, so a tick refused with `employer_policy_no` shows "Your employer’s policy comes first. Nothing was posted." while `policyAnswer` is "no"; gate, its "no" guidance and the other alert paths unchanged. Evidence: red-first `wallCareersPicksPanel.test.tsx` (new test failed on missing `wall-picks-alert`, then 12/12 pass); `pnpm check`, `design-token-audit`, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs` and `pnpm build` pass; 390x844 and 1280x900 `/referrer-home` fixture readback shows `data-answer="no"` with the alert `role="alert"` text and 0 horizontal overflow. Live readback after release unverified.

# REFER-review-evidence-net: the review page's fit packet, evidence panel and colleague hand-off say plain words, not the browser's raw network error, when the connection drops

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zjvqthw5jceus07gejtzudqqu3p4s9jlsr6qrqzpfxh5614jz2w95f63l9fq08haq5ytodyc1ga6jv9c99gcil1qf1ksetdcbqctk3nfpfyc0hvg2m7z04xdtop156fsw2cae4lpex2asyj5ezju2f6lbv241yed4w.md) · `agent/queue/refer-review-evidence-net` · no dependencies.

**Human:** a verified employee is reviewing a referral request on a phone — `/referrer?request=<id>` or `/queue` — and the connection drops as the fit packet or the evidence panel loads, or as they tap "Hand off to a colleague". The error body reads the browser's own string — "Failed to fetch" on Chrome, "Load failed" on Safari — instead of the plain sentence the same journey already shows when the initial request read fails: "Unable to reach the server. Please check your connection and try again." (or "You are currently offline. Check your connection and try again." when offline). The component's offline check only covers `navigator.onLine === false`, so a dropped connection that still reports online leaks the raw string.

## Evidence

The full evidence is in the decision, recorded on origin/main `1df2aea7d1` (2 Jan 2027):

`client/src/components/referrer-review/FitPacket.tsx:29` — `const response = await fetch(fitPacketPath(requestId), …)` is not caught around the fetch call. A dropped connection rejects it with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and the catch at `:40-42` sets `setError(reason instanceof Error && reason.message ? reason.message : "We could not load the fit packet")` at `:42`. `:75` renders the error as `<GoalErrorState title="We could not load the fit packet." body={error || "Check your connection and try again."} …/>`, so the error body is the raw string. The `navigator.onLine === false` case has a plain offline status (`:44-50`).
`client/src/components/referrer-review/VouchEvidence.tsx:39` — `const response = await fetch(vouchEvidencePath(requestId), …)` has the same gap; the catch at `:51-53` sets `setError(reason instanceof Error && reason.message ? reason.message : FALLBACK)` at `:53`, and `:80` renders `<GoalErrorState title={FALLBACK} body={error || "Check your connection and try again."} …/>` with `FALLBACK = "We could not load the evidence."` (`:22`). Mounted at `client/src/components/referrer/ClaimedReview.tsx:166` (`/referrer?request=<id>`), `client/src/pages/MyCompanyInbox.tsx:832` (`/queue`), `client/src/pages/goal/email-review/GoalEmailReviewAction.tsx:523` (`/email-review/:token`) and `client/src/pages/conversation/ReferrerConversation.tsx:341` (`/conversation/:id`).
`client/src/components/referrer-review/Handoff.tsx:75` — `const response = await fetch(REFER_HANDOFF_PATH, …)`; the catch at `:95-96` sets `setError(reason instanceof Error && reason.message ? reason.message : referHandoffErrorCopy("unavailable"))` at `:96`, and `:148` renders `<p role="alert" …>{error}</p>`. Mounted at `ClaimedReview.tsx:136`.
**The plain-words sentences already exist on the same journey.** `claimedReadFailureMessage` in `GoalReferrer.tsx:63-70` (D-1345) and `readFailureError` in `referrerApi.ts` (REFER-access-net, open PR #7931) use "You are currently offline. Check your connection and try again." and "Unable to reach the server. Please check your connection and try again."; these three components use their own raw `fetch`.
**Tests today.** `FitPacket.test.tsx:80` (500 response), `:92` (offline status), `:105` (invalid payload), `:111` (step-up); `vouchEvidence.test.tsx:89` (500 response), `:117` (offline status); `handoff.test.tsx:78` (503 retry), `:97` (server refusal), `:106` (invalid confirmation), `:115` (offline status). None stubs a rejecting `fetch` and none pins the raw string.

- Not covered (2 Jan 2027, origin/main `1df2aea7d1`; rows, decision files and open pull-request files checked): `REFER-claimed-review-network-error-copy` (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7783) wraps only `GoalReferrer.tsx`; `REFER-access-net` (PR #7931) wraps `referrerApi.ts` `getJson`, which these components do not use; `REFER-claimed-review-load-error` (D-1345) covers the initial request load only; `REFER-remaining-action-stepup` (D-9500) added the step-up signal to these fetches, not error copy.

## What to do (`owns`)

`client/src/components/referrer-review/FitPacket.tsx`, `VouchEvidence.tsx`, `Handoff.tsx`, their tests under `client/src/components/referrer-review/`, this packet and its row file.

1. **Translate dropped connections for all three components.** Share one helper across the three (a new module under `client/src/components/referrer-review/`, or the existing helper the same journey uses) that maps a network rejection (`TypeError`, "Failed to fetch", "Load failed", "NetworkError") to "Unable to reach the server. Please check your connection and try again." and an offline state to "You are currently offline. Check your connection and try again."; use it in the `FitPacket` catch (`:42`), the `VouchEvidence` catch (`:53`) and the `Handoff` catch (`:96`), keeping each caller's existing fallback sentence. A server-sent message (500, 503, 404, 409, or the `referHandoffErrorCopy` sentence) keeps its own text as today.
2. **Red-first tests** in `client/src/components/referrer-review/` (additions to the three test files or a new `reviewEvidence.networkError.test.tsx`) with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`:
   - FitPacket shows "Unable to reach the server. Please check your connection and try again." in its error body, not "Failed to fetch";
   - VouchEvidence shows the same sentence in its error body, not "Failed to fetch";
   - Handoff shows the same sentence in its alert, does not claim success and keeps the operation id for a retry;
   - the offline statuses for all three still say "You're offline…" and the existing 500/503/server-refusal tests keep their messages.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `ClaimedReview.tsx`, `GoalReferrer.tsx`, `MyCompanyInbox.tsx`, `GoalEmailReviewAction.tsx`, `ReferrerConversation.tsx`, `referrerApi.ts`, `readApiJson`, any other surface's error copy, the server or API.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening `REFER-claimed-review-network-error-copy`, `REFER-access-net` or `REFER-remaining-action-stepup`; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280 across the claimed review, queue, email-review and conversation mounts; no layout, control or focus change.
- **No surprise:** the error clears on the next retry exactly as today; the hand-off keeps its one operation id; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover the FitPacket, VouchEvidence and Handoff dropped-connection paths with a `TypeError("Failed to fetch")` fetch stub; they fail before and pass after.
- The existing 500/503/server-refusal and offline tests stay green.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-review-evidence-net: done — 64649c34f9 — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · 2ab6 — 2027-01-02 — branch agent/queue/refer-review-evidence-net — landing PR #8082: merged origin/main f6b1080348 at e16505249a; red first 6 failing in reviewEvidence.networkError.test.tsx before reviewReadFailure; gate: pnpm check 0, design-token-audit OK, lint-deploy-migrations OK, check-deploy-triggers OK, focused vitest 4 files / 28 tests passed, goalPagesBoundary 83/83, pnpm build 0; live readback after the web deploy is recorded in the landing report (D-520 (4)).

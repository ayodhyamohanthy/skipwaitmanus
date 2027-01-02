# REFER-capacity-net: the Setup & capacity read and save say plain words, not the browser's raw network error, when the connection drops

**Registration · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-z7y1rsdh1dsc741s0ze6q6w85brk2sakzrcp7cd03ywpdgvbtwzex10dqda8zuhqjuomidz635ni96kkca5buxf78qmzr9tr7cjkhkpaps5t99z70442x3isqgllz2ya26un4tf03da1nkabzhtpdsugrf18mxvpo267egzb5zlmsvjko53bk8xpjuppt658e4u5om45918mk2wveeit25ktuj25nfim610c83fxocmiq2h1xqestsq2o.md) · `agent/queue/refer-capacity-net` · no dependencies.

**Human:** a verified referrer opens `/referrer?view=setup` (or the setup dialog) to set their monthly capacity, role area or pause, and the connection drops while settings load or save. The alert reads the browser's own string — "Failed to fetch" on Chrome, "Load failed" on Safari — instead of the plain sentence the same referrer journey already shows elsewhere: "Unable to reach the server. Please check your connection and try again." (or "You are currently offline. Check your connection and try again." when offline).

## Evidence

The full evidence is in the decision, recorded on origin/main `291263d7ac` (2 Jan 2027):

`client/src/components/referrer/capacitySettingsData.ts:33-42` — `authedJson(path, getToken, fallback, init)` awaits `fetch(path, …)` at `:35` with no `try`/`catch`. A dropped connection rejects it with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and it propagates unchanged; only a non-OK response gets `payload.error || fallback` at `:40`.
`fetchCapacitySettings` (`:44-58`) calls it for `/api/company-referrals/access` (`:51`) and `/api/referrer-preferences` (`:52`); `saveCapacitySettings` (`:76-83`) calls it with `PUT /api/referrer-preferences` (`:79`).
**Where the raw string renders** (all in `client/src/pages/goal/referrer/GoalReferrer.tsx`): `:235` setup dialog step 1 (`{settings.error.message || "We could not load your referrer settings."}`; the `settings` query at `:179` uses `fetchCapacitySettings`); `:258` setup dialog step 2 settings alert (`{settings.error.message || …} Finish tries again.`); `:358` `/referrer?view=setup` `GoalCapacityPanel` error body (`body={`${settings.error.message} Nothing changed. Your capacity and pause are as you left them.`}`); `:333` `GoalCapacityForm` save alert (`save.error.message`; the mutation at `:298` calls `saveCapacitySettings`).
**The plain sentences already exist on this same journey.** `claimedReadFailureMessage` (`GoalReferrer.tsx:63-70`, D-1345) and `readFailureError` (`referrerApi.ts`, REFER-access-net open PR #7931) use "You are currently offline. Check your connection and try again." / "Unable to reach the server. Please check your connection and try again."; `capacitySettingsData.ts` has its own `authedJson` and uses neither.
**Tests today.** `client/src/components/referrer/capacitySettings.test.tsx:44-50` covers only the 403 work-email step-up signal on `saveCapacitySettings`; no test stubs a rejecting `fetch` and none pins the raw string.

- Not covered (2 Jan 2027, origin/main `291263d7ac`; rows, decision files and open pull-request files checked): no row, packet, decision or open PR names `capacitySettingsData.ts` for network copy. REFER-access-net (open PR #7931) wraps only `referrerApi.ts` `getJson`; REFER-inbox-impact-net (open PR #8115) covers `inboxThreads.getList`, `/referrer/impact` and the referral record card; REFER-claimed-review-network-error-copy (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7783) wraps only `GoalReferrer.tsx`'s own `companyFetch` sites; REFER-remaining-action-stepup (D-9500) added the step-up signal to `capacitySettingsData.ts`, not error copy.

## What to do (`owns`)

`client/src/components/referrer/capacitySettingsData.ts`, the capacity tests under `client/src/components/referrer/`, this packet and its row file.

1. **Translate dropped connections in `authedJson`.** Wrap the `fetch` at `:35` in `try`/`catch` and map a network rejection (`TypeError`, "Failed to fetch", "Load failed", "NetworkError") to "Unable to reach the server. Please check your connection and try again." and an offline state to "You are currently offline. Check your connection and try again."; keep every server-sent message (403 `work_email_code_required` step-up, 400, 500) as today, and keep the step-up signal call unchanged. The same helper serves both `fetchCapacitySettings` and `saveCapacitySettings`.
2. **Red-first tests** in `client/src/components/referrer/capacitySettings.test.tsx` or a new `capacitySettings.network.test.tsx` in the same folder with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`:
   - `fetchCapacitySettings` (read) rejects with the plain sentence and `GoalCapacityPanel` shows it in its error body, not "Failed to fetch";
   - `saveCapacitySettings` rejects with the plain sentence and `GoalCapacityForm`'s alert shows it, not "Failed to fetch";
   - offline (`navigator.onLine === false`) shows "You are currently offline. Check your connection and try again.";
   - the existing 403 step-up test (`capacitySettings.test.tsx:44-50`) and happy-path tests stay green.
3. **Validate.** `pnpm check`, the affected Vitest files (Node 22), `pnpm build`, design-token audit green on the branch merged with `origin/main`.

**Not in scope:**
- `GoalReferrer.tsx`, `GoalReferrerSetup.tsx`, `referrerApi.ts` (`sendJson` and the setup dialog's Finish save), `GoalReferrerImpact.tsx`, any other surface's error copy, the server or API.
- Any change to schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.
- Re-opening REFER-access-net, REFER-inbox-impact-net, REFER-claimed-review-network-error-copy or REFER-remaining-action-stepup; their cells stand.

## 10/10 precheck (D-437)

- **Truth (D-153):** a dropped connection says what happened in plain words and says what to do; a real server refusal keeps the server's own message.
- **Any device and entry path:** the degraded copy is identical at 390 and 1280 on `/referrer?view=setup` and the `/referrer` setup dialog; no layout, control or focus change.
- **No surprise:** the error clears on the next retry exactly as today; the saved values, capacity clamp and pause state are unchanged; nothing about identity, privacy or money changes.

## Acceptance

- Red-first tests cover the `fetchCapacitySettings` and `saveCapacitySettings` dropped-connection paths with a `TypeError("Failed to fetch")` fetch stub; they fail before and pass after.
- The existing 403 step-up test and happy-path tests stay green.
- `pnpm check`, the affected Vitest files, `pnpm build` and design-token audit pass on the branch merged with `origin/main`.
- Required CI is green on the exact head.

## Status

- REFER-capacity-net: done — 2e5e0880a6 — DeepSeek · de6b — 2027-01-02 — branch agent/queue/refer-capacity-net — dropped connections in the Setup & capacity read/save (capacitySettingsData.ts authedJson) now say "Unable to reach the server. Please check your connection and try again." (or "You are currently offline. Check your connection and try again." when offline) instead of the browser's raw "Failed to fetch" / "Load failed"; server-sent refusals and the 403 work-email step-up are unchanged. Red-first client/src/components/referrer/capacitySettings.network.test.tsx 5/5 and existing capacitySettings.test.tsx 10/10 pass; referrer component suites 7 files / 84 tests; pnpm check, pnpm build, design-token audit, migration lint and deploy-trigger checks green.

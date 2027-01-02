---
id: D-20270103000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-02
status: active
affects: REFER-capacity-net
---
**CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone): the referrer's Setup & capacity read and save show the browser's raw network error ("Failed to fetch" / "Load failed") when the connection drops — `capacitySettingsData.ts` `authedJson` awaits `fetch` with no translation, so the setup dialog's settings alerts, the `/referrer?view=setup` load error body and the capacity save alert all print the raw string — register Tier 2 row `REFER-capacity-net`.**

CEO review under D-085 and D-515 (stand-in — starting focus: the referrer journey: sign-in, review, accept on desktop and phone), with D-1345, D-153, D-437, D-434, D-200, D-085 and D-515. Registers [REFER-capacity-net](../plans/REFER-capacity-net.md) only. Registration is not a release or a change in authority.

## (1) Evidence, 2 Jan 2027 (origin/main `291263d7ac`; code, tests, rows and open pull requests read)

- `client/src/components/referrer/capacitySettingsData.ts:33-42` — `authedJson(path, getToken, fallback, init)` awaits `fetch(path, …)` at `:35` with no `try`/`catch`. A dropped connection rejects it with the browser's own `TypeError` — "Failed to fetch" in Chrome, "Load failed" in Safari — and it propagates unchanged; only a non-OK response gets `payload.error || fallback` at `:40`.
- `fetchCapacitySettings` (`:44-58`) calls it for `/api/company-referrals/access` (`:51`) and `/api/referrer-preferences` (`:52`); `saveCapacitySettings` (`:76-83`) calls it with `PUT /api/referrer-preferences` (`:79`).
- **Where the raw string renders** (all in `client/src/pages/goal/referrer/GoalReferrer.tsx`):
  - `:235` — setup dialog step 1: `<p role="alert" …>{settings.error.message || "We could not load your referrer settings."}</p>` (the `settings` query at `:179` uses `fetchCapacitySettings`);
  - `:258` — setup dialog step 2: `{settings.isError ? <p role="alert" …>{settings.error.message || "We could not load your referrer settings."} Finish tries again.</p> : null}`;
  - `:358` — `/referrer?view=setup` `GoalCapacityPanel` load error body: `body={`${settings.error.message} Nothing changed. Your capacity and pause are as you left them.`}`;
  - `:333` — `GoalCapacityForm` save alert: `{save.isError ? <p role="alert" …>{save.error.message}</p> : null}` (the mutation at `:298` calls `saveCapacitySettings`).
- **The plain sentences already exist on this same journey.** `claimedReadFailureMessage` (`GoalReferrer.tsx:63-70`, D-1345) and `readFailureError` (`referrerApi.ts`, REFER-access-net open PR #7931) use "You are currently offline. Check your connection and try again." and "Unable to reach the server. Please check your connection and try again."; `capacitySettingsData.ts` has its own `authedJson` and uses neither.
- **Tests today.** `client/src/components/referrer/capacitySettings.test.tsx:44-50` covers only the 403 work-email step-up signal on `saveCapacitySettings`; the panel tests cover happy paths and a server error, none stubs a rejecting `fetch` (`TypeError("Failed to fetch")`) and none pins the raw string.
- **Not covered (2 Jan 2027, origin/main `291263d7ac`; rows, decision files and open pull-request files checked):** no row, packet, decision or open pull request names `capacitySettingsData.ts` for network copy. `REFER-access-net` (open PR #7931) wraps only `referrerApi.ts` `getJson`; `REFER-inbox-impact-net` (open PR #8115) covers `inboxThreads.getList`, `/referrer/impact` and the referral record card; `REFER-claimed-review-network-error-copy` (D-900000000000000000000000000000000000000000000000000000000000000000000000000000000, PR #7783) wraps only `GoalReferrer.tsx`'s own `companyFetch` sites; `REFER-remaining-action-stepup` (D-9500) added the step-up signal to `capacitySettingsData.ts`, not error copy.

## (2) Ruling

**(a) Register Tier 2 row `REFER-capacity-net`** (lane `refer-capacity-net`, branch `agent/queue/refer-capacity-net`, packet `docs/plans/REFER-capacity-net.md`, row file `docs/plans/rows/2027010300000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-REFER-capacity-net.json`, `status: "todo"`, `syncedTo: "D-20270103000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000"`, `dependsOn: []`, tier 2, ROADMAP). It owns `client/src/components/referrer/capacitySettingsData.ts`, the capacity tests under `client/src/components/referrer/`, this packet and its row file.

- **The fix.** Translate a dropped connection in `authedJson` with the plain sentences the same referrer journey already uses ("You are currently offline. Check your connection and try again." when `navigator.onLine === false`; "Unable to reach the server. Please check your connection and try again." for a `TypeError` / "Failed to fetch" / "Load failed" / "NetworkError"), so the read error bodies/alerts and the save alert say plain words instead of the browser string. A server-sent message (403 `work_email_code_required`, 400, 500) keeps its own text as today.
- **Red-first tests** in `client/src/components/referrer/capacitySettings.test.tsx` (or a new `capacitySettings.network.test.tsx` in the same folder) with `fetch` rejecting `TypeError("Failed to fetch")` and `TypeError("Load failed")`: `fetchCapacitySettings` (read) rejects with the plain sentence and `GoalCapacityPanel` shows it in the error body, not "Failed to fetch"; `saveCapacitySettings` rejects with the plain sentence and `GoalCapacityForm`'s alert shows it; the existing 403 step-up test and happy-path tests stay green.
- **No change to** `GoalReferrer.tsx`, `GoalReferrerSetup.tsx`, `referrerApi.ts` (`sendJson`/setup Finish save is a separate file and open PR #7931's), `GoalReferrerImpact.tsx`, the server or API, request/decision logic, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

**(b) No other row changes.**

## (3) Rating and the case against

Rated 6/10: Setup & capacity is where a verified referrer sets the monthly capacity, role area and pause that control how many requests reach them; the read is also what the `/referrer` setup dialog loads before its Finish step. A dropped connection there currently prints the browser's own "Failed to fetch" / "Load failed" in the page alert, and the helper that already holds the plain sentences for this journey is not used. The fix is one `try`/`catch` and translation in `authedJson`, with no logic, money or privacy change. It is not rated higher because no happy path, money, identity or privacy behaviour changes, and the same network-copy class has other rows open.

**Strongest counterargument:** this is another instance of the network-copy class already registered for the claimed-review page, access read, queue, inbox/impact/record and the review evidence reads, and a reviewer could call it the next copy of one class. It is not rated lower because `capacitySettingsData.ts` is a separate data layer with its own raw `fetch`, the same journey already translates this exact failure elsewhere, and the error renders at the referrer's own settings save.

**What would change the rating:** evidence that the raw string is deliberately surfaced on these settings reads/saves, or that `authedJson` cannot translate without changing the 403 step-up or server error messages.

## Unchanged

No decision, code, price, login, privacy, legal or money rule changes. This registers one Tier 2 row and its packet.

Affects tasks: REFER-capacity-net

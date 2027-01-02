# REFER-queue-skeleton-block: the referrer's /queue waits for two optional settings reads, so a slow or hung read leaves the waiting requests unreachable behind the loading skeleton (D-437, D-153)

**Row:** `REFER-queue-skeleton-block` · Tier 2 · lane `refer-queue-skeleton-block` · branch `agent/queue/refer-queue-skeleton-block` · decision D-4020 · registered 2 Jan 2027 by CEO review (D-085, D-515 stand-in — referrer journey: sign-in, review, accept on desktop and phone).

**In one line:** `MyCompanyInbox`'s `loadInbox` (`client/src/pages/MyCompanyInbox.tsx:299-316`) awaits one `Promise.all` over the two inbox lists **and** `/api/referrer/home` + `/api/referrer-preferences`. Those last two are optional (`.catch(() => null)`) but still hold `Promise.all`, so while either is slow or hung `loading` stays true and the page shows only its 5-row loading skeleton — the waiting requests (and accept) are unreachable.

## Evidence (2 Jan 2027; origin/main `4bfa04bde97ca25d74f19fd238a5d61197983135`; live API/web `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; live QA artifacts, code read and a local probe)

- **The gate.** `client/src/pages/MyCompanyInbox.tsx:299-316`:
  `const [fresh, saved, home, prefs] = await Promise.all([companyFetch("/api/company-referrals/inbox?scope=new", …), companyFetch("…inbox?scope=saved", …), companyFetch("/api/referrer/home", …).catch(() => null), companyFetch("/api/referrer-preferences", …).catch(() => null)]);` then `applyRouting(home)`, `setNotifyNewAsk(...)`, `setRequests(...)`, and `finally { setLoading(false) }` (`:316`). `loading` starts `Boolean(isSignedIn)` (`:178`), the effect runs when `verified` flips (`:319`), and the `showSkeleton` branch (`:579-583`) renders `<GoalSkeletonRows density="queue" count={5} />`. `companyFetch` (`:274-282`) calls `earlyOrRequest` → `fetch` with **no timeout**.
- **Live QA, run 53266558209** (artifact `live-qa-291263d7ac70de72e727ffea19f67186ce4f543d`, 07:31Z): the demo referrer's `/queue` @390 and @320 render the full page — "2 waiting", "Your next step — Read a request before deciding. Names and resumes stay private until you accept.", rows "Role from shared job link" and "Job Details | Wipro Limited", "Referrers are never charged." — while `/queue` @1280 shows only the 5 skeleton bars, in both the page capture and after the account menu opened (`referrer/queue-1280.png`, `referrer/queue-1280-account-menu.png`).
- **Live QA, run 53284523439** (artifact `live-qa-5b2cb6eabff9c4207d8f6b41eb8bf94524052576`, 10:26Z): `/queue` @1280 and @390 show only the skeleton (page and account-menu captures), while @320 renders the same 2 waiting requests and rows.
- **Timings from the QA log.** The three skeleton visits each took ~10.3 s (the QA's 10 s `waitForLoadState("networkidle")` timeout, `scripts/live-qa-signed-in.mjs:39`): 53266558209 `/queue @1280` 10.28 s; 53284523439 `/queue @1280` 10.38 s and `@390` 10.32 s. `summary.json` records no 4xx/5xx, no console error and no page error on those routes.
- **Local probe.** Vite dev server on `127.0.0.1:5199`, APIs mocked (`/api/trpc/auth.me`, `/api/company-referrals/access`, `/api/company-referrals/inbox?scope=new|saved`, `/api/referrer/home`, `/api/referrer-preferences`) and the `sw_signed_in=1` cookie set so `/queue`'s prefetch (`client/public/sw-prefetch.js:82-90`) runs. With `/api/referrer/home` answered: `/queue` renders "No referrals to review right now." (0 `aria-busy`). With `/api/referrer/home` left pending: `/queue` stays on the 5-row skeleton (2 `aria-busy`, no list, no empty state) while `/api/company-referrals/inbox?scope=new` and `scope=saved` have already answered.
- **Not covered** (2 Jan 2027, origin/main `4bfa04bde9…`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files checked): no row, decision or open PR names the queue's loading gate, its `Promise.all`, a hung optional settings read or a `/queue` skeleton capture. Rows naming `/queue` are the done fix rows (`REFER-queue-network-copy`, `REFER-queue-accept-consent-band`, `REFER-queue-verify-return`, `REFER-queue-bare-verify-return`, the `REFER-inbox-saved-ask` family) and the gate `JOURNEY-referrer-10`; `REFER-home-prefetch-zero-stuck` (row 1671, done) is the home bundle's stuck "Checking…", not the queue; no open PR touches `client/src/pages/MyCompanyInbox.tsx`.

## What to build (`owns`)

- **`client/src/pages/MyCompanyInbox.tsx`** — make the list depend only on the two inbox lists: `loadInbox` awaits `Promise.all([inbox new, inbox saved])` and sets `requests` / `loading` from those alone; `/api/referrer/home` (routing state) and `/api/referrer-preferences` (notify flag) load in their own non-blocking calls (each `.catch(() => null)`, started from the same effect without being awaited by `loadInbox`) that update `routingState` / `notifyNewAsk` when they answer and never keep `loading` true. Give the reads a bounded wait (for example one shared helper wrapping `fetch` with `AbortSignal.timeout`, for both the inbox lists and the optional two) so a hung request becomes the `.catch` path instead of an endless skeleton: the inbox lists then show the existing `GoalErrorState` "We could not load your queue" with Try again; the optional two leave the queue and rows usable and keep the existing empty-state fallbacks (`routingState === null` → "We couldn't check your referral capacity" only when the list is empty, unchanged).
- **Red-first `client/src/pages/myCompanyInbox.pendingStates.test.tsx`** (or a new focused file in `owns`): (a) `/api/referrer/home` and `/api/referrer-preferences` never resolve → the two waiting requests still render, "2 waiting" and the rows are present, no skeleton; (b) an inbox list that never resolves → the "We could not load your queue" error with Try again after the bounded wait, not an endless skeleton; (c) the normal case unchanged (rows, and the `routingState` empty states); (d) the prefetched queue path (`window.__swQueue`) still feeds the list.
- **`docs/plans/REFER-queue-skeleton-block.md`** (this packet) and its row file.

**Not in scope:** `client/src/lib/queuePrefetch.ts` / `client/public/sw-prefetch.js` prefetch behaviour, the server routes, the referrer-access hook, the queue's claim/accept/decline flows, the copy of the error/empty states (reuse them), any schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Red-first test (fails before the change)

With `/api/referrer/home` pending and both inbox lists answered, `MyCompanyInbox` today shows the 5-row skeleton (no rows, no "2 waiting") — the new test asserting the rows render while the optional reads stay pending fails before and passes after; the inbox-list timeout case fails the same way.

## 10/10 precheck (D-437)

- **Any referrer with waiting requests, desktop and phone:** the rows and "N waiting" appear as soon as the two inbox lists answer; the optional settings only refine the empty state later.
- **Truth (D-153):** existing copy and states are reused; no new promise; the routing-state fallback stays the honest "We couldn't check your referral capacity" only when the list is empty.
- **Privacy (D-019(e)):** same owner-scoped reads, no new request or field.
- **Failure stays honest:** inbox list hang → the existing load error with Try again; optional read hang → queue usable, no error invented.
- **Regression:** `myCompanyInbox.*.test.tsx` suites, `referrerHomeGoal.test.tsx`, `pnpm check` and required CI.

## Acceptance

- Red-first test fails on origin/main `4bfa04bde97ca25d74f19fd238a5d61197983135` and passes after; the queue renders its rows with `/api/referrer/home` and `/api/referrer-preferences` pending; the inbox-list bound shows the load error; focused suites, `pnpm check`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release: `/queue` as the demo referrer renders "2 waiting" and the rows even while the optional reads are slow, and the live QA `/queue` captures are no longer on the skeleton.
- No change to the server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Decision: [D-4020](../decisions/D-4020.md) (CEO review, D-085, D-515 stand-in — referrer journey: sign-in, review, accept).
- Code on origin/main `4bfa04bde9…`: `client/src/pages/MyCompanyInbox.tsx:178,274-282,299-319,540-545,579-626`; `client/src/hooks/useSlowLoad.ts:13-46`; `client/public/sw-prefetch.js:82-90`; `client/src/hooks/useReferrerAccess.ts:56-105`.
- Live QA: runs 53266558209, 53284523439; artifacts `live-qa-291263d7ac70de72e727ffea19f67186ce4f543d`, `live-qa-5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; `summary.json`; `referrer/queue-{1280,390,320}.png` and the account-menu captures.
- Probe: local Vite dev server `127.0.0.1:5199`, mocked APIs, `sw_signed_in=1` cookie.

## Status

- REFER-queue-skeleton-block: in progress — GPT-6 · 126d, 3 Jan 2027, branch `agent/queue/refer-queue-skeleton-block`, claim `930ab2c3f6`.

### Read receipt and scope (3 Jan 2027)

- Main read and integrated: `09bff72660b2aba94f9f6585f3a2cc02c6ac0bf7`. Read `docs/BRIEF.md`, `AGENTS.md`, `COLLABORATION.md`, `docs/BUILD_CONTINUITY.md`, `docs/PRD.md`, `docs/BUGFREE_GATE.md`, `docs/DELEGATION.md`, `docs/KIT_V4_BUILD_PLAN.md` §3–§6, device/mobile/store/benchmark guidance, D-4020 and D-4500. D-4500 affects a separate QA row.
- Previous outcome: report `0a44caa68f` and PR #8313 registered this packet only; no implementation PR exists on the exact task branch. Claim `930ab2c3f6` contains no runtime change.
- Goal: waiting referral requests become reachable when the two owner-scoped inbox reads answer, independently of optional routing/preferences. Only the four owned paths in this packet change; API/auth/money/privacy and the layout stay unchanged.
- Implementation: bound the complete read (token, early prefetch, transport and JSON), abort timed-out transport, load optional settings independently on every list refresh, and ignore superseded/unmounted read results. Keep writes on their existing path.
- Coordination: issue #2363 comment `8314173720`. Shared-root unstaged deletions were observed and left untouched; implementation uses an isolated worktree.

### Implementation and checks (3 Jan 2027)

- `loadInbox` now waits only for the two inbox lists. Routing and preferences refresh independently on every load, including after decisions and opening capacity. The existing queue/error/empty copy and write calls remain intact.
- A local 10,000 ms read deadline covers token retrieval, prefetch, network and JSON parsing, aborts the read transport, and returns the existing queue error with Try again. This is our recovery bound, not a published performance benchmark. Superseded and unmounted reads cannot replace newer list/settings state.
- Red first on unchanged source: 8 targeted failures / 30 skipped, 8.40 s (optional transport/prefetch hangs, new/saved inbox transport hangs, pending inbox prefetch, token lookup and response body). Added two stale-response/retry checks. After implementation: pending-state suite 40/40; all 14 queue/referrer-home suites 194/194, 49.91 s. `pnpm check`, `pnpm build`, token audit, migration lint, deploy-trigger check and `git diff --check` all exit 0.
- Before-image inspected: run 53284523439, artifact 18462420390, `/queue` at 390 px on web/API `5b2cb6eabff9c4207d8f6b41eb8bf94524052576` shows five skeleton rows. This is resized Chromium evidence. The later real iPhone baseline is BrowserStack build `skipwait-devices-53330029626`, session `81968e6f80ec8c3c6042a1b32198ab223d3e1e60`, served `5803e744295b48ea832f736bcb98230c2c43a5e4`; it shows 3 waiting and rendered rows, and its separate journey selector failure is not proof of this loading defect.
- Controlled after-captures: source `2ce62e93a7` (queue source identical to `f7fe412cf0`), local built app, Playwright Chromium, fresh context/no-store assets, fictional fixture with both optional sockets held open, 3 samples each at 1280×900 / 390×844 / 320×568. Rows-visible medians: 91 / 81 / 90 ms; worst: 146 / 84 / 102 ms. All 9 show both rows and 2 waiting, zero skeleton, zero horizontal overflow and zero page errors. A held inbox at 390 reaches the existing error and Try again in 10,412 ms navigation-to-visible. Receipt and four inspected captures: `/tmp/skipwait-126d-queue-captures/`. Local WorkOS configuration and Cloudflare RUM CORS console warnings remain; no console-clean claim. These are local diagnostic measurements, not field or peer performance claims.
- Full-suite execution is in progress; failures have appeared in unrelated server rate-limit and temporary Git hook fixtures. No full-suite pass is claimed. Required CI, canonical release and current BrowserStack acceptance remain pending. Controlled pending-API reproduction runs locally because protected BrowserStack credentials and reviewer sign-in exist only in Actions, against production. No real-device pass is claimed for this source change yet.
- Pre-push integration: current main `ad6a46bcc01c4247e892cef5460704876138ef08` adds unrelated documentation only; integrated without conflict. The task diff remains the page, its pending-state tests and this packet.

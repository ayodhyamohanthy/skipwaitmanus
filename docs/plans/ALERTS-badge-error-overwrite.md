# ALERTS-badge-error-overwrite: a failed notifications load on /alerts shows a false "all caught up" empty state

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2021.md) · `agent/queue/alerts-badge-error-overwrite` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens `/alerts` and the notifications request fails. The page briefly shows the error and a **Try again** button, then the shell's alerts badge mounts 800 ms later, shares the page's react-query key and answers `[]` on the failed response — so the error and retry disappear and the page says **"You are all caught up."** and **"No notifications yet."** A failed load reads as a quiet, empty inbox.

## Evidence (28 Dec 2026, origin/main `a0e32e2b9`; local `dist/public` build from `aa86ba09c` with the current `AlertsTabBadge.tsx` and `GoalAlerts.tsx`, mocked API, 390x844 and 1280x900)

- **The two queries share one key.** `client/src/components/goal/AlertsTabBadge.tsx:24-38` declares `useQuery({ queryKey: ["alerts", "notifications", userId ?? "session"], enabled: isLoaded && isSignedIn, retry: false, staleTime: 60_000, refetchOnWindowFocus: true, queryFn: ... })`, and its queryFn returns `[]` on a failed response (`:34` `if (!response.ok) return [];`) and on a malformed payload (`:36` `return parsed.success ? parsed.data.notifications : [];`). `client/src/pages/goal/alerts/GoalAlerts.tsx:49,59-73` declares the same key `["alerts", "notifications", userId ?? "session"]` and its queryFn throws on a failed response (`:70` `if (!response.ok) throw new Error(...)`) and on a malformed payload (`:72` `if (!parsed.success) throw new Error(LOAD_ERROR);`).
- **The badge mounts 800 ms after the page.** `client/src/components/goal/GoalShell.tsx:404` renders `<DeferredMount ms={800}><AlertsTabBadge /></DeferredMount>` in the rail; `client/src/components/DeferredMount.tsx:5-12` sets `ready` with a `setTimeout(..., ms)`. The rail is hidden on a phone by CSS, but `DeferredMount` still mounts the badge after 800 ms, so the overwrite happens at both widths.
- **Probe (local `dist/public`, mocked `/api`):** `/api/notifications` answered 500 `{ "error": "We could not load your alerts" }`; `/api/trpc/auth.me` returned a signed-in seeker; `/api/company-referrals/access` unverified; `/api/credits/summary` a free balance; `/api/account/preferences`, `/api/seeker-job-alerts`, `/api/alert-channels` empty.
  - 390x844: at 400 ms the page shows "We could not load your alerts" and a "Try again" button; at 2000 ms (after the badge mounts) the error and Try again are gone and the page shows "You are all caught up." and "No notifications yet."; two `/api/notifications` calls were made (the page's and the badge's).
  - 1280x900: the same transition — error and Try again at 400 ms, "You are all caught up." and "No notifications yet." at 2000 ms; two `/api/notifications` calls.
- **Why it matters.** A failed load tells the seeker they have no notifications and are all caught up, with no error and no retry (D-153 plain words, D-437 failure states). The page's own error state is correct until the shell chrome overwrites the shared cache entry with `[]`.
- **Not covered** (28 Dec 2026, origin/main `a0e32e2b9`; `docs/plans/rows/` and the files of the open pull requests checked): no row, packet, decision or open pull request names this overwrite. Open PR #6426 (`perf/notifications-one-read`) moves the badge's query into `client/src/components/alerts/useNotifications.ts` and makes `NotificationBell` read the same hook, but keeps `if (!response.ok) return [];` in the shared queryFn, so the overwrite remains; the fix must coordinate with that PR. `alertsGoal.test.tsx` and `alerts.test.tsx` test the page without the shell's badge, so the existing load-error test passes.

## What to build (`owns`)

`client/src/components/goal/AlertsTabBadge.tsx`, `client/src/components/alerts/useNotifications.ts`, `client/src/pages/goal/alerts/GoalAlerts.tsx`, `client/src/pages/alertsGoal.test.tsx`, `client/src/components/alerts/alertsBadgeError.test.tsx`, this packet and its row file.

- Make the shared notifications queryFn throw on a failed response (using the server's `error` sentence when present, else the page's `LOAD_ERROR`) and on a malformed payload, instead of returning `[]`; keep the same query key, `staleTime`, `refetchOnWindowFocus` and the badge's defensive `useAuth` read so the badge still reads the same cache entry the page writes (opening alerts still zeroes the badge).
- If PR #6426 has landed, make the change in `client/src/components/alerts/useNotifications.ts` (the shared hook) and keep `AlertsTabBadge.tsx` reading it; if not, make it in `AlertsTabBadge.tsx` (and `GoalAlerts.tsx` may switch to the shared hook).
- Red-first test in `client/src/components/alerts/alertsBadgeError.test.tsx`: render `GoalAlerts` and `AlertsTabBadge` under one `QueryClientProvider` with `/api/notifications` answering 500 `{ error: "We could not load your alerts" }`, wait for the badge's query to settle, and assert the page still shows the error and a "Try again" button and never "You are all caught up." or "No notifications yet."; a malformed payload keeps the error; a successful load still renders the list and the badge; keep `alertsGoal.test.tsx` and `alerts.test.tsx` green.
- **Not in scope:** no change to the server, API shape, routes, schema, migration, switches, environment keys, dependencies, prices, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** a failed load says it failed and offers Try again; it never says "You are all caught up." or "No notifications yet." while the list is unknown.
- **Any entry path and account:** `/alerts` at 390, 320 and 1280, signed-in seeker and referrer; the badge mounts after 800 ms at both widths.
- **Accessibility and phone rules:** the error line and Try again button are the page's existing `role="status"`/button; no new control or layout.
- **Privacy:** no new link, parameter, read or stored field.

## Acceptance

- Red-first test in `client/src/components/alerts/alertsBadgeError.test.tsx` fails before (the badge's `[]` overwrites the error and the page shows "You are all caught up.") and passes after; `alertsGoal.test.tsx` and `alerts.test.tsx` stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the three test files, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 and 1280x900 with `/api/notifications` answering 500 shows the error and Try again after the badge mounts, and never "You are all caught up." or "No notifications yet." (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `a0e32e2b9`: `client/src/components/goal/AlertsTabBadge.tsx:24-38`; `client/src/pages/goal/alerts/GoalAlerts.tsx:49,59-73,139,166-167`; `client/src/components/goal/GoalShell.tsx:404`; `client/src/components/DeferredMount.tsx:5-12`.
- Local probe 28 Dec 2026 on `dist/public` (build `aa86ba09c`) at 390x844 and 1280x900 with mocked API: `/api/notifications` 500 `{ error: "We could not load your alerts" }`; error + Try again at 400 ms, "You are all caught up." + "No notifications yet." at 2000 ms; two `/api/notifications` calls.
- Open PR #6426 (`perf/notifications-one-read`) diff: `useNotifications.ts` keeps `if (!response.ok) return [];`.
- D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- ALERTS-badge-error-overwrite: registered — DeepSeek V4.1 Flash 1214 · 7857 — 2026-12-28 — branch docs/ceo-review-alerts-badge-error-overwrite-20261228
- ALERTS-badge-error-overwrite: in progress — ZCode · 2f73 — 2026-12-28 — branch agent/queue/alerts-badge-error-overwrite; red-first `client/src/components/alerts/alertsBadgeError.test.tsx` (3 tests: failed 500, malformed payload and a healthy load with the badge mounted on the shared key); fix in `AlertsTabBadge.tsx` only (PR #6426 has not landed, so no `useNotifications.ts` exists on this base): the shared queryFn throws `serverFailureMessage(payload, "We could not load your alerts")` on `!response.ok` and `LOAD_ERROR` on a malformed payload instead of returning `[]`. Focused vitest: `alertsBadgeError` 3/3, `alertsGoal` 11/11, `alerts` 15/15. Local gate on the branch merged with origin/main `a0193ff23` (`a31a26c01`): `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; local Vite+Playwright readback at 390x844 and 1280x900 with `/api/notifications` 500 shows the error + Try again after the badge mounts, no "You are all caught up."/"No notifications yet.", zero overflow. Open pull request #6483, auto-merge armed; PR #6426 touches the same file, so whoever lands second carries the throw into the shared hook.

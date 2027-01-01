# EXPLORE-drawer-job-link: the request drawer on /explore drops the typed job link moments after it opens

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1205](../decisions/D-1205.md) · `agent/queue/explore-drawer-job-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens the request drawer from Find, pastes the official job link, adds reasons and a résumé, and presses Send; the link is gone and Send refuses with "Add the official job link first." They must paste it again. The drawer must keep the link they typed.

## Reproduce the finding

24 Dec 2026, issue [#5168](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5168): main CI, `e2e/mobile-app-shell-release.e2e.ts` (and the same helper in `mobile-install-release.e2e.ts`), `sendRequestFromFind`: the test fills Job link, blurs, fills three reasons and attaches a résumé, then `sendAsk` (`e2e/fixtures.ts:142`) waits for the POST, which never comes — 23 Dec 2026 17:59 `aa98d6741`; 20:26 `348d27cab` (no code change from green `f7a964452`); 21:54 `6e51ddc46`.

The failure screenshot and ARIA snapshot (run 51430513053, shard 3, phone 360x780) show the drawer open with `textbox "Job link"` empty, all three reasons filled, the résumé attached, and the alert "Add the official job link first." Not reproduced locally (390x664: the link held in every run, the same `<input>` node survived, and delaying `/api/ask-drafts`, `/api/profile/setup`, `/api/seeker/verified-employers` and `/api/work-items` by 1.5 s each still held). The drawer's state lives in `client/src/pages/explore/useAskComposer.tsx` (draft/prefill writes around lines 529-583, `setUrl`), rendered by `client/src/pages/explore/AskDrawer.tsx`, `CompanyAskDrawer.tsx` and `ExploreAskDrawer.tsx`.

## Takeover findings (Claude Code · db76, 24 Dec 2026)

**Not drawer-specific.** The same loss hit `/ask` with no drawer: main CI run 51596520843 (`8415566e2`, 13:38 UTC), `e2e/seeker-journey.e2e.ts` at 320px. `writeAsk` (`e2e/fixtures.ts:114`) filled Job link, blurred and filled three reasons; the snapshot shows the link empty, the reasons and résumé kept, and "Add the official job link first." Both failures are at phone widths (the "Paste job link" button is visible in both snapshots).

**What the trace proves** (the run kept `trace.zip`):

- No remount. The link input keeps the same React id (`_r_58_`) from the fill through the blur, and the reason fields keep theirs.
- The text never stuck. Playwright's `fill` focuses and selects the field, then inserts the text in a separate CDP `Input.insertText` call (playwright-core 1.62.1). In the snapshot right after that insert, the input is still the unchanged empty node. Screencast frames 15 ms and 30 ms later show it focused (dark ring) and still showing its placeholder.
- No state write happened. No request that depends on the link followed.
- The fill landed in a burst: ten opening reads answered in the 40 ms before the insert (`/api/companies`, `/api/profile/setup`, `/api/ask-drafts` ×2, `/api/seeker/verified-employers`, `/api/work-items`, `/api/notifications`, `/api/skippie/access`, `/api/chargebee/banded/offer`).

**Ruled out by reading the code:**

- *A composer write.* Every `setUrl` in `useAskComposer.tsx` that runs on its own keeps a non-empty value (`current || …`). The writes that can empty it are all explicit:
  - `selectPost(null)` and `selectJob(null)` (`CompanyAskDrawer` only);
  - `resetForm` (Explore only);
  - `keepLink` (a button);
  - the signed-out reset (worldwide company only).
- *A remount of the page.* The `GoalAppShell` and `GoalShell` trees are positionally stable, and the prerendered `ask.html` and `explore.html` snapshots hold no form fields.
- *Something taking focus.* The input still has focus after the insert. Nothing on `/ask` uses `autoFocus` or calls `.focus()` on load, and `DeviceAutoPrompt` runs only when signed out (there is no passkey request in the trace).
- *Suspense.* Every lazy piece in the tree has its own `<Suspense>`.

**Not reproduced locally** (local MySQL with unicode collation, production build). Zero losses in all of these:

- 5/5 `seeker-journey` at 320px and 5/5 phone 360x780 referrer;
- 30 warm runs and 24 cold first visits of an instrumented `/ask` fill at 4-6x CPU throttle, recording every write to the input's value with its stack and every input and focus event;
- 24 runs that hold all the opening reads above and release them 0-56 ms before the fill.

**Open hypotheses for the next holder:**

- (a) The CDP insert is dropped under load before it reaches the input.
- (b) A React commit lands between the browser inserting the text and React's own `input` handler. React 19 writes the stored `""` back on any re-render of the field's parent. A document-capture `input` listener (`usePageRefresh`, `client/src/components/install/installSupport.ts:186`) runs before React's root listener, with a microtask checkpoint in between. This is not proven: that listener's refresh only updates the install bar's own state.

The instrumented scratch test is kept outside the repo. Acceptance item 1 (reproduce first) is therefore **not met**. Per D-1169 the row does not ship a wait-widening change.

## Future acceptance and rollback

1. Reproduce first in a test that mounts the real drawer with the delayed reads and shows the typed link lost.
2. Keep the typed link through the drawer's opening reads; the reasons and résumé stay as they are.
3. Tests for the drawer's opening reads, no regression to the existing explore drawer tests; `pnpm check`; exact-head CI.
4. A fix that only widens a test wait is not acceptable (D-1169).
5. No copy, price, money, login, identity, privacy or legal-text change.

**Rollback:** revert the client change.

## Status

- EXPLORE-drawer-job-link: built (remaining test-only leg) — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · f69b — 2026-12-25 — branch agent/queue/explore-drawer-job-link-20261225 — added two drawer-level tests in `client/src/pages/exploreDrawer.test.tsx` against the landed shared watcher fix (D-1274): (1) `keeps the typed link, reasons and resume when the drawer's opening reads land late` holds `/api/profile/setup`, `/api/ask-drafts` and `/api/work-items`, types the link and reasons, releases the reads (profile resume + a different older draft link), and shows the typed link and reasons stay and Send posts the typed link; (2) `runs no page refresh inside the drawer's keystroke and keeps the link when the opening reads and the refresh land` mounts the real `ExploreAskDrawer` beside the real `usePageRefresh` watcher, holds the opening reads, asserts no refresh runs before React sees the change (red with the old synchronous watcher: "the page watcher refreshed inside the keystroke"), and the link, match hint and held-read resume stay after the deferred refresh lands. No product code change; no wait widened (D-1169). Focused suites: `exploreDrawer.test.tsx` 26/26 and the five `askDrawer.*` suites 13/13 pass; scoped `tsc --noEmit` on `exploreDrawer.test.tsx` clean. Remaining: exact-head CI on the branch merged with latest `origin/main`, then landing; issue #5168 closes on merge. `syncedTo: D-1274`; row stays `todo` until the merge (D-520 (4)).
- EXPLORE-drawer-job-link: blocked — not reproduced (acceptance item 1); evidence in "Takeover findings" — Claude Code · db76 (takeover from the quiet DeepSeek claims) — 2026-12-24 — no client change.
- EXPLORE-drawer-job-link: todo — verification re-sync (D-986) — Kimi k3.1 pro · 4000 — 2026-12-25 — against main `efd550155` and live web `4ccd197e4` (`/build-info.json` targetSha) / API `107824576` (`/api/health` commitSha), both ancestors of main. Passed: PR #5390 (merge `ec84bf14b`, this row's own branch) is on main and docs-only; its Takeover findings named the cause as hypothesis (b), the document-capture `input` listener in `usePageRefresh` (`client/src/components/install/installSupport.ts`), and ASK-link-typed-words then proved and fixed that exact cause (PR #5472, commit `5bc4d387f`, merge `421c01628`, "Refs #5168"): `usePageRefresh` runs its refresh once per burst on the next task, never inside the event, with `installSupport.pageRefresh.test.tsx` and the Chromium harness `e2e/typed-field-pending-work.e2e.ts` (red 3/3 before, green 10/10 after). `5bc4d387f` is in the live web build and the live `InstallPrompt-C-yf6chh.js` chunk serves the deferred refresh; main CI run 51802236459 on `2737201df` is green with all four e2e shards, including `e2e/mobile-app-shell-release.e2e.ts` `sendRequestFromFind` (the drawer's one-shot Job link fill); focused explore drawer and page-refresh suites 40/40 pass on this branch merged with main. Live at 360x780 signed out on https://skipwait.me/explore (5 runs): the drawer opens from a company card and a one-shot Job link fill survived fill, blur and 3.7 s after, 5/5, no alert. Not passed / remaining: acceptance item 1 is still not met in the drawer — no test mounts the real drawer or `useAskComposer` with pending start-up renders to show the typed link lost (the proof lives at hook level in ASK's harness), and item 3's drawer opening-reads tests were not added; issue #5168 is still open. Remaining leg: add that drawer-level test against the landed shared watcher fix (no product code left to change; do not rebuild the composer or widen a wait, D-1169). Row stays `todo` on fresh carrier `agent/queue/explore-drawer-job-link-20261225` (D-1209); `dependsOn` stays empty (no other row owns the drawer leg).
- EXPLORE-drawer-job-link: unblock ruling (D-1274) — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-25 — block cleared: the typed-link loss was found and fixed in `ASK-link-typed-words` (PR #5472, `5bc4d387f`, merge `421c01628`; `usePageRefresh` runs its refresh once per burst on the next task, never inside the event), live on web `4ccd197e4` / API `107824576`, main CI green including `e2e/mobile-app-shell-release.e2e.ts` `sendRequestFromFind`, live 360x780 probe 5/5, focused suites 40/40. Row stays `todo` on `agent/queue/explore-drawer-job-link-20261225`, `dependsOn` empty, `syncedTo: D-1274`. Remaining leg (test-only, no product code, no wait-widening per D-1169): add a drawer-level test that mounts the real drawer or `useAskComposer` with pending start-up renders and proves the typed job link is kept against the landed shared watcher fix, plus the drawer opening-reads tests; issue #5168 stays open until it lands.

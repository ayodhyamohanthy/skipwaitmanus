# EXPLORE-drawer-job-link: the request drawer on /explore drops the typed job link moments after it opens

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1197](../decisions/D-1197.md) · `agent/queue/explore-drawer-job-link` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens the request drawer from Find, pastes the official job link, adds reasons and a résumé, and presses Send; the link is gone and Send refuses with "Add the official job link first." They must paste it again. The drawer must keep the link they typed.

## Reproduce the finding

24 Dec 2026, issue [#5168](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5168): main CI, `e2e/mobile-app-shell-release.e2e.ts` (and the same helper in `mobile-install-release.e2e.ts`), `sendRequestFromFind`: the test fills Job link, blurs, fills three reasons and attaches a résumé, then `sendAsk` (`e2e/fixtures.ts:142`) waits for the POST, which never comes — 23 Dec 2026 17:59 `aa98d6741`; 20:26 `348d27cab` (no code change from green `f7a964452`); 21:54 `6e51ddc46`.

The failure screenshot and ARIA snapshot (run 51430513053, shard 3, phone 360x780) show the drawer open with `textbox "Job link"` empty, all three reasons filled, the résumé attached, and the alert "Add the official job link first." Not reproduced locally (390x664: the link held in every run, the same `<input>` node survived, and delaying `/api/ask-drafts`, `/api/profile/setup`, `/api/seeker/verified-employers` and `/api/work-items` by 1.5 s each still held). The drawer's state lives in `client/src/pages/explore/useAskComposer.tsx` (draft/prefill writes around lines 529-583, `setUrl`), rendered by `client/src/pages/explore/AskDrawer.tsx`, `CompanyAskDrawer.tsx` and `ExploreAskDrawer.tsx`.

## Future acceptance and rollback

1. Reproduce first in a test that mounts the real drawer with the delayed reads and shows the typed link lost.
2. Keep the typed link through the drawer's opening reads; the reasons and résumé stay as they are.
3. Tests for the drawer's opening reads, no regression to the existing explore drawer tests; `pnpm check`; exact-head CI.
4. A fix that only widens a test wait is not acceptable (D-1169).
5. No copy, price, money, login, identity, privacy or legal-text change.

**Rollback:** revert the client change.

## Status

- EXPLORE-drawer-job-link: todo — registered by CEO review (D-1197) — DeepSeek V4.1 Flash 1214 · b1ee — 2026-12-24 — no implementation yet.

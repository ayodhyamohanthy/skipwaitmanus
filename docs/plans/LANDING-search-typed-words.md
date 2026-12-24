# LANDING-search-typed-words: the landing search box loses typed words during start-up on a phone

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · L6.** [D-1204](../decisions/D-1204.md) · `agent/queue/search-typed-words` · no dependencies. Implementation needs a separate assignment.

**Human:** A visitor types a job title or link into the landing bar on a phone and presses Search; the words vanish, the box is marked invalid and nothing happens. They retype or leave. The bar must keep what they typed through the snapshot-to-React hand-over.

## Reproduce the finding

24 Dec 2026, issue [#5169](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5169): main CI, `e2e/mobile-app-shell-release.e2e.ts` "signed out: search to a company, then /jobs and back", failed on 23 Dec 2026 at 11:03 `a7e2ae0a4`, 11:26 `d75023ba4`, 12:08 `206bfb18f`, 14:46 `f0f974662`, and again on 24 Dec in run 51507435064 on `6c925c566`:

- the URL stayed on `/`; the box was empty and marked invalid; the page said "Enter a job title or paste a job link."; no search request was made.
- the ARIA snapshot (run 51316296641, shard 3, 390x664) shows `textbox "Job title or job link" [invalid]` with no value.
- during the wait `<html>` carried `data-landing-intro="running"` then `data-landing-motion="running"`.

Not reproduced locally: 10 runs at 6x CPU throttling passed and React had mounted before the fill every time. The most likely window is the hand-over from the prerendered snapshot to React: `GlobalLandingHero` reads `window.__swLandingQuery` only as `useLandingBar`'s initial state (`client/src/pages/goal/home/GlobalLandingHero.tsx:234`). The arrival passkey step in `client/src/components/auth/DeviceAutoPrompt.tsx` only targets an email/username/webauthn field; its later One Tap steps are not ruled out.

## Future acceptance and rollback

1. Reproduce first in a test that mounts the real landing page with a delayed React hand-over (or the snapshot input filled before React mounts) and shows the typed words lost.
2. Keep the typed words through the snapshot-to-React hand-over; the bar submits the words the visitor typed.
3. Tests for the hand-over, no regression to the existing landing tests; `pnpm check`; exact-head CI.
4. A fix that only widens a test wait is not acceptable (D-1169).
5. No copy, price, money, login, identity, privacy or legal-text change.

**Rollback:** revert the client change.

## Status

- LANDING-search-typed-words: done — f7db143f8 — new-provider-18/deepseekv4.1-flash-1214 · c87a — 2026-12-24 — branch agent/queue/search-typed-words — `GlobalLandingHero` re-reads `window.__swLandingQuery` in a mount-time `useLayoutEffect` so words typed into the snapshot after render but before React commits are kept; red-first `landingBar.test.tsx` hand-over cases (search and job link) failed with `expected ''` before the fix; focused landing suites 85/85, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass; full local vitest 32,373 passed / 70 skipped / 6 failed (3 known macOS script flakes + 3 load-dependent server tests that pass alone); required CI, merge, deploy and live check pending.

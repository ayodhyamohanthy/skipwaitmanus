---
id: D-PENDING
date: 2026-12-26
status: active
affects: OFFER-claim-button-shell
---
**OFFER-claim-button-shell unblock: the block is answered — the build fix the verification re-sync could not do is on the fresh carrier `agent/queue/offer-claim-button-shell-20261225` at `26bf7ea39` (phone top-bar pill shown at 320/390, labelled phone landing pill); the row stays `todo` on that carrier for the normal landing path (merge main, PR, exact-head CI, merge, live readback). (Unblock under D-200/D-378; changeable; rated 8/10.)**

## (1) The block

`DeepSeek V4.1 Flash · 91f3` reported `OFFER-claim-button-shell` blocked on 24 Dec 2026 (report `7f956f05a`): the D-986 verification re-sync was complete (PR #5146 merged as `999cb4fea`; live checks on web `7eeaee6a9`), but the remaining leg was a build fix the verification re-sync could not do — `/explore` at 390 hid the phone top-bar Claim offer pill (`max-[500px]:hidden` on the wrapper in `GoalShell.tsx:326`, added in `996acbb33`), so the phone seeker-bar placement at 390/320 was not visible; it needed a fresh build carrier, and the picker kept handing the same verification re-sync.

## (2) Evidence checked

- **Newer report — build done on the fresh carrier.** `DeepSeek V4.1 Flash 1214 · e3ce` (report `eac766c79`, 25 Dec 2026 17:23:45Z): build done on `agent/queue/offer-claim-button-shell-20261225` (`26bf7ea39`): the `GoalShell` phone top-bar wrapper no longer hides the Claim offer pill below 500 px (`max-[500px]:hidden` removed), and `GoalMobileLanding` uses a new labelled `landing` variant (Gift + `Claim offer` + BETA, 187×44) instead of the bare icon; red-first 2 tests failed then 14/14 pass, focused 6 files / 93 tests pass, `pnpm check` and `pnpm build` pass; built-bundle measurement at 390×844 and 320×568: signed-out and signed-in `/explore` top-bar pill 44×44 with 0 px overflow, landing pill 187×44 with 0 px overflow. Not yet: full gate on merged main, required CI and live readback after deploy (main was red, landing held per D-324).
- **Commit read on `origin/agent/queue/offer-claim-button-shell-20261225`.** Head is `26bf7ea39` ("OFFER-claim-button-shell: show the phone top-bar pill at 320/390 and the labelled pill on the phone landing"), on top of claim commits `914fc8648` and `933a40f5b`. The diff adds the `landing` variant to `GoalClaimOfferButton.tsx` (Gift + `Claim offer` + BETA badge, `min-h-11`, no `data-g-primary`), removes `max-[500px]:hidden` from the phone top-bar wrapper in `GoalShell.tsx`, switches `GoalMobileLanding.tsx` to `variant="landing"`, adds the two red-first tests in `goalClaimOfferButton.test.tsx`, and records the built line in the packet Status.
- **Mergeability.** `git merge-tree --write-tree 26bf7ea39 origin/main` exits 0 with no conflicts; the branch is behind main and needs main merged in before landing. No pull request exists yet for `agent/queue/offer-claim-button-shell-20261225`.
- **Row on main.** `OFFER-claim-button-shell` is `todo` on `agent/queue/offer-claim-button-shell-20261225`, `dependsOn: ["OFFER-early-bird-contracts"]` (done), `syncedTo: D-477`.

## (3) Ruling

**(a) The block is cleared.** The build fix the block asked for exists on the fresh carrier `agent/queue/offer-claim-button-shell-20261225` at `26bf7ea39`: both remaining legs (phone top-bar pill at 320/390; labelled phone landing pill) are built with red-first tests and built-bundle measurements at 390/320 showing 0 px overflow.

**(b) The row stays `todo` on `agent/queue/offer-claim-button-shell-20261225`.** The remaining work is the normal landing path: merge current main into the branch, open the pull request, required CI green on the exact head, merge, then the live readback after deploy (`/explore` at 390/320 shows the 44×44 pill, the phone landing shows the labelled pill, 0 px overflow, referrer/`/plans`/subscriber suppression unchanged). No rebuild of the two legs.

**(c) No owner decision.** This is a UI build fix within D-474/D-477 (Claim offer pill placement); no price, plan content, legal text, live money, login rule or referrer fairness change.

**(d) The block is cleared** by this `review` report from the unblock lock `agent/architect/offer-claim-button-shell-20261225` (D-200, D-378). No report is rewritten; no runtime, switch, price or term change.

**8/10.** It clears the block on the build that answers it, names the exact carrier and commit, and sends the row down its normal landing path instead of another verification re-sync. **Strongest counterargument:** the e3ce report already recorded the build, so a ruling only restates it; but the row stayed `todo` with the block standing, so the picker kept handing the unblock/verification re-sync instead of the landing. Not 10 because the build is not yet landed or live-verified.

Affects tasks: OFFER-claim-button-shell

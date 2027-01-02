---
id: D-20270103000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001
date: 2027-01-02
status: active
affects: QA-live-chat-money-guard
---
**UNBLOCK QA-live-chat-money-guard (D-200, D-378 under D-212 and D-520 (5)): the 2 Jan 2027 blocked report stands in substance but its cited release is stale — the remaining live dispatch waits on PR #7910 (the agreed carrier for the D-393 sandbox seeker's card-lock fix) landing once the live release's D-212 lights 4-7 are green, then deploying; the row stays `todo` on its fresh carrier, needs no rebuild, and must not be reported blocked again on the old `1df2aea7d1` evidence.**

UNBLOCK ruling under D-200 and D-378 (any session that neither raised the block nor holds the task), with D-212, D-520 (5), D-1259, D-393 (a), D-12000000000, D-1209, D-153, D-437 and D-434. Ruling only: no code, runtime, switch, environment, dependency, price, money, login, identity, privacy or legal change.

## (1) What the blocked row is

`QA-live-chat-money-guard` (row `ROADMAP`, `todo`, carrier `agent/queue/qa-live-chat-money-guard-20270102`) is the manual-dispatch Live QA mode `chat-money-guard` that proves the chat money-request guard end to end as the fixed D-393 demo seeker, referrer and QA admin demo. Its build is already merged: PR #8063 (merge `bee99c4d2f`) put the `chat-money-guard` dispatch option, the manual-dispatch-only job, `scripts/live-qa-chat-money-guard.mjs`, `scripts/liveQaChatMoneyGuard.mjs` and their tests on `main`. The 2 Jan verification re-sync (PR #8086, merge `b694a75274`) verified those and left the row `todo` on the fresh carrier (D-1209) because the live acceptance leg has not passed.

The live leg failed closed: dispatched `mode=chat-money-guard` run [53200728114](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53200728114) (2027-01-01T21:15Z, live `1df2aea7d1`) signed in seeker, referrer and admin, then failed with `free_wallet_unavailable` before creating the sandbox conversation. Cause: the 1 Jan 2027 UTC monthly roll met the D-1259 verified-card gate (`FREE_CREDITS_REQUIRE_CARD_VALIDATION=true`, `wrangler.jsonc:134`; `FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD = true`, `shared/planFamily.ts:102`) and opened the fixed D-393 sandbox seeker's free cycle locked. On `origin/main` `291263d7ac` (2 Jan 2027), `server/creditCycles.ts` still carries no sandbox exemption, so another dispatch today would fail the same way.

## (2) The fix, and the hold that blocks it

- **PR #7910** (`agent/bug/7875-live-qa-network-seeker-ask-offline-journey-could-not-complete`, head `b6e8a8867f`, `Refs #7875`) is the agreed landing carrier for the shared root cause: `server/creditCycles.ts` exempts the sandbox seeker from `cardLocked` in `openCycleTx` via `isSandboxSeeker` plus 65 lines of tests in `server/creditCycles.cardValidation.test.ts`; it is `MERGEABLE` / `CLEAN` with no auto-merge armed, last updated 2027-01-01T10:58Z.
- **PR #7911** (`agent/bug/7876-...`, head `bc536abff9`, `Refs #7876`) fixes the same root cause but is `CONFLICTING` / `DIRTY`; its own comments defer to #7910 as the carrier and say it will slim to its unique pieces once #7910 lands. #7910's body does not yet carry `Refs #7876`; adding it lets both issues credit the fix (D-409).
- **Neither is a registered release fix.** `releaseFixTasks` grants repair priority only to a row whose note carries `Fixes release: <live sha>` or `Fixes incident: #<n>`; no row carries one for this fix, so D-212's hold (`releaseLandingHold`: lights 4-7 red bound to the live web SHA) keeps both PRs out of `main` while the hold stands (D-520 (5)).

## (3) Current live state (2 Jan 2027, 03:35-03:45 UTC, origin/main `291263d7ac`)

- **The cited release is gone.** Live web and API both serve `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a` (`/api/health/ready` `commitSha`, `build-info.json` `targetSha` from Deploy Web run 53243110612 built 03:41:32Z, `api-runtime` tag `9e48ba8ca3`), not `1df2aea7d1`. Production is healthy: `/api/health/jobs` answers `ok: true` with 42 jobs and 0 overdue; 0 open `incident` issues.
- **The hold still stands, from a transient deploy-pipeline red.** The newest Deploy API run [53242633146](https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/53242633146) (requested head `0ef709e99b`) failed in `resolve-target` at 03:39:23Z: that head's CI run 53242581555 was cancelled, so no journey-tested bytes existed for it and the newest journey-tested main commit stayed `9e48ba8ca3`. Light 4 therefore reads red on live SHA `9e48ba8ca3`; `--status` at 03:35Z printed "Confirmed red: landings only are held except registered incident/release fixes and documentation-only pull requests (D-520 (5)); branch work continues." Main tip `291263d7ac`'s CI run 53243172978 was pending at 03:41Z. The earlier reason in the blocked report ("Deploy API runs failing" on `1df2aea7d1`) is no longer the live cause, but the D-212 hold is real until a Deploy API run completes green on a journey-tested main tip.

## (4) Ruling

1. **The block is valid only while the D-212 hold stands; the row is not blocked on anything in its own build.** Do not rebuild, reopen or re-run the carrier's build: PR #8063 is merged and verified on `main`. Row stays `todo`, `branch` stays `agent/queue/qa-live-chat-money-guard-20270102`, `dependsOn` stays empty (no row owns the card-lock fix; it is bug-issue PR #7910).
2. **Unlock order, no owner action needed:** (a) wait for a Deploy API run to complete success for a journey-tested main commit so lights 4-7 are green on the live release; (b) land PR #7910 — add `Refs #7876` to its body so both #7875 and #7876 credit the fix; #7911 then merges `main` and keeps only its unique pieces or closes; (c) once a deploy serves the fix live (`server/creditCycles.ts` with the sandbox exemption, verified by the live commit SHA), dispatch `live-qa.yml` with `mode=chat-money-guard`; (d) verify the redacted summary and captures record every acceptance leg (sandbox conversation, matching notice only on the matching message, clean no-notice, sender reminder, one-tap Report in the admin safety queue and its dismissal) at 1280x900 and 390x844, then mark this row `done — <sha>` and verify `AUDIT-chat-money-guard` (row 0109) done, removing its dependency edge and `needsAccess` per the packet.
3. **No blocked report on the stale evidence.** Any later session that picks this row before step (a) re-checks only the current live release lights and PR #7910's state; if lights 4-7 are still red it leaves the row `todo` on the same carrier and names the current run, never the retired `1df2aea7d1` one.
4. **Documentation-only path.** This ruling, the packet Status and the row's `syncedTo` land as a docs-only pull request through the red live release (D-520 (5)) from the unblock lock `agent/architect/qa-live-chat-money-guard-20270102`.

## Rating and counterargument (D-023)

7/10: it corrects stale evidence, names the one code fix and the exact release condition, and prevents a rebuild or a loop of blocked reports on the wrong release. Strongest counterargument: the ruling does not itself advance PR #7910 — but landing the fix before the D-212 hold clears cannot succeed (the latest Deploy API run is red on `9e48ba8ca3`), so the next real move is the Deploy API run succeeding and #7910 then arming auto-merge.

## Sources

- PRs: #8063 (merge `bee99c4d2f`), #8086 (merge `b694a75274`), #7910 (head `b6e8a8867f`, CLEAN/MERGEABLE), #7911 (head `bc536abff9`, CONFLICTING); issue #7875 and #7876 (both open, `bug` + `automated`); run 53200728114 (failed `free_wallet_unavailable`); Deploy API run 53242633146 (failed `resolve-target`); Deploy Web run 53243110612 (success, target `9e48ba8ca3`); main CI 53243172978 (pending).
- Live reads 2027-01-02 03:41-03:44 UTC: `https://skipwait.me/api/health/ready` `9e48ba8ca3`; `https://skipwait.me/build-info.json` `targetSha 9e48ba8ca3`; `https://skipwait.me/api/health/jobs` `ok: true`, 0 overdue; `gh issue list --label incident --state open` empty; `gh api .../git/ref/tags/api-runtime` `9e48ba8ca3`.
- Code on `origin/main` `291263d7ac`: `wrangler.jsonc:134`; `shared/planFamily.ts:102`; `server/creditCycles.ts` (no sandbox exemption); `scripts/nextTaskReleaseCore.mjs:49-74`; `scripts/nextTaskCore.mjs:2595-2638`; `scripts/liveQaJourneyContracts.mjs` `freeWallet`.
- Decisions: D-200, D-378, D-212, D-520 (5), D-1259, D-393 (a), D-12000000000, D-1209, D-409, D-153, D-437, D-434.
- Row/packet: `docs/plans/rows/12000000000-QA-live-chat-money-guard.json`; `docs/plans/QA-live-chat-money-guard.md`; `docs/plans/rows/0109-AUDIT-chat-money-guard.json`.

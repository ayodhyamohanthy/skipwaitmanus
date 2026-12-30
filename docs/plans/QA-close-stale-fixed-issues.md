# QA-close-stale-fixed-issues: verify on live/main and close four fixed-but-open issues (#3464, #3465, #3466, #5029)

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-25000000.md) · row `docs/plans/rows/25000000-QA-close-stale-fixed-issues.json` · branch `agent/queue/qa-close-stale-fixed-issues`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-stale-fixed-issues` / Tier 2 |
| Lane / branch | `qa-close-stale-fixed-issues` / `agent/queue/qa-close-stale-fixed-issues` |
| Depends on | none |
| Tracked issues | #3464, #3465, #3466, #5029 |
| Out of scope | #6790/#6791 (D-409 auto-close), #5774, #2935/#2914 (covered rows), open PR #5196 |
| Checked | main `eecce05d7f`, live web/API `f4a874f03c`, D-25000000 |

## Why

The open `bug`-labelled issues are each already covered (see D-25000000 (1)); no `incident` issue is open. A separate audit of the other open issues found four that are fixed on main or live yet still open, with no row or packet covering their closure: #3464 (the landing's create-account door), #3465 (the daily money check's demo-wallet and informational coverage lines), #3466 (the flow-health no-transition window and sandbox exclusion) and #5029 (the phone consent notice). Three old branches (`landing-signup-door`, `money-check-housekeeping`, `baseline-no-transition-window`) still sit on origin for three of them.

The bug and issue list is what the picker, the owner and the audits read: a fixed-but-unclosed issue reads the same as a live regression.

Evidence checked on main `eecce05d7f`, 31 Dec 2026 (all four issues OPEN; no `docs/qa/*.md` records them; no row, packet, decision or open pull request names them):

| Issue | Open issue | Fix on main / live |
|---|---|---|
| #3464 | The landing has no account door for a new visitor (19 Dec finding) | Live web `f4a874f03c` at 390: `New here? Create a free account` → `/sign-in`; `shared/landingContent.ts:312`, `client/src/pages/goal/home/GlobalLandingHero.tsx:103` |
| #3465 | MONEY-check housekeeping: stop reporting demo wallets and the all-zero coverage line | `server/dailyMoneyCheck.ts:1296,1352,1542,1554`; `server/scheduledJobRunner.ts:21-22` (`notes`, D-707) |
| #3466 | FLOW data quality: no-transition count is all-time and includes the sandbox | `server/flowBaselineSource.ts:35-38,46-47`; `ADMIN-baseline-no-transition-buckets` (PR #6699, D-9000) |
| #5029 | Consent bar is static at the foot of the landing page; at 390 a first-time visitor never sees it | Live web `f4a874f03c`, 390x844 with consent cleared: `Essential only` / `Accept all` at top 788 inside 844 (1280x800: top 715 inside 800); `CONSENT-first-step-band` row 12002, `bbf85f0f5`; PR #5189 `3b08313411` |

- **Board and pull requests checked 31 Dec 2026:** no open row tracks this closure batch; open PR #5196 (`agent/ui/consent-one-shape`) is a superseded consent PR with two failing checks and is not part of this row; `QA-verify-fixed-bug-issues` (row 1113) and `QA-verify-open-bug-issues` (row 1688) name bug-labelled issues only, and `BOARD-owner-batch-verify-issues` (row 9000000) names #2935/#2914/#2890/#2850.

## What to do (`owns`)

`docs/qa/stale-fixed-issues-verification.md`, `docs/plans/QA-close-stale-fixed-issues.md` and `docs/plans/rows/25000000-QA-close-stale-fixed-issues.json`.

1. **For each of the four issues**: run the issue's own check on the live canonical release (skipwait.me and its live API) or on the main tree where the check is server-only (the daily money check, the flow baseline), record the URL/command, measured result, live release SHA or main commit, date and fixing PR/commit in `docs/qa/stale-fixed-issues-verification.md`.
2. Close each verified-fixed issue with one comment naming the live release SHA (or main commit), the measured check and the fixing commit; one comment per issue.
3. Leave any issue that still reproduces open with the exact failing check and report `blocked`, so a fix row can be registered; never close an issue on code reading alone where a live check was possible.
4. Do not touch #6790/#6791 (D-409 auto-close), #5774, #2935/#2914, open PR #5196 or the three stale branches; name them as out of scope in the record.
5. **`docs/plans/QA-close-stale-fixed-issues.md`** and its row file **`docs/plans/rows/25000000-QA-close-stale-fixed-issues.json`** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Docs-only; required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the issue list can trust that these four issues are either closed with evidence or named with their failing check; no stale fixed issue remains open from this set.
- Truth: a close comment carries the live release SHA or main commit, the measured check and the fixing commit; a fix that is not live is never called fixed live.
- Privacy: no personal data, account id, token or employer secret in the verification record or comments.
- Failure stays honest: an unverifiable check keeps the issue open and reports the exact gap.

## Acceptance

- `docs/qa/stale-fixed-issues-verification.md` has one row per issue with the check, measured result, release SHA or main commit, date and fixing PR/commit; each verified issue is closed with its evidence comment; any still-reproducing issue is left open with its failing check and a reported block. Required CI green on the exact head; docs-only.

## Sources

- Issues #3464, #3465, #3466, #5029; main `eecce05d7f`; live web/API `f4a874f03c`; hydrated Playwright reads of `https://skipwait.me/` at 390x844 and 1280x800 on 31 Dec 2026; `shared/landingContent.ts:312`, `client/src/pages/goal/home/GlobalLandingHero.tsx:103`, `server/dailyMoneyCheck.ts:1296,1352,1542,1554`, `server/scheduledJobRunner.ts:21-22`, `server/flowBaselineSource.ts:35-38,46-47`; decision D-25000000; D-409, D-633, D-707, D-9000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-close-stale-fixed-issues: done — 21ea11907f — ZCode DeepSeek · 16f2 — 2026-12-31 — branch agent/queue/qa-close-stale-fixed-issues; all four verified and closed with one evidence comment each. #3464: live web/API `bbd7dace8b` at 390x844 and 1280x800 renders `New here? Create a free account` href `/sign-in` (box y 679..723 / 629..673, scrollY 0) and 390x844 `/sign-in` → `I want a referral` shows `New here? This creates your free account.`; fix 38c30b74ee (D-709). #3465: main `d847d0548d` skips `DEMO_TEST_BILLING_EMAIL` (dailyMoneyCheck.ts:1296,1352), clean `provider_recon_coverage` is informational and carried in `notes` (:1509-1511,:1542,:1554; scheduledJobRunner.ts:22, D-707); `vitest run dailyMoneyCheck sandboxTopUp scheduledJobRunner scheduledJobsContract flowBaseline` 15 files/295 tests pass; fix cfc4f62a2d. #3466: main `d847d0548d` counts asksWithoutTransition by the weekly table's UTC-week window with sandbox/operator/admin/suspended exclusion (flowBaseline.ts:280-287, flowBaselineSource.ts:33-38) and `server/flowBaselineNoTransition.test.ts` passes in that 295-test run; fix 7148fb9f4c (PR #6699, merge cb6d217c4d, D-9000). #5029: live `bbd7dace8b` at 390x844 no stored consent shows `Essential only`/`Accept all` at y 788..836 inside the 844 viewport (notice y 711..844; 1280x800 y 715..755 inside 800, notice y 606..776); fixes bbf85f0f52 and 3b08313411 (PR #5189). Record: `docs/qa/stale-fixed-issues-verification.md`; docs-only change, required CI on the exact head recorded in the PR.

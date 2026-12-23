# QA-chat-money-report: follow a chat warning to the admin queue

Status: `QA-chat-money-report` — todo · Tier 2 QA only · [D-1146](../decisions/D-1146.md) · 0/2 widths verified · no live pass.

A seeker asked for payment needs to report the exact message in one tap and know it arrived. A referrer discussing salary should see no warning. Check both outcomes where the conversation happens ([Fogg: reduce effort](../PSYCHOLOGY.md)).

**Baseline, 23 Dec 2026.** At 05:32 UTC, web `ae88c1517` served the D-530 Privacy §03 sentence and guard JavaScript; API `b0c1d9476` answered ready. Focused tests passed 123/123 on `2cac6bed2`. The guard is on (D-538). This row has no dependencies: `AUDIT-chat-money-guard` needs the evidence from this run.

## Protected run

Add `mode=chat-money-report` to `live-qa.yml` as a separate `workflow_dispatch` job on `refs/heads/main` only. Exclude it from default, scheduled, deploy-triggered and all other jobs. Preserve `roles`, shared `live-qa` concurrency and every existing mode. Use `contents: read`, Ubuntu 24.04 and only the existing masked reviewer bindings in the protected steps. No new secrets, identities, providers, real money, checkout, product, pricing, Privacy or CI policy changes.

1. Target only `https://skipwait.me`. Record web `git-commit` and ready API SHA before and after; require each to stay stable. Reuse `scripts/liveQaJourneyContracts.mjs`, `scripts/liveQaSeekerJourney.mjs` and `scripts/liveQaSafety.mjs`. Before creating anything, verify separate fixed D-393 demo seeker, referrer and admin sessions, their roles, sandbox routing, free wallet and quote, and actual admin queue access. Stop on missing or uncertain proof. Allow only the required writes for each actor.
2. At **1280 then 390**, use a fresh request per width. Exclude pre-existing IDs, bind a unique run/width marker and creation key, verify the free allocation and have the demo referrer accept that request. Use the real conversation UI. Send a synthetic payment request as the referrer: require the draft reminder, successful send and delivery to the seeker. Locate “SkipWait referrers never ask for money” on that message. Verify zero automatic reports in the browser and queue.
3. Click **Report** once inside that notice. Require exactly one `POST /api/safety-reports` with only `messageId`, `referralRequestId` and `reason: "Asked for or offered money"`, HTTP 201 and “Reported. Thank you.” In memory, match exactly one new `GET /api/admin/safety-reports` row: returned `report.id`, request, seeker `reporterUserId`, `details` equal to `Message #<messageId>`, reason, `status: open` and server `sandbox: true`.
4. D-278 reports can snapshot thread bodies. Send the synthetic salary control **after** the report so it stays outside that snapshot. Verify delivery, no reminder or warning on the control and no additional report.
5. In `finally`, reconcile uncertain writes by reading current state; never retry blindly. Dismiss only the positively matched, run-owned open sandbox report via its decision route and verify `dismissed` on reread. Independently run owned cleanup: referrer steps back, seeker withdraws when pending; verify withdrawn state and request-keyed ledger spend/refund. Fail on lost responses, ambiguity, drift or cleanup gaps; leave uncertain rows untouched and report unresolved residue. Dismissal and withdrawal do not delete history.

## Proof and checks

Start red with workflow isolation and mocked runner tests. Cover both widths, missing or wrong roles, denied admin, non-free quotes, stale or foreign rows, automatic or duplicate reports, wrong IDs/reason/status, missing sandbox marker, warning on salary, response loss, unsafe dismissal, cleanup failure, SHA drift and evidence leaks. Raise the exact Playwright job-count pin from 16 to 17 for the added job; keep every existing assertion.

```sh
pnpm vitest run scripts/liveQaChatMoneyReport.test.ts scripts/liveQaChatMoneyReportRunner.test.ts scripts/ciMarkerSkip.test.ts scripts/liveQaWorkflows.test.ts scripts/liveQaJourneyContracts.test.ts scripts/liveQaSeekerJourney.test.ts scripts/liveQaSafety.test.ts
pnpm check
git diff --check
```

After required CI and merge, dispatch `gh workflow run live-qa.yml --ref main -f mode=chat-money-report`. Require **2/2 widths**, one correlated report and verified cleanup each. Allowlist only run link, date, SHAs, widths, counts, fixed result codes and masked captures of the guard states. Exclude message bodies, personal data, IDs, account/admin content, raw responses and traces from logs and artifacts. Skip unsafe captures and fail closed.

Record evidence only in [GAPS-dec9 B4-5](GAPS-dec9.md); leave the original audit open until proven (D-986, D-1129). Sentry monitoring follows D-497. Track real-device coverage separately: the BrowserStack journeys lack this check; 390 is a browser viewport.

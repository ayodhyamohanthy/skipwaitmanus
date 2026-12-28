# REFER-coverage-invite-claim — colleague invite banner captures (2026-12-20)

Task `REFER-coverage-invite-claim` (D-855), branch `agent/queue/refer-coverage-invite-claim`,
session `new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · b39c`.

## What was captured

The production build (`pnpm build`, `dist/public`) served statically; `/referrer?company=google.com`
was loaded signed out with Playwright (Chromium) and every `/api/*` call answered by intercepted
**fictional** fixtures (no account, provider or production write; every external request blocked):

- `referrer-google-1280.png` — 1280×900: the REFERRER SETUP dialog with the coverage banner
  "Strengthen private coverage / A colleague at google.com invited you to verify your work email
  and choose whether to help. Your name and work email stay private." and the share actions.
- `referrer-google-390.png` — 390×844 (full page 390×1042): the same banner and dialog at phone width.

| File | Width | Horizontal overflow | Page errors | Waiting-request claim | Demand reads |
| --- | --- | --- | --- | --- | --- |
| `referrer-google-1280.png` | 1280 | 0 | 0 | absent | 0 |
| `referrer-google-390.png` | 390 | 0 | 0 | absent | 0 |

`results.json` records the exact banner text, the email share body
(`If you work at google.com, verify a work email and choose whether to help:` + `/referrer?company=google.com`),
zero `/api/company-demand` reads, zero unmocked routes and zero page errors.

## Automated proof

- `client/src/pages/referrer.otp.test.tsx` (17): red-first before the copy change, the signed-out
  `/referrer?company=acme.com&source=coverage&invite=abc123` recipient banner and the `google.com`
  component render failed on the old claim; after the change both assert the neutral invitation,
  no `has a waiting private referral request` / `A private referral request is waiting`, the neutral
  share message, the region name `Strengthen private coverage at <domain>`, the link shape with the
  invite code, and zero `fetch` calls for the banner.
- Affected referrer suites: `referrer.otp.test.tsx`, `ColleagueInviteCard.test.tsx`,
  `claimedReview.test.tsx`, `referrerGoal.test.tsx` — 65 passed.
- Gate on the branch merged with `origin/main` (`e4a209475`): `pnpm check` OK; design-token audit OK;
  migration lint OK; deploy-trigger check OK; `pnpm build` exit 0; full `LANG=en_US.UTF-8 pnpm vitest run`
  26,878 passed / 70 skipped with 17 failures in 15 unrelated files: 5 passed when re-run alone
  (`adminSupport`, `configContract`, `adminPaymentsReview`, `explore`, `JobsResultsPage`), 5 reproduced
  on unchanged main `23489aaf5` in a separate clone (`postOpportunity.stepUp`, `jobAsk`,
  `nextTaskSingleFlight` three tests), 4 known macOS host script/path failures (`branchHygiene`,
  `syncClone`, `syncTidy`, `nextTaskCommonDirLock`) and 3 sibling render failures (`postOpportunity`,
  `goalPostOpportunity`, `bothRolesSheet`). Required CI is the authoritative gate on the exact head.

## Unchanged

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
identity, privacy, legal or ranking-order change. `ColleagueInviteCard` keeps the real server
`waitingCount` line when it is above 0 and its neutral line at 0; the banner makes no demand read.

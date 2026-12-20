# REFER-coverage-invite-claim: the colleague invite landing page claims "<domain> has a waiting private referral request" for any company domain, including domains with zero waiting requests

| Field | Value |
|---|---|
| Task / tier | `REFER-coverage-invite-claim` / Tier 2 |
| Lane / branch | `refer-coverage-invite-claim` / `agent/queue/refer-coverage-invite-claim` |
| Depends on | none (shares `client/src/components/referrer/CoverageInviteBanner.tsx` with no other open row; `client/src/pages/referrer.otp.test.tsx` with the todo `AUTH-referrer-passkey-surfaces` row if still open; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-064, D-086, D-153, D-430) |
| Checked | main `d5dde8712` (live API `4834fab27`, web `e2f7ca72c`, 20 Dec 2026), D-855 |

## Why

The colleague invite link (`colleagueInviteUrl(companyDomain)` → `/referrer?company=<domain>`) is the
referrer-supply loop: a verified employee shares it with a colleague at the same company. The landing page
renders `ReferralCoverageInviteBanner` for any `?company=` value and states unconditionally that the domain
"has a waiting private referral request" — even when the domain has zero waiting requests. On 20 Dec 2026 the
public demand list is empty and Google, TCS, Wipro and OpenAI all answer `demand.state: "none"` (0 people),
yet `/referrer?company=google.com` tells the visitor "google.com has a waiting private referral request."
The claim also bypasses the D-086 k-anonymity floor: `toPublicDemand` returns `none` for 0, `few` for 1–2 and
`count` for 3+, while the banner asserts "at least one waiting request" for any domain.

Live reads, 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`):

| Read | Answer |
|---|---|
| `/referrer?company=google.com` (1280 and 390) | `STRENGTHEN PRIVATE COVERAGE` — `google.com has a waiting private referral request. Share one link with a trusted colleague there — they verify a work email and choose whether to help.`; share message `A private referral request is waiting at google.com. If you work there, verify a work email and choose whether to help:` |
| `GET /api/company-demand/google` | `{"demand":{"state":"none"}}` (0 people) |
| `GET /api/company-demand` | `{"companies":[]}` (no listed company has any waiting request; `orderDemandList` includes `few` entries too) |
| `GET /api/company-demand/tcs`, `/wipro`, `/openai` | `{"demand":{"state":"none"}}` |

Source on main `d5dde8712`:

- `client/src/components/referrer/CoverageInviteBanner.tsx:12-25` — renders the claim for any `companyDomain`
  (`<strong>{companyDomain}</strong> has a waiting private referral request...`) and the share message
  (`A private referral request is waiting at ${companyDomain}...`) without any demand read.
- `client/src/pages/goal/referrer/GoalReferrer.tsx:129,310` — renders the banner from the `?company=` query
  param (`inviteCompany`), so any visitor can open it for any domain.
- `client/src/components/referrer/ClaimedReview.tsx:251` — renders the same banner after an approved request.
- `client/src/components/referrer-home/ColleagueInviteCard.tsx:68-72` — the referrer's own card has the real
  `waitingCount` from `/api/referrer/colleague-invite` and shows the link even when `waitingCount === 0`.
- `shared/colleagueInvite.ts:16-20` — `colleagueInviteUrl(companyDomain)` = `/referrer?company=<domain>`.
- `shared/companyDemand.ts:119-123` — `toPublicDemand`: `none` for 0, `few` for 1–2, `count` for 3+ (D-086).

No open row or pull request covers this: `COMPANY-claim-referrer-path` (D-825) is the company-claim page's
referrer link; `ASK-presence-no-referrer` (D-832) is the ask drawer's presence line; `SUPPLY-kit-truth`
(D-814) is the outreach kit; `REFER-queue-email-promise` (D-824) is the referrer queue's empty state; none
changes the colleague invite banner's waiting-request claim.

## What to build (`owns`)

- **`client/src/components/referrer/CoverageInviteBanner.tsx`**: replace the waiting-request claim with a
  neutral invitation that is true for every domain and never discloses demand:
  - body: `A colleague at <domain> invited you to verify your work email and choose whether to help. Your
    name and work email stay private.`
  - share message: `If you work at <domain>, verify a work email and choose whether to help:`
  - keep the `Strengthen private coverage` eyebrow, the `aria-label` `Strengthen private coverage at
    <domain>`, the link shape `/referrer?company=<domain>` (+ `invite` code) and the share actions.
- **`client/src/components/referrer-home/ColleagueInviteCard.tsx`**: keep the real `waitingCount` line when
  it is above 0 (the card has the server count); when it is 0 the existing neutral line stays; the link is
  unchanged because the landing copy no longer claims a waiting request.
- **Red-first tests**: `client/src/pages/referrer.otp.test.tsx` — the signed-out recipient banner for
  `/referrer?company=acme.com&source=coverage&invite=abc123` contains the neutral invitation and does not
  contain `has a waiting private referral request` or `A private referral request is waiting`; the share
  message does not claim a waiting request; the region name, link and invite-code assertions stay; a
  component test renders the banner for `google.com` and asserts the neutral copy (no demand read).
- **Captures**: `design/goal-ui/captures/refer-coverage-invite-claim/` — 1280 and 390 of
  `/referrer?company=google.com` showing the neutral invitation with no waiting-request claim.
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **A colleague who opens `/referrer?company=<domain>`** reads a truthful invitation to verify their work
  email and choose whether to help, instead of being told a referral request is waiting when none is.
- **Truth:** the banner makes no claim about waiting requests or demand; the referrer's own card still shows
  the real `waitingCount` from the server; the D-086 k-anonymity floor is not bypassed.
- **No regression:** the banner's region name, link shape, invite code, share actions, the referrer sign-in
  form and the post-approval banner stay as today.
- **Failure stays honest:** the banner needs no read, so it cannot fail or invent a count.
- **No new cost or risk:** copy and tests only; no new read, provider, dependency, table or key.

## Acceptance

- Red-first `client/src/pages/referrer.otp.test.tsx`; affected referrer suites pass; `pnpm check`,
  design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the
  exact head (D-082).
- After deploy, `/referrer?company=google.com` at 1280 and 390 shows the neutral invitation and no
  `has a waiting private referral request` or `A private referral request is waiting`; 1280/390 captures in
  `design/goal-ui/captures/refer-coverage-invite-claim/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`): `/referrer?company=google.com` at 1280 and 390;
  `GET /api/company-demand`, `/api/company-demand/google|tcs|wipro|openai`.
- `client/src/components/referrer/CoverageInviteBanner.tsx:12-25`;
  `client/src/pages/goal/referrer/GoalReferrer.tsx:129,310`;
  `client/src/components/referrer/ClaimedReview.tsx:251`;
  `client/src/components/referrer-home/ColleagueInviteCard.tsx:68-72`;
  `shared/colleagueInvite.ts:16-20`; `shared/companyDemand.ts:119-123`.
- D-064, D-086, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- REFER-coverage-invite-claim: done — 870c48d07 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · b39c — 2026-12-20 — branch agent/queue/refer-coverage-invite-claim.
- Evidence: `CoverageInviteBanner.tsx` body "A colleague at <domain> invited you to verify your work email and choose whether to help. Your name and work email stay private." and share "If you work at <domain>, verify a work email and choose whether to help:", with eyebrow, aria-label, link shape and share actions kept; red-first `referrer.otp.test.tsx` (2 failed before, 17 pass after; google.com render makes no fetch); 65 affected referrer tests pass; check, token audit, migration lint, deploy triggers and build pass; full local vitest 26,878 passed / 70 skipped — 17 failures in 15 unrelated files (5 pass alone: adminSupport, configContract, adminPaymentsReview, explore, JobsResultsPage; 5 reproduced on main `23489aaf5`: postOpportunity.stepUp, jobAsk, nextTaskSingleFlight; 4 known macOS script/path: branchHygiene, syncClone, syncTidy, nextTaskCommonDirLock; 3 sibling render: postOpportunity, goalPostOpportunity, bothRolesSheet); 1280/390 captures in `design/goal-ui/captures/refer-coverage-invite-claim/` (0 overflow, 0 page errors, 0 demand reads). Live readback pending deploy.

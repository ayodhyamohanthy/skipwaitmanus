# WALL-refer-from-careers — QA proof

Dec 18 2026 · `ZCode · 7a9f` · branch `agent/queue/wall-refer-from-careers` · D-568 (3)(a), (5).

## Shipped in this change

- **Contracts** — `shared/wallCareersPicks.ts`: strict Zod contracts for the job list with `picked`/`opportunityId`/`postExpiresAt`, filters, tick request (`policyAnswer`, optional `rules`, optional `showPosterFirstName`), tick/untick answers, the fixed 25-open-post cap and exact error codes.
- **Server** — `server/wallCareersPicksRoutes.ts`, mounted in `server/_core/index.ts`:
  - `GET /api/wall/careers-jobs` lists open catalog jobs from the referrer's own listed employer's **verified** sources, newest first, with role and location filters and location facets; `private, no-store`.
  - `POST /api/wall/careers-jobs/:jobId/tick` requires a verified work-email access verdict, a D-057/D-408 session (work-email code, fresh passkey/password or step-up), a trusted same-origin JSON POST and an explicit employer-policy answer; **No** is refused; cross-company jobs are refused; unverified sources and closed jobs are refused; each tick creates/reuses exactly one 30-day D-022 post per referrer and catalog job with the job's posting link; the 25-open-post cap is enforced under row locks; optional D-517 rules are validated and stored per post; posts default to "a verified employee" and only show a chosen first name.
  - `POST /api/wall/careers-jobs/:jobId/untick` closes the referrer's post for that job idempotently.
  - A closed catalog job closes its post on the referrer's next read or tick.
- **UI** — `client/src/components/wall-picks/` (`WallCareersPicksPanel`, `WallPolicyGate`, `WallCareerJobRow`, `wallPicksApi`) mounted as **Roles you refer for** on `GoalReferrerSetup.tsx` after work-email verification and on `GoalReferrerHome.tsx`. Loading, error, offline, step-up, policy, cap, empty and filtered-empty states; native tick checkboxes; goal tokens/primitives only, no black commit.

## 10/10 precheck (D-437) and evidence

| Check | Evidence |
|---|---|
| Any user / entry path | Verified referrer through `GoalReferrerSetup` after work-email code and `GoalReferrerHome`; unverified returns an empty company, signed-out/unverified/WorkOS-only sessions refused by tests |
| Any device | 1280 and 390 Playwright journey; 0 px horizontal overflow at 390 on setup and home; native checkbox/select/input accessible names |
| Accessibility | `@axe-core/playwright` over the panel at 1280/390 on both pages: **0 violations** in 4 views |
| Empty / error / offline / step-up / cap / closed / policy | `client/src/components/wall-picks/wallCareersPicksPanel.test.tsx` (11 tests) and `wallPicksWiring.test.tsx` (2 tests): loading then empty, retry after 503, offline cached list with blocked tick, `work_email_code_required` step-up without standalone sign-in, closed-job alert + refetch, 25-post cap disabled reason, policy No pass, Not sure allowed, first-name choice, filters, tick/untick |
| Server guards | `server/wallCareersPicksRoutes.test.ts` (16 tests): auth/session/origin, verified-source own-company list + ordering + filters, cross-company 403, idempotent repeat, 24→25 allowed and 26th refused, closed job refusal and auto-close, untick close/reopen same row, policy No refusal and missing answer 400, optional rules validation/storage, anonymous default vs chosen first name |
| Contracts | `shared/wallCareersPicks.test.ts` (5 tests): strict shapes, scope override rejection, cap literal, policy enum, no owner leak |
| Every sentence true today (D-153) | Copy names "a verified employee" unless the first-name toggle is chosen; 25 open posts; each tick's live post links the catalog job; closed jobs can't be ticked; no promise of a referral or outcome |
| Money / privacy / identity | No price, charge, payout, ranking or badge; posts are existing D-022 posts with the existing public projection; responses carry no owner id/email; employer-policy No posts nothing; no schema, migration, switch or provider change |

## Focused tests

```
pnpm exec vitest run shared/wallCareersPicks.test.ts server/wallCareersPicksRoutes.test.ts \
  client/src/components/wall-picks/wallCareersPicksPanel.test.tsx \
  client/src/components/wall-picks/wallPicksWiring.test.tsx
```
34/34 passing (5 shared + 16 server + 11 panel + 2 wiring). `pnpm check`, `node scripts/design-token-audit.mjs`, goal-page boundary tests (77) and the existing referrer-home/setup suites (117 tests) pass.

## Real local-server browser journey (D-547)

Full steps, synthetic seed details and capture links: [design/goal-ui/captures/wall-refer-from-careers/README.md](../../design/goal-ui/captures/wall-refer-from-careers/README.md).

Summary: signed-in verified referrer at 1280 and 390 on the real built server + local MySQL. Policy gate appears before ticks; No hides all ticks; Yes reveals the company's three verified-source jobs; role and location filters narrow the list; ticking creates one anonymous public D-022 wall post with the job's posting link; home keeps the tick; ticking a second role, unticking one, and re-ticking enforce one post per role without duplicates; 390 tick/untick works with 0 px overflow; axe reports 0 panel violations. Captures: `design/goal-ui/captures/wall-refer-from-careers/`.

## Still separate / unverified

- Required CI on the exact head, landing and the live post-deploy readback on the hosted D-393 sandbox remain unverified until the PR is green and released; this local run does not claim a production check.
- No live email or payment provider was called; the referrer used a real signed server session against the local sandbox database.

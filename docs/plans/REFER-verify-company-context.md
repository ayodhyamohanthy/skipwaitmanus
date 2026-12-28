# REFER-verify-company-context: the company page's employee link drops the company context for a signed-in unverified colleague

| Field | Value |
|---|---|
| Task / tier | `REFER-verify-company-context` / Tier 2 |
| Lane / branch | `refer-verify-company-context` / `agent/queue/refer-verify-company-context` |
| Packet | `docs/plans/REFER-verify-company-context.md` |
| Checked | main `742439c6e`, D-1012 |
| Depends on | `REFER-verify-company-default` (D-997): both edit `GoalVerify.tsx`; whoever lands second merges current main and keeps both changes |

## Why

The company page is the main supply entry for the companies seekers ask for most (D-064): a listed
company page with no verified referrer renders `Work at <Company>? Verify your work email to help.`
through `ReferrerVerifyLink` (`client/src/components/refer/ReferrerVerifyLink.tsx:25-43`;
`client/src/pages/ExploreCompany.tsx:219,250`; `client/src/pages/explore/CompanySeoLoading.tsx:77`;
`client/src/pages/ExploreDiscoveredCompany.tsx:97`; `client/src/components/demand/CompanyDemandLine.tsx:28`).

For a signed-in unverified account (`access.status === "unverified"`, `ReferrerVerifyLink.tsx:29-31`)
the link is `<Link href="/verify">` with no company, even though the component already receives
`companyDomain`. `GoalVerify.tsx` reads no `company` query param (`:138-165`), and after D-997
(`REFER-verify-company-default`, PR #4291) `/verify` starts with no company selected. So a colleague
who clicks the employee link on the Google page lands on `/verify` with no company selected and must
search the company list for their employer. The signed-out path goes through `/refer` and the
work-email sign-in, which verifies the domain directly; the gap is the signed-in unverified path.

`client/src/components/refer/referrerVerifyLink.test.tsx:49-54` pins `href === "/verify"`. No open
row or PR covers the company context: `REFER-verify-company-default` (D-997) removes the Wipro
default and does not add a company param; `REFER-door-referrer-pages` (PR #4198) routes signed-out
referrer CTAs through `/refer`; `REFER-verify-link-remaining` (D-919) changed the links into
`/verify` (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/components/refer/ReferrerVerifyLink.tsx`**: for `access.status === "unverified"`,
  render `/verify?company=<encodeURIComponent(companyDomain)>` when `companyDomain` is present
  (else `/verify`). Keep the signed-out `/refer`, `code_required` step-up, `verified` next step,
  `checking` and `error` branches unchanged.
- **`client/src/pages/goal/verify/GoalVerify.tsx`**: read the `company` query param (safe same-origin
  value) and preselect the listed company whose slug or domain matches it; keep D-997's no-default
  behavior when the param is absent or unmatched (no Wipro or first-company fallback). Keep the
  company grid, search, `Suggest it` link and every other step unchanged.
- **Red-first tests**: `client/src/components/refer/referrerVerifyLink.test.tsx` (signed-in
  unverified link is `/verify?company=acme.com` when `companyDomain` is given and `/verify` without
  it) and `client/src/pages/verifyGoal.test.tsx` (arriving at `/verify?company=google.com` checks the
  Google radio and enables Continue; arriving without the param keeps no company selected and
  Continue disabled; an unmatched param keeps no company selected).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1342-REFER-verify-company-context.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any colleague on desktop or phone:** clicking the company page's employee link lands on `/verify`
  with their company already selected and Continue enabled; a visitor arriving without the param
  still picks their company (D-997).
- **Truth:** the preselection comes from the company page's own domain and the listed directory;
  an unmatched or missing param selects nothing.
- **Keyboard and screen reader:** the company options stay `role="radio"` buttons with
  `aria-checked`; the disabled Continue states its reason; the search box and focus flow are
  unchanged.
- **Failure stays honest:** the directory error/retry, empty directory, email validation, code
  attempts and resend states are unchanged.
- **No new cost or risk:** one query param and one derived selection.

## Acceptance

- Red-first `referrerVerifyLink.test.tsx` and `verifyGoal.test.tsx` fail before the change and pass
  after; affected verify/referrer suites stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with main;
  required CI green on the exact head (D-082).
- After deploy, a signed-in unverified colleague on `/explore/google` clicks the employee link and
  `/verify` opens with Google selected; `/verify` without the param still opens with no company
  selected.
- No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
  login, identity, privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `742439c6e`):
  `client/src/components/refer/ReferrerVerifyLink.tsx:25-43`;
  `client/src/pages/ExploreCompany.tsx:219,250`;
  `client/src/pages/explore/CompanySeoLoading.tsx:77`;
  `client/src/pages/ExploreDiscoveredCompany.tsx:97`;
  `client/src/components/demand/CompanyDemandLine.tsx:28`;
  `client/src/pages/goal/verify/GoalVerify.tsx:34,138-165`;
  `client/src/components/refer/referrerVerifyLink.test.tsx:49-54`.
- D-064, D-030, D-049, D-057, D-153, D-437, D-434, D-200, D-085.

## Status

- REFER-verify-company-context: todo — registered by CEO review (D-1012) — 2026-12-21.
- REFER-verify-company-context: in progress — GPT-6 Astra · ffd4 — 2026-12-28 — branch agent/queue/refer-verify-company-context
- REFER-verify-company-context: review — GPT-6 Astra · ffd4 — 2026-12-28 — PR #6417 (head 17af366ae, branch merged with main 94e397917): unverified ReferrerVerifyLink renders `/verify?company=<domain>` (plain `/verify` without one); GoalVerify preselects a listed company by domain or slug from `?company=`, no selection when absent/unmatched (D-997 kept); red-first tests 2 failed then 55/55; affected suites 367 passed plus 76/76 on the three verify/demand suites; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass. Landing waits on main CI green (D-324); live 390/1280 readback on `/explore/<company>` after deploy.
- REFER-verify-company-context: make green — DeepSeek V4.1 Flash · ace7 — 2026-12-28 — took over PR #6417 (head b7096d5cc); four D-940 pins still expected bare `/verify` (companySeoWorld, companySeoLoading, explore, exploreCompany.verifyReturn) and now expect `/verify?company=<domain>`; 7 suites / 180 tests pass locally; new CI run on the pushed fix waits.
- REFER-verify-company-context: verification re-sync — ZCode · e1ad — 2026-12-28 — PR #6417 merged as 58b857ab8 (in main 6ae1f9ef9): `ReferrerVerifyLink` renders `/verify?company=<encoded domain>` for a signed-in unverified colleague (bare `/verify` without a domain) and `GoalVerify` preselects a listed company by domain or slug from `?company=` with no selection when absent or unmatched (D-997 kept); red-first tests pass; the 7 affected suites are 181/181 green on merged main 6ae1f9ef9. Live leg UNVERIFIED live: production web/API measured at f6ed8688, which does not contain 58b857ab8 (deploy pipeline lags main); the signed-in unverified `/explore/google` → employee link → `/verify?company=google.com` readback waits on that deploy. Row stays open on fresh carrier `agent/queue/refer-verify-company-context-20261228`; next session verifies the live readback once deployed and does not rebuild.
- REFER-verify-company-context: done — 58b857ab8 — verified 2026-12-28 (verification re-sync, D-986) by DeepSeek V4.1 Flash · 7b6c — PR #6417 (merge 58b857ab8) is on main and in live web + API commit 1b0c31f15 (GET /api/health `commitSha` and the page `git-commit` meta both 1b0c31f15; it contains 58b857ab8). The 7 affected suites pass 181/181 on the branch. Live readback on skipwait.me `1b0c31f15` with the signed-in unverified session simulated at the network layer (Playwright probe: live bundle and live `/api/companies` 875 companies; only tRPC `auth.me` and `/api/company-referrals/access` mocked to the unverified state; no real signed-in live account session): `/explore/google` renders "Work at Google? Verify your work email" → `/verify?company=google.com` (before deploy on e285bb7e8 it was `/verify`); `/verify?company=google.com` checks the Google radio and enables Continue; `/verify?company=tcs` (slug) checks TCS and enables Continue (before deploy: nothing); `/verify` and `/verify?company=not-a-listed-company.example` check nothing and keep Continue disabled. No server, API shape, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change. Row marked done.

# COMPANY-claim-referrer-path: the company page's "Claim this company if you work here" link leads to a page that says it does not enroll you as a referrer and offers no link to do so

| Field | Value |
|---|---|
| Task / tier | `COMPANY-claim-referrer-path` / Tier 2 |
| Lane / branch | `company-claim-referrer-path` / `agent/queue/company-claim-referrer-path` |
| Depends on | none (shares `client/src/pages/ExploreCompany.tsx` with the todo `REFER-company-verify-return` row and `client/src/pages/CompanyClaim.tsx` with the todo `D-048-K-kit-company-claim-signin` row; whoever lands second merges current main and keeps both changes) |
| Tracked issue | none (measured live on 20 Dec 2026; D-064, D-107, D-153, D-430) |
| Checked | main `d665dfc2f` (live API `4834fab27`, web `e2f7ca72c`, 20 Dec 2026), D-825 |

## Why

D-064 (owner): referrer supply is built first at the companies seekers ask for most. On a company page
the employee-facing link near the top says "Claim this company if you work here." and opens
`/company/claim` (the D-107 company dashboard). That page tells the employee "Sign in for company access.
This does not enroll you as a referrer." and offers no link to the referrer sign-up; the actual referrer
link ("Work at <Company>? Verify your work email") sits at the bottom of the company page, after the jobs
section. An employee who wants to give referrals and follows the first employee link reaches a dead end.

Live reads, 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`):

| Read | Answer |
|---|---|
| `/explore/google` (1280 and 390) | `Claim this company` → `/company/claim`; `Work at Google? Verify your work email` → `/sign-in?intent=referrer&returnTo=%2Freferrer-setup` (bottom of the page) |
| `/company/claim` (1280 and 390) | `Sign in for company access. This does not enroll you as a referrer. If you arrived from an email, reopen that link after signing in.` + seeker sign-in options; links: skip, `skipwait.me` → `/`, `For companies` → `/for-companies` only |
| `/company/claim` links | no link to `/refer`, `/sign-in?intent=referrer` or `/referrer-setup` |

Source on main `d665dfc2f`:

- `client/src/pages/ExploreCompany.tsx:219` — `<Link href="/company/claim">Claim this company</Link> if you work here.`
  near the top of the page; `:249` — `Work at ${company.name}? Verify your work email` →
  `referrerSignInHref()` at the bottom.
- `client/src/pages/CompanyClaim.tsx:79` — `<p>{copy.signin}</p><SeekerSignIn ... />`; no referrer link.
- `design/goal-ui/content.json:1140` — `claimCompany.signin`: "Sign in for company access. This does not
  enroll you as a referrer. If you arrived from an email, reopen that link after signing in."
- `client/src/lib/referrerSignIn.ts` — `referrerSignInHref()` (default `/referrer-setup`), the only
  referrer sign-in link (D-030).

No open row or pull request covers this: `REFER-company-verify-return` is the return destination after a
referrer verifies; `D-048-K-kit-company-claim-signin` is the flag-off claim page's sign-in primitives;
`COMPANY-presence-empty-source` (D-818) is the presence line and share prompt; `SUPPLY-kit-truth` (D-814)
is the outreach kit; none adds the referrer path to the claim page or beside the claim link.

## What to build (`owns`)

- **`client/src/pages/CompanyClaim.tsx`**: under the sign-in prompt (`copy.signin`), add one line for the
  employee who wants to give referrals instead: `Want to give referrals instead?` followed by a link
  `Verify your work email` → `referrerSignInHref()` (work-email sign-in only, D-030), shown on the signed-out
  claim page at 1280 and 390. Keep `copy.signin` unchanged (owner-approved legal-adjacent copy stays as is).
- **`client/src/pages/ExploreCompany.tsx`**: beside the claim link near the top, make the two employee paths
  explicit: keep `Claim this company` for the company dashboard with the audience word `Employer?` (or keep
  the sentence and add the referrer link beside it) and add `Work at ${company.name}? Verify your work email`
  → `referrerSignInHref()` beside it, so an employee who wants to refer does not have to scroll past the
  jobs section; keep the bottom link as today.
- **Red-first tests**: `client/src/pages/CompanyClaim.test.tsx` — the signed-out claim page shows the
  `Verify your work email` link with `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"` (never a
  seeker sign-in or social link); `client/src/pages/explore.test.tsx` — the company page shows the referrer
  link beside the claim link with the same href, and the claim link still goes to `/company/claim`; the
  existing claim-link and claim-page tests stay passing.
- **Captures**: `design/goal-ui/captures/company-claim-referrer-path/` — 1280 and 390 of `/company/claim`
  with the referrer link and `/explore/google` with both employee links.
- **This packet**: Status line, evidence.

No server, API shape, schema, migration, switch, environment key, dependency, price, money, login, identity,
privacy, legal or ranking-order change. The referrer link uses the existing `referrerSignInHref()` (D-030).

## 10/10 precheck (D-437)

- **An employee at Google, TCS or any company page** who clicks the employee link near the top finds the
  referrer sign-up path on the claim page (and beside the claim link), instead of a page that says it does
  not enroll them as a referrer and stops.
- **Truth:** the claim page still says it does not enroll you as a referrer; the new link goes to the
  work-email-only referrer sign-in (`referrerSignInHref()`), never a personal-email or social sign-in.
- **No regression:** the claim page's sign-in, dashboard, copy, `no-referrer` meta and the company page's
  claim link, bottom referrer link, ask drawer, jobs and presence line stay as today.
- **Failure stays honest:** the claim page's error and sent states are unchanged.
- **No new cost or risk:** two links and their tests; no new read, provider, dependency, table or key.

## Acceptance

- Red-first `client/src/pages/CompanyClaim.test.tsx` and `client/src/pages/explore.test.tsx`; affected
  company-page and claim suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check
  and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, `/company/claim` at 1280 and 390 shows `Verify your work email` →
  `/sign-in?intent=referrer&returnTo=%2Freferrer-setup`; `/explore/google` shows the referrer link beside
  `Claim this company`; 1280/390 captures in `design/goal-ui/captures/company-claim-referrer-path/`.
- No server, API shape, schema, migration, switch, environment key, dependency, price, money, login,
  identity, privacy, legal or ranking-order change.

## Sources

- Live reads 20 Dec 2026 (API `4834fab27`, web `e2f7ca72c`): `/explore/google` at 1280 and 390 (claim and
  referrer links); `/company/claim` at 1280 and 390 (sign-in sentence and links).
- `client/src/pages/ExploreCompany.tsx:219,249`; `client/src/pages/CompanyClaim.tsx:79`;
  `design/goal-ui/content.json:1140`; `client/src/lib/referrerSignIn.ts`.
- D-064, D-107, D-030, D-153, D-430, D-437, D-434, D-200, D-085.

## Status

- COMPANY-claim-referrer-path: in progress — new-provider-19/deepseekv4.1-flash-1214 · c3d5 — 2026-12-20 — branch agent/queue/company-claim-referrer-path. Built: `CompanyClaim.tsx` adds `Want to give referrals instead?` + `Verify your work email` → `referrerSignInHref()` under `copy.signin`; `ExploreCompany.tsx` adds `Work at <Company>? Verify your work email` → `referrerSignInHref()` beside the claim link near the top (bottom link kept). Red-first `CompanyClaim.test.tsx` + `explore.test.tsx` 73/73; `pnpm check`, design-token audit, migration lint, deploy triggers, `pnpm build` green; 1280/390 captures + `manifest.json` + `PROOF.md` in `design/goal-ui/captures/company-claim-referrer-path/`. Live readback after deploy remains.
- COMPANY-claim-referrer-path: done — 6c6d5c739 — verified 2026-12-24 (verification re-sync, D-986) by new-provider-10/deepseek/deepseek-v4.1-flash-1214 · cabd — [PR #3865](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/3865) merged as `6c6d5c739` (branch `agent/queue/company-claim-referrer-path`), an ancestor of `origin/main`; changed only the two client pages, their tests, the packet and the captures; `release/verified` success on the merge commit; main CI unit tests (shard 1/1) green on `422ac9284`; local focused `CompanyClaim.test.tsx` 10/10 pass (local `explore.test.tsx` 83/84: the unrelated D-176 `goal-drawer` test timed out under host load). Live web/API `348742f87` at 1280, 390 and 320: `/company/claim` keeps `This does not enroll you as a referrer.` and shows `Want to give referrals instead?` + `Verify your work email` → `/refer?returnTo=%2Freferrer-setup` (the D-508/D-511/D-973 refer door; the packet's `/sign-in?intent=referrer` href predates the door; `/refer` answers 200 with the work-email-only door and no social login); `/explore/google` shows `Company dashboard` → `/company/claim` (label per D-1184) with `Work at Google? Verify your work email` → `/refer` beside it and the bottom link kept. 1280/390 captures + `manifest.json` + `PROOF.md` in `design/goal-ui/captures/company-claim-referrer-path/`. No server, API, schema, migration, switch, env, dependency, price, money, login, identity, privacy, legal or ranking-order change. Every acceptance leg passed.

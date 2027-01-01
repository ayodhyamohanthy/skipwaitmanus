# REFER-company-verify-link: the company pages and demand lines send a signed-in unverified account's "Verify your work email" link to the standalone work-email sign-in instead of /verify

| Field | Value |
|---|---|
| Task / tier | `REFER-company-verify-link` / Tier 2 |
| Lane / branch | `refer-company-verify-link` / `agent/queue/refer-company-verify-link` |
| Packet | `docs/plans/REFER-company-verify-link.md` |
| Checked | main `2e4e7ed60`, D-940 |
| Depends on | none |

## Why

D-919 (`REFER-verify-link-remaining`) fixed the signed-in unverified verify link on
`/referrer/wall-link` and `/post-opportunity`: a signed-in account without a verified work email
adds one at the in-portal `/verify` enrollment, while a signed-out visitor keeps
`referrerSignInHref()`. The standalone work-email sign-in resolves the work email to its canonical
account and mints a session for that account (`server/_core/otpLogin.ts`), not the account the
person is already signed in with — the "standalone code sign-in (that would make another account)"
path D-057/D-245 warns against.

The company pages and demand lines still ignore the signed-in state. Every "Verify your work
email" link there is `referrerSignInHref()` for every visitor:

- **`client/src/pages/ExploreCompany.tsx:219`** — the claim-section link (when
  `VITE_COMPANY_CLAIM === "true"`): `<Link href={referrerSignInHref()}>Work at ${company.name}?
  Verify your work email</Link>`.
- **`client/src/pages/ExploreCompany.tsx:249`** — the bottom link:
  `<Link href={seoDocument ? referrerSignInHref() : "/post-opportunity"}>Work at ${company.name}?
  ${seoDocument ? "Verify your work email" : "Share a role"}</Link>`.
- **`client/src/pages/ExploreDiscoveredCompany.tsx:97`** — the worldwide company page:
  `<Link href={referrerSignInHref()}>Verify your work email to give referrals</Link>`.
- **`client/src/pages/explore/CompanySeoLoading.tsx:77`** — the route-code loading fallback:
  `<a href={referrerSignInHref()}>Verify your work email to give referrals</a>`.
- **`client/src/components/demand/CompanyDemandLine.tsx:31`** — the demand help line on a company
  page: `<Link href={referrerSignInHref()}>{demandHelpLine(companyName) link}</Link>`
  ("Work at <Company>? Verify your work email to help.").
- **`client/src/components/demand/CompanyDemandList.tsx:48`** — the demand list's employee line on
  `/explore`: `<SplitLine copy={DEMAND_UNLISTED_EMPLOYEE_LINE} href={referrerSignInHref()} />`
  ("Work at a company that isn't listed? Verify your work email to help people asking there.").

Live evidence, 21 Dec 2026 (live API `bfe9cafa9`, web `a8147264c`):

- `GET https://skipwait.me/explore/openai` HTML carries
  `Work at OpenAI? Verify your work email to help.` with
  `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`.
- `GET https://skipwait.me/companies/intel.com` HTML carries
  `Work at Intel? Verify your work email to help.` with the same
  `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`.

What a person hits today:

- a signed-in account without a verified work email (a seeker, or a referrer between employers)
  opens a company page or `/explore` and presses "Verify your work email"; the link goes to the
  standalone work-email code sign-in, which signs them into the work-email account instead of
  adding the work email to the account they are already using, leaving their existing history
  behind;
- a `code_required` session (D-057 personal-login session, or a D-494/D-408 session whose
  work-email proof is stale) is sent to the standalone sign-in instead of the in-session
  `GoalWorkEmailStepUp` that `/queue`, `/referrer-home`, `/referrer/impact`, `/post-opportunity`,
  `/inbox`, `/conversation/:id`, `/referrer/find-candidates` and `/referrer/wall-link` show;
- a verified referrer is sent to the sign-in page, which does not redirect a signed-in person.

Tests pin the current behaviour: `client/src/pages/exploreCompany.verifyReturn.test.tsx:98-104`
(mocks `useReferrerAccess` as `unverified` but expects `referrerSignInHref()`),
`client/src/pages/companySeoWorld.test.tsx:92`, `client/src/pages/explore/companySeoLoading.test.tsx:60-70`,
`client/src/components/demand/companyDemand.test.tsx:131,211` and
`client/src/pages/explore.test.tsx:830-831`.

No open row or pull request covers it: `REFER-verify-link-remaining` (D-919) is
`/referrer/wall-link` and `/post-opportunity` only; `REFER-company-verify-return` (D-702) and
`REFER-worldwide-verify-return` (D-844) changed the sign-in `returnTo` to `/referrer-setup`, not the
signed-in destination; `REFER-wall-link-gate` (D-935) is `/referrer/wall-link`; `REFER-setup-gate`
and `DRIVE-referrer-gate` (D-936) are `/referrer-setup` and the drive pages; `COMPANY-claim-referrer-path`
(D-825) added the claim-section link (board and open PRs checked 21 Dec 2026).

## What to build (`owns`)

- **`client/src/components/refer/ReferrerVerifyLink.tsx`** (new): one shared inline link that reads
  `useReferrerAccess` and renders the right action for the company-page and demand-line
  "Verify your work email" links. Props: `children` (the link text for the signed-out and unverified
  states), `companyDomain?: string | null` (the company's primary domain, for the verified state),
  `className?: string`, `onClick?: () => void`.
  - `signed-out` → `<Link href={referrerSignInHref()} className={className} onClick={onClick}>{children}</Link>`
    (unchanged).
  - `checking` → `<span className={className}>{children}</span>` (plain text, no link, no wrong
    destination flash).
  - `error` → `<Link href={referrerSignInHref()} className={className} onClick={onClick}>{children}</Link>`
    (safe fallback; the person can still sign in).
  - `unverified` → `<Link href="/verify" className={className} onClick={onClick}>{children}</Link>`
    (the in-portal enrollment, never `referrerSignInHref` for a signed-in person).
  - `code_required` → `<GoalWorkEmailStepUp access={access.access} />` (the in-session step-up).
  - `verified` → when `companyDomain` matches the verified `access.access.domain` (normalized,
    case-insensitive), `<Link href="/queue" className={className}>Review referral requests</Link>`;
    otherwise `<Link href="/post-opportunity" className={className}>Share a role</Link>`.
- **`client/src/pages/ExploreCompany.tsx`**: replace the claim-section link (`:219`) and the bottom
  link's verify branch (`:249`) with `ReferrerVerifyLink` (keep the bottom link's non-SEO
  `Share a role` → `/post-opportunity` branch and the claim link's `/company/claim` link
  unchanged; keep the copy "Work at <Company>? Verify your work email" for the signed-out and
  unverified states).
- **`client/src/pages/ExploreDiscoveredCompany.tsx`**: replace the `:97` link with
  `ReferrerVerifyLink` (keep the sentence and the "You decide each request." tail).
- **`client/src/pages/explore/CompanySeoLoading.tsx`**: replace the `:77` link with
  `ReferrerVerifyLink` (keep the sentence and the tail).
- **`client/src/components/demand/CompanyDemandLine.tsx`**: replace the `:31` link with
  `ReferrerVerifyLink` (keep the sentence split and the `trackClarityEvent("demand_help_clicked")`
  click).
- **`client/src/components/demand/CompanyDemandList.tsx`**: replace the `:48` employee line's
  `href={referrerSignInHref()}` with `ReferrerVerifyLink` (keep the seeker `/ask` line and the
  `trackClarityEvent("demand_help_clicked")` click).
- **`client/src/components/refer/referrerVerifyLink.test.tsx`** (new, red first): mock
  `@/hooks/useReferrerAccess` with a mutable status; assert `signed-out` renders
  `referrerSignInHref()`, `unverified` renders `/verify` and no `/sign-in`, `code_required` renders
  `GoalWorkEmailStepUp` and no link, `checking` renders plain text with no link, `error` renders
  `referrerSignInHref()`, `verified` with the same domain renders `/queue` ("Review referral
  requests"), and `verified` with a different domain renders `/post-opportunity` ("Share a role").
- **Existing tests**: update the pinned expectations and add the missing mocks —
  `client/src/pages/exploreCompany.verifyReturn.test.tsx` (signed-out keeps `referrerSignInHref()`;
  add unverified `/verify`, code_required step-up and verified states),
  `client/src/pages/companySeoWorld.test.tsx`, `client/src/pages/explore/companySeoLoading.test.tsx`,
  `client/src/components/demand/companyDemand.test.tsx`, `client/src/pages/explore.test.tsx`,
  `client/src/pages/companySeo.test.tsx` and `client/src/pages/explore/companyOutcomes.test.tsx`
  (mock `useReferrerAccess`; signed-out keeps `referrerSignInHref()`, unverified expects `/verify`).
- **`client/src/components/goal/goalBoundary.test.ts`**: add
  `MOVED_SURFACES.add("components/refer/ReferrerVerifyLink.tsx")` (the new goal-native component
  imports `GoalWorkEmailStepUp`).
- **`docs/plans/GOAL_UI_COVERAGE.md`**: add the `refer/ReferrerVerifyLink.tsx` line to §3 (D-167
  §6.3 requires every component under `client/src/components/` to have a catalogue line).
- **This packet**: Status line and evidence.
- **`docs/plans/tasks/1293-REFER-company-verify-link.json`** and
  **`docs/plans/assignments.json`**: row state only.

No server, API shape, schema, migration, route, switch, environment key, dependency, price, money,
login, identity, privacy, legal-text or ranking-order change. No sign-in rule change: the
signed-out links still use `referrerSignInHref()`; only the signed-in states change destination.

## 10/10 precheck (D-437)

- **Any signed-in person on desktop or phone:** an unverified account gets one clear "Verify your
  work email" action to `/verify`; a personal-login referrer gets the in-place step-up; a verified
  referrer gets a real next step (`/queue` at their company, `/post-opportunity` elsewhere); a
  signed-out visitor keeps the work-email sign-in link.
- **Truth:** no link says "Verify your work email" to an account that is already verified, and no
  signed-in person is sent to the standalone sign-in.
- **Keyboard and screen reader:** `ReferrerVerifyLink` keeps the existing link text and
  `GoalWorkEmailStepUp` uses the existing goal primitives and labels.
- **Failure stays honest:** a failed access check falls back to the sign-in link (no dead end);
  the demand line's click tracking stays.
- **No new cost or risk:** `useReferrerAccess` makes no request for a signed-out visitor; one
  shared component replaces six hand-built links.

## Acceptance

- Red-first `client/src/components/refer/ReferrerVerifyLink.test.tsx`; affected company-page,
  demand and explore suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger
  check and `pnpm build` pass; required CI green on the exact head (D-082).
- After deploy, a signed-in unverified account on `/explore/openai`, `/companies/intel.com` and
  `/explore` sees "Verify your work email" → `/verify`; a `code_required` session sees the step-up;
  a verified referrer sees "Review referral requests" → `/queue` or "Share a role" →
  `/post-opportunity`; a signed-out visitor keeps the work-email sign-in link.
- No schema, migration, switch, environment key, dependency, price, money, login, identity,
  privacy, legal or ranking-order change.

## Sources

- Code read 21 Dec 2026 (main `553505e35`):
  `client/src/pages/ExploreCompany.tsx:219,249`;
  `client/src/pages/ExploreDiscoveredCompany.tsx:97`;
  `client/src/pages/explore/CompanySeoLoading.tsx:77`;
  `client/src/components/demand/CompanyDemandLine.tsx:31`;
  `client/src/components/demand/CompanyDemandList.tsx:48`;
  `client/src/pages/exploreCompany.verifyReturn.test.tsx:47,98-104`;
  `client/src/pages/companySeoWorld.test.tsx:92`;
  `client/src/pages/explore/companySeoLoading.test.tsx:60-70`;
  `client/src/components/demand/companyDemand.test.tsx:131,211`;
  `client/src/pages/explore.test.tsx:830-831`;
  `client/src/hooks/useReferrerAccess.ts:17-23,47-55`;
  `shared/companyDemand.ts:167,185`.
- Live reads 21 Dec 2026: `GET https://skipwait.me/explore/openai`,
  `GET https://skipwait.me/companies/intel.com` (both serve
  `href="/sign-in?intent=referrer&returnTo=%2Freferrer-setup"`).
- D-057, D-245, D-494, D-408, D-702, D-825, D-844, D-882, D-919, D-935, D-936, D-153, D-437, D-434,
  D-200, D-085.

## Status

- REFER-company-verify-link: review — new-provider-18/deepseekv4.1-flash-1214 · 1e12 — 2026-12-21 — branch agent/queue/refer-company-verify-link, [PR #4115](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4115). Added `client/src/components/refer/ReferrerVerifyLink.tsx` and wired all six company-page and demand links (`ExploreCompany.tsx:219,249`, `ExploreDiscoveredCompany.tsx:97`, `CompanySeoLoading.tsx:77`, `CompanyDemandLine.tsx:31`, `CompanyDemandList.tsx:48`); red-first `referrerVerifyLink.test.tsx` 9/9; affected suites 112 + follow-up 29 pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` green; full vitest 28,193 passed (only the known macOS script failures and two load-flaky tests that pass in isolation). Exact-head CI pending.

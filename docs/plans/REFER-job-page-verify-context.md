# REFER-job-page-verify-context: the job page's employee invitation drops the company context

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9994.md) · `agent/queue/refer-job-page-verify-context` · no dependencies. Implementation needs a separate assignment.

**Human:** A colleague who is signed in but has not verified a work email opens a job page — `/jobs/<id>-<slug>`, one of 50,000 pages in the sitemap — and reads "For employees: Work at Sigmoid? Verify your work email to help." They tap it, expecting to verify at Sigmoid. They land on `/verify` with no company selected and have to find their employer in the 875-company list themselves; D-1012 already fixed exactly this on the company page. A verified Sigmoid employee on the same job page is offered "Share a role" → `/post-opportunity` instead of "Review referral requests" → `/queue`.

## Evidence (29 Dec 2026, origin/main `5534118000`; live https://skipwait.me probes; code read)

- **The job page's invitation passes no company domain.** `client/src/pages/jobs/JobsResultsDetail.tsx:44-48` renders the "For employees" aside with `<ReferrerVerifyLink className="inline-flex min-h-11 items-center text-g-ink underline underline-offset-[3px] hover:decoration-g-ink">{demandHelpLine(job.companyName)}</ReferrerVerifyLink>` (`:45-47`) and no `companyDomain` prop. The copy is `Work at <Company>? Verify your work email to help.` (`shared/companyDemand.ts` `demandHelpLine`).
- **What `ReferrerVerifyLink` does without a domain.** `client/src/components/refer/ReferrerVerifyLink.tsx:29-55`: signed-out → `/refer` (`:55`); **unverified** → `<Link href={domain ? `/verify?company=${encodeURIComponent(domain)}` : "/verify"}>` (`:44-45`); **verified** → `sameCompany = domain !== "" && domain === normalizeDomain(access.access.domain)` (`:48-49`) → `/queue` "Review referral requests" only when the domain is present, else `/post-opportunity` "Share a role" (`:50-52`).
- **Every company-page sibling passes it.** `ExploreCompany.tsx:227,268` (`companyDomain={company.domains[0]}`), `CompanyDemandLine.tsx:28-34` (`companyDomain={companyDomain}`), `ExploreDiscoveredCompany.tsx:98`, `CompanySeoLoading.tsx:77`. `JobsResultsDetail.tsx:45` is the only per-company invitation call site that passes none (`CompanyDemandList.tsx:31` has no single company and correctly passes none).
- **The job payload has no domain.** `shared/jobsResults.ts:775-790` (`jobsResultsJobSchema`: `companySlug`, `companyName`, `referrerPresence`, …). Live `GET https://skipwait.me/api/jobs/results?q=sigmoid` returns job `639790` with `companySlug: "sigmoid"`, `companyName: "Sigmoid"`, `referrerPresence: "none"` and no domain field.
- **Live pages.** `https://skipwait.me/jobs/639790-lead-mlops-llmops` (200) carries the SSR `<a data-job-page-invitation href="/refer">Work at Sigmoid? Verify your work email to help.</a>` (signed-out SSR is right; the hydrated explorer renders the React link); `https://skipwait.me/sitemap-jobs.xml` reports `live: jobs=50000 (ok)` and lists 50,000 job URLs.
- **One existing read gives the domain.** `client/src/lib/companyDirectory.ts:89-99` `useCompany(slug)` reads `GET /api/companies/:slug` (`fetchCompany`, `:62-70`) with the cached directory as placeholder data; `WarmConnectionsCheck.tsx:81-82` already uses the same pattern; `PublicCompany.domains` holds the primary domain first. A non-listed company's 404 leaves `data` undefined.
- **Tests today.** `client/src/pages/jobs/JobsResultsPage.test.tsx:26` mocks `useReferrerAccess` as `{ status: "signed-out" }` for the whole file; `:104-114` and `:146-153` pin the signed-out invitation href `/refer`; `:97-98` asserts every fetch call matches `/api/(jobs/results?|jobs/<id>/description$|wall/job-markers?)`. No test pins the unverified or verified href on a job detail.
- **Not covered** (29 Dec 2026, origin/main `5534118000`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's changed files checked): D-1012 (`REFER-verify-company-context`) fixed the company page and `CompanyDemandLine`; `JOBS-page-referrer-invite` (D-439) added the invitation to the job page without a domain; `JOBS-page-cls` (D-1213) placed it after the description; no row, packet or decision names the job page's missing company context. Only open PR #5092 touches `JobsResultsPage`/`JobsResultsPage.test.tsx` (wall job-marker read timing); none touches `JobsResultsDetail.tsx` or `ReferrerVerifyLink.tsx`.

## What to build (`owns`)

`client/src/pages/jobs/JobsResultsDetail.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/jobs/JobsResultsDetail.verifyLink.test.tsx` (new test file), this packet and its row file.

- **`JobsResultsDetail.tsx`:** in the `Detail` component that renders the "For employees" aside (`:44-48`), resolve the job's listed company by slug with the existing `useCompany(job.companySlug)` (`client/src/lib/companyDirectory.ts:89-99` — no new hook, no new endpoint, no server, schema or payload change) and pass `companyDomain={company?.domains[0]}` to `ReferrerVerifyLink`. Keep the link text (`demandHelpLine(job.companyName)`), the `max-gdesk` phone target, the description ordering (`descriptionAnswered` guard, `JobsResultsPage.test.tsx:118-136`) and the share prompt exactly as they are. When the read fails or 404s (unlisted company), `companyDomain` is undefined and today's behavior is unchanged. Read the directory through the existing `useCompany` query so React Query caches and dedupes it (one read per slug per page visit).
- **Red-first tests:** in a new `client/src/pages/jobs/JobsResultsDetail.verifyLink.test.tsx` (or with a mutable `useReferrerAccess` state in `JobsResultsPage.test.tsx`, as the file's `auth` mock already is) with `GET /api/companies/synthetic` answering `{ company: { slug: "synthetic", name: "Synthetic Co", domains: ["synthetic.example"], … } }`:
  - signed-in **unverified** job detail shows the invitation `href="/verify?company=synthetic.example"` (before: `/verify`);
  - a **verified** referrer whose `access.domain` is `synthetic.example` sees "Review referral requests" → `/queue` (before: "Share a role" → `/post-opportunity`);
  - a verified referrer at another domain still sees "Share a role" → `/post-opportunity`;
  - a 404 for the company read and the signed-out state keep today's `/refer`;
  - update `JobsResultsPage.test.tsx:97-98` so its public-reads pin allows `/api/companies/<slug>` (the one new public read) and every existing case stays green.
- **Honesty:** the link only names the domain the directory returns for that slug; no domain is derived from `applyUrl` or a company name, and no sample is shown (D-086/D-437).
- **Not in scope:** no change to `ReferrerVerifyLink.tsx`, the jobs results schema or API, the SSR job page (`functions/jobs/[id].ts`), `/verify`, `/refer`, the demand list, the directory read, `CompanyDemandList.tsx`, or any other call site; no server, API shape, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** the invitation's destination follows the signed-in verdict exactly as on the company page (D-1012): signed out → `/refer`; unverified → `/verify?company=<domain>`; verified at the same company → "Review referral requests" → `/queue`; verified elsewhere → "Share a role" → `/post-opportunity`. Nothing claims a referrer exists or promises a referral.
- **Any referrer, any device, any entry path:** `/jobs` detail pane and direct `/jobs/<id>-<slug>` at 390x844 and 1280x900, for listed and unlisted companies, signed out, signed in unverified, and verified.
- **A11y and phone rules:** the link keeps its `min-h-11` phone target and its text; no new control is added; the company read is silent while loading (today's children/href) and never blocks the page.
- **Empty, error, offline:** a failed or 404 company read leaves the link at today's destination; the page keeps rendering the rest of the detail.
- **Trust and word of mouth:** a colleague following the employee invitation on a job page verifies at their company without re-searching it, and a verified employee gets their queue shortcut where the company page already gives it.

## Acceptance

- Red-first pins fail before the change for the unverified (`/verify?company=synthetic.example`) and verified same-company ("Review referral requests" → `/queue`) states and pass after; the other-domain verified state, the 404 company read and the signed-out state keep today's href `/refer`; existing cases stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, focused Vitest for `client/src/pages/jobs/` (including `JobsResultsPage.test.tsx` and the new spec) and `client/src/components/refer/referrerVerifyLink.test.tsx`, and required CI on the exact head merged with main.
- The report states which commands ran; an unrun check is named, not implied.
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy or legal-text change.

## Status

- REFER-job-page-verify-context: in progress — DeepSeek V4.1 Flash · d4ed; takeover GPT-6 Astra · 9d71 — 2026-12-29 — branch agent/queue/refer-job-page-verify-context — built (dddf9eac82) and merged with main (d169a4a665); focused vitest 116/116 pass under Node 22, `pnpm check` passes; landing pending

## Sources

- Live probes 29 Dec 2026: `https://skipwait.me/api/jobs/results?q=sigmoid` (job `639790`, `companySlug: "sigmoid"`, `referrerPresence: "none"`, no domain field), `https://skipwait.me/jobs/639790-lead-mlops-llmops` (SSR anchor `/refer`), `https://skipwait.me/sitemap-jobs.xml` (`live: jobs=50000 (ok)`, 50,000 job URLs).
- Code on main `5534118000`: `client/src/pages/jobs/JobsResultsDetail.tsx:44-48`; `client/src/components/refer/ReferrerVerifyLink.tsx:29-55`; `client/src/lib/companyDirectory.ts:62-70,89-99`; `shared/jobsResults.ts:775-790`; `shared/companyDemand.ts` (`demandHelpLine`); `client/src/pages/ExploreCompany.tsx:227,268`; `client/src/components/demand/CompanyDemandLine.tsx:28-34`; `client/src/pages/ExploreDiscoveredCompany.tsx:98`; `client/src/pages/explore/CompanySeoLoading.tsx:77`; `client/src/pages/JobPathRedirect.tsx:14-19`; `client/src/pages/JobExplorer.tsx`; `client/src/pages/jobs/JobsResultsPage.test.tsx:26,97-98,104-114,118-136,146-153`; `scripts/jobPageFunction.test.ts:123`.
- Related decisions and rows: D-9994, D-1012, D-064, D-439, D-1213, D-153, D-437, D-434, D-200, D-085, D-515; rows REFER-verify-company-context, JOBS-page-referrer-invite, JOBS-page-cls.

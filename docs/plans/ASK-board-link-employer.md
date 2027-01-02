# ASK-board-link-employer: a Naukri job link is bound to Naukri as the employer on /ask while the preview route answers "Choose the company that posted it."

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-4019.md) · `agent/queue/ask-board-link-employer` · no dependencies. Implementation needs a separate assignment.

**Human:** a seeker copies a job link from Naukri — India's largest job board — into `/ask` (or `/start`, the `/explore` search box or the `/jobs` search box, which hand off to `/ask?jobUrl=…`). For `https://www.naukri.com/job-listings-software-engineer-infosys-bengaluru-123456` the page says **"Get referred at Naukri."**, "Only verified Naukri employees can see it", "Request now · goes to Naukri employees as they join" and under Job link ✓ "Matches Naukri's careers site" — while the job in the link is for another employer and the server's own preview route answers `unreachable` with "Choose the company that posted it." The request is built against company `naukri`, so a Naukri employee — not the employer's — can see it, and it can be charged there (D-034).

## Evidence (2 Jan 2027; origin/main `5ce7b94c9d212338f7858bdd9693181a08d1da22`; live web and API `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`; signed-out headless Chromium 1280x800 and 390x844; preview API, `/api/companies`, `/api/search`; code and tests read)

- **The page on live, both widths, identical text.** `/ask?jobUrl=https%3A%2F%2Fwww.naukri.com%2Fjob-listings-software-engineer-infosys-bengaluru-123456` (signed out):
  - h1 `Get referred at Naukri.`; context line `Naukri · Job Listings Software Engineer Infosys Bengaluru`;
  - `Only verified Naukri employees can see it`; `Request now · goes to Naukri employees as they join`; "Send your request now. It goes to verified Naukri employees as they join SkipWait, and nothing is spent until one can see it.";
  - Job link line: ✓ `Matches Naukri’s careers site`.
  - `https://www.naukri.com/job-listings-product-manager-acme-123456` gives the same page. The `/explore` search box and the `/jobs` search box, given either link, navigate to this same `/ask?jobUrl=…` page (both tested).
- **What the server answers for the same link.** `POST /api/job-link/preview` `{"url":"https://www.naukri.com/job-listings-software-engineer-infosys-bengaluru-123456"}` →
  `{"canonicalUrl":"https://naukri.com/job-listings-software-engineer-infosys-bengaluru-123456","status":"unreachable","employerConfidence":"unreachable","fetched":false,"reason":"We couldn't read this link","recoveryAction":"Choose the company that posted it."}`.
  `GET /api/search?q=<the link>` → `{"kind":"job-link","companies":[],"discovered":[],"jobLink":null,"jobs":[]}`.
  `GET /api/companies/naukri` → `{"slug":"naukri","name":"Naukri","industry":"Jobs marketplace","domains":["naukri.com"],"referrerPresence":"none"}`.
- **The code path.** `client/src/pages/Ask.tsx:90-108` (`urlCompany` effect, with `jobLinkPrefillEnabled()` true):
  - `:102` `host = new URL(completeTargetRoleUrl(composer.url).trim()).hostname`;
  - `:103` `const direct = host ? companies.find(item => domainBelongsToCompany(host, item.domains)) ?? null : null;`
  - `:104` `if (direct) { setUrlCompany(direct); return; }` — the safe-preview branch (`:105-106`) is never reached.
  - `domainBelongsToCompany` (`client/src/pages/explore/jobLinkPrefill.ts:56-63`) is a plain suffix test, so `www.naukri.com` matches directory company Naukri's `naukri.com`. `naukri.com` is in `HOSTED_JOB_PLATFORMS` (`shared/referralUrl.ts:129-142`, `:133`). The comment above the branch states the opposite rule (D-094 item 2): "with the switch on, only a company's own domains match locally. A hosted link takes its company only from a safe preview domain a directory company owns, and otherwise from none."
  - The drawer's own helper already treats board hosts as non-employers: `client/src/pages/explore/linkCompanyResolve.ts:17` `onJobBoard` and `:70` `if (onJobBoard(domain)) continue` inside `pickVerifiedDiscovered`. `Ask.tsx`'s direct branch has no such check.
- **The copy follows the wrong binding.** With `company` = Naukri, `linkHint` (`client/src/pages/explore/findModel.ts:98-103`) finds `jobLinkFitsCompany(url, ["naukri.com"])` true and its `onJobBoard` test false (the host equals the company's own domain), returning the pass `Matches Naukri’s careers site`; `jobLinkLine` (`client/src/pages/explore/jobLinkPrefill.ts:102`) returns null (suppressing the preview's "We couldn't read this link" line) because `linkHost(url)` matches the bound company's domain. `Ask.tsx:82-85` passes the bound `directoryCompany` to `useAskComposer`, and the send body carries `companySlug: company.slug` (`client/src/pages/explore/useAskComposer.tsx:1153`).
- **Scope.** Of the 899 companies in `GET /api/companies`, Naukri is the only one whose domain is on `HOSTED_JOB_PLATFORMS`; any future directory company with a job-board domain would hit the same branch.
- **Tests.** `client/src/pages/askHostedLink.test.tsx:128-166`: `:129-139` "never binds a hosted link to the first directory company" (Greenhouse link, preview 400 → send body has no `companySlug`); `:141-151` "takes a hosted link's company only from a safe preview a directory company owns" (preview `companyDomain: "infosys.com"` → Infosys); `:153-165` direct careers control (`careers.wipro.com` → Wipro). None has a hosted board whose host is also a directory company's domain.
- **Not covered** (2 Jan 2027; the 64 open rows in `docs/plans/rows/`, `docs/decisions/` and every open pull request's files and titles read): no row, packet, decision or open PR names Naukri link attribution or the `Ask.tsx` direct-host match. `ASK-role-title-uuid` (1089, done) is the slug-derived role title; `D-094-ai-in-ui.job-link` / `D-094` item 2 built the preview line and the hosted-link rule; `D-9675` is a jobs-list link on a known employer's own domain; `D-2310` is the `/explore`/`/jobs` search handoff; `ASK-why-me-step-order` (PR #8195) is the `/ask` 03 eyebrow.

## What to build (`owns`)

`client/src/pages/Ask.tsx`, `client/src/pages/askHostedLink.test.tsx`, this packet and its row file `docs/plans/rows/202701021150-ASK-board-link-employer.json`.

- **`client/src/pages/Ask.tsx`** — in the `urlCompany` effect (`:90-108`), the direct-host branch (`:102-104`) must not bind a hosted job-board host. Compute whether the host is a hosted board (`HOSTED_JOB_PLATFORMS.some(domain => host === domain || host.endsWith(\`.${domain}\`))`, matching `linkCompanyResolve.ts:17` `onJobBoard`) and skip the `direct` match when it is: a hosted link's company comes only from the safe-preview branch (`:105-106`) that names a directory company's domain, otherwise `urlCompany` stays null. Leave the switch-off branch (`:94-95`, `jobLinkFitsCompany`) and direct non-board career hosts (e.g. `careers.wipro.com` → Wipro) as they are.
- **Resulting page for a board link with no naming preview** — heading `Get referred.` (no company), the existing `UNLISTED_COMPANY_HINT` ("Pick the company for this link…", `client/src/pages/explore/findModel.ts:71`), the preview's own line "We couldn't read this link. You can still send it; we check the company when you send." (`jobLinkLine`), no "Only verified … employees can see it" and no "Matches … careers site"; the send body carries no `companySlug` (the existing hosted-link behavior pinned by `askHostedLink.test.tsx:129-139`).
- **Red-first tests** — extend `client/src/pages/askHostedLink.test.tsx` with a Naukri directory fixture (`{ slug: "naukri", name: "Naukri", domains: ["naukri.com"], … }`) and the link `https://www.naukri.com/job-listings-software-engineer-infosys-bengaluru-123456` whose preview is `{ status: "unreachable", employerConfidence: "unreachable", fetched: false, reason: "We couldn't read this link", recoveryAction: "Choose the company that posted it." }`. Pin:
  - (a) the page shows no `Get referred at Naukri.`, no `Only verified Naukri employees can see it` and no `/Matches .* careers site/`; it shows `UNLISTED_COMPANY_HINT` and the unreachable line, and the send body (`posts(fetchMock)`) has no `companySlug`;
  - (b) the existing Greenhouse-hosted, safe-preview and direct-careers tests (`:128-166`) stay green; on origin/main `5ce7b94c9d` the new test fails because the direct branch binds Naukri.
- **Verification** — focused vitest on `client/src/pages/askHostedLink.test.tsx`, `client/src/pages/ask.test.tsx`, `client/src/pages/ask.startHandoff.test.tsx`, `client/src/pages/explore/jobLinkPrefill.test.tsx`; `pnpm check`; `node scripts/design-token-audit.mjs`; `bash scripts/lint-deploy-migrations.sh`; `node scripts/check-deploy-triggers.mjs`; `pnpm build`; required CI on the exact head (D-082). After merge, live `/ask?jobUrl=<Naukri link>` shows `Get referred.`, the choose-company hint and the unreachable line with no "Get referred at Naukri.", and a direct careers link still binds its company.

**Not in scope:** `HOSTED_JOB_PLATFORMS`, the Naukri directory entry, `server/jobLinkPreview*.ts`, `/api/search`, the ask drawer (`client/src/pages/explore/`), the role-title slug line, copy, prices, plans, checkout, money, login rule, identity, privacy, legal text, routes, APIs, schemas, migrations, switches, environment keys, dependencies or ranking order.

## Red-first test (fails before the change)

On origin/main `5ce7b94c9d212338f7858bdd9693181a08d1da22`, `Ask.tsx:103-104` binds `www.naukri.com` to directory company Naukri because `domainBelongsToCompany("www.naukri.com", ["naukri.com"])` is true and the branch does not check `HOSTED_JOB_PLATFORMS`. The new Naukri test therefore renders `Get referred at Naukri.` and `Only verified Naukri employees can see it`, and the send body carries `companySlug: "naukri"`, so the red-first assertions fail before the change and pass after it.

## 10/10 precheck (D-437)

- **Truth (D-153):** the page stops naming Naukri as the employer for a board link the server cannot attribute; it shows the existing choose-company hint and the preview's own sentence.
- **Any user, desktop and phone:** the fix is in the shared `urlCompany` effect, so `/ask`, `/start` handoff, `/explore` search and `/jobs` search all get it; no layout change.
- **Privacy and money:** the request can no longer be created against a job-board company for another employer's job; no change to the preview route, auth, charges or identity.
- **Empty, error, offline:** with no company bound the page keeps the existing `UNLISTED_COMPANY_HINT` and the send-without-company path the hosted-link tests already pin; a safe preview that names a directory company still binds it; a direct careers host still binds its company.
- **Owner boundary:** no owner decision is required.

## Acceptance

- On a Naukri job link, `/ask` (and `/start` → `/ask`) shows `Get referred.` with the choose-company hint and the preview's unreachable line; no "Get referred at Naukri.", no "Only verified Naukri employees can see it", no "Matches Naukri's careers site".
- The send body has no `companySlug`; the existing hosted-link, safe-preview and direct-careers tests remain green.
- Required CI green on the exact head; live readback after merge as in Verification.

## Read receipt

- Origin/main at registration: `5ce7b94c9d212338f7858bdd9693181a08d1da22`; live web and API `5b2cb6eabff9c4207d8f6b41eb8bf94524052576`.
- Evidence: live probes at 1280x800 and 390x844 signed out, `POST /api/job-link/preview`, `GET /api/companies/naukri`, `GET /api/companies`, `GET /api/search`, and the code/tests above.

# EXPLORE-empty-source-copy: a company page with no careers source tells the truth instead of "No listed jobs were found in the latest careers-source check."

On 110 `/explore/<slug>` company pages whose company has no verified careers source (Google, Amazon,
Microsoft, IBM, Accenture, Cognizant, Infosys, TCS, Wipro, …), the server-rendered HTML says the
truthful "We can’t read Google’s job list yet. Its jobs may be on its own careers site.", and then the
hydrated page replaces it with "No listed jobs were found in the latest careers-source check." and a
"Retry careers check" button that only re-fetches the same empty document.

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-31750.md) · `agent/queue/explore-empty-source-copy` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a big employer’s page (Google, Amazon, Microsoft) and reads, after the page
hydrates, that a careers-source check found no jobs and can be retried. No source exists to check and
the retry cannot change anything; the server-rendered copy and the honest "Ask for a referral" next
step are already on the page. [Fogg’s Behavior Model](../PSYCHOLOGY.md): a dead retry spends the one
attempt a trust-sensitive visitor gives the page.

## Measured, 29 Dec 2026

Live `https://skipwait.me` (web/API `04973527d5`; origin/main `e3340c2cf9`), unauthenticated reads and
Playwright Chromium 390x844 and 1280x900 signed out:

- **The sweep.** `GET /api/companies` lists 875 companies. `GET /api/company-seo/directory/<slug>` for
  all 875 (29 Dec 2026, ~18:07 UTC) gave 736 `ready`, 126 `empty`, 7 `unavailable`, 6 that answered
  503 under the sweep’s parallel load and 200 on retry. **110 of the 126 empty documents have no
  source at all** (`sources: []`); the other 16 have a source (5 Lever dead boards, 6 Ashby/3
  Greenhouse with no catalog jobs, 1 Recruitee and 1 Radancy with zero jobs).
- **Server render (`/explore/google`, `/explore/amazon`).** "Jobs at Google We can’t read Google’s job
  list yet. Its jobs may be on its own careers site. Careers check: 2026-12-29 18:06 UTC . This
  check covers the checked sources, not every company opening." — from `shared/companySeoHtml.ts:64`.
- **Hydrated page (`/explore/microsoft`, `/explore/google`, 390x844 and 1280x900).** "Jobs at
  Microsoft … No listed jobs were found in the latest careers-source check." with a "Retry careers
  check" button (163x44 at 390, 163x40 at 1280; no horizontal overflow). `GET
  /api/company-seo/directory/google` is `state: "empty"`, `sources: []`, `checkedAt:
  "2026-12-29T17:32:28.219Z"`, `total: 0`, `indexable: false`; `/api/companies/google/jobs` has
  `source: null`.
- **Retry.** On `/explore/microsoft`, pressing "Retry careers check" sends the same `GET
  /api/company-seo/directory/microsoft` again (requests 1 → 2) and the page keeps the same sentence
  and button.

## Where the gap is

- `client/src/pages/ExploreCompany.tsx:270-271` renders `<CompanySeoSourceState document={seoDocument}
  retry={retrySeo} …>` for every `seoDocument.state !== "ready"`, including `empty` with `sources:
  []`.
- `client/src/pages/explore/CompanySeoDirectory.tsx:80-86`:
  `const reason = document.state === "unavailable" ? document.reason : undefined;`
  `const retryHelps = reason !== "unsupported_source";`
  `const status = document.state === "empty" ? "No listed jobs were found in the latest
  careers-source check." : reason === "unsupported_source" ? … : …;`
  `:92` renders "Retry careers check" whenever `retryHelps` (true for `empty`); `:93` offers
  "Request this company" only for `reason === "unsupported_source"`.
- `server/companySeoSources.ts:302-306` `noBoard` returns `{ state: "empty", jobs: [], sources: [],
  total: 0 }` for a company with no verified source: a no-source empty document is a normal,
  designed state.
- `shared/companySeoHtml.ts:64` already distinguishes `document.sources.length`: with sources "No
  jobs were returned by these checked careers sources."; with none "We can’t read <name>’s job list
  yet. Its jobs may be on its own careers site."
- `client/src/pages/companySeo.test.tsx:104,114,125` pin the empty-with-one-source sentence;
  `documentFor()` (`:44-52`) always carries one source, and `sources: []` appears only on
  `unavailable` fixtures (`:131,165,182,194,204`). No test covers `empty` with `sources: []`.
- Rule: D-153 (frozen writing rule) — wording states the actual action, outcome and cost plainly and
  promises only what works today; `CompanySeoDirectory.tsx:76-79` (`COMPANY-seo-retry-rule`) already
  says whether a retry can succeed decides whether the retry is offered.

## The change

- **`client/src/pages/explore/CompanySeoDirectory.tsx` — `CompanySeoSourceState`**: when `document.state
  === "empty" && document.sources.length === 0`, show `We can’t read ${document.name}’s job list yet.
  Its jobs may be on its own careers site.` (matching the server render) and do not offer "Retry
  careers check". Keep the existing "No listed jobs were found in the latest careers-source check."
  copy and Retry for `empty` with a real source, keep every `unavailable` branch
  (`unsupported_source` + "Request this company", `read_failed`, `source_failing`, `stale_source`),
  keep the website link and the rest of the component unchanged.
- **Red-first pins in `client/src/pages/companySeo.test.tsx`**:
  - an `empty` document with `sources: []` renders "We can’t read Example Works’s job list yet. Its
    jobs may be on its own careers site.", has no "Retry careers check" button, keeps the website
    link and the "Ask for a referral" next step;
  - an `empty` document with one source keeps "No listed jobs were found in the latest
    careers-source check." and the Retry button;
  - keep the existing empty, unavailable, unsupported-source and refused-source cases green.

## Acceptance

- Red-first tests fail before the change (the no-source empty document shows the check sentence and
  Retry) and pass after; existing tests stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs`, focused Vitest on `client/src/pages/companySeo.test.tsx`,
  `pnpm build` and the required CI on the exact head merged with main.
- Live readback after deploy: hydrated `/explore/google` and `/explore/microsoft` at 390x844 and
  1280x900 read "We can’t read Google’s job list yet. Its jobs may be on its own careers site." with
  no "Retry careers check" button; `/explore/pinterest` (a ready page) and an empty document with a
  real source are unchanged.
- No server, API, schema, migration, SSR render, sitemap, switch, environment key, dependency, price,
  money, login rule, identity, privacy, legal-text or ranking-order change.

## Never

- Do not change the server render (`shared/companySeoHtml.ts`) or the document schema; the server copy
  is already truthful.
- Do not change the `empty` copy or Retry behaviour for a document that has a real source, or any
  `unavailable` branch.

## Sources

- Live reads 29 Dec 2026 (~18:07 UTC): `GET https://skipwait.me/api/companies` (875),
  `GET /api/company-seo/directory/<slug>` for all 875, `GET /api/companies/google/jobs`,
  `GET /api/company-seo/directory/google`, raw `GET /explore/google` and `/explore/amazon`; Playwright
  Chromium 390x844 and 1280x900 signed out on `/explore/google` and `/explore/microsoft`.
- Code on origin/main `e3340c2cf9`: `client/src/pages/ExploreCompany.tsx:270-271`;
  `client/src/pages/explore/CompanySeoDirectory.tsx:76-99`; `shared/companySeoHtml.ts:64`;
  `server/companySeoSources.ts:302-306`; `client/src/pages/companySeo.test.tsx:44-52,104,114,125`.
- Related decisions and rows: D-31750, D-153, D-437, D-434, D-200, D-085, D-515, D-818, D-1279,
  D-1291, D-15000; rows COMPANY-phenom-jobs-empty, COMPANY-workday-seo-source,
  COMPANY-ashby-apply-path-case, COMPANY-greenhouse-apply-host, COMPANY-presence-empty-source.

## Status

- EXPLORE-empty-source-copy: registered — DeepSeek V4.1 Flash · af02 — 2026-12-30 — branch docs/ceo-review-explore-empty-source-copy-20261229; decision D-31750.
- EXPLORE-empty-source-copy: in progress — DeepSeek V4.1 Flash · c93e — 2026-12-30 — branch agent/queue/explore-empty-source-copy.
- EXPLORE-empty-source-copy: done — 8c9a186b24 (impl; pins f11894ba26) — DeepSeek V4.1 Flash · c93e — 2026-12-30 — branch agent/queue/explore-empty-source-copy. `client/src/pages/explore/CompanySeoDirectory.tsx` `CompanySeoSourceState`: an `empty` document with `sources: []` now shows the server-rendered sentence `We can’t read ${possessive(document.name)} job list yet. Its jobs may be on its own careers site.` (imports `possessive` from `./jobLinkPrefill`, so Google’s / Example Works’ match `shared/companySeoHtml.ts:28,64`) and offers no Retry; `empty` with a real source keeps `No listed jobs were found in the latest careers-source check.` and the Retry button; every `unavailable` branch, the website link and the Ask for a referral next step are unchanged. Red-first pins in `client/src/pages/companySeo.test.tsx`: the new no-source case failed 1/23 on the branch before the change (empty-with-one-source and existing suites passed), and all 23 pass after. `e2e/company-seo.e2e.ts:383` pinned the old "No listed jobs were found…" sentence for its no-source empty fixture (insertCompany only, no source); its expectation is updated to the no-source sentence and no Retry button (required CI e2e shard 2 caught the stale expectation). `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; full local vitest 35,475 passed / 12 failed in host-environment or load-timing tests (scripts branchHygiene/syncClone/syncTidy process tests and rate-limit/timing server tests; four re-run alone pass 86/86, `jobAsk.test.tsx` 11/11 alone), unrelated to this diff; exact-head CI and post-release live readback pending.

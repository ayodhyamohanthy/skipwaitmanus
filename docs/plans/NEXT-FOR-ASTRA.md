# NEXT-FOR-ASTRA: ten rows that are genuinely open

Rebuilt from the code on main `bcae7b63c`, not from the board. For each row the line names the
work and the file that is absent or unpinned today, so a session can tell in one read whether it
is real. Take the top row, build it, merge it, take the next. If a row turns out to be built,
say so in one line and move on.

1. `PERF-explore-lcp` — `/explore` misses the 4000 ms slow-4G LCP budget at 390px (4192 ms measured, issue #2566); no test pins the budget: `client/src/pages/Explore.test.tsx` does not exist.
2. `PUBLIC-chrome-touch-targets` — every interactive target on a phone must be at least 44x44 CSS px, and the header logo, footer links and breadcrumb Home link are under it; `client/src/components/nav/publicChromeTouchTargets.test.tsx` does not exist.
3. `LOC-typeahead` — search by job title, URL or company name must offer place suggestions; `client/src/pages/jobs/locationFilter.test.tsx` and `e2e/location-typeahead.e2e.ts` do not exist.
4. `FREE-credits-card-build` — the verified-card entry point the credits release depends on; `client/src/components/seekerCreditsCardValidation.test.tsx` and `client/src/pages/plansV2CardValidation.test.tsx` do not exist.
5. `FIRSTVISIT-job-link-company` — a pasted job link must resolve to the company that owns it on the first visit; `server/db.jobLinkCompany.test.ts` does not exist.
6. `SESSION-per-device-signout` — one device signing out must not sign the others out; `server/_core/sdk.test.ts` does not exist.
7. `AGENT-ACT-quote` — D-443 (2) gives every signed-in action an agent path; the quote path has none: `server/seekerAgentQuote.test.ts` does not exist.
8. `AGENT-ACT-privacy-requests` — the same rule for privacy requests; `server/seekerAgentPrivacyRequests.test.ts` does not exist.
9. `TECH-mobile-fill-race` — the e2e fills the company search once and waits while the panel re-renders and clears the field, so the button never enables; `e2e/mobile-app-shell-release.e2e.ts` does not exist.
10. `SEEKER-wait-ui` — the seeker wait screen, whose content file `design/goal-ui/content.json` is not in the tree.

## Do not pick: already built on main

Checked by reading the code, one line of evidence each:

- `P0-container-capacity` — another lane built it (`agent/queue/p0-container-capacity`, `c34e941`).
- `P0-company-seo-resolver-cpu` — `createCompanySeoResolverCache` is in `shared/companySeo.ts` and used by `server/companySeoService.ts`.
- `P0-api-slowdown-no-deploy` — `server/companyDirectory.ts` `list()` already reads only the two directory tables with `NO_OPEN_COMPANIES`.
- `JOBS-india-readable-boards` — the three Indian boards are first in `server/jobsIndexSeedBoards.ts` and `server/jobsIndexSweep.ts` already snapshots `laneThrottledBefore`.
- `JOBS-country-default-ranked` — D-1029 handling is in `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/lib/useLocationDefault.ts`.
- `TRUST-scoring-ui` — card mounted on `/referrer-home`, `/requests`, `/ask`, and its own test landed on `agent/queue/trust-scoring-ui`.

Rules that still hold: work on the row's own branch `agent/queue/<lane>`, keep the row's required
checks, and close the row with its own acceptance evidence when that is the only leg left.

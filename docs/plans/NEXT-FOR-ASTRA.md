# NEXT-FOR-ASTRA: what is actually open

The board's status field lags the code by weeks, so this file is built from the code on main
`037648f4f`. Before taking any row, run the same check this list was built with, because a row
can go stale again in an hour:

    node scripts/nextTaskCore.mjs >/dev/null 2>&1; \
    jq -r '.tasks[]|select(.status=="todo")|.owns[]?' docs/plans/assignments.json | sort -u | while read p; do
      case "$p" in *.ts|*.tsx|*.mjs) [ -e "$p" ] || echo "absent: $p";; esac; done

## Verified open, in the order to take them

1. `PUBLIC-chrome-touch-targets` — phone targets under 44x44: `client/src/components/nav/PublicNav.tsx` already carries `min-h-11`, but `client/src/components/goal/GoalStaticFrame.tsx` (footer and breadcrumb) carries none, and `client/src/components/nav/publicChromeTouchTargets.test.tsx` does not exist.
2. `AGENT-ACT-privacy-requests` — D-443 (2) gives every signed-in action an agent path; `server/seekerAgentRoutes.ts` has no privacy-request route and `server/seekerAgentPrivacyRequests.test.ts` does not exist.
3. `TECH-mobile-fill-race` — the e2e fills the company search once and waits while the panel re-renders and clears the field; `e2e/mobile-app-shell-release.e2e.ts` does not exist.
4. `PERF-explore-lcp` — `/explore` at 390 misses the 4000 ms slow-4G budget (4192 ms, issue #2566). The packet requires a local slow-4G A/B capture before any code change, so this one needs a production build and a browser, not a quick edit.
5. `SEEKER-wait-ui` — the seeker wait screen; its content file `design/goal-ui/content.json` is not in the tree.
6. `FIRSTVISIT-job-link-company` — a pasted job link must resolve to its company on the first visit; `server/db.jobLinkCompany.test.ts` does not exist.

## Verified built — do not pick

One line of evidence each, read from the code on main `037648f4f`:

- `P0-container-capacity` — built by another lane (`agent/queue/p0-container-capacity`, `c34e941`).
- `P0-company-seo-resolver-cpu` — `createCompanySeoResolverCache` in `shared/companySeo.ts`, used by `server/companySeoService.ts`.
- `P0-api-slowdown-no-deploy` — `server/companyDirectory.ts` `list()` reads only the two directory tables with `NO_OPEN_COMPANIES`.
- `JOBS-india-readable-boards` — the three Indian boards are first in `server/jobsIndexSeedBoards.ts`; `server/jobsIndexSweep.ts` snapshots `laneThrottledBefore`.
- `JOBS-country-default-ranked` — D-1029 handling in `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/lib/useLocationDefault.ts`.
- `TRUST-scoring-ui` — card mounted on `/referrer-home`, `/requests` and `/ask`; its own test landed on `agent/queue/trust-scoring-ui`.
- `AGENT-ACT-quote` — `quoteCost` is wired in `server/seekerAgentRoutes.ts` (line 3034).

Rules that still hold: work on the row's own branch `agent/queue/<lane>`, keep the row's required
checks, run the row's own tests locally before pushing, and close the row with its own acceptance
evidence when that is the only leg left.

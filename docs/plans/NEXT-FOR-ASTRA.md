# NEXT-FOR-ASTRA: what is actually open

Board status lags the code by weeks, and a row can be taken by another lane minutes after it
looks free. Two checks before you pick a row, both cheap:

    # 1. is the row's branch already on the remote? (empty = free)
    git ls-remote --heads https://github.com/ayodhyamohanthy/skipwaitmanus.git | grep -i '<row-id-or-lane>'

    # 2. does the row's owned code exist on main? ("(switch only)" annotations are stripped first)
    jq -r '.tasks[]|select(.id=="<ROW-ID>")|.owns[]' docs/plans/assignments.json \
      | sed 's/ (.*//' | grep -vE '^(docs|design|scripts)/' \
      | while read p; do [ -e "$p" ] || echo "absent: $p"; done

## Verified open, and free on the remote (checked against main 037648f4f)

1. `SEARCH-job-pages` (tier 1, lane `search-job-pages`, branch `agent/instinct/search-job-pages`) — the row owns `functions/jobs/[id].ts`, which does not exist; job query URLs still leave the sitemap with no real job path.
2. `EXPLORE-alias-redirect` (tier 2, lane `explore-alias-redirect`, branch `agent/instinct/explore-alias-redirect`) — `functions/explore/[slug].ts` does not exist, so a retired /explore address still falls back to the home page instead of answering 301 from the Pages Function.
3. `TECH-board-token-case` (tier 1, lane `tech-board-token-case`, branch `agent/instinct/board-token-case`) — a job link must keep its employer when the board token's case differs; `server/boardDiscoveryProviders.test.ts` has no differing-case case (its only "case" string is a token named `throttle-case`), so the behaviour is unproven.
4. `JOBS-single-job-outage-triage` (tier 1, lane `jobs-single-job-outage-triage`, branch `agent/instinct/jobs-single-job-outage-triage`) — a failed single-job read must show a retry, not claim the role does not exist; no single-job outage handling exists under that name in `server/` or `client/src`.

## Audit says open, code says check first

These rows the 23 Dec board audit left open and no lane holds, but their owned files all exist on
main, so the remaining gap is behaviour or acceptance rather than a missing file. Read the packet
and prove the gap before writing code; if the code already does it, close the row instead.

- `PRIVACY-chat-check-line` (tier 1) — the owner-approved D-530 §03 sentence in `/privacy`; `client/src/pages/TrustPrivacy.tsx` exists, so check the published wording matches D-530 word for word.
- `CLARIFY-contracts` (tier 1) — strict one-question/one-reply contracts and the PII warning guard.
- `QUEUE-deploy-reconcile` (tier 1) — deploy API livelock when CI completion queues a run that replaces the pending one.
- `DEPLOY-web-catch-up-no-retry` (tier 1) — deploy web catch-up skips while main moves and is never raised again.
- `PUSH-backend` (tier 1) — default-off push enrollment, encrypted endpoint storage, fenced recovery.
- `TECH-catalog-deadline` (tier 1) — the public price book answering in seconds, never 25.
- `TRUST-scoring-contracts` (tier 1) — the scoring contracts behind the trust card that already shipped.
- `JOBS-careers-page-provider` (tier 2) — careers-page provider resolution.

## Taken — do not pick

- `PUBLIC-chrome-touch-targets` — `agent/queue/public-chrome-touch-targets` @ `4c4d7ada1`, "Takeover PUBLIC-chrome-touch-targets: GPT-6.3 Astra". Includes the frame footer targets, a 134-line `publicChromeTouchTargets.test.tsx`, a measure script and a 390px capture.
- `LOC-typeahead` — `agent/architect/loc-typeahead` @ `b922c1177`.

## Verified built — do not pick

One line of evidence each, read from the code on main:

- `P0-container-capacity` — built by another lane (`agent/queue/p0-container-capacity`, `c34e941`).
- `P0-company-seo-resolver-cpu` — `createCompanySeoResolverCache` in `shared/companySeo.ts`, used by `server/companySeoService.ts`.
- `P0-api-slowdown-no-deploy` — `server/companyDirectory.ts` `list()` reads only the two directory tables with `NO_OPEN_COMPANIES`.
- `JOBS-india-readable-boards` — the three Indian boards are first in `server/jobsIndexSeedBoards.ts`; `server/jobsIndexSweep.ts` snapshots `laneThrottledBefore`.
- `JOBS-country-default-ranked` — D-1029 handling in `client/src/pages/jobs/JobsResultsPage.tsx` and `client/src/lib/useLocationDefault.ts`.
- `TRUST-scoring-ui` — card mounted on `/referrer-home`, `/requests` and `/ask`; its own test landed on `agent/queue/trust-scoring-ui`.
- `AGENT-ACT-quote` — `quoteCost` is wired in `server/seekerAgentRoutes.ts` (line 3034).
- `PRIVACY-azure-processor` — `client/src/pages/TrustPrivacy.tsx` line 57 names Microsoft Azure as the database processor, and `client/src/pages/trustPrivacy.test.tsx` pins the sentence.

Rules that still hold: work on the row's own branch `agent/queue/<lane>`, keep the row's required
checks, run the row's own tests locally before pushing, and close the row with its own acceptance
evidence when that is the only leg left.

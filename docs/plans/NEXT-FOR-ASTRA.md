# NEXT-FOR-ASTRA: build rows only, P0 first, P1 fills the rest

Astra's access goes into writing missing code, never into verification. A row earns a place here
only if the code it needs does not exist on main and no lane holds it. Take the highest row that is
free; never a P1 while a free P0 is unclaimed.

Checked against main `037648f4f`, every `todo` row on the board (157 of them), their `owns` lists,
their packets, and the 1166 branches on the remote.

## Open P0 build rows: none

No `todo` row on the board has an owned code file missing from main. The P0 rows that look open on
the board are all held by a lane:

- `PAYFORWARD-contracts-backend` (tier 1) — `agent/heartbeat/payforward-contracts-backend`.
- `PUBLIC-chrome-touch-targets` (tier 1) — `agent/queue/public-chrome-touch-targets` @ `4c4d7ada1`, "Takeover PUBLIC-chrome-touch-targets: GPT-6.3 Astra".
- `LOC-typeahead` — `agent/architect/loc-typeahead` @ `b922c1177`.
- `PITCH-*` — `agent/heartbeat/pitch-release`, `agent/queue/payforward-ui-release`.

Do not invent a P0 to fill this space. If a session opens and this section is still empty, say the
board has no free P0 build row rather than guessing one.

## Open P1 build rows

1. `FEEDBACK-ui` (tier 2, lane `feedback-ui`, branch `agent/queue/feedback-ui`) — `docs/plans/FEEDBACK-give-feedback.md` line 137 puts `server/feedbackScreenshots.ts` and `server/feedbackScreenshots.test.ts` in this row's owns list, and neither file exists on main. The build: screenshot upload for `POST /api/feedback/screenshot` with PNG/JPEG/WebP magic-byte checks and a 5 MB cap into private R2, plus the admin signed-URL read. `GoalFeedbackModal.tsx` and `goalFeedbackModal.test.tsx` already exist, so the client half is not the work.

## Checked and rejected (do not list these)

- `D-048-R-home-signed-in`, `D-048-K-kit-*` — their packets name `client/src/lib/goalSurfaces.ts`, a path that no longer exists anywhere in the tree. The rows are stale, not buildable.
- `TRUST-scoring-contracts`, `CLARIFY-contracts`, `PUSH-backend` — the only missing artifact is a single test file; that is verification work, which is not Astra's.
- `DM-KIT-release`, `PITCH-contracts` — the component they name, `PayForwardInsiderCard.tsx`, belongs to the `PAYFORWARD` family, which a lane already holds.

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
- `SEARCH-job-pages` — `functions/jobs/[id].ts` is in the tree on main.
- `EXPLORE-alias-redirect` — `functions/explore/[slug].ts` is in the tree on main.

## One command before you write anything

    jq -r '.tasks[]|select(.status=="todo")|.id as $id | .owns[]? | [$id, (sub(" \\(.*\\)$";""))] | @tsv' \
      docs/plans/assignments.json \
      | grep -vE '\t(docs|design|scripts)/' \
      | while IFS=$'\t' read -r id p; do [ -e "$p" ] || echo "MISSING $id $p"; done

Then confirm no lane holds the row:

    git ls-remote --heads https://github.com/ayodhyamohanthy/skipwaitmanus.git | grep -i '<row-id-or-lane>'

Rules that still hold: work on the row's own branch `agent/queue/<lane>`, keep the row's required
checks, run the row's own tests locally before pushing, and close the row with its own acceptance
evidence when that is the only leg left.

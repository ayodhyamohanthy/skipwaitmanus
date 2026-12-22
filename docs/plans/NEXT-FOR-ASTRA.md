# NEXT-FOR-ASTRA: ten open rows in priority order

Any session that is told to build takes the top row, builds it, merges it, and takes the next
one. Every row here is `todo` on main `a4f3ebfaa` with every `dependsOn` already `done`, checked
from `docs/plans/assignments.json` and the row's own packet, not from the status field alone.

1. `P0-container-capacity` — a company page the edge has already rendered must answer with that page instead of the generic "Company information unavailable" 503 when the container fetch fails during a cutover; `src/companySeoEdge.ts` (`respondWithDocument`, `fallbackResponse`), test in `server/companySeoEdge.test.ts`.
2. `P0-company-seo-resolver-cpu` — reuse one validated directory resolver while the directory view is unchanged instead of rebuilding the slug and domain indexes per request; `shared/companySeo.ts` (`createCompanySeoResolverCache`) and `server/companySeoService.ts`; a working patch sits on branch `local/company-seo-directory-resolver`.
3. `P0-api-slowdown-no-deploy` — measure the quiet-window read path, then stop the public list computing the presence it strips; `server/companyDirectory.ts` (`list`), route in `server/companyDirectoryRoutes.ts`.
4. `JOBS-india-readable-boards` — add the Indian boards the packet names to the engine's source list so their roles are readable; `docs/plans/JOBS-engine.md` and `docs/DECISIONS.md`.
5. `JOBS-country-default-ranked` — a guessed connection country orders the list and only a chosen one filters it (D-1122); `client/src/pages/jobs/JobsResultsPage.tsx`, `client/src/pages/jobs/jobsResultsClient.ts`.
6. `D-057-referrer-continuity.google-callback` — the Google callback path in `server/_core/workosAuth.ts`, with `server/_core/workosAuth.test.ts`.
7. `D-057-referrer-continuity.resolver` — login identity resolution in `server/db.ts`, with `server/db.loginIdentityLinking.test.ts`.
8. `GROUP-claim` — the buyer claim service in `server/groupPlanClaim.ts`, with `server/groupPlanClaim.test.ts`.
9. `DRIVE-contracts-migration` — the referral-drive contracts in `shared/referralDrives.ts`, with `shared/referralDrives.test.ts`.
10. `EXTENSION-handoff` — the extension handoff contract in `shared/extensionHandoff.ts`, with `shared/extensionHandoff.test.ts`.

Rules that still hold: work on the row's own branch `agent/queue/<lane>`, keep the row's own
required checks, and never merge a row whose packet leaves a leg of its own open. If the top row
turns out to be already done, say so in one line and take the next one.

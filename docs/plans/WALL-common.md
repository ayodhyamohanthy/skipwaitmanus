# WALL-common: one public wall of the referrals verified employees offer (D-568)

Owner, Dec 17 2026: "let job referrers post on walls where anyone can see the referrals", "a common wall where everyone can view the referrals they have posted", "along with that they can refer directly whatever is there in career pages".

## Where we start

- `/wall` and each company page already list verified employees' posts (D-022): the company, the role, the posting link, "a verified employee" (or a first name, if the poster chooses), and since D-517 the poster's rules.
- On Dec 17 2026 the live wall said "No openings shared yet" and `GET /api/opportunities` returned `{"opportunities":[]}`.
- A post today needs a pasted job link (`/post-opportunity`), and the wall is reached from one link on the company page.

So the work is supply (make posting one tap) and reach (put posts where seekers already look), not a new page.

## The moment

- **Referrer:** has just proved their work email. They want to help without effort, and fear breaking their employer's rules, being flooded and being exposed. They expect to choose, not to be signed up for everything.
- **Seeker:** looking at a job. They want to know whether someone inside will actually refer for it, and fear wasting a request.

Principles: reduce effort to the one tap that expresses intent (Fogg behaviour model: ability), and honest social proof only where it is real (Cialdini; no filler, D-086/D-087).

## Rows (all P1, D-568)

### `WALL-refer-from-careers`

1. After the work-email code, and on the referrer home as "Roles you refer for", the referrer sees the open jobs SkipWait lists for their verified employer: the catalog jobs of that company's verified sources, newest first, with search and location filters.
2. They tick the ones they will refer for. Each tick creates a D-022 post whose job link is the catalog job's posting link, so nothing is pasted. Rules (D-517) stay optional, per post.
3. Server guards:
   - the job's company must equal the referrer's verified work-email company;
   - one post per referrer and catalog job, and repeating a tick returns the same post (idempotent);
   - at most 25 open posts per referrer;
   - a closed catalog job cannot be ticked, and its post closes when the job closes.
4. The `/refer` employer-policy step (D-508) is shown before the first tick, and a "No" there means no ticking.
5. Unticking closes the post. Posts still hide after 30 days unless renewed (D-022).
6. Acceptance: cross-company refusal, idempotency and cap tests; closed-job handling; 1280/390 captures; and a signed-in live journey on the D-393 sandbox (D-547).

### `WALL-job-marker`

1. A catalog job with a live post shows "A verified employee refers for this role" on the company page, in universal search and on `/jobs`. The job is matched to the post by its posting link.
2. "Ask for a referral" on that job goes through the post: the poster's 24-hour first look (D-220), or the poster alone when the post has rules (D-517). The cost shows before any spend, unchanged.
3. Text only, with no badge, rank or sort boost (D-176, D-006). The job list order is unchanged.
4. Acceptance: marker shown only for live posts, gone when the post closes or expires; request routing tests; 1280/390 captures.

### `WALL-referrer-link`

1. One public link per referrer listing their open posts. It is opt-in, off by default and revocable (revoking it breaks the link at once).
2. It shows "a verified employee at <Company>" unless the referrer chose to show a first name. No counts appear unless the referrer also turned on the D-557 giving card.
3. A LinkedIn share line, for example "I refer for these roles at <Company>", sits next to the link. It is the referrer's own words to edit, and nothing is posted for them.
4. Acceptance: privacy and cross-user tests, revocation test, captures, and a plain `curl` of the public page (D-443).

### `WALL-front`

1. `/wall` is reachable from the main navigation as "Referrals offered".
2. It filters by company, role and location, is prerendered, and carries public JSON and matching JSON-LD (D-443).
3. The homepage shows the newest real posts only when at least one exists; with none it shows nothing (D-086/D-087).
4. Acceptance: empty state, filters, prerender and `curl` facts, 1280/390/320 captures.

**D-569 ruling (owns widened):** the row may edit the main navigation entry (`client/src/components/goal/nav.ts`, `nav.test.ts`, `GoalShell.tsx`), the homepage strip (`client/src/pages/GoalLandingV9.tsx`, `client/src/pages/goal/home/**`), prerendering and route facts (`scripts/prerender-public-pages.tsx`, `shared/publicRoutes.ts`, `scripts/prerenderPublicPages.test.ts`, `scripts/seoRouteCoverage.test.ts`) and the minimal public live-drive listing (`shared/referralDrives.ts`, `shared/referralDrives.test.ts`, `server/referralDrivesStore.ts`, `server/referralDrivesRoutes.ts`, `server/referralDrives.test.ts`) under the same visibility predicate and existing `REFERRAL_DRIVES_ENABLED` switch. No new switch and no dependency edge: the row builds ahead while DRIVE-release lands. The homepage strip renders only when real posts exist and nothing at all when none (D-086/D-087), keeps the landing's first paint fetch-free (D-088/D-508; prerendered facts or hydration after first paint) and does not regress the landing performance budget.

## Drives an employer sends only by email

Owner, Dec 17 2026: "sometimes companies send email to referrers therers a special drive where it is not listed in career pages they can post those on the public drive too".

- **One role.** A verified employee posts it today as an employee-shared opening (D-177). It is labelled "Employee-shared opening" and never "career-portal confirmed", and it shows on the wall, the company page and (through `WALL-job-marker`, when it matches a catalog job) on the job.
- **Several roles.** A Shareable Team Referral Drive (D-476): one wall card linking to `/drive/:driveSlug`. `DRIVE-contracts-migration`, `DRIVE-ui` and `DRIVE-release` move to P1 under D-568, and `WALL-front` lists live drives beside posts.
- **Guards.** Before publishing, the poster confirms their employer allows the drive to be shared outside the company, because some internal drive emails are confidential. The email itself, its sender and its recipients are never published (D-177). The `/refer` employer-policy step (D-508) applies here too.

## Public vs private

| Public on any wall | Never public |
|---|---|
| Company, role, posting link, the poster's rules, "a verified employee" (or a chosen first name) | Who requested, who was referred, any outcome, any per-referrer count (D-556); the giving card is shown only if opted in (D-557) |

## Unchanged

Prices, charge point and decline outcome (D-219, D-034, D-147); timers (D-038); sign-in rules (D-030); no paid ordering (D-006, D-040); no payout (D-055); no public badges or ranking (D-176, D-556).

## Measure

- Open posts and requests made through posts, counted per week.
- Reviewed at 100 open posts.
- If posts stay thin after `WALL-refer-from-careers` is live for 14 days, the next lever is the post-verify prompt copy, not more surfaces.

## Status

WALL-refer-from-careers: done — ZCode · 7a9f — 2026-12-18 — branch agent/queue/wall-refer-from-careers. `shared/wallCareersPicks.ts` strict contracts; `server/wallCareersPicksRoutes.ts` (`GET /api/wall/careers-jobs`, `POST .../:jobId/tick`, `POST .../:jobId/untick`) lists open catalog jobs from the referrer's own verified employer's verified sources newest-first with search/location filters, requires the `/refer` employer-policy answer before ticking (No refuses), checks the job company against the verified work-email company, enforces one 30-day D-022 post per referrer and catalog job idempotently, caps at 25 open posts under row locks, closes posts when catalog jobs close, and stores optional D-517 rules; `client/src/components/wall-picks/` "Roles you refer for" panel on `GoalReferrerSetup.tsx` after work-email verification and `GoalReferrerHome.tsx` with loading/error/offline/step-up/policy/cap/empty states and no black commit. 34 focused tests (5 shared + 16 server + 11 panel + 2 wiring), `pnpm check`, design-token audit, goal boundary 77 and existing referrer suites 117 pass. Local real-server signed-in journey at 1280/390 (tick, public wall link/anon, home persist, second tick, untick, re-tick no duplicate, filters, policy No, 390 tick/untick, 0 px overflow, axe 0) and captures: [proof](../../docs/qa/wall-refer-from-careers.md), [captures](../../design/goal-ui/captures/wall-refer-from-careers/README.md). Required CI on final head, landing and the live post-deploy readback remain unverified here.
- WALL-job-marker: done — 7cd62cc20 — ZCode DeepSeek V4.1 Flash · fe0d, 2026-12-18 — a job with a live post shows "A verified employee refers for this role" (plain text, no badge/rank/sort change) when the post's posting link matches it by `sameJobApplyUrl`, fed by the public batch read `GET /api/wall/job-markers` (`server/wallJobMarker.ts`) on the company page, universal search and `/jobs`; "Ask for a referral" on a marked job opens the post card's `/ask?post=<id>&job=<link>` (company page selects the post in the drawer) so the request carries the post (D-220 first look, D-517 poster alone with rules) and the unchanged cost line. Evidence: 21 shared/server tests, component tests, `pnpm check` + `pnpm build`, 1280/390 captures in `design/goal-ui/captures/wall-job-marker/`. Live deploy acceptance unverified.
- WALL-referrer-link: done — ZCode DeepSeek V4.1 Flash · fe0d, 2026-12-18 — opt-in (off by default) revocable public link `https://skipwait.me/w/<token>` listing the referrer's open posts: `shared/wallReferrerLink.ts`, `server/wallReferrerLinkRoutes.ts` (manage GET/PUT, revoke POST, public GET /api/wall/referrer-link/public/:token with no-store/noindex), additive `wallReferrerLinks` table + 0168 migration + privacy erasure, client `/referrer/wall-link` and `/w/:token` pages in App.tsx; shows "a verified employee at <Company>" unless a first name is chosen, no counts, editable LinkedIn share line, nothing posted; revoking breaks the link at once and a later opt-in mints a new token. 16 shared/server tests, route/boundary/erasure suites pass, check+build pass, 1280/390 captures in `design/goal-ui/captures/wall-referrer-link/`. Live deploy acceptance unverified. Make-green takeover — Claude Code · db76 — 2026-12-18: CI shard 3 failed the FND-4 scrub completeness test because `/w/:token` was not scrubbed, so a live wall-link token would reach Sentry; `shared/telemetryScrub.ts` now scrubs `/w/:token` and `/api/wall/referrer-link/public/:token`, and the completeness test also scans `server/wallReferrerLinkRoutes.ts`.
- WALL-front: done — dbca73d82 — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0094, 2026-12-18 — branch agent/queue/wall-front. `/wall` is "Referrals offered" in `GOAL_NAV`/`GoalShell`; `GoalWall` filters by company, role and location with a shareable URL and lists live referral drives from the new public `GET /api/drives` (strict `publicReferralDrivesResponseSchema`, same visibility predicate and `REFERRAL_DRIVES_ENABLED` switch); `publicRoutes`, prerendered `/wall` snapshot facts, `llms.txt` and client ItemList JSON-LD; homepage strip on desktop and phone landmarks only when real posts exist, fetched after first paint. Evidence: 292 focused tests, `pnpm check`, design-token audit, build, curl facts and 1280/390/320 captures in `design/goal-ui/captures/wall-front/README.md` (axe 0 at 1280/390, 0 px overflow). Full suite locally had only 3 pre-existing macOS sync/hygiene script failures that reproduce on main, plus one invite-unfurl flake that passes alone. Required CI on final head, landing and live post-deploy readback remain unverified here.

# ASK-fresh-link-wins: a job link pasted on the landing page or through the search no-match line opens /ask showing the earlier job from a saved prefill

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1347.md) · `agent/queue/ask-fresh-link-wins` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a job link on the landing page (the front door's one field, D-508) — or searches a job link on `/explore` and takes the "Request a referral with this job link" line — and anything they opened in `/ask` in the last hour is still saved on the device. `/ask` then shows **that earlier job**: its company heading, its link in the Job link field and its role preview, while the address bar carries the link they just gave. Nothing warns them. `/jobs` → Request a referral and `/start` → Continue show the right job because they save the prefill for the link they hand over; the landing bar and the no-match line do not.

## Evidence (27 Dec 2026; main `e1601ab83`; live web and API `d0864f95fe3a`, read ~09:45 UTC)

- **Live repro, 390×844, signed out, `https://skipwait.me`:**
  1. `/jobs?q=product+manager&loc=India` → **Details** on "Manager | Oracle Program/Product Management | Bengaluru | Oracle" (Deloitte) → **Request a referral** → `/ask?jobUrl=https%3A%2F%2Fsouthasiacareers.deloitte.com%2Fjob%2FBengaluru-Manager-Oracle-ProgramProduct-Management-Bengaluru-Oracle%2F61883844%2F` shows "Get referred at Deloitte." and the Deloitte link; this saves `skipwait-ask-prefill`.
  2. New tab → `https://skipwait.me/` → type `https://jobs.lever.co/meesho/9205b29b-1f94-46b9-93b9-585cb0aebcd9` into "Job title or job link" → Enter → address `/ask?jobUrl=https%3A%2F%2Fjobs.lever.co%2Fmeesho%2F9205b29b-1f94-46b9-93b9-585cb0aebcd9`, page **"Get referred at Deloitte."**, "Deloitte · Bengaluru Manager Oracle Programproduct Management Bengaluru Oracle", Job link = the Deloitte link, "Matches Deloitte's careers site", "From the posting: a role at Deloitte".
  3. Reloading that Meesho `/ask?jobUrl=` address inside the hour repeats the Deloitte answer.
- **Reader.** `readAskPrefill` (`client/src/lib/askPrefill.ts:94-115`) returns a stored, unexpired `skipwait-ask-prefill` (localStorage, one-hour `ASK_PREFILL_TTL_MS`) before it looks at the query; `readExtensionJobUrl(search)` (`shared/extensionHandoff.ts:43-48`, called at `askPrefill.ts:114`) is only the fallback when nothing is stored. `Ask.tsx:70` reads it once (`useState(() => readAskPrefill())`); the composer fills from that prefill.
- **The handovers that skip the save.** `GlobalLandingHero.tsx:237` commits a ready link as `setLocation(requestFormHref(url))` (`useLandingBar.ts:104-110` submits the link to `onRequest`; `:152-154` `requestFormHref` is only the URL; `useGlobalPaste` at `GlobalLandingHero.tsx:257-263` fills the same bar). `searchNoMatchLine` (`universalSearch.ts:66-73`) returns `/ask?jobUrl=<text>` for a pasted link with no match; `Explore.tsx:810` renders it as a plain `<Link href>` and `Explore.tsx:394` navigates to the same href. `BestBets.tsx:68-70` and `GoalReferralDrive.tsx:49` build `/ask?jobUrl=` hrefs too.
- **The handovers that save it.** `prepareJobsResultsReferral` (`client/src/pages/jobs/jobsResultsClient.ts:50-74`) saves `saveAskPrefill({ companySlug: null, targetRoleUrl: targetUrl, note: "" })` at `:70` ("replace any older tab-scoped prefill so the job the seeker picked on /jobs is the one that fills the form"); `GoalStart.begin` (`GoalStart.tsx:160-169`) saves the confirmed link the same way (START-fresh-link-wins, D-1146).
- **No row or open pull request covers it** (27 Dec 2026, main `e1601ab83`; `docs/plans/rows/` read, open pull requests checked): `START-fresh-link-wins` (D-1146, row 1489) covers the `/start` handoff only and owns `GoalStart.tsx`; `EXPLORE-drawer-job-link`, `LANDING-search-typed-words` and `ASK-link-typed-words` are done and cover other inputs; no row or open PR names a stored prefill beating a fresh `/ask?jobUrl=` handover from the landing bar or the search no-match line.

## What to build (`owns`)

- **`client/src/pages/goal/home/GlobalLandingHero.tsx`** — in `onRequest` (`:237`), before `setLocation(requestFormHref(url))`, save the link as the ask prefill: `saveAskPrefill({ companySlug: null, targetRoleUrl: url, note: "" })` (import from `@/lib/askPrefill`). One place covers a typed link, Enter, and a link pasted anywhere on the page (`useGlobalPaste` fills the same bar and submits it). Like `/jobs`, the older prefill's company, note, opportunity and fast-track fields belong to another link and are replaced.
- **`client/src/pages/Explore.tsx` and `client/src/pages/explore/universalSearch.ts`** — where the no-match line hands a pasted job link to `/ask?jobUrl=<link>` (`Explore.tsx:810` `<Link href>` and `:394` `navigate(searchNoMatchLine(query, companySearch.kind).href)`), save the prefill for that link before navigating (an `onClick` on the link, or a small shared helper used by both call sites, calling `saveAskPrefill({ companySlug: null, targetRoleUrl: link, note: "" })`). A text query's `/ask` line (no link) keeps today's behaviour. `searchNoMatchLine` stays a pure function; keep its href shape.
- **`client/src/components/home/BestBets.tsx` (`:68-70`) and `client/src/pages/goal/drives/GoalReferralDrive.tsx` (`:49`)** — the same save when their `/ask?jobUrl=` link is followed, so every in-app producer of that address behaves alike.
- **`client/src/pages/goal/home/landingBarHandoff.test.tsx`** (new focused test) — red first: with an older saved prefill for another link (a Deloitte-style `saveAskPrefill`), committing a Meesho link in the landing bar saves the Meesho prefill and `readAskPrefill()` for the resulting `/ask?jobUrl=` address returns the Meesho link; a landing-bar link when nothing is stored behaves as today; the no-match link's activation saves the prefill for its link.
- **`docs/plans/ASK-fresh-link-wins.md`**, **`docs/plans/rows/1622-ASK-fresh-link-wins.json`** — row state only.

**Not in scope:** `client/src/lib/askPrefill.ts` and its pinned tests stay as they are (`askPrefill.test.ts:173-186` keeps "a saved session prefill beats an extension `?jobUrl=`"); `GoalStart.tsx` and `jobsResultsClient.ts` are unchanged; no new storage key, and no schema, migration, switch, environment key, dependency, API, server, price, money, login-rule, identity, privacy, legal-text or ranking-order change. `Explore.tsx` is shared: whoever lands second merges current main and keeps both.

## 10/10 precheck (D-437)

- **A seeker who pastes a job link on the landing page (or follows the search no-match line) after an earlier ask:** `/ask` shows the job they just gave — its company, link and role preview — on phone and desktop.
- **Truth (D-153):** the form's company, link and reasons belong to the job the seeker last chose; no older job appears under a new link, and no new copy is added.
- **Other entries unchanged:** `/jobs`, `/start`, the drawer and a sign-in return to `/ask?jobUrl=<the same link>` behave exactly as today; an extension link with a saved prefill still keeps the saved work.
- **Reversible:** client-side prefill only; no server or data change.

## Acceptance

- Red-first test in `client/src/pages/goal/home/landingBarHandoff.test.tsx` fails before the change and passes after; existing pins (`askPrefill.test.ts`, `ask.startHandoff.test.tsx`, `goalStart.prefill.test.tsx`, the Explore no-match tests) stay green.
- Live readback after release, 390×844 and 1280×840, signed out: open a Deloitte job's **Request a referral**, then paste a Meesho (or other) job link into the landing hero → `/ask?jobUrl=<Meesho>` shows "Get referred at Meesho." with the Meesho link.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, the focused Vitest files and `pnpm build` pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, API, server, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live read 27 Dec 2026 ~09:45 UTC at 390×844, signed out (live web and API `d0864f95fe3a`): `/jobs?q=product+manager&loc=India` → Details (Deloitte) → Request a referral → `/ask?jobUrl=<Deloitte>`; then landing hero paste of the Meesho link → `/ask?jobUrl=<Meesho>` showing Deloitte.
- Code on main `e1601ab83`: `client/src/lib/askPrefill.ts:94-115`; `shared/extensionHandoff.ts:43-48`; `client/src/pages/Ask.tsx:70`; `client/src/pages/goal/home/GlobalLandingHero.tsx:237,257-263`; `client/src/pages/goal/home/useLandingBar.ts:104-110,152-154`; `client/src/pages/explore/universalSearch.ts:66-73`; `client/src/pages/Explore.tsx:394,810`; `client/src/components/home/BestBets.tsx:68-70`; `client/src/pages/goal/drives/GoalReferralDrive.tsx:49`; `client/src/pages/jobs/jobsResultsClient.ts:50-74`; `client/src/pages/goal/start/GoalStart.tsx:160-169`.
- Tests: `client/src/lib/askPrefill.test.ts:173-186`.
- D-085, D-515, D-1146, D-1101, D-781, D-508, D-153, D-437, D-434, D-200.

## Status

- ASK-fresh-link-wins: registered by CEO review (D-085, D-515 stand-in, seeker journey: search, request, pay) on `docs/ceo-review-ask-fresh-link-wins-20261227`; `todo`, no implementation yet.
- ASK-fresh-link-wins: done — DeepSeek V4.1 Flash 1214 · f665 — 2026-12-28 — branch agent/queue/ask-fresh-link-wins: `GlobalLandingHero.tsx` saves `saveAskPrefill({ companySlug: null, targetRoleUrl: url, note: "" })` before `requestFormHref` on the landing bar commit; `universalSearch.ts` adds `saveAskPrefillForHandover(href)` and `Explore.tsx` calls it on the no-match link click and the Enter/no-match navigation before `navigate`; `BestBets.tsx` and `GoalReferralDrive.tsx` save their role link on click of each `/ask?jobUrl=` link. Red-first `landingBarHandoff.test.tsx` 2 failed (older Deloitte prefill beat Meesho) then 3/3; landingBar 32/32, askPrefill 26/26, explore 100+ / BestBets / referralDrives / goalStart.prefill / universalSearch suites 330/330 across 9 files; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; required CI and live readback pending.

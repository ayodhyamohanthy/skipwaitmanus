# Packet WARM-sources: college and past-employer matches beside LinkedIn connections, on-device (D-553, D-566)

> Read `docs/BRIEF.md`, `docs/PSYCHOLOGY.md` and `docs/DECISIONS.md` (D-019, D-087, D-090, D-414, D-426, D-453, D-475, D-477, D-497, D-547, D-553, D-566) first. Builds dark behind `WARM_SOURCES_ENABLED = false`; `WARM-sources-release` flips it on after its own proof.

## 1. Human moment & 10/10 precheck (D-437, D-442, D-454)

- **Human:**
  1. **Who and when:** a job seeker who already used Warm Path Finder for their LinkedIn `Connections.csv` and now asks *"Who do I know from my college or my past companies who works at a company I am targeting?"* Their LinkedIn connections export only names each person's **current** company, so classmates and former colleagues who are not in that list, or whose college or past-employer tie they remember, are missing from the picture.
  2. **Want, fear, expect:** wants those additional people listed beside the LinkedIn matches, grouped by the company they work at, with a ready-to-copy message; **fears** uploading a college alumni list or a former employer's colleague list to a startup's database or having SkipWait message anyone; expects 100% control, zero upload, zero storage and zero automated messages.
  3. **Principle:** effort reduction (Fogg B = MAP) + autonomy (Ryan & Deci 2000) + trust by architecture — every list is read, matched and labelled **entirely in browser memory** against the public company directory, exactly like the existing LinkedIn source. Clearing or leaving the page releases the UI's contact references for garbage collection; JavaScript cannot guarantee secure byte erasure.
  4. **Would they thank us?** Yes: the same *"Read only in this browser · 0 bytes uploaded · SkipWait never messages anyone"* line governs every source, and each person says which list you chose them from rather than claiming a verified relationship.
- **10/10 precheck:**
  - **Privacy by construction:** college and past-employer list contents (names, URLs, emails, positions) **never** leave the browser in any HTTP request, query string, analytics event or Sentry breadcrumb, and are never written to `localStorage`, `sessionStorage`, `IndexedDB`, cookies or React Query cache — the same boundary the LinkedIn source already enforces (`shared/warmPathFinder.ts`, `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx`).
  - **Honest source labels:** the label comes from the control the seeker chose (`LinkedIn connections`, `College list`, `Past-employer list`), never inferred from file contents and never worded as a verified classmate, alum or colleague. Copy says the companies come from the files the seeker chose and may be out of date (D-153, D-086).
  - **Complete states:** consent gate before any file read; loading, reading, empty, no-match, malformed/too-large/too-many-row errors, offline, company-list failure, own-employer-check failure, signed-out and signed-in states; usable at 320, 390 and 1280 with keyboard and screen reader; no sample or fake rows (D-086, D-087).
  - **Unchanged when on or off:** the existing LinkedIn `Connections.csv` parser, matcher, results, message copy, own-employer exclusion and waiting-first order behave identically; SkipWait messages nobody; no server route, schema, env key or money path changes.

## 2. Current behaviour verified in code (main, Dec 18 2026)

- `/warm-paths` is registered only while `WARM_PATH_FINDER_ENABLED` is true (`client/src/App.tsx:71`, `client/src/App.tsx:254-256`); the path is in `functions/_middleware.ts:130` and linked from `/share` while the switch is on (`client/src/pages/goal/seeker-small/GoalShareHub.tsx:162`).
- `WARM_PATH_FINDER_ENABLED = true` is the master switch (`shared/warmPathFinder.ts:7`, released by `WARM-path-finder`, D-497); `false` is the rollback.
- LinkedIn `Connections.csv` parsing is 100% client-side: `parseLinkedInConnectionsInBrowser` (`shared/warmPathFinder.ts:196`) uses a bounded RFC-4180 scanner over `CONNECTION_COLUMNS` (`shared/warmPathFinder.ts:12`) with 5,000,000-byte and 25,000-row bounds (`shared/warmPathFinder.ts:8-9`), localized header aliases (`shared/warmPathFinder.ts:53-67`), LinkedIn-`/in/`-only HTTPS profile URLs (`shared/warmPathFinder.ts:17-21`) and all-or-nothing fixed-message errors (`shared/warmPathFinder.ts:37-45`).
- `matchWarmConnections` (`shared/warmPathFinder.ts:222`) groups rows by normalized company name (`normalizeWarmCompanyName`, `shared/warmPathFinder.ts:202`) against the public company directory (`shared/companies.ts`, `COMPANY_NAME_ALIASES`), never fuzzy or domain-inferred; it withholds ambiguous names, excludes the seeker's own verified work domains (`WarmMatchOptions`, `shared/warmPathFinder.ts:210`), puts waiting-request companies first and returns `WarmCompanyMatch[]` (`shared/warmPathFinder.ts:215`) with only `{ company, connections, isWaiting }`.
- `GoalWarmPaths` (`client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:74-160`) holds a single consent checkbox (`:82`), one parsed LinkedIn file (`:83`, `onFile` `:95-111`, `parseLinkedInConnectionsInBrowser` `:104`), matches in a `useMemo` (`:113-118`) with `ownEmployerDomains` and `waitingCompanySlugs`, and renders people grouped by company with a source-blind list (`:27-67`) plus "Clear from memory" (`:142`) and "Choose Connections.csv" (`:152-156`). Its own-employer and waiting reads live in `warmPathsData.ts:21,38,47,51` and `shared/warmPathDomains.ts:5`.
- Nothing on the page accepts a college list, a past-employer list, or a source label today; there is no `WARM_SOURCES_ENABLED` switch.

## 3. Rulings (decided under D-200; changeable before build)

1. **Two new optional on-device sources.** Beside the existing LinkedIn `Connections.csv` control, the page accepts two more seeker-chosen local CSV files: a **College list** and a **Past-employer list**. *Stated assumption (D-109):* no standard export exists for college alumni or past-employer contacts, so the seeker chooses a CSV they already have or save one; SkipWait never asks for or infers a school or employment relationship from another source. Strongest counterargument: few seekers keep such CSVs handy — the page therefore shows a short "Save your list as a CSV with Name and Company columns" instruction and never blocks the LinkedIn flow.
2. **People-list CSV contract for the two new sources** (`shared/warmSources.ts`, new):
   - Required columns: `Company`, and a name as either a single `Name` column or `First Name` + `Last Name` (at least one nonblank name part). Optional: `Position`, `URL` (blank or a safe HTTPS `linkedin.com/in/...` profile URL, same validator as connections), `Email` (blank or valid email syntax). Unknown or duplicate columns, malformed quoting, wrong width, over-limit fields or invalid details refuse the whole file with fixed messages (`invalid_csv`, `unsupported_headers`, `field_too_long`, `file_too_large`, `too_many_rows`, `invalid_contact`); no partial rows, raw CSV or field values appear in errors or UI.
   - Same limits as the LinkedIn source: 5,000,000 UTF-8 bytes per file, 25,000 nonblank data records per file, 4,096 raw characters per field; narrower field limits (name 200/200, company 240, position 500, profile URL 2048, email 254). Blank-company rows are counted and omitted; an empty export succeeds with an empty list.
   - The **source is chosen by the control** the seeker uses, never inferred from the file; the parser takes the source as an explicit argument (`"college"` or `"past_employer"`).
3. **One merged, source-labelled result.** Each source is parsed and matched independently through the existing `normalizeWarmCompanyName`/`matchWarmConnections` rules and the same `ownEmployerDomains` and `waitingCompanySlugs`; a pure merge (`mergeWarmSourceMatches` in `shared/warmSources.ts`) joins the per-source company matches by company slug. Company order stays waiting-first (the existing waiting order) then name/slug; people within a company keep source order LinkedIn → College → Past-employer and file order inside a source. Each person carries the source label(s) `LinkedIn connection`, `College list`, `Past-employer list`; show the label beside every person (or the labels for that company when all people share one). Across sources, merge two entries only when both have the same normalized HTTPS LinkedIn `profileUrl`; never merge by name alone across sources (namesakes are different people) and never drop duplicates inside one source.
4. **Privacy is the same architecture, not a promise.** College and past-employer file contents stay in component state only (never React Query, storage, cookies, analytics, Sentry, request bodies or URLs). The consent box gates every file input; "Clear from memory" clears all sources, a new file replaces only its own source, and unmount clears everything. The existing no-contact-bytes tests extend to all three sources. No network request or new endpoint carries any list content.
5. **Honest copy and one source of labels.** The goal line stays "See who you already know at companies on SkipWait." The privacy line stays "Read only in this browser · 0 bytes uploaded · SkipWait never messages anyone." Summaries say "Companies come from the files you chose and may be out of date." Labels never say verified, classmate, alum or colleague; they name the list the seeker chose.
6. **Off by default, released by its own row.** New `WARM_SOURCES_ENABLED = false` in `shared/warmSources.ts` hides the two new inputs and labels; `WARM_PATH_FINDER_ENABLED` must also be true for the route. Existing LinkedIn-only behaviour is unchanged while off. `WARM-sources-release` flips `WARM_SOURCES_ENABLED = true` after Chromium zero-network-leak proof (each source and combined at 1280/390/320), 0 overflow, 0 console errors, 0 axe WCAG 2.2 AA findings, focused tests and required CI; `false` is the rollback. The 24 h Sentry watch follows the flip as monitoring only (D-497).
7. **No money, login, identity, privacy-text, schema, env key or dependency change.** Loop L2 (a warmer path drives the seeker's next referral request or coverage invite). This packet does not settle any owner-reserved question.

## 4. Out of scope

- No server-side matching, upload, storage, new API route, database table/column, migration or env key.
- No LinkedIn scraping/fetching, no device contact-picker API, no email/calendar import, no college alumni lookup service and no inference of school or employer from email domains or profile text.
- No change to the LinkedIn `Connections.csv` parser, matcher, result copy or `/warm-paths` route visibility; no change to `WARM-first-routing`, Circles, Drives, request sending, money, login or privacy/legal text.
- No sample/preview data, no example rows, no "try with sample CSV" control (D-086, D-087) and no automatic contact messaging (D-087).
- No manual name-entry form or pasted lines (possible later row; not this build).

## 5. Files in scope (owns)

- `shared/warmSources.ts`, `shared/warmSources.test.ts` — `WARM_SOURCES_ENABLED = false`, source ids/labels, people-list parser, merge helper, pure contracts.
- `shared/warmPathFinder.ts`, `shared/warmPathFinder.test.ts` — only any additive exports needed by the new parser/merger (no behaviour change to existing LinkedIn parsing/matching).
- `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx`, `warmPathsData.ts`, `warmPaths.test.tsx`, `warmSources.test.tsx` (new) — source inputs/labels behind the switch, per-source state, clear/unmount, copy.
- `docs/plans/WARM-sources.md`, `docs/plans/GOAL_UI_COVERAGE.md`, `docs/plans/GOAL_UI_MIGRATION.md`, `docs/plans/assignments.json` — this packet and the surface's documented contract.
- Release row `WARM-sources-release` additionally owns `shared/warmSources.ts`, `shared/warmSources.test.ts`, `design/goal-ui/captures/warm-sources/**`, `AGENTS.md`, `docs/PRD.md`, `docs/SYSTEM_MAP.md`, `docs/plans/WARM-sources.md`, `docs/plans/assignments.json`.

## 6. Build steps (one commit per step)

1. **Contracts (red first):** add `shared/warmSources.ts` with source ids/labels, `peopleListCsv` parser and `mergeWarmSourceMatches`; export `WARM_SOURCES_ENABLED = false`. Tests first for bounds, localized/unknown headers, single `Name` vs first+last, optional URL/email/position, unsafe URL and malformed CSV refusals, blank-company counting, empty file, all-or-nothing failure, source labels, cross-source URL-only dedupe, name-only no-merge, waiting-first company order and own-employer exclusions.
2. **Match merge:** wire the per-source matcher through `mergeWarmSourceMatches` without changing `matchWarmConnections` inputs/outputs for existing callers; keep its existing tests green unchanged.
3. **UI behind the switch:** in `GoalWarmPaths.tsx` add per-source state (`linkedin`, `college`, `past_employer`), two new consent-gated file inputs ("Choose college list (CSV)", "Choose past-employer list (CSV)") and short format/export instructions, source labels beside people, merged results and copy; open the old LinkedIn flow unchanged when `WARM_SOURCES_ENABLED` is off (and keep the switch off in tests except switch-on branches). Update `warmPathsData.ts` only if a copy/helper needs it.
4. **Privacy and accessibility:** extend the existing tests to prove no contact field reaches any request URL/body/header, storage, cookie, React Query cache, copied message or analytics payload for all three sources; keyboard/screen-reader names on source inputs and labels; loading, error, offline, signed-out, failed directory, failed own-employer, empty and no-match states; 320/390/1280 captures in `design/goal-ui/captures/warm-sources/` under the release row.
5. **Docs and status:** update `GOAL_UI_COVERAGE.md`/`GOAL_UI_MIGRATION.md`, this packet's Status, run the full gate on the merged head, and report with evidence (D-547). Release row flips `WARM_SOURCES_ENABLED` only after its own proof.

## 7. Red-first tests (written before code; they must fail for the stated reason)

- **Parser (`shared/warmSources.test.ts`):** valid college/past-employer people CSV with header aliases; single `Name` and `First Name`+`Last Name`; optional fields absent; blank-company rows counted/omitted; empty export; rejects >5 MB, >25,000 rows, >4,096-char field, unsupported/duplicate headers, malformed quotes/widths, unsafe non-HTTPS/non-LinkedIn URL, invalid email; error returns carry no field value or raw CSV; source label is exactly the argument passed and never parsed from content.
- **Merge (`shared/warmSources.test.ts`):** merges by company slug, waiting companies first across all sources, same person with the same LinkedIn URL appears once with both labels, same name with no URL in two sources stays two entries, within-source duplicates preserved, own-employer exclusion applied to every source, deterministic order.
- **Privacy (component):** loading any of the three sources triggers zero network requests carrying any name/email/URL/position; no `localStorage`/`sessionStorage`/`document.cookie`/React Query cache writes; Clear and unmount drop all three; a failed parse keeps prior state clean and echoes no field value.
- **UI/accessibility:** switch off renders no new input or label; switch on shows the two new inputs only after consent, labels each source honestly and never says verified/alum/classmate/colleague; keyboard and screen-reader names; 320/390/1280 no horizontal overflow; empty/loading/error/offline/signed-out states.
- **Release proof (in `WARM-sources-release`):** Chromium network inspection of each source and combined results at 1280/390/320 with 0 contact bytes in request URL/method/headers/body, storage, cookies; 0 console errors; 0 axe WCAG 2.2 AA findings; switch pin.

## 8. Definition of done & evidence block

- All in-scope files changed only; `pnpm check`, focused suites, token audit, migration lint, deploy-trigger check, `pnpm build`, full local vitest and required CI green on the exact merged head; then land by merge commit.
- Report to the CEO with `--report green --task WARM-sources --as "<session>" --note "<one line: commit/PR, tests, what stays unverified>"`; leave `#2960`-style live claims to matching QA only. Evidence block: PR link, merge commit, focused test counts, Chromium zero-leak/captures/axe links, CI run link, current main SHA, anything unverified.
- The release row is done only when `WARM_SOURCES_ENABLED` is flipped in source and verified live on the canonical release with its own proof (D-547, D-497).

## 9. Review checklist (DELEGATION.md §6, D-437/D-454)

- Does any contact field from college/past-employer lists reach a request, storage, log, analytics, error text, URL or copied message? (Must be none.)
- Are source labels truthful and never an inferred relationship? Do the company names come only from the file and normalization, never fuzzy/domain inference?
- Does the existing LinkedIn source behave exactly as before with the switch on/off, including consent, clear, own-employer failure and waiting order?
- Are bounds, fixed errors, all-or-nothing parsing and 320/390/1280 accessibility complete?
- Are the switch default, rollback, release row and docs updated together, with no schema/env/dependency change?

## 10. Stop-and-ask

Stop and `--report blocked "WARM-sources: ..."` if a rule conflict appears (prices, login, identity, private-data rules, legal text), if the existing parser/matcher cannot meet this contract without changing LinkedIn-source behaviour, or if a test fails for a reason this packet does not give. Do not guess on money, sign-in, identity or privacy.

## Status

- Packet written for `WARM-sources` (architect, 2026-12-18, branch `agent/architect/warm-sources`): build row `WARM-sources` set to `todo` with this packet and `syncedTo: D-566`; retained release row `WARM-sources-release` added (`WARM_SOURCES_ENABLED = false` until its proof). No runtime code changed.
- WARM-sources: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-18 — branch agent/queue/warm-sources

# SEARCH-swe-prefix-match: search "swe" lists Swedish and Sweden jobs (40 of 43) instead of Software Engineer roles

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-600000000001.md) · `agent/queue/search-swe-prefix-match` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker who types `swe` — an everyday short form of Software Engineer, and the word in real titles like "Technical Lead, SWE" — gets 43 jobs, of which 40 name Sweden or Swedish. A seeker who types `swe engineer` gets 5 jobs including a Dutch/Swedish-speaking Solutions Engineer and a Sweden-located Forward Deployed Engineer, instead of software engineering roles. The search already knows `swe` is a job-title word and already stops it from being read as the country Sweden (D-931); only the title-word reader still treats it as the start of any word.

## Evidence (31 Dec 2026; origin/main `7dd6d9c21`; live API probe ~11:50 UTC; code and tests read)

- **Live single-word answer.** `GET https://skipwait.me/api/jobs/results?q=swe` returns `total: 43`, and all 43 rows were read: 40 of 43 name Sweden or Swedish in the title or location (e.g. `Freelance Learning Content Reviewer: Swedish for English Speakers` at Babbel; `Senior Regulatory Counsel, Sweden` at Trustly; `Business Development Representative - Swedish Speaking` at Cloudflare; `Account Executive - Startups, Sweden` at Cloudflare); 4 rows contain the whole word `SWE` (`Senior Solutions Architect - SWE` at GitLab, also located in Sweden; `Site Reliability Engineer - SWE` at RevenueCat, United Kingdom; `Technical Lead, SWE` at Kastle, San Francisco; `Senior Research Engineer, SWE` at Turing, United States). That is 39 Sweden/Swedish-only rows, 3 SWE-only rows and 1 both. The live SSR `/jobs?q=swe` page shows the Sweden titles (48 occurrences of "Sweden" in the served snapshot).
- **Live two-word and control answers.** `GET /api/jobs/results?q=swe%20engineer` answers `total: 5`: 3 Sweden/Swedish roles (`AI Forward Deployed Engineer - Sweden`, `Lead - Solution Engineer(Dutch/Swedish speaking)`, `Enterprise Solutions Engineer - Sweden`) and 2 SWE titles (`Site Reliability Engineer - SWE`, `Senior Research Engineer, SWE`). `q=swe%20developer` gives the same 5; the control `q=software%20engineer` gives `total: 4393` with `Lead Software Engineer` first.
- **Cause.** `shared/jobTitleTerms.ts:59-99` `SYNONYM_EQUIVALENCES` has no `swe` entry; its software-engineer group at `:61` is `["sde", "software development engineer", "software engineer"]`. `isSynonymStem` (`:102-103`) is false for `swe`; `jobTitleTermRequiresWordEnd` (`:333-335`, through `endsAtWordEnd` `:328-329`) is false because `swe` is not a short term, not a synonym stem, not a multi-word alternative and not a technical-skill term. `server/jobTitleFulltext.ts:23-32` (`booleanTerm`) therefore returns `swe*`, and `buildTitleFulltext` (`:77`) turns `q=swe` into `+swe*`, which matches `Swedish` and `Sweden` as prefixes. `server/jobExplorerStore.ts:233,278` uses `buildTitleFulltext` for the title search. BUG-7477 (`mechanic`, `office`, `care`, `bar`) and BUG-7490 (`car`, `art`, `pet`, `law`, `fire`, `web`, `tax`) fixed the same prefix reading for other words (`shared/jobTitleTerms.test.ts:212,248`; `server/jobTitleFulltext.test.ts:63,70`).
- **The rest of the search code already treats `swe` as a job-title word.** `JOB_TITLE_VOCABULARY` lists `swe` beside `sde` and `software` (`shared/jobTitleTerms.ts:220`); `TECH_WORD_PLACE_ALIASES` lists `swe` so a search is not split into the country `Sweden` (`server/locationSearch.ts:515-518`, D-931); the D-931 packet recorded `/jobs?q=swe` giving 26 jobs and `q=swe engineer` showing 105 Sweden jobs. Only the title-term synonym group still reads `swe` as a prefix.
- **Not covered** (31 Dec 2026, origin/main `7dd6d9c21`; `docs/plans/rows/`, `docs/decisions/`, issues and open pull requests' titles and files checked): BUG-7477 and BUG-7490 fixed only the listed words; the intern fix (`["intern", "interns", "internship"]`) is on main; `SEARCH-tech-word-place-alias` (D-931, done) guards `swe` from being split as a place; the open `SEARCH-universal` row (0019) is the /explore box; no row, packet, decision, issue or open pull request names `swe` as a title-term prefix match. Open PRs #7523, #7550 and #7464 touch other search words.

## What to build (`owns`)

`shared/jobTitleTerms.ts`, `shared/jobTitleTerms.test.ts`, `server/jobTitleFulltext.ts`, `server/jobTitleFulltext.test.ts`, this packet and its row file `docs/plans/rows/600000000001-SEARCH-swe-prefix-match.json`.

- **`shared/jobTitleTerms.ts`** — add `"swe"` to the software-engineer group at `:61` (`["sde", "software development engineer", "software engineer", "swe"]`) with a short comment naming the live evidence, as the BUG-7477 and BUG-7490 groups do. Do not change any other group, `isSynonymStem`, `jobTitleTermRequiresWordEnd`, `JOB_TITLE_VOCABULARY`, technical-skill families, compound pairs, typo matching or place guards.
- **`shared/jobTitleTerms.test.ts`** (red first) — pin that `swe` finds `Software Engineer`, `Site Reliability Engineer - SWE` and `Technical Lead, SWE`, and does not find `Business Development Representative - Swedish Speaking`, `Senior Regulatory Counsel, Sweden` or `Freelance Learning Content Reviewer: Swedish for English Speakers`; the BUG-7477, BUG-7490 and intern blocks stay green.
- **`server/jobTitleFulltext.ts`** — no code change expected if the group alone gives the right plan; `buildTitleFulltext("swe")` must contain no `swe*` prefix and must carry the whole-word `swe`/`sde` alternatives and the two software-engineer phrases (`+(sde "software development engineer" "software engineer" swe)`, `phraseQuery '"swe"'`). If a small code change is needed for the whole-word reading, it stays in this file and the same plan is pinned.
- **`server/jobTitleFulltext.test.ts`** (red first) — pin the `buildTitleFulltext("swe")` plan exactly, extend the BUG-7477/BUG-7490 loop with `["swe", "swe*"]`, and keep the other plans green.
- **This packet** and its row file.

## 10/10 precheck

- **Any user, any device:** the same title-term plan serves `/jobs` on desktop and phone; no UI, layout, focus or copy changes, and `swe` searches are already accepted by the query schema.
- **Empty, error, old answer:** a query with no SWE roles still shows the normal "No jobs match this search." empty state; a failed read keeps the existing error and retry states.
- **Trust and truth:** the fix removes wrong-country and wrong-language jobs from a title search without inventing a job or changing counts for any other word; Sweden stays available through the Location filter and its suggestions.

## Acceptance

- Red first: the new `shared/jobTitleTerms.test.ts` and `server/jobTitleFulltext.test.ts` pins fail before the change (`rank("Site Reliability Engineer - SWE", "swe")` undefined and `buildTitleFulltext("swe").booleanQuery` holding `+swe*`) and pass after.
- Focused `shared/jobTitleTerms.test.ts`, `server/jobTitleFulltext.test.ts` and `server/jobExplorerStore.test.ts` pass; `pnpm check`, design-token audit, `lint-deploy-migrations.sh`, `check-deploy-triggers.mjs`, `pnpm build` and required CI pass on the exact head (D-082).
- Live readback after the API deploys the fix: `GET https://skipwait.me/api/jobs/results?q=swe` returns 0 Sweden/Swedish-only rows and still lists whole-word SWE roles; `q=swe%20engineer` returns software engineering roles rather than Swedish-language or Sweden-located roles; controls `q=car`, `q=art`, `q=mechanic`, `q=intern` and `q=software%20engineer` are unchanged.
- No schema, migration, route, switch, environment key, dependency, price, money rule, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `7dd6d9c21`: `shared/jobTitleTerms.ts:59-61,102-103,220,328-335,374`; `server/jobTitleFulltext.ts:23-32,77`; `server/jobExplorerStore.ts:233,278`; `server/locationSearch.ts:515-518`.
- Tests: `shared/jobTitleTerms.test.ts:212,248`; `server/jobTitleFulltext.test.ts:63,70`.
- Live probe (31 Dec 2026, ~11:50 UTC): `GET https://skipwait.me/api/jobs/results?q=swe` (`total` 43; 40 Sweden/Swedish, 4 whole-word SWE, 1 both), `q=swe%20engineer` (`total` 5), `q=swe%20developer` (`total` 5), `q=software%20engineer` (`total` 4393), SSR `/jobs?q=swe`.
- Related rows and packets: `SEARCH-tech-word-place-alias` (D-931, done), BUG-7477 and BUG-7490 fixes (`89b151d71`, `198a65742`), intern whole-word fix (`55a349860`), open PR #7464 (SEARCH-intern-prefix-match), `SEARCH-universal` (0019).
- Decisions: D-503, D-360, D-961, D-931, D-876, D-775, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- SEARCH-swe-prefix-match: registered by CEO review (D-085, D-515 stand-in, the seeker journey (search, request, pay) on desktop and phone) on `docs/ceo-review-seeker-journey-20261231`, decision D-600000000001; `todo`, no implementation yet.
- SEARCH-swe-prefix-match: in progress — DeepSeek · 6f13 — 2026-12-31 — branch agent/queue/search-swe-prefix-match.
- SEARCH-swe-prefix-match: done — 0457264cdd — DeepSeek · 6f13 — 2026-12-31 — branch agent/queue/search-swe-prefix-match — added `"swe"` to the software-engineer `SYNONYM_EQUIVALENCES` group so it reads as its own word: `buildTitleFulltext("swe")` is now `+(swe sde "software development engineer" "software engineer")` (`phraseQuery '"swe"'`, no `swe*`) and the `software engineer` phrase plan carries `swe`; red-first pins in `shared/jobTitleTerms.test.ts` and `server/jobTitleFulltext.test.ts` (3 failed before, 138/138 after; 790/790 with `server/jobExplorerStore.test.ts` on the merged head `d4e9559da8`); `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the merged head; required CI on the exact head and the live readback after the API deploy are the proof of record.

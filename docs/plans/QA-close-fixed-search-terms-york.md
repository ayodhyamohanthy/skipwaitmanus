# QA-close-fixed-search-terms-york: verify the merged search-term and York location fixes on live and close #7477, #7490 and #7481

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-60000000000.md) · row `docs/plans/rows/60000000000-QA-close-fixed-search-terms-york.json` · branch `agent/queue/qa-close-fixed-search-terms-york`.

| Field | Value |
|---|---|
| Task / tier | `QA-close-fixed-search-terms-york` / Tier 2 |
| Lane / branch | `qa-close-fixed-search-terms-york` / `agent/queue/qa-close-fixed-search-terms-york` |
| Depends on | none |
| Tracked issues | #7477, #7490, #7481 |
| Out of scope | #7413 (open PR #7454, `QA-close-fixed-location-filter`), #7480 (`live-qa-key`, D-409 auto-close, BUG-7480), #5774, #2935/#2914, any code change |
| Checked | main `54ae607ab89983ab2023684186f1f12d92a52e51`, live API/web `a44293fc13f0782c5011d675902028e377e1277a`, D-60000000000 |

## Why

The open `bug`-labelled issues are each covered (see D-60000000000 (1)); no `incident` or `ux-gap` issue is open. Three open labelled issues are fixed on main yet nothing will close them: none carries a `live-qa-key` marker, so `scripts/qa-file-bugs.mjs` (D-409) will never auto-close it, and no row, packet, decision or open pull request names its live verification and closure. Live API and web are `a44293fc13f0782c5011d675902028e377e1277a` (built 07:52:05Z), which predates all three fix merges (probed 31 Dec 09:27Z).

| Issue | Open issue | Fix on main / live |
|---|---|---|
| #7477 | Search 'mechanic' lists Mechanical Engineer roles (346 of 367); 'office' lists Officer, 'care' lists Career, 'bar' lists Barcelona | Merged PR #7479 `a9b9ce6d0efe9c925bba28ac99340b1b6954f999` (07:15:40Z; `shared/jobTitleTerms.ts`, tests). `java` (4 of 195 JavaScript-only), `sales` (Salesforce) and `product` (Production) are recorded residuals in `docs/plans/P0-search-coverage.md:76` and the PR body ("Not in this fix") |
| #7490 | Search 'car' lists Care, Career and Carolina (376 of 382 are not 'car'); 'art' lists Artificial, 'pet' lists Petaling Jaya, 'fire' lists Firefly | Merged PR #7498 `0121597ddc3be34cae1e48b6ebfb599689324d92` (08:44:17Z; `shared/jobTitleTerms.ts`, tests): car, art, pet, law, fire, web, tax |
| #7481 | Location filter 'York, England' still lists 51 New York jobs of 52: 'New York City Metropolitan Area' and 'LLC: New York City' slip past the #7418 veto | Merged PR #7493 `8d58554ab5a9c946929c17306444e757c23a332d` (08:21:44Z; `server/jobPlaces.ts`, tests). The issue comment at 08:40Z corrects the count to 47 wrong of 52 and records the deliberate `North York | Ontario, Canada` residual (3 rows) left out of #7493 |

- **Tests on main `54ae607ab8`:** `./node_modules/.bin/vitest run shared/jobTitleTerms.test.ts server/jobTitleFulltext.test.ts server/jobPlaces.test.ts server/jobPlaceFacets.test.ts --maxWorkers=1` → 4 files, 221 tests passed (31 Dec 09:28Z).
- **Live still pre-fix:** `git merge-base --is-ancestor` shows `a9b9ce6d0e`, `0121597ddc` and `8d58554ab5` are not ancestors of `a44293fc`. Live probes 09:27Z: `q=mechanic` `total: 368` with `Mechanical Design Engineer` titles on the first page; `q=car` `total: 382`; `q=art` `total: 78`; `location=York, England, United Kingdom` `total: 52` with `facets.locations["York, England, United Kingdom"]: 52` and first-page `North York | Ontario, Canada`, `New York Metropolitan Area`, `New York City Metropolitan Area`, `New York hubs.`.
- **Board and pull requests checked 31 Dec 2026:** no open row, packet, decision or open PR tracks these closures; #7413 is the open PR #7454 row `QA-close-fixed-location-filter`; #7480 is a D-409 auto-closing issue whose fix is in progress (`agent/bug/7480-…`); #5774, #2935 and #2914 are named by existing rows.

## What to do (`owns`)

`docs/qa/fixed-search-terms-york-verification.md`, `docs/plans/QA-close-fixed-search-terms-york.md` and `docs/plans/rows/60000000000-QA-close-fixed-search-terms-york.json`.

1. **Confirm the live canonical release carries all three fixes.** Read `https://skipwait.me/api/health/ready` (`commitSha`) and `https://skipwait.me/build-info.json` (`targetSha`); both must be `a9b9ce6d0e…`, `0121597ddc…` and `8d58554ab5…` or descendants (check `git merge-base --is-ancestor <fix> <live>` for each of the three merge commits). If live is still older, wait and re-read; record the sha and the time.
2. **Probe the API as a seeker** (every page read with `offset`, as the issues were; record the exact URLs, commands and measured values):
   - `GET https://skipwait.me/api/jobs/results?q=mechanic` — no `Mechanical` title; `mechanics` still matches.
   - `q=office` — no `Officer`; `offices` still matches.
   - `q=care` — no `Career`/`Careers`; `carer`/`caregiver` still match.
   - `q=bar` — no place-name titles (`Barcelona`, `Bareilly`, `Barueri`); `bartender`/`barback`/`barman` still match.
   - `q=car` — no Care/Career/Card/Carolina/Carmel/Carlsbad; `cars` still matches.
   - `q=art` — no Artificial/Artifact/Artemis; `artist`/`arts` still match.
   - `q=pet` — no Petaling Jaya/Petaluma/St. Pete; `pets` still matches.
   - `q=law` — no Lawrence/Lawton/Lawful; `lawyer` still matches.
   - `q=fire` — no Firefly/Firewall/Fireworks; `firefighter` still matches.
   - `q=web` — no Webex/WebLogic/WebRTC; `website` still matches.
   - `q=tax` — no Taxonomy; `taxation` still matches.
   - `q=java` — the documented residual (PR #7479: 4 of 195 JavaScript-only): record the measured count; it is not a failure of the #7477 fix, and it is stated in the #7477 close comment.
   - `GET https://skipwait.me/api/jobs/results?location=York%2C%20England%2C%20United%20Kingdom` — only York, England rows, no New York City / New York Metropolitan Area / New York hubs job; `facets.locations["York, England, United Kingdom"]` equals the returned `total`; if `North York | Ontario, Canada` rows remain, record the count as the documented residual (3 rows after the fix per the issue comment).
3. **Probe the seeker-facing pages at 1280 and 390.** On `/explore?q=mechanic` the first page matches the measured API result (no Mechanical-only titles), and the location filter option `York, England, United Kingdom` shows the new count and choosing it lists York roles with no New York listing; capture what was measured.
4. **Record and close.** Write `docs/qa/fixed-search-terms-york-verification.md` with the URL/command, measured result, live release SHA, time, date and fixing commits; close #7477, #7490 and #7481 each with one comment naming the live release SHA, the measured check and the fixing commit, naming the documented residuals (`java`/`sales`/`product` for #7477; `North York | Ontario, Canada` for #7481). If any check still reproduces, leave that issue open with the exact failing check and report `blocked`, so a fix row can be registered; never close on code reading alone where a live check was possible.
5. Do not touch #7413, #7480, #5774, #2935/#2914, `shared/jobTitleTerms.ts`, `server/jobPlaces.ts` or any other code; name them as out of scope in the record.
6. **`docs/plans/QA-close-fixed-search-terms-york.md`** and its row file **`docs/plans/rows/60000000000-QA-close-fixed-search-terms-york.json`** — Status line and row state only.

No code, schema, migration, route, switch, environment key, dependency, price, money, login, identity, privacy or legal-text change. Docs-only; required CI.

## 10/10 precheck (D-437)

- Any maintainer reading the issue list can trust that #7477, #7490 and #7481 are either closed with live evidence or named with their failing check; no fixed search-term or location-filter issue remains open from this set.
- Truth: each close comment carries the live release SHA, the measured check and the fixing commit; a fix that is not live is never called fixed live, and the documented residuals are named rather than hidden.
- Privacy: no personal data, account id, token or employer secret in the verification record or the comments.
- Failure stays honest: an unverifiable or still-reproducing check keeps that issue open and reports the exact gap.

## Acceptance

- `docs/qa/fixed-search-terms-york-verification.md` has the check, measured result, live release SHA, time, date and fixing commits; #7477, #7490 and #7481 are each closed with one evidence comment naming the measured check and the documented residual where one applies, or left open with the failing check and a reported block. Required CI green on the exact head; docs-only.

## Sources

- Issues #7477, #7490, #7481 (and the 08:40Z comment on #7481); PRs #7479 (`a9b9ce6d0e`), #7498 (`0121597ddc`), #7493 (`8d58554ab5`), #7418 (`864b30b373`), #7454; main `54ae607ab8`; live API/web `a44293fc` (probed 31 Dec 2026 09:27Z); `shared/jobTitleTerms.ts`, `server/jobPlaces.ts`, the four test files, `docs/plans/P0-search-coverage.md:76-77`; `scripts/qa-file-bugs.mjs`; `scripts/nextTaskCore.mjs`; decision D-60000000000; D-409, D-25000000, D-13753100000, D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- QA-close-fixed-search-terms-york: todo — registered 31 Dec 2026 by D-60000000000 — branch `agent/queue/qa-close-fixed-search-terms-york`.

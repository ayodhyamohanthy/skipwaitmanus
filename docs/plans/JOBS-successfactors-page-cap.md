# JOBS-successfactors-page-cap: a SuccessFactors board larger than the page ceiling is resumed across sweeps, not failed

**Registration only · 31 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-33000000000000.md) · `agent/queue/jobs-successfactors-page-cap` · no dependencies. Implementation needs a separate assignment.

**Human:** the EY careers site (SuccessFactors, `careers.ey.com`, 9,842 postings) is about to be seeded by PR #7576 and sits six pages under the reader's 400-page ceiling (25 rows a page, 10,000 postings). When a SuccessFactors board grows past the ceiling, or any read reaches it before the portal's own total, the reader fails closed with `invalid_payload` and publishes nothing at all — no partial list, no cursor, and no way for the next sweep to continue where the last one stopped. Workday already resumes: it stores a cursor in `etag` and drains a board across sweeps. SuccessFactors does not. Issue #7586 states the decision: raise the ceiling for this provider or accept that a board over 10,000 postings can never be carried.

## Evidence (31 Dec 2026; origin/main `4560b86b302c6cbde16bb2cac4e42ff1e1183732`; code, tests, issue #7586 and open PR #7576 read; the posting count is quoted from the issue and PR, not re-fetched here)

- **The ceiling.** `server/jobSources/successFactors.ts:18` `SUCCESS_FACTORS_PAGE_SIZE = 25`; `:142` `SUCCESS_FACTORS_MAX_PAGES = 400` (10,000 postings); `:168` clamps every read to it. The comment at `:136-141` records the Deloitte lesson — the old cap of 60 silently truncated Deloitte at 1,500 of its 2,487 India roles while the endpoint reported `complete` — and D-175 (`1443-JOBS-successfactors-partial-completeness`, done) made any stop short of the portal's total a failed read.
- **A capped read fails; it does not resume.** `fetchSuccessFactorsJobBoard` walks `startrow` pages (`:180-200`); `:202` returns `{ ok: false, reason: "invalid_payload" }` when `complete` is false (failed page, ceiling exit, or the two-changed-page stop) and `:203` returns `etag: null` on success. No cursor, no stored pass, no partial publication.
- **Workday's cursor is the contrast.** `server/jobSources/workday.ts:153-157` reads `cursor:<offset>@<passStartedAt>` out of `etag`; `:462-468` resumes from it; a sweep stopped partway returns `etag: boardCursorValue(offset, passStartedAt), whole: false` (`:503-505`, `:513-516`), so the next sweep continues instead of restarting at zero.
- **Issue #7586 (open, 31 Dec 2026 13:11 UTC, unlabelled).** EY: 9,842 postings, 394 pages at 25 a page, six pages of margin under the ceiling, the largest SuccessFactors board carried by a factor of five. PR #7576 (`shared/jobSourceSeed.ts`, `JOBS-successfactors-seeds`, open) seeds EY (`careers.ey.com`) with SAP (270), PwC (89) and Nomura (491); its comment says EY "is the one to watch: at 25 rows a page that is 394 pages, so a full pass over it is a sweep of its own and its cursor will take many runs to clear." EY needs 150 more postings to reach the cap.
- **Tests today.** `server/jobSources/successFactors.test.ts:163` asserts only `SUCCESS_FACTORS_MAX_PAGES > 1`; `:186-190` the ceiling exit (`maxPages: 1` on a 50-posting board → `invalid_payload`); `:192-201` the two-changed-page stop; `:207-232` that a failed read never calls `applyFetch`. No test covers a board larger than the ceiling or a resumed pass.
- **Not covered** (31 Dec 2026; origin/main `4560b86b30`; rows, plans, decisions, open issues and open PR files/titles checked): issue #7586 has no row, packet, decision or open PR; `1443-JOBS-successfactors-partial-completeness` (done) made the failure loud and explicitly left the page cap unchanged; `JOBS-successfactors-seeds` (PR #7576) is the seed entry only; no open PR touches `server/jobSources/successFactors.ts`.

## What to build (`owns`)

`server/jobSources/successFactors.ts`, `server/jobSources/successFactors.test.ts`, this packet and its row file.

- **Raise the ceiling with margin.** Raise `SUCCESS_FACTORS_MAX_PAGES` so EY's 394 pages and room for growth sit comfortably below it, and pin that the largest carried board fits (a test holds the ceiling, not `> 1`). The ceiling stays a guard against a portal that never stops paginating (D-175), never a truncation point.
- **Resume a capped read across sweeps.** When a read reaches the sweep's page budget or the ceiling before the portal's total, keep its place so the next sweep continues rather than failing every sweep: persist a resume position on the source row (the shape is the builder's: a cursor carried in `etag` like Workday's `boardCursorValue(offset, passStartedAt)`, or an explicit stored column; an additive nullable column, if chosen, takes the next free migration number on main and lands after the migration is verified). Publish only when a pass reaches the portal's total; an incomplete pass never publishes a shorter list as complete (D-175).
- **Fail closed stays.** A failed page, a two-changed-page stop before the total, or a pass that cannot resume is still `{ ok: false, reason: ... }` — never a partial board. A byte-identical repeated page is still a complete read. A board larger than one sweep publishes nothing until its pass completes; the existing total-reached, repeated-page, two-changed-page and no-partial-publish tests stay green.
- **Red-first pins** in `server/jobSources/successFactors.test.ts`: the ceiling holds EY's 394 pages; a board that stops at the page budget before its total resumes on the next read from the stored position and publishes the whole list once the total is reached; a failed page mid-resume still fails closed with nothing published; ids are not duplicated or lost across sweeps; the existing pins stay green. Before the change the ceiling and resume assertions fail.
- **Not in scope:** other providers' caps (Workday's 2,000 cap, SmartRecruiters' 12 pages), board admission, the row shape, robots or source terms (D-452 (4)), sweep scheduling, throttling/backoff, admin UI, schema beyond a resume position (additive nullable only), switch, environment key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Any board and state:** a board at or under the ceiling still publishes whole on one sweep; a board over one sweep's budget drains across sweeps and publishes once complete; a board over the ceiling with the raised ceiling fits; a failed page or shifting list still fails closed and publishes nothing partial.
- **Truth (D-153, D-086):** no partial list is ever published as the whole board; the ceiling is a guard, not a silent truncation (D-175); the parsed rows are the same rows.
- **Privacy and fairness:** unchanged; no person, company, request or ranking field touched; admission and robots unchanged (D-452 (4)).
- **No new cost or risk:** no new provider, dependency, switch or spend; a migration, if any, is additive nullable with a rollback note; the sweep's request count stays bounded by its page budget.

## Acceptance

- Red-first pins fail before the change and pass after; `server/jobSources/successFactors.test.ts`, `pnpm check` and required CI on the exact head pass (D-082); if a column is added, migration lint and apply-twice CI pass.
- On production, the seeded EY source (`careers.ey.com`) reads its whole board when its pass completes and the source row reports it verified with its count; a board that stops before its total resumes on the next sweep and publishes nothing until complete. Record the read date and served commit.
- No change to parsed rows, admission, robots or terms, sweep scheduling, throttling/backoff, other providers, schema beyond an additive nullable resume column, export shape (if a cursor rides in `etag`), admin UI, switch, env key, dependency, price, money, login, identity, privacy, legal text or ranking order.

## Sources

- Code on origin/main `4560b86b30`: `server/jobSources/successFactors.ts:18,136-142,168,180-203`; `server/jobSources/successFactors.test.ts:163,186-201,207-232`; `server/jobSources/workday.ts:153-157,462-468,503-505,513-516`; `shared/jobSourceSeed.ts` (PR #7576, open).
- Issue #7586 (31 Dec 2026 13:11 UTC); PR #7576 (`JOBS-successfactors-seeds`); decisions D-33000000000000, D-503, D-501, D-452 (4), D-175, D-064, D-1099, D-153, D-437, D-434, D-200; row `1443-JOBS-successfactors-partial-completeness`.

## Status

- JOBS-successfactors-page-cap: in progress — GPT-6 Astra · 7612 — 2026-12-31 — branch agent/queue/jobs-successfactors-page-cap
- JOBS-successfactors-page-cap: done — 0ae74e31bc — GPT-6 Astra · 7612 — 2026-12-31 — branch agent/queue/jobs-successfactors-page-cap. SUCCESS_FACTORS_MAX_PAGES raised 400 -> 1200 (30,000 postings, EY's 394 pages with margin); SUCCESS_FACTORS_SWEEP_PAGE_BUDGET 120 pages (3,000 postings, Deloitte 100 pages still one sweep); a sweep that stops at its budget returns whole:false with boardCursorValue(rows, passStartedAt) in etag and the next sweep resumes there with the same pass stamp; a resumed read reaching the total is whole:false with passComplete true (no closing); failed page / two-changed-page stop / ceiling still fail closed (D-175); red-first successFactors.test.ts 4 failed then 22/22 pass; pnpm check, pnpm build, token audit, migration lint, deploy triggers pass.

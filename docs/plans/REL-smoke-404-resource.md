# REL-smoke-404-resource: release-verify cannot name the 404 resource behind a failed page check (incident #6171)

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1386.md) · `agent/queue/rel-smoke-404-resource` · no dependencies. Implementation needs a separate assignment.

**Human:** When release-verify fails a page with a 404 resource, the incident issue says only "Failed to load resource: the server responded with a status of 404 ()". The release engineer cannot tell which chunk or API route 404ed, and the smoke already holds the response URLs and drops them.

## Evidence (28 Dec 2026; origin/main `44fbb298f`; live web `2af99eadf`, API `2af99eadf`)

- **Incident #6171** (`Release not verified: d3a72e8a`, label `incident`, opened 2026-12-27 19:07:35Z, open): release-verify run 52156968361 for deploy `d3a72e8aa8e479304d57df0130906893794c3d8b` (expected web `2af99eadf`, API `d3a72e8a`) fails ten page checks, each with only `console: Failed to load resource: the server responded with a status of 404 ()` — `/`, `/start`, `/wall`, `/share`, `/privacy`, `/premium`, `/plans`, `/settings`, `/components`, `/post-opportunity`. No URL is in the issue body or the run log.
- **The smoke holds the URLs and drops them.** `scripts/release-smoke.mjs:157-158` pushes every same-origin response as `{ status, url }`; `scripts/releaseSmokeCore.mjs:227-229` (`evaluatePage`) reports only `res.status >= 500`; the console listener (`release-smoke.mjs:154-155`) keeps only `message.text()`, and Chromium's line ends `status of 404 ()` with no URL. `evaluatePage` (`:222-238`) joins `problems.slice(0, 4)` into the detail (`:236`).
- **Reproduced, 28 Dec 2026:** importing `scripts/releaseSmokeCore.mjs` with `evaluatePage({ route: "/", responses: [{ status: 404, url: "https://skipwait.me/assets/index-ABC123.js" }, { status: 200, url: "https://skipwait.me/" }], consoleErrors: ["Failed to load resource: the server responded with a status of 404 ()"] })` returns `{"name":"page / loads clean","ok":false,"detail":"console: Failed to load resource: the server responded with a status of 404 ()"}` — the URL never appears.
- **Incident window.** Served web SHA read `2af99eadf` at 19:06:38Z and 20 s later (19:06:59Z); the same live pair passed all page checks at 18:58Z (run 52156111103); a fresh Playwright load of the same ten routes at 19:20Z returns no same-origin 4xx response and no 404 console line. Deploy Web runs for `e801825d` started and were cancelled at 19:00:45Z, 19:01:15Z, 19:05:07Z and 19:05:38Z (runs 52156387393, 52156455308, 52156944271, 52157016639).
- **Tests:** `scripts/releaseSmoke.test.ts:139-149` pins the expected 401 console line as passing and an unexpected console error as failing; no case carries a 404 response beside the console line. Open PR #6145 (`DEPLOY-red-fallback-loud`) also edits `scripts/releaseSmoke.test.ts:547-549` for an unrelated helper.
- **Not covered.** 27–28 Dec 2026: the release-verify rows (`REL-release-verify`, `REL-release-verify-settle`, `REL-release-verify-sitemap-index`, `REL-web-target-verify`, `DEPLOY-web-own-target`) and open PRs checked name no smoke-detail change; `QA-verify-recent-fixed-bug-issues` (D-1373) records that a `Release not verified` incident closes on the next verified release and does not cover the missing resource URL.

## What to build (`owns`)

- **`scripts/releaseSmokeCore.mjs`** — in `evaluatePage` (`:222-238`), when an unexpected console error line matches `/status of (\d{3})/` (the browser's `Failed to load resource` line, after the existing 401/FedCM exemptions), append the same-origin `responses` entries whose `status` equals that number as `"${res.status} ${templatePath(res.url)}"` right after the console line, so a 404 page detail reads `console: Failed to load resource: the server responded with a status of 404 (); 404 /assets/index-ABC123.js`. Keep the 5xx loop at `:227-229` and the `problems.slice(0, 4)` bound at `:236`; write the URL path-only through `templatePath` (`:241-247`), never its query string (AGENTS.md logging rule). Pass/fail semantics do not change: a page fails exactly when it fails today; only the detail names the failed same-origin responses.
- **`scripts/releaseSmoke.test.ts`** — red-first tests: the reproduced 404 case yields a detail containing `404 /assets/index-ABC123.js`; a URL with `?token=secret` yields `404 /assets/index-ABC123.js` and not `token=secret`; a 404 console line with no matching response keeps today's detail; the existing 401-expected, 500, FedCM, GSI and 5xx response cases stay green.
- **`docs/plans/REL-smoke-404-resource.md`** and its row file **`docs/plans/rows/1637-REL-smoke-404-resource.json`** — row state only.

Not in scope: `.github/workflows/release-verify.yml`, the incident template, the deploy or rollback path, `scripts/release-smoke.mjs`'s listener or pass/fail conditions, and any runtime code.

## 10/10 precheck (D-437)

- **Any operator:** a failed page check names the status and same-origin path of each response behind the console line, enough to open the failing asset.
- **No secrets:** only `templatePath(url)` is written; query strings and tokens never reach the log or the incident issue.
- **Truth (D-153):** pass/fail stays as today; expected 401 and FedCM lines remain passing; a page with no console error passes exactly as before.
- **Failures stay honest:** a console line with no matching recorded response keeps the existing text instead of inventing a URL.

## Acceptance

- Red-first: the new `releaseSmoke.test.ts` cases fail before the change and pass after; `pnpm vitest run scripts/releaseSmoke.test.ts` and `pnpm check` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- No change to `.github/workflows/release-verify.yml`, the incident template, the deploy or rollback path, or any runtime code; no schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `scripts/release-smoke.mjs:154-158,165`; `scripts/releaseSmokeCore.mjs:222-247`; `scripts/releaseSmoke.test.ts:139-149,547-549`.
- Incident #6171 (opened 2026-12-27T19:07:35Z); release-verify runs 52156968361 (failed), 52156111103 (passed, 18:58Z); Deploy Web runs 52156387393, 52156455308, 52156944271, 52157016639 (cancelled).
- Rows `0455-REL-release-verify`, `1022-REL-release-verify-settle`, `1087-REL-release-verify-sitemap-index`, `1457-REL-web-target-verify`, `1605-DEPLOY-web-own-target`; open PR #6145.
- D-1386, D-1373, D-212, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- REL-smoke-404-resource: registered by CEO review (D-085, D-515 stand-in, open bug/incident issues focus) on `docs/ceo-review-rel-smoke-404-resource-20261228`; `todo`, no implementation yet.
- REL-smoke-404-resource: in progress — DeepSeek V4.1 Flash · 820e — 2026-12-28 — branch agent/queue/rel-smoke-404-resource
- REL-smoke-404-resource: done — 9c54a1967 — DeepSeek V4.1 Flash · 820e — 28 Dec 2026. `evaluatePage` appends matching same-origin responses (`${res.status} ${templatePath(res.url)}`) after an unexpected console error line matching `/status of (\d{3})/`, deduplicating entries the 5xx loop already pushed; path-only, pass/fail unchanged. Red-first `releaseSmoke.test.ts` (2 new cases failed before, 78/78 pass after); the 404 fixture detail now reads `console: Failed to load resource: the server responded with a status of 404 (); 404 /assets/index-ABC123.js`; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; scripts-only, no workflow, incident template, deploy/rollback or runtime change.

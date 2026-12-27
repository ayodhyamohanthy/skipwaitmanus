# PERF-zod-eval-csp-report: every page view posts an `eval` CSP report again (BUG-3042 regressed)

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1370.md) · `agent/queue/perf-zod-eval-csp-report` · no dependencies. Implementation needs a separate assignment.

**Human:** Every signed-out and signed-in visitor on every seeker route pays one extra `/api/csp-report` POST per page view, and the browser records a `script-src` violation for `eval` on a page that should raise none (BUG-3042). Nothing visible breaks — Zod catches the refused probe and parses on its non-compiled path — but the CSP report collection is again polluted by a violation on every page view, the first report of each UTC day writes a log line and a Sentry warning, and Zod's jitless guarantee no longer reaches the bundle that parses.

## Evidence (27 Dec 2026, main `d8141fb6c`; live web/API `d0864f95fe3a79e9b2b1f7f32f2d60e2d9daae24`)

- **Live, 390x844 and 1280x900, signed out: one violation and one report POST per page view.** On `/`, `/explore`, `/jobs`, `/plans`, `/explore/stripe` and `/ask`, each load fires `securitypolicyviolation` `{blockedURI: "eval", violatedDirective: "script-src", sourceFile: "https://skipwait.me/assets/goal-common-CiSQ1cxw.js", lineNumber: 2, columnNumber: 3757}` and POSTs `/api/csp-report` once (measured at 390: 1 POST on each of the six routes). The report body carries `"violated-directive":"script-src","effective-directive":"script-src"`.
- **The blocked code is Zod's `allowsEval` probe.** Live chunk column 3757: `try{const e=Function;return new e(""),!0}catch{return!1}` — `node_modules/zod/v4/core/util.js:217-230`; it runs when a Zod object schema is constructed (`node_modules/zod/v4/core/schemas.js:1194`), e.g. `z.object`/`z.strictObject` at module scope.
- **`config({ jitless: true })` runs after the probe.** After load `window.__zod_globalConfig` reads `{memoizer:{}, jitless:true}`, but `allowsEval` is `cached()` and already ran. The live entry `index-3kWgmf4h.js` statically imports `goal-common-CiSQ1cxw.js`, so the chunk evaluates before the entry body runs `config({ jitless: true })` (`client/src/lib/zodJitless.ts:11`, imported first by `client/src/main.tsx:2`).
- **The chunk list puts Zod schema modules in that chunk.** `vite.config.ts:267-299` (4dd36f179, 26 Dec 2026, "group the tiny shared goal modules into one common chunk") lists `shared/jobCatalog.ts`, `shared/requestSharing.ts`, `shared/jobFunctions.ts`, `shared/jobLocation.ts`, `shared/openToReferrals.ts`, `shared/referralCircles.ts`, `shared/skippyAccess.ts`, which pull `shared/companies.ts`, `shared/companyTypos.ts`, `shared/ownEmployer.ts`; the first two import `zod` directly (`shared/jobCatalog.ts:8`, `shared/requestSharing.ts:1`) and build schemas at module scope (`shared/requestSharing.ts:23-60`, `shared/jobCatalog.ts:27-120`).
- **Local reproduction on main `d8141fb6c`.** `vite build` puts the `allowsEval` probe only in `goal-common-*.js` (the entry carries the config call). Loading the built `/` with a `Function` proxy records one `new Function("")` call from `goal-common:2:3757`; removing `shared/jobCatalog.ts` and `shared/requestSharing.ts` from the list still leaves the probe.
- **Not on `4dd36f179^` (2a0f856c6).** That build puts the probe in the entry chunk and makes zero `Function` calls on `/` and `/explore`; BUG-3042's fix ("no eval CSP report per page view", `docs/plans/D-100-security-audit.md:146`) regressed on 26 Dec.
- **Nothing covers it** (27 Dec 2026, `d8141fb6c`): board rows and open pull requests checked; `D-100.csp-report`, `D-100.csp-enforce` and `D-100.csp-release` are done; `PERF-phone-budget-2500-next` (row 1354) introduced the chunk list and does not name this.

## What to build (`owns`)

- **Make the jitless flag true before any chunk constructs a Zod schema.** Recommended: add `client/public/zod-jitless.js` (a few bytes: `try{window.__zod_globalConfig=Object.assign(window.__zod_globalConfig||{},{jitless:true})}catch(e){}`) and load it as a synchronous same-origin `<script src="/zod-jitless.js"></script>` in `client/index.html` `<head>` before the entry module script. It must be an external file, not inline: the container enforces `script-src 'self'` with no `'unsafe-inline'` (`client/index.html:60-64` records the same constraint for the prefetch script). Keep `client/src/lib/zodJitless.ts` and its `config({ jitless: true })` as the in-app guard.
  - Alternative without a new file: have every `goal-common` module that constructs Zod schemas at module scope import a side-effect jitless module before `zod` (`shared/requestSharing.ts`, `shared/jobCatalog.ts`, `shared/jobFunctions.ts`, `shared/jobLocation.ts`, `shared/openToReferrals.ts`, `shared/referralCircles.ts`, `shared/skippyAccess.ts`, `shared/companies.ts`, `shared/companyTypos.ts`, `shared/ownEmployer.ts`).
- **`e2e/csp-eval-report.e2e.ts`** (red-first; the e2e server serves the built `dist/index.js` with the enforced CSP): open `/`, `/explore` and `/explore/stripe` in a fresh context, listen for `securitypolicyviolation` and `/api/csp-report` requests, assert zero `eval` violations and zero report POSTs; fails on current main and passes after the change.
- **`client/src/lib/zodJitless.test.ts`**: pin the early bootstrap (file exists, sets `__zod_globalConfig` `jitless: true`, and its `<script>` precedes the entry module script in `client/index.html`; or the side-effect import order for the alternative), keeping the existing jitless tests green.
- **`docs/plans/PERF-zod-eval-csp-report.md`**, **its row file** — row state only.

**Not in scope:** no change to `vite.config.ts`'s chunk list (unless the alternative route needs it), no copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes.
- **Any route, account and width:** every page view loads the early bootstrap before any chunk, so the probe is never called.
- **Accessibility and phone rules:** a synchronous tiny same-origin head script adds no layout and no interaction change; the existing `zodJitless` tests and the new e2e pin cover it.

## Acceptance

- Red-first `e2e/csp-eval-report.e2e.ts` fails before the change (records the `eval` violation and `/api/csp-report` POST) and passes after; `client/src/lib/zodJitless.test.ts` stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm vitest run client/src/lib/zodJitless.test.ts`, `pnpm build` and required CI on the exact head pass (D-082).
- Live readback after release at 1280 and 390: `/`, `/explore`, `/jobs`, `/plans`, `/explore/stripe` and `/ask` fire zero `securitypolicyviolation` events and zero `/api/csp-report` POSTs; `window.__zod_globalConfig.jitless === true` before first paint.
- No copy, route, API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live: `https://skipwait.me/` and `/explore`, `/jobs`, `/plans`, `/explore/stripe`, `/ask` at 390x844 and 1280x900, 27 Dec 2026; live assets `assets/goal-common-CiSQ1cxw.js` line 2 col 3757 and `assets/index-3kWgmf4h.js`.
- Code on main `d8141fb6c`: `vite.config.ts:267-299`; `client/src/main.tsx:2`; `client/src/lib/zodJitless.ts:11`; `client/src/lib/zodJitless.test.ts`; `client/index.html:60-64`; `shared/requestSharing.ts:1,23-60`; `shared/jobCatalog.ts:8,27-120`; `server/securityHeaders.ts:22-36`; `server/cspReport.ts:142-266`.
- Dependencies: `node_modules/zod/v4/core/util.js:217-230`; `node_modules/zod/v4/core/core.js:135-136`; `node_modules/zod/v4/core/schemas.js:1194`.
- History and register: 4dd36f179 (26 Dec 2026) and `4dd36f179^` build comparison; `docs/plans/D-100-security-audit.md:146` (BUG-3042); D-100, D-100.csp-report, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- PERF-zod-eval-csp-report: in progress — DeepSeek V4.1 Flash 1214 · 87f0 — 2026-12-28 — branch agent/queue/perf-zod-eval-csp-report. External same-origin `client/public/zod-jitless.js` runs synchronously from `client/index.html` `<head>` (before the built entry module) and sets `window.__zod_globalConfig.jitless = true` before any chunk evaluates; `client/src/lib/zodJitless.ts` stays the in-app guard. Red-first `e2e/csp-eval-report.e2e.ts` (added to shard 4 in `e2e/shard-plan.json` and `e2e/shard-times.json` so CI runs it) fails on the pre-fix build at `/` with `blockedURI: "eval"` from `goal-common` (server logs `script-src blocked eval on /`) and passes after on `/`, `/explore`, `/explore/stripe` (local run on built `dist/index.js` with the enforced CSP, 3.1s). `client/src/lib/zodJitless.test.ts` pins the external head script before the entry module and the flag it sets. Verified locally: 18 focused test files / 384 tests pass (including zodJitless, prerenderOutput, cspReport, securityHeaders, e2eShardPlan), `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`. Unverified until PR CI and release: required CI on the exact head and live readback at 1280/390 after deploy.
- PERF-zod-eval-csp-report: done — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 6d7f — 2026-12-28 — PR #6200 merged as `ee5ae3425` (`client/index.html`, `client/public/zod-jitless.js`, `e2e/csp-eval-report.e2e.ts`, `zodJitless.test.ts` on main); row marked done after the landed report (D-942). Live readback at 1280/390 after release unverified.

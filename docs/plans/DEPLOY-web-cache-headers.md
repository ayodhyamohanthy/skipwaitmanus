# DEPLOY-web-cache-headers: `/sw.js`, `/sw-prefetch.js` and hashed assets keep a four-hour cache header because `_headers` has no rules for them

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1310.md) · `agent/queue/deploy-web-cache-headers` · no dependencies. Implementation needs a separate assignment.

**Human:** A returning visitor gets a fix hours late and every repeat visit re-downloads checks for hashed assets that never change. Cloudflare Pages' default static header `cache-control: public, max-age=14400, must-revalidate` applies to `/sw.js`, `/sw-prefetch.js` and `/assets/*`; a browser can keep an old service-worker script for four hours, and hashed asset files revalidate every four hours against the published immutable-cache bar. Adding the three `_headers` rules fixes both without touching the owner's web-target policy.

## Evidence (27 Dec 2026; main `f65fbc957`, live web `91dc60d58`)

- **Issue #5774** (`bug`, filed 26 Dec 2026 11:34Z): "A client-only fix does not go live until the API deploys: the web target is the API's release sha." Its "What is still worth fixing, separately" names `/sw.js` served `cache-control: public, max-age=14400`, the cache-name stamp, and job-page HTML `max-age=300`. The issue's main fix direction (make the web deploy target its own merge) is a release-pipeline decision and conflicts with the owner's `REL-web-follows-api` decision (21 Dec 2026, recorded in D-1085 and D-1119); this row does not reopen it.
- **Live response headers, 27 Dec 2026:**
  - `curl -sSI https://skipwait.me/sw.js` → `HTTP/2 200`, `cache-control: public, max-age=14400, must-revalidate`, `etag: "5ea822aa5dcb970bd4c38cb25d585497"`, `cf-cache-status: EXPIRED`.
  - `curl -sSI https://skipwait.me/sw-prefetch.js` → `cache-control: public, max-age=14400, must-revalidate`.
  - A live home-page asset, `curl -sSI https://skipwait.me/assets/index-BQY039o_.js` → `cache-control: public, max-age=14400, must-revalidate`.
- **The audit already records the hashed-asset failure:** `docs/DESIGN-BENCHMARK-AUDIT.md:146` — "Static asset caching | hashed assets cached for a year, immutable | `/assets/*` sends `max-age=14400` (4 hours) with `must-revalidate` | **fails**: a hashed file can be cached for a year".
- **No `_headers` rule sets these.** `client/public/_headers` contains only `/.well-known/*` and `/.well-known/security.txt`. Vite copies `client/public` (`publicDir`, `vite.config.ts:243`) into `dist/public` (`outDir`, `vite.config.ts:246`), and `deploy-pages.yml:264,348` publishes `dist/public` with `wrangler pages deploy`; `_headers` at the published root is Cloudflare Pages' supported way to set headers for static assets. The live responses carry Cloudflare Pages' static `cache-control` and `etag`, so these paths are static assets, not Functions responses.
- **Why it matters:** `/sw.js` is the service worker script. While it carries `max-age=14400`, a browser holding the old worker need not revalidate it for up to four hours, delaying the new worker and its update prompt after a deploy. `/sw-prefetch.js` is a non-hashed early-prefetch script loaded from `<head>` (`client/index.html:63`), so a stale copy can run against a new app bundle. `/assets/*` names are content-hashed, so `max-age=31536000, immutable` is the published bar; revalidating every four hours is avoidable traffic.
- **Not covered:** no row, decision file or open pull request names `/sw.js` cache headers, `/assets/*` cache headers or a `_headers` rule (checked 27 Dec 2026 against `docs/plans/tasks/`, `docs/decisions/`, `docs/plans/assignments.json` and open pull requests on `f65fbc957`). `P0-sw-cached-404` (D-1117) is the worker's cached-404 fetch fix; `PERF-landing-perf`, `PERF-phone-budget-2500-next` and related rows are payload/LCP work; `DEPLOY-web-catch-up-no-retry` is catch-up scheduling; `REL-web-target-verify` (D-1085) is release verification.

## What to build (`owns`)

- **`client/public/_headers`:** keep both existing `/.well-known/*` rules byte for byte and add:
  ```
  /sw.js
    Cache-Control: public, max-age=0, must-revalidate

  /sw-prefetch.js
    Cache-Control: public, max-age=0, must-revalidate

  /assets/*
    Cache-Control: public, max-age=31536000, immutable
  ```
  No wildcard rule for `/*` or HTML routes; Cloudflare Pages' defaults for HTML snapshots stay as they are.
- **`scripts/pagesCacheHeaders.test.ts`** (new, red first): read `client/public/_headers`, parse path blocks, and assert:
  - `/sw.js` and `/sw-prefetch.js` each carry `Cache-Control: public, max-age=0, must-revalidate`;
  - `/assets/*` carries `Cache-Control: public, max-age=31536000, immutable`;
  - the `/.well-known/*` `Content-Type`, `Access-Control-Allow-Origin` and `max-age=300` rule and the `/.well-known/security.txt` rule are still present;
  - no rule covers `/*`, HTML paths or `/jobs/*`.
- **`docs/plans/DEPLOY-web-cache-headers.md`**, **`docs/plans/tasks/1487-DEPLOY-web-cache-headers.json`**, **`docs/plans/assignments.json`** — row state only.

**Not in scope:** changing the web deploy target (owner `REL-web-follows-api`), the `/sw.js` build-stamp plugin or cache-version deletion, job-page HTML `max-age=300`, other static paths such as `/manifest.webmanifest` or `/brand/*`, and any schema, migration, switch, environment key, dependency, workflow, price, money, login, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any returning visitor, phone or desktop:** after a deploy a browser checks `/sw.js` and `/sw-prefetch.js` on the next visit instead of serving a four-hour-old copy; hashed assets are fetched once and reused immutable.
- **Any network, slow or offline:** no new request on a first visit; `max-age=0, must-revalidate` with the existing ETag allows a cheap 304; hashed assets stop revalidating; offline shell behavior unchanged.
- **Truth (D-153):** the headers claim only what is true — worker scripts are unversioned so they must revalidate; `/assets/*` filenames are content-hashed so they can be immutable.
- **Empty, error, offline, accessibility:** no UI, copy, layout or landmark change; a failed `/sw.js` refresh still leaves the existing worker registered.
- **Costs, stated:** `/sw.js` and `/sw-prefetch.js` add one conditional request per visit (304 when unchanged); `/assets/*` requests drop after first fetch.

## Acceptance

- Red-first test fails before the change and passes after: `pnpm vitest run scripts/pagesCacheHeaders.test.ts`, then `pnpm check` on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release: `curl -sSI https://skipwait.me/sw.js` and `https://skipwait.me/sw-prefetch.js` answer `cache-control: public, max-age=0, must-revalidate`; a fresh hashed asset from the live HTML answers `cache-control: public, max-age=31536000, immutable`; `/.well-known/security.txt` keeps its existing content type and `max-age=300`; an HTML job page keeps its existing `public, max-age=300`.
- No schema, migration, switch, environment key, dependency, workflow, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live headers 27 Dec 2026 (web `91dc60d58`): `/sw.js`, `/sw-prefetch.js`, `/assets/index-BQY039o_.js`; `client/public/_headers`; `vite.config.ts:243,246`; `.github/workflows/deploy-pages.yml:264,348`; `client/index.html:63`; `docs/DESIGN-BENCHMARK-AUDIT.md:146`.
- Issue #5774; D-1085, D-1119, D-1117, D-153, D-437, D-434, D-200, D-085.

## Status

- DEPLOY-web-cache-headers: todo — registered by CEO review (decision file `D-1310`, 27 Dec 2026) — DeepSeek V4.1 Flash 1214 · 7269 — no implementation yet.
- DEPLOY-web-cache-headers: todo — re-sync (D-202): read every decision newer than the D-1307 stamp — D-1310 (this row's own registration, matches the packet), D-1311 (`REFER-conversation-touch-targets`), D-1312 (`DEPLOY-web-own-target`; the same issue #5774's web-target policy, explicitly does not reopen this row's static `_headers` scope), D-1313 (`ADMIN-baseline-no-transition-scope`), D-1314 (`MONEY-check-remaining-page-scans`), D-1315 (`ADMIN-baseline-paid-subscribers`), D-1316 (`REFER-password-reset-return`), D-1317 (`START-workday-catalog-preview`), D-1318 (`NO-SHOW-call-ui`, `AGENT-ACT-referral-calls`), D-1319 (`QA-device-accept-stability-ios`), D-1320 (`GROWTH-perf-budget`, `PERF-phone-budget-2500-next`), D-1321 (`AGENT-ACT-resume-remove`) — none changes this packet's scope, owns, branch or acceptance; `syncedTo` set to `D-1321` in `docs/plans/assignments.json` and `docs/plans/tasks/1487-DEPLOY-web-cache-headers.json` — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 1511 — 27 Dec 2026 — docs only, no code or behaviour change.
- DEPLOY-web-cache-headers: in progress — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27 — branch agent/queue/deploy-web-cache-headers
- DEPLOY-web-cache-headers: done — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27 — branch agent/queue/deploy-web-cache-headers
- Evidence — DEPLOY-web-cache-headers — new-provider-11/deepseek/deepseek-v4.1-flash-1214-fre · c281 — 2026-12-27
  Branch agent/queue/deploy-web-cache-headers @ 2519772f6, merged with origin/main c7fba6315
  Red first: 2 failing before the fix in scripts/pagesCacheHeaders.test.ts
  Gate: check 0 · token audit OK · migration lint OK · deploy triggers OK · focused vitest 4 passed / 4 / 0 skipped / 0 failed · build 0; full suite 33,597 passed / 70 skipped / 8 failed (4 env+base: branchHygiene, syncClone, syncTidy, decisionIdAssign; 4 load flakes, 69/69 pass alone)
  Live: pending deployment
  Left out / follow-ups: none

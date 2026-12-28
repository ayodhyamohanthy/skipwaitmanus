# CIRCLE-coverage-signed-out: every signed-out company page makes a 401 /api/circles request (D-019, D-153, BUGFREE_GATE 6.3)

| Field | Value |
|---|---|
| Task / tier | `CIRCLE-coverage-signed-out` / Tier 2 |
| Lane / branch | `circle-coverage-signed-out` / `agent/queue/circle-coverage-signed-out` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `eee280ce3` (live web `235d56ee9`, 2026-12-19), D-735 |

## Why

The signed-out crawl audit and BUGFREE_GATE 6.3 require zero signed-out console/page/network errors on
public pages (D-019 basics, D-153). Every signed-out company page currently makes one authenticated
request that answers 401, so the browser logs a failed network request on every company page view:

Live evidence, 19 Dec 2026 (web `235d56ee9`), fresh signed-out browser context at 1280:

| Read | Answer |
|---|---|
| `GET https://skipwait.me/explore/openai` | one failed response: `401 /api/circles` |
| `GET https://skipwait.me/explore/stripe` | one failed response: `401 /api/circles` |
| `GET https://skipwait.me/api/circles` signed out | `401 {"error":"Sign in to use circles.","code":"sign_in_required"}` |
| `GET https://skipwait.me/ask` signed out | no `/api/circles` request (the composer drawer is closed) |

Code facts on `eee280ce3`:

- `client/src/components/warm-first/CircleCoverage.tsx:31-37` enables the query on
  `REFERRAL_CIRCLES_ENABLED && online` only; it never checks whether the visitor is signed in.
  `fetchCircles` (`:19-27`) treats a 401 as `[]` (no UI error), but the request is still sent and the
  browser logs the 401.
- `WarmFirstSection` mounts `CircleCoverage` on the company page (`client/src/pages/explore/CompanyJobs.tsx:159`)
  and in the ask drawer (`client/src/pages/explore/AskDrawer.tsx:243`), so every signed-out company page
  and every signed-out drawer open makes the request.
- `client/src/components/warm-first/warmFirst.test.tsx` mounts `WarmFirstSection` without an auth mock
  and has no signed-out case; the circles tests (`:109-140`) assume the request is made.
- No open row or pull request covers this.

What a visitor hits: a signed-out visitor opening any company page triggers a failed authenticated
request in the browser console; the page itself renders fine, but the signed-out crawl audit and
BUGFREE_GATE 6.3 see a network error on every company page.

## What to build (`owns`)

- **`client/src/components/warm-first/CircleCoverage.tsx`**: read the existing auth state (`useAuth` from
  `@/_core/auth`: `isLoaded`, `isSignedIn`) and enable the circles query only when the visitor is signed
  in (`enabled: enabled && online && isLoaded && isSignedIn`). A signed-out visitor makes no `/api/circles`
  request and the component renders nothing (it already returns null when coverage is empty). Keep the
  signed-in behaviour, the 401/404 `[]` handling, the quiet retry on a real error and the aggregate-only
  output unchanged.
- **`client/src/components/warm-first/warmFirst.test.tsx`**: mock `@/_core/auth` with a controllable
  `isSignedIn`/`isLoaded` state; add a red-first test that a signed-out mount makes no `/api/circles`
  request and renders no circle coverage, and keep the signed-in circles tests (coverage, no member name,
  quiet retry) passing with `isSignedIn: true`.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, route, API, switch, environment key, dependency,
price, money, login, identity, privacy or legal-text change. The circles API, its k=3 floor, the
warm-first section and the company page stay unchanged for signed-in visitors.

## 10/10 precheck (D-437)

- **Any visitor:** a signed-out visitor on `/explore/<company>` sees the same page with no failed network
  request; a signed-in visitor still sees their circle aggregate coverage and the editable message draft.
- **Truth:** no circle data is invented or shown to a signed-out visitor; the signed-in output is
  unchanged and aggregate only.
- **Failure stays honest:** a signed-in circles read that fails still shows the quiet retry; a signed-out
  visitor simply makes no read.
- **Privacy:** no new read, no new data; the signed-out state sends no request at all.

## Acceptance

- Red-first `client/src/components/warm-first/warmFirst.test.tsx` fails before the auth gate (signed-out
  mount calls `/api/circles`) and passes after; the warm-first, company-page and ask-drawer suites stay
  green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, a fresh signed-out browser on
  `https://skipwait.me/explore/openai` and `/explore/stripe` records zero failed responses (no
  `401 /api/circles`), and a signed-in visitor still sees circle coverage.
- No schema, migration, route, API, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (web `235d56ee9`): signed-out Playwright on `/explore/openai` and `/explore/stripe`
  (one `401 /api/circles` each), `GET https://skipwait.me/api/circles` (401 `sign_in_required`), `/ask`
  signed out (no request).
- `client/src/components/warm-first/CircleCoverage.tsx:19-37`;
  `client/src/components/warm-first/WarmFirstSection.tsx`;
  `client/src/pages/explore/CompanyJobs.tsx:159`; `client/src/pages/explore/AskDrawer.tsx:243`;
  `client/src/components/warm-first/warmFirst.test.tsx:109-140`.
- D-019, D-153, D-476, D-553, D-434, D-085; BUGFREE_GATE 6.3.

## Status

- CIRCLE-coverage-signed-out: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 43f2 — 2026-12-19 — branch agent/queue/circle-coverage-signed-out
- CIRCLE-coverage-signed-out: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/circle-coverage-signed-out. Fix commit `849c3d317` gates the warm-first circles query on the existing auth state (`useAuth`: `isLoaded && isSignedIn`), so a signed-out visitor (or one whose auth is still loading) makes no `/api/circles` request and the component renders nothing; signed-in coverage, the 401/404 `[]` handling and the quiet retry are unchanged. Red-first `warmFirst.test.tsx` cases cover signed-out and auth-loading mounts; focused warm-first, company-page and ask-drawer suites pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass on the branch merged with current `main`; required CI and the post-deploy signed-out readback on `/explore/openai` and `/explore/stripe` follow.

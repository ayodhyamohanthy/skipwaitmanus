# JOBS-phone-job-title: on a phone a job page's tab title is replaced with `Roles · skipwait.me` after hydration

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1394.md) · `agent/queue/jobs-phone-job-title` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone taps a role from search and lands on `/jobs/691337-staff-software-engineer-network-primitives`. The tab, the back/forward history, the share sheet and the screen-reader announcement say `Roles · skipwait.me` instead of `Staff Software Engineer, Network Primitives at Stripe — skipwait.me` — the title the server sent and the desktop page keeps.

## Why

Phone `/jobs` renders inside `<GoalAppShell active="find" pageTitle="Roles">` (`client/src/pages/goal/discovery/DiscoveryFrame.tsx:31,43-45`). `GoalShell.tsx:256-260` captures the title-write version at render and calls `applyShellTitle(pageTitle, versionAtRender.current)`, which writes `"Roles · skipwait.me"` and `og:title` when the commit wrote no title (`client/src/lib/pageTitle.ts:43-52,64-72`).

`JobsResultsPage.tsx:200-208` deliberately skips `applySeo` on a `/jobs/<id>-<slug>` path so the worker's role title, canonical and `JobPosting` markup are left alone — and nothing marks a title written in that commit, so the shell fallback overwrites the role's head after hydration.

## Evidence (28 Dec 2026; live skipwait.me; main `468aa6e09`)

- SSR: `curl -s https://skipwait.me/jobs/691337-staff-software-engineer-network-primitives` gives `<title>Staff Software Engineer, Network Primitives at Stripe — skipwait.me</title>` and the same `og:title`.
- Phone (Playwright fresh signed-out context, 390x844): on commit `document.title` / `og:title` = the role title; settled (after 4 s) = `Roles · skipwait.me` / `Roles · skipwait.me`, URL unchanged; same on a second job link and with a query string.
- Desktop (1280x800): title and `og:title` stay the role title.
- Phone `/jobs` (list): settled title `Browse roles worth a referral · skipwait.me` (its effect calls `applySeo`, which bumps the title-write version, so the fallback is skipped).
- Not covered: board rows, decisions, open pull requests and GitHub issues checked on main `468aa6e09` (28 Dec 2026) name no row, packet, decision or PR for this title fallback; `QUALITY-referrer-routes-identity` (row 1437) and `AUDIT-page-identity` cover other routes, and `SHELL-public-header-signin-return` covers header sign-in links.

## What to build (`owns`)

- **`client/src/pages/jobs/JobsResultsPage.tsx`** — on the job path (`onJobPath`, `:204`), mark the title written (`markTitleWritten()` from `@/lib/pageTitle`, or the equivalent exported helper) before `GoalShell`'s effect runs, while keeping the existing `applySeo` call for `/jobs` unchanged. Do not overwrite the server's title, canonical or JSON-LD on the job path.
- **`client/src/pages/jobs/JobsResultsLayout.test.tsx`** (red first) — a `/jobs/<id>-<slug>` job path rendered inside the phone `GoalAppShell` keeps the role title and `og:title` instead of `Roles · skipwait.me`; the `/jobs` list and desktop assertions stay unchanged.
- **`docs/plans/JOBS-phone-job-title.md`** and its row file **`docs/plans/rows/1646-JOBS-phone-job-title.json`** — row state only.

Not in scope: the `/jobs` list title, the desktop layout, the worker's prerender/head output, `DiscoveryFrame`'s nav, `GoalShell`'s fallback contract for pages that set no title, any API, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order rule.

## 10/10 precheck (D-437)

- **Any seeker, any device:** at 390 and 320 the phone job page tab, history and share sheet read `<Role> at <Company> — skipwait.me`; the body, summary, request button and list are unchanged; 1280 and `/jobs` are unchanged.
- **Keyboard and screen reader:** the document title names the role and company for every phone job page; no new control or focus stop.
- **Truth (D-153):** the title is the one the server already sends; nothing new is inferred or claimed.
- **Failures stay honest:** no new state; a job path that resolves to no role keeps the existing redirect/title behaviour.

## Acceptance

- Red-first: the new phone-job-title assertion fails on the pre-change page (`Roles · skipwait.me`) and passes after; `pnpm vitest run client/src/pages/jobs/JobsResultsLayout.test.tsx`, `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass on the branch merged with latest main; required CI green on the exact head (D-082).
- Live readback after release at 390 and 1280: `/jobs/691337-staff-software-engineer-network-primitives` settles at `Staff Software Engineer, Network Primitives at Stripe — skipwait.me` for `document.title` and `og:title`; `/jobs` and desktop are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `client/src/pages/goal/discovery/DiscoveryFrame.tsx:31,43-45`; `client/src/components/goal/GoalShell.tsx:9,256-260`; `client/src/lib/pageTitle.ts:43-52,64-72`; `client/src/pages/jobs/JobsResultsPage.tsx:26,200-208`.
- Live skipwait.me reads 28 Dec 2026 (main `468aa6e09`): SSR `<title>`/`og:title`; Playwright signed-out contexts at 390x844 and 1280x800 on `/jobs/691337-staff-software-engineer-network-primitives` and `/jobs`.
- D-545 (SEARCH-job-pages-pages), D-153, D-437, D-434, D-200, D-085, D-515.

## Status

- JOBS-phone-job-title: todo — registered by CEO review (decision file `D-1394`, 28 Dec 2026) — DeepSeek V4.1 Flash 1214 · e12f — no implementation yet.
- JOBS-phone-job-title: in progress — DeepSeek V4.1 Flash · 9c95 — 2026-12-28 — branch agent/queue/jobs-phone-job-title
- JOBS-phone-job-title: verification re-sync — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 7225 — 2026-12-28 — merged PR #6234 (57fb0d381) carries the fix (JobsResultsPage.tsx:27,212-216 `useLayoutEffect` → `markTitleWritten()` on the job path; red-first test in JobsResultsLayout.test.tsx); focused `vitest run client/src/pages/jobs/JobsResultsLayout.test.tsx` 14/14 on the claim branch. Live readback 28 Dec 2026 (skipwait.me, fresh signed-out Playwright): 390x844 `/jobs/691337-staff-software-engineer-network-primitives` still settles at `Roles · skipwait.me` for `document.title` and `og:title` (same with `?utm=1`); 1280x800 keeps `Staff Software Engineer, Network Primitives at Stripe — skipwait.me`; `/jobs` settles `Browse roles worth a referral · skipwait.me` at both widths. Cause: the live web runs the pre-fix bundle (`/assets/JobsResultsPage-808wX2u0.js`, no title layout effect); the last successful Deploy Web (run 52198359941, 00:54Z) deployed target `ec9e0978`, the live API commit (`/api/health` commitSha `ec9e09781acb4f5981090faf7d53c9fff3fce324`), which predates 57fb0d381 (23:50Z), and every Deploy API run since (52195235325 … 52201578478) failed at resolve-target. Row stays `todo`; remaining leg: live web must deploy a commit containing 57fb0d381 (waits on Deploy API moving production past ec9e0978 / the Deploy Web target chase) and then the 390/1280 readback must pass; branch moved to `agent/queue/jobs-phone-job-title-20261228`.
- JOBS-phone-job-title: done — 57fb0d381 — verified 2026-12-28 (verification re-sync, D-986) by DeepSeek · 6d84 — merged PR #6234 (`57fb0d381`) is an ancestor of live main `f1afc4025` (`/api/health` commitSha `f1afc40252144f80d122fe5ce30f8bc263c98d3b`, web and API SHAs equal on the status board). Live readback 28 Dec 2026 (skipwait.me, fresh signed-out Playwright contexts): 390x844 `/jobs/691337-staff-software-engineer-network-primitives` settles at `Staff Software Engineer, Network Primitives at Stripe — skipwait.me` for `document.title` and `og:title`; 1280x800 the same; `/jobs` settles `Browse roles worth a referral · skipwait.me` at both widths. Every acceptance leg passed; no remaining leg.

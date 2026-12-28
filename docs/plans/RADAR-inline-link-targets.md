# RADAR-inline-link-targets: the /radar inline links are 16–28 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-6400.md) · `agent/queue/radar-inline-link-targets` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone opens `/radar`, their signed-in home listing the companies they chose, what is new there and how to reach them. Every way forward — the company-name heading link, each new role's posting, **Open &lt;company&gt;**, **Request a referral**, and **See who you already know at companies on SkipWait** — is an inline text line 16–28 px tall, under the owner's 44x44 phone target rule, while the page's navigation and next-step button already meet it.

## Evidence (28 Dec 2026, origin/main `22e3c08b7`; local Vite dev server from main, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, including chips and anything inside a list row, checked by measuring each target's box on the route and reporting the count.
- **The page and its links.** `client/src/App.tsx:307` routes `/radar` to `GoalRadar` inside `AppShell`. `client/src/pages/goal/radar/GoalRadar.tsx:68-114` `TargetCard` renders the company-name heading link (`:72`, `className="inline-flex min-h-6 items-center underline-offset-[3px] hover:underline"`), each new-role link (`:101`, `<a href={role.applyUrl} … className="underline underline-offset-[3px]">`), the action row's "Open {target.name}" (`:109`, `className="text-g-meta font-medium text-g-ink underline underline-offset-2"`) and "Request a referral" (`:110`, `className="text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink"`). Below the list, with `WARM_PATH_FINDER_ENABLED` (`shared/clientRouteFlags.ts:5`) on, `:216` renders `<Link href="/warm-paths" className="underline underline-offset-[3px] hover:text-g-ink">See who you already know at companies on SkipWait</Link>`. None carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing; computed `::after` content is `none`.
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `/api/trpc/auth.me` → signed-in seeker `{ id: 41, name: "Synthetic Seeker", email: "seeker@example.com", role: "user" }`; `/api/dev-auth/session` → signed-in; `/api/seeker/radar` → `generatedAt`, `since` 7 days back, two targets — Wipro (`insiderCoverage: "present"`, `requestState: "pending"`, new roles "Product Designer" and "Data Engineer") and Infosys (`insiderCoverage: "none"`, `circleCoverage: null`, new role "Frontend Engineer"); `/radar`, waited for "Companies on your radar"):
  - 390x844: **10 interactive targets under 44x44** — "Wipro" **57.6x28**, "Product Designer" **118.4x18**, "Data Engineer" **95.6x18**, "Open Wipro" **74.5x20**, "Request a referral" **107x20**, "Infosys" **64.6x28**, "Frontend Engineer" **126x18**, "Open Infosys" **79.1x20**, the second "Request a referral" **107x20**, "See who you already know at companies on SkipWait" **318.8x16**. The scan covered `a[href],button,input,select,textarea,[role='button'],[tabindex]` (visible, `::after` expansion counted); every other target on the page — the skip link, every shell navigation link and the next-step "Search jobs" button — measures at least 44 px tall;
  - 1280x900: the same ten links measure the same boxes (57.6x28, 118.4x18, 74.5x20, 107x20, 318.8x16, …); the desktop boxes must stay unchanged by `max-gdesk:` classes or `g-hit`.
- **Why it matters.** `/radar` is the signed-in seeker's home (RADAR-seeker-home, D-552, row 1024 done); the ten links are every next step on it: open the company, open an employer's posting, open the referral request form, open Warm Path Finder. On a phone they are the smallest targets on a page whose shell already meets the 44x44 rule.
- **Not covered** (28 Dec 2026, origin/main `22e3c08b7`; `docs/plans/rows/`, `docs/decisions/` and the files of the open pull requests checked): rows naming `/radar` are `RADAR-seeker-home` (D-552, done), `A11Y-appshell-one-main` (D-1273, done), `SHELL-signin-cta-return` (D-1349, done), `QUALITY-signed-in-routes-identity` (done), `ENTRY-circles`, `SHELL-public-header-signin-return`, `WALL-header-account`, `REFER-page-header-return` and `REFER-surface-signin-intent` (all done) — none covers these links' phone targets; `EXPLORE-company-touch-targets` (D-1475), `EXPLORE-results-touch-targets` (D-1368), `SEEKER-touch-targets` (D-1193), `SEEKER-request-inline-touch-targets` (D-1422), `PROFILE-inline-controls-target` (D-4800) and `EXPLORE-role-filter-targets` (D-2600) are other surfaces; no open pull request touches `GoalRadar.tsx` or names `/radar`'s links.

## What to build (`owns`)

`client/src/pages/goal/radar/GoalRadar.tsx`, `client/src/pages/goal/radar/radar.test.tsx`, this packet and its row file.

- Give the company-name heading link (`GoalRadar.tsx:72`) `max-gdesk:min-h-11 max-gdesk:min-w-11` (it already has `inline-flex items-center`), keeping its text and `href`; give each new-role link (`:101`), "Open <company>" (`:109`), "Request a referral" (`:110`) and the Warm Path Finder link (`:216`) a 44 px phone hit area (`max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` or `g-hit`), keeping labels, hrefs, the heading and action-row layout and every desktop box unchanged.
- Red-first tests in `client/src/pages/goal/radar/radar.test.tsx`: the heading link, a role link, the "Open <company>" and "Request a referral" links and the warm-paths link carry the phone hit-area class (fail before); the existing radar cases (signed-out CTA, `since` send and store, coverage/sources/roles/request state, error) stay green.
- **Not in scope:** no change to `/radar` copy, data, request flow, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links simply gain the phone hit area the rest of the page already meets.
- **Any entry path and account:** `/radar` at 390x844 and 1280x900, signed in with one or many targets, with roles and with none; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** every interactive target on `/radar` measures at least 44x44 on a phone after the change, with the same labels, roles and hrefs.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/goal/radar/radar.test.tsx` fail before (the links carry no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows the `Filter roles`-style scan on `/radar` at 0 interactive targets under 44x44 (was 10); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `22e3c08b7` (mocked API): `/radar` with two targets and three new roles.
- Code on main `22e3c08b7`: `client/src/pages/goal/radar/GoalRadar.tsx:68-114,216`; `client/src/pages/goal/radar/radar.test.tsx:42-90`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-552, D-1475, D-1368, D-1193, D-1422, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- RADAR-inline-link-targets: done — 012935a1b — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 39ef — 2026-12-28 — branch agent/queue/radar-inline-link-targets — `GoalRadar.tsx`: the company-name heading link gains `max-gdesk:min-h-11 max-gdesk:min-w-11`; each new-role link, `Open <company>`, `Request a referral` and the Warm Path Finder link gain `g-hit` (44px phone hit area via `::after`, desktop boxes unchanged); red-first pin in `radar.test.tsx` failed before (`expected … to contain 'max-gdesk:min-h-11'`) and passes after (5/5); `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build` pass; local 390x844/1280x900 fixture probe and live readback pending deploy (unverified).

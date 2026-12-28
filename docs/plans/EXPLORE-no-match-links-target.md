# EXPLORE-no-match-links-target: the /explore no-match line's links are 16-20 px tall on a phone

**Registration only · 28 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-2202.md) · `agent/queue/explore-no-match-links-target` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker on a phone searches `/explore` for a company or role that is not found. The no-match line tells them what to do next — **Paste a job link to request a referral** (or **Request a referral with this job link**) and **Request a company** — but both are 16-20 px tall inline text links, under the owner's 44x44 phone target rule, while the sibling `/explore` links already carry `g-hit`.

## Evidence (28 Dec 2026, origin/main `f14fc7825`; local Vite dev server from main with `VITE_COMPANY_TYPEAHEAD=true`, mocked API, 390x844 and 1280x900; code read)

- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): every interactive target at least 44x44 CSS px, checked by measuring each target's box on the route.
- **The no-match line.** `client/src/pages/Explore.tsx:812-817` renders `data-testid="company-search-no-match"` when the search answered with no company, no job and no resolved link. Its primary link at `:814` is `<Link href={noMatchLine.href} onClick={…} className="text-g-label text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">{noMatchLine.label}</Link>` and its "Request a company" link at `:815` is `<Link href="/invite" className="underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Request a company</Link>` — neither carries `g-hit`, `min-h-11` or any `max-gdesk:` sizing.
- **The directory empty state.** `Explore.tsx:443` renders the same "Request a company" link with the same class when the directory filter yields no company and the search did not answer no-match (for example a function chip that hides every company).
- **Measured on the probe** (local Vite dev server from main, mocked `/api`: `/api/search` → `{ kind: "job-title", companies: [], discovered: [], discoveryState: "ok", jobLink: null, jobs: [], catalogState: "ok" }` for `/explore?q=zzzznomatch`; `/api/companies` with one Engineering-only company and the "Design" chip clicked for the empty state):
  - 390x844, `/explore?q=zzzznomatch`: the primary link measures **324x20** and "Request a company" **119.3x16**;
  - 390x844, empty directory after the "Design" chip: "Request a company" measures **119.3x16**;
  - 1280x900: the same boxes (324x20, 119.3x16), so the desktop presentation must stay unchanged (`g-hit` or `max-gdesk:` classes).
- **Not covered** (28 Dec 2026, origin/main `f14fc7825`; `docs/plans/rows/` and the files of the open pull requests checked): no row, packet, decision or open pull request names these three links for target sizes; `EXPLORE-results-touch-targets` (D-1368, done) covered the "See all N jobs for …" link and the request drawer's "How charging works" link only; `SEEKER-touch-targets` (D-1193) covered the `/explore` demand links, `/jobs` Roles, the cookie Privacy link, `/pricing` and `/sign-in`; `EXPLORE-company-touch-targets` is the company page; open PRs touching `Explore.tsx` (#5196 consent shape, #4852 cookie buttons) are other surfaces.

## What to build (`owns`)

`client/src/pages/Explore.tsx`, `client/src/pages/explore.test.tsx`, this packet and its row file.

- Give the three inline anchors in `Explore.tsx` (`:814` the no-match primary link, `:815` the no-match "Request a company" link, `:443` the directory empty-state "Request a company" link) a 44 px phone hit area (`g-hit`, the same mechanism D-1368 used on the sibling `/explore` links, or `max-gdesk:inline-flex max-gdesk:min-h-11 max-gdesk:items-center` where an inline-flex box fits), keeping labels, hrefs, the `onClick` prefill save and the desktop boxes unchanged.
- Red-first tests in `client/src/pages/explore.test.tsx` (the harness that already renders the no-match line and the empty state): the no-match line's primary link and "Request a company" link carry the phone hit-area class (fails before); the directory-empty-state "Request a company" link carries it too; keep the existing no-match, prefill and search cases green. (Correction at build: the registration named `universalSearch.test.tsx`, but that file tests `UniversalSearchResults`; the no-match line and empty state are rendered by `Explore.tsx` and tested in `explore.test.tsx`.)
- **Not in scope:** no change to `universalSearch.ts`, copy, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order; no desktop layout change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the links simply gain the phone hit expansion the sibling `/explore` links already have.
- **Any entry path and account:** the `/explore?q=…` no-match line and the empty-directory state on 390, 320 and 1280; the desktop boxes stay unchanged.
- **Accessibility and phone rules:** each of the three links measures at least 44 px tall on a phone after the change, with the same label, role and href.
- **Privacy:** no new link, parameter or read.

## Acceptance

- Red-first tests in `client/src/pages/explore.test.tsx` fail before (the links have no phone hit-area class) and pass after; the suite stays green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, focused vitest on the file, `pnpm build` and required CI on the exact head pass (D-082).
- Local fixture probe at 390x844 shows each named link at least 44 px tall (box or `g-hit`); a 1280x900 capture shows the desktop layout unchanged (D-547).
- No server, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## Sources

- Local Vite dev server probe 28 Dec 2026 at 390x844 and 1280x900 on origin/main `f14fc7825` (mocked API, `VITE_COMPANY_TYPEAHEAD=true`): `/explore?q=zzzznomatch` and the empty-directory state after the "Design" chip.
- Code on main `f14fc7825`: `client/src/pages/Explore.tsx:443,812-817`; `client/src/pages/explore/universalSearch.ts:67-75`; `client/src/pages/explore.test.tsx:310-320,1081-1090,1283-1296`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2.
- D-1368, D-1193, D-1422, D-1350, D-437, D-153, D-434, D-200, D-085, D-515.

## Status

- EXPLORE-no-match-links-target: in progress — DeepSeek V4.1 Flash 1214 · aebe — 2026-12-28 — branch agent/queue/explore-no-match-links-target
- EXPLORE-no-match-links-target: done — 80c774971 — DeepSeek V4.1 Flash 1214 · aebe — 2026-12-28 — branch agent/queue/explore-no-match-links-target; `Explore.tsx:443,814,815` three inline anchors gain `g-hit` (44px ::after hit expansion, desktop visual boxes unchanged); red-first `explore.test.tsx` 4 failed / 85 passed before and 89/89 after; `pnpm check`, design-token-audit, lint-deploy-migrations, check-deploy-triggers and `pnpm build` pass; local Vite dev server probe (VITE_COMPANY_TYPEAHEAD=true, mocked API) at 390x844 and 1280x900 shows the three links carrying `g-hit` with effective 44px hit area and the desktop boxes unchanged (324x20, 119.3x16); live readback after deploy unverified.

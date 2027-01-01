# A11Y-status-contrast: the public /status page's muted text is below the 4.5:1 contrast bar

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-100000.md) · `agent/queue/a11y-status-contrast` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker or referrer checking whether the site is up reads `/status`, a plain-HTML page that loads none of the app's CSS. Its small "skipwait.me" eyebrow and the three table column headings are set in `#7a7a7a` on white (4.29:1), under the 4.5:1 WCAG 2.2 AA minimum for normal-size text, so low-vision readers get the page label and the column headers weakly. Setting the page's muted ink to at least 4.5:1 makes them readable without changing what the status page shows.

## Evidence (30 Dec 2026, origin/main `6a18af4ef9`; live https://skipwait.me/status, axe-core 4.14.1)

- The rule: `docs/DESIGN-BENCHMARKS.md:46` — "Text contrast | **4.5:1** for normal text, **3:1** for large text | W3C Understanding SC 1.4.3 | contrast measurement on the rendered colours, not the token values". `docs/DESIGN-BENCHMARK-AUDIT.md:106` records text contrast passing on the five surfaces it measured (`/`, `/explore`, `/plans`, `/ask`, the job page); `/status` was not measured.
- Live measurement: axe-core 4.14.1 (`@axe-core/playwright`) on `https://skipwait.me/status` (web `508e36cb775b568aa1f4b8fca5e9971ddfae661c`), Chromium 390x844, signed out: `color-contrast`, impact serious, 4 nodes, each "insufficient color contrast of 4.29 (foreground color: #7a7a7a, background color: #ffffff), expected contrast ratio of 4.5:1":
  - `p.eyebrow` "skipwait.me" — `#7a7a7a` on `#ffffff`, 11 px (8.3 pt), normal weight — 4.29:1.
  - `th[scope="col"]` "Service", "State", "Last checked" — `#7a7a7a` on `#ffffff`, 12 px (9.0 pt), weight 600 — 4.29:1.
- Computed from the tokens: `#7a7a7a` on `#ffffff` = 4.29:1 and on `--surface:#fafafa` = 4.11:1. The product's own muted token `--g-ink-3: #6b6b73` (`client/src/index.css:430`) = 5.28:1 on white, 5.06:1 on `#fafafa`.
- Source: `functions/status.ts:92` (`:root{…--ink-3:#7a7a7a;…}`), `:109` (`.eyebrow{…color:var(--ink-3);…}`), `:115` (`thead th{…color:var(--ink-3);font-weight:600}`), `:153` (markup `<p class="eyebrow">skipwait.me</p>` and the three `<th scope="col">`).
- Tests today: `scripts/statusPage.test.ts:34` pins the probes and `:72` the 44px phone targets for the brand, nav, breadcrumb and footer links; no test reads the page's colours or checks contrast.
- Not covered (30 Dec 2026, origin/main `6a18af4ef9`; rows, decisions and every open pull request's files searched for `status` with `contrast`, `ink-3` and `7a7a7a`): `AUDIT-status-page` (row 113, done), `OPS-status-probes` (row 1136, done) and `PUBLIC-reading-targets` (D-9996, done: 44px hit areas on `/status` and other public reading pages) touched the page, not its text contrast.

## What to build (`owns`)

`functions/status.ts`, `scripts/statusPage.test.ts`, this packet and its row file.

- In `STATUS_CSS` (`functions/status.ts:92`), change `--ink-3:#7a7a7a` to `#6b6b73` (the product's own `--g-ink-3`) so `.eyebrow` and `thead th` read at 5.28:1 on `#ffffff` (5.06:1 on the page's `--surface:#fafafa`). Keep the two selectors and every other colour, size, layout, markup and copy byte unchanged.
- Red-first test in `scripts/statusPage.test.ts`: render `renderStatusHtml({ checkedAt, services: [], incidents: [] }, …)`, read `--ink-3` from the rendered CSS, assert its contrast ratio against `#ffffff` and `#fafafa` is at least 4.5:1, and assert `.eyebrow` and `thead th` use `var(--ink-3)`. It fails on `#7a7a7a` (4.29:1) and passes on `#6b6b73`.
- No route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking change.

## Not in scope

No change to the probes, the status words or states, the incident list, the page's 44px hit areas, `/status` meta/JSON-LD, sitemap or any other page's colours.

## Acceptance

- Red-first test fails before and passes after; `scripts/statusPage.test.ts` and `pnpm check` pass; required CI green on the exact head.
- Live readback after deploy: axe-core on `https://skipwait.me/status` at 390x844 reports 0 `color-contrast` violations and the rendered `--ink-3` measures at least 4.5:1 against `#ffffff`.

## Sources

- Code on origin/main `6a18af4ef9`: `functions/status.ts:91-92,109,115,153`; `client/src/index.css:430`; `scripts/statusPage.test.ts:34,72`.
- Live reads 30 Dec 2026: `GET https://skipwait.me/status` (200; `meta[name="git-commit"]` `508e36cb775b568aa1f4b8fca5e9971ddfae661c`), axe-core 4.14.1 (`@axe-core/playwright`) Chromium 390x844 signed out; contrast computed from the sRGB values.
- Decisions: D-437, D-153, D-434, D-200, D-085, D-515, D-9996.

## Status

- A11Y-status-contrast: done — 1b8590547b — GPT-6 Astra · 5399 — 2026-12-30 — branch agent/queue/a11y-status-contrast — --ink-3 moved from #7a7a7a (4.29:1 on white) to #6b6b73 (5.28:1 on white, 5.06:1 on #fafafa); red-first statusPage.test.ts 3/3 pass; pnpm check, design-token audit, migration lint and deploy triggers pass; exact-head CI and the live /status axe readback remain.

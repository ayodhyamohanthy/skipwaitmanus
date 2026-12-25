# A11Y-job-page-name-mismatch: the job page is the only surface with a failing accessibility audit

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P1.** [D-1236](../decisions/D-1236.md) · `agent/queue/a11y-job-page-name-mismatch` · no dependencies. Implementation needs a separate assignment.

**Human:** A screen-reader user on the job page hears a control whose accessible name does not contain its visible text (WCAG 2.5.3); it is the only failing accessibility audit on the site and the quality bar is zero failing audits.

## Evidence (23-24 Dec 2026)

Issue [#5055](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5055): measured on production sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`, mobile Lighthouse 12.8.2, 390 px, three runs:

- `label-content-name-mismatch` on the job page fails in all three mobile runs and not at desktop.
- It is non-critical and does not move the accessibility score, which is 100.
- Every other surface (landing, /jobs, sign-in, ask, plans, billing) scores 100 at 390 and desktop with zero failing audits.

Code read main `d1a2bdb0f`: the job page renders in `client/src/pages/jobs/JobsResultsDetail.tsx` and `JobsResultsPage.tsx`; the audit names the job page only, not desktop.

No row or open PR covers it (board and open PRs checked 24 Dec 2026).

## What to build (`owns`)

- Find the control the audit names on the job page at 390 and make its visible text and accessible name agree without changing what it does (WCAG 2.5.3).
- Red-first test pinning the accessible name; re-run Lighthouse accessibility at 390 and desktop and record zero failing audits.

Not in scope: every other accessibility audit (all pass), the job page's performance (#5049), any copy, design, price, money, login, identity, privacy, legal or ranking-order change.

## 10/10 precheck (D-437)

- **Any seeker, screen reader and keyboard:** the control's accessible name contains its visible text; its action is unchanged.
- **Truth (D-153):** the visible label stays the same; only the accessible name is aligned.

## Acceptance

- Red-first test fails before the change and passes after; affected job-page suites pass.
- Lighthouse accessibility at 390 and desktop: zero failing audits, score 100.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change.

## Sources

- Issue [#5055](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5055) (measured 23 Dec 2026, sha `21e3717c39597fc2f2ab44c95c7e9f1b271e3372`).
- `docs/DESIGN-BENCHMARK-AUDIT.md` §5; `docs/DESIGN-BENCHMARKS.md`.
- D-1236, D-437, D-153, D-434, D-200, D-085.

## Status

- A11Y-job-page-name-mismatch: in progress — DeepSeek V4.1 Flash 1214 · 7612 — 2026-12-25 — branch agent/queue/a11y-job-page-name-mismatch
- Evidence — the failing control is the phone detail sheet's back button (`client/src/pages/jobs/JobsResultsDetail.tsx:82`), rendered only in the `!desktop` Dialog: visible text "Back to results", `aria-label="Back to job results"`, so the accessible name did not contain the visible label (WCAG 2.5.3). Production Lighthouse 12.8.2 mobile 390 before the fix named that element in `label-content-name-mismatch` (nodeLabel "Back to results", `aria-label="Back to job results"`), 1 failing item, accessibility score 100. Fix: `aria-label="Back to results"` — visible text and action unchanged. Red-first test in `JobsResultsPage.test.tsx` ("names the phone detail back control with its visible label") failed before for the audit reason and passes after; `JobsResultsReach.test.tsx:184` query follows the renamed accessible name. Focused job-page suites pass; `pnpm check`, `design-token-audit`, `lint-deploy-migrations`, `check-deploy-triggers` and `pnpm build` pass on the branch merged with main. Lighthouse accessibility after release at 390 and desktop: pending deploy. No schema, migration, switch, env key, dependency, price, money, login, identity, privacy, legal or ranking-order change.
- A11Y-job-page-name-mismatch: done — 212e2ea17 — verified 2026-12-25 (verification re-sync, D-942) by new-provider-18/deepseekv4.1-flash-1214 · f2a1 — [PR #5589](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5589) (head `af921fee3`, merged 2026-12-25T10:45:33Z) merged as `212e2ea17`, an ancestor of `origin/main` and of live web `3544ab7dc`; it changed only `client/src/pages/jobs/JobsResultsDetail.tsx`, `client/src/pages/jobs/JobsResultsPage.test.tsx`, `client/src/pages/jobs/JobsResultsReach.test.tsx` and this packet. Live 2026-12-25: `GET https://skipwait.me/jobs/452421-senior-full-stack-engineer` answers 200 (71,518 B, `git-commit` `3544ab7dc`) and the served bundle `assets/JobsResultsPage-D8tv2qAG.js` carries `aria-label":"Back to results"` with visible text "Back to results" (old "Back to job results" gone). Lighthouse 12.8.2 after the fix at 390 (simulated 4G) and 1280: accessibility 100, zero failing audits, `label-content-name-mismatch` score 1 with 0 items. No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal or ranking-order change. Every acceptance leg passed.

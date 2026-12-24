# ADMIN-skippie-goal — /admin/skippie on the goal admin frame (D-528, D-150)

Captured 18 Dec 2026 (UTC) on the built branch app (`VITE_APP_ID=skipwait pnpm build`) against the isolated local e2e database `skipwait_adminqa` with the seeded local administrator (`qa.admin@example.com`), port 3106. No production session, no real data, no mutation sent.

## Captures

- [`admin-skippie-1280.png`](./admin-skippie-1280.png) — 1280×900.
- [`admin-skippie-390.png`](./admin-skippie-390.png) — 390×844.
- Raw facts: [`results.json`](./results.json).

## Facts (both widths)

| Check | 1280 | 390 |
| --- | --- | --- |
| HTTP status | 200 | 200 |
| Browser title | `Admin Skippy · skipwait.me` | `Admin Skippy · skipwait.me` |
| `h1` (one) | `Ask Skippy about the platform.` | `Ask Skippy about the platform.` |
| `data-goal-page` | `admin` | `admin` |
| `data-skipwait-screen` | `admin-skippie` | `admin-skippie` |
| "Your next step" blocks | 1 | 1 |
| Black commits (`[data-g-primary]`) | 1 (`Ask`) | 1 (`Ask`) |
| Focused control on load | `Ask Skippy` input | `Ask Skippy` input |
| Horizontal overflow | 0 px | 0 px |
| Primary accessible-name problems | 0 | 0 |
| Axe WCAG 2.2 AA | 0 violations | 0 violations |
| Page errors / failed API requests | 0 / 0 | 0 / 0 |

The global skip link is present (`#sw-skip-link`); because the page focuses its question input on load (the "Your next step" commit), the first Tab press moves from the input to the next control rather than the skip link. That is the one intentional difference from the other admin routes' first-Tab-stop fact.

## Focused tests

`LANG=en_US.UTF-8 pnpm vitest run client/src/pages/goal/admin-ops client/src/test/goalDesignRatchet.test.ts client/src/pages/goal/pageIdentity.test.tsx --maxWorkers=1` — 13 files, 183 tests passed, including:

- `adminSkippie.goal.test.tsx` (9 tests): goal line, own title, one next step, one black commit, focused question input, no legacy AdminNav chrome, no-self-change wording, noindex robots meta, `/api/admin/skippie/ask` POST, busy state, 404/403/500 error copy, approval-card Approve/Deny decision POSTs and outcome/output.
- `adminOpsSwitch.goal.test.tsx`: `AdminSkippie` renders `GoalAdminSkippie` through the lazy wrapper with no legacy fallback.
- `pageIdentity.test.tsx`: `adminSkippie` title key is declared and used.

## Remaining

Required CI, landing and the live check follow the merge; the production admin Live QA proof remains `QA-admin-demo-access`.

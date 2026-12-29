# JOBS-company-link-target: the job page's company link is 39.4 px wide on a phone for short company names

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-21000.md) · `agent/queue/jobs-company-link-target` · no dependencies. Implementation needs a separate assignment.

**Human:** On a job page the company name under the role title is the way to the company's page. For a short name like Paytm the link is 39.4x44 at 390x844 and 320x568 — under the owner's 44x44 phone target rule — so a thumb can miss the 4.6 px it lacks.

## Evidence (29 Dec 2026; origin/main `43ae172d12`; live https://skipwait.me web `d234c8b52f`, API `6a6eb81ae5`; `git diff d234c8b52f origin/main` empty for `JobsResultsDetail.tsx`; Playwright signed out at 390x844, 320x568 and 1280x900)

- **The link.** `client/src/pages/jobs/JobsResultsDetail.tsx:29` inside the `GoalDetailPane` meta row: `<a href={`/explore/${job.companySlug}`} className="inline-flex min-h-11 items-center text-g-ink underline underline-offset-[3px]">{job.companyName}</a>`. It has a 44 px height and its text width only; no `min-w-11`, no `g-hit` (`getComputedStyle(link, "::after").content` is `none`).
- **The sibling intent.** Line `:30` comment: "Same 44 px centred box as the company link, so the facts line up beside it." The fact spans at `:33` are `inline-flex min-h-11 items-center`.
- **Measured** on `https://skipwait.me/jobs/845864-kam-manager-paytm-ads` (the "KAM -Manager - Paytm Ads" row from `/jobs`): the "Paytm" link to `/explore/paytm` is **39.4x44** at **390x844** (x=16, y=121), **39.4x44** at **320x568** (x=16, y=121) and **39.4x44** at **1280x900** (x=582, y=820); horizontal overflow 0 at all three.
- **The rule.** `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33): "Every interactive target at least 44x44, including chips, icon buttons, the currency toggle and anything inside a list row."
- **Sibling pattern.** `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:47,95` and `client/src/pages/goal/radar/GoalRadar.tsx:72` give short company-name links `max-gdesk:min-h-11 max-gdesk:min-w-11`; `SEEKER-explore-company-controls-targets` (D-9997) added `max-gdesk:min-w-11` to short `GoalButton` labels.
- **Not covered** (29 Dec 2026, origin/main `43ae172d12`; `docs/plans/rows/`, `docs/decisions/` searched for `JobsResultsDetail`, job page, company link, `min-w-11`, Paytm; open pull requests listed): `SEEKER-explore-company-controls-targets` (D-9997, done) is `/explore`'s location Clear, the company page mobile Filters toggle and the Connections.csv consent label; `EMPLOYER-for-companies-form-targets` (D-6200, done) is the three demo-form controls; `PUBLIC-reading-targets` (D-9996, done) is the public reading, support and status pages; `PUBLIC-chrome-touch-targets` (D-1121, done) is the shared public chrome; `REFER-job-page-verify-context` (D-9994, done) is the employee invitation's companyDomain; `JOBS-phone-job-title` (done) is the title fallback; no open pull request touches `JobsResultsDetail.tsx` or names the job company link. D-1121 (2)'s inline-prose exception does not apply: this is a standalone meta link in its own 44 px line box, not an anchor inside a prose sentence.

## What to build (`owns`)

`client/src/pages/jobs/JobsResultsDetail.tsx`, `client/src/pages/jobs/JobsResultsDetail.verifyLink.test.tsx`, this packet and its row file.

- In `JobsResultsDetail.tsx:29`, add `max-gdesk:min-w-11` to the company link's class list. Keep `min-h-11`, the href, the visible text and the desktop layout (the `max-gdesk:` variant changes the phone box only).
- Red-first test in `JobsResultsDetail.verifyLink.test.tsx`: assert the rendered company link carries `max-gdesk:min-w-11` and still points at `/explore/<slug>` (use the existing fixture or a short company name); the case fails before and passes after, and the existing cases stay green.
- **Not in scope:** no change to job detail copy, layout, facts, title link, request flow, route, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Truth (D-153):** no copy changes; the link still reads the company's name and opens `/explore/<slug>`.
- **Any entry path and device:** phone 320/360/390 and desktop 1280; short and long company names; the link's hit box is at least 44x44 on the phone with no horizontal overflow.
- **Accessibility and phone rules:** a real `<a>` with the company name as its accessible name; 44 px phone box via `max-gdesk:min-w-11`; no layout shift on desktop (desktop width unchanged).
- **Empty, error, offline:** the detail pane, the missing-company 404 invitation path and the offline/error states are unchanged; no new state is added.

## Acceptance

- Red-first test in `JobsResultsDetail.verifyLink.test.tsx` fails before and passes after; the file stays green.
- `pnpm check`, focused vitest on `JobsResultsDetail.verifyLink.test.tsx`, `pnpm build` and required CI on the exact head pass (D-082).
- Readback at 390x844, 320x568 and 1280x900 on `https://skipwait.me/jobs/845864-kam-manager-paytm-ads`: the "Paytm" link measures at least 44 wide on the phone and 44 high, desktop unchanged; overflow 0.
- No API, server, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Code on origin/main `43ae172d12`: `client/src/pages/jobs/JobsResultsDetail.tsx:29-33`; `client/src/pages/goal/warm-paths/GoalWarmPaths.tsx:47,95`; `client/src/pages/goal/radar/GoalRadar.tsx:72`; `docs/design/DEVICE_PRINCIPLES.md` §1 rule 2 (lines 31-33).
- Live https://skipwait.me/jobs/845864-kam-manager-paytm-ads (web `d234c8b52f`, API `6a6eb81ae5`) at 390x844, 320x568, 1280x900: the "Paytm" link to `/explore/paytm` is 39.4x44 at all three, no `::after` hit area, overflow 0.
- Related rows and decisions: D-21000, D-1350, D-1368, D-1193, D-437, D-153, D-434, D-200, D-085, D-515, D-9997, D-9996, D-1121, D-6200.

## Status

- JOBS-company-link-target: done — cedc58f3d2 — DeepSeek · 8f25 — 2026-12-29 — branch agent/queue/jobs-company-link-target — added max-gdesk:min-w-11 to the JobsResultsDetail.tsx company link class list (kept min-h-11, href, text and desktop layout); red-first pin in JobsResultsDetail.verifyLink.test.tsx failed before and passes after (6 tests, with JobsResultsPage.test.tsx 94/94); pnpm check, design-token-audit and pnpm build pass; live readback at 390x844, 320x568 and 1280x900 pending deploy (unverified live here)

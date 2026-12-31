# JOBS-page-cls: the job page's mobile CLS is 0.147 because the "For employees" aside shifts the content below it

**Registration only · 24 Dec 2026 · `todo` · Tier 2 · P0.** [D-1213](../decisions/D-1213.md) · `agent/queue/jobs-page-cls` · no dependencies. Implementation needs a separate assignment.

**Human:** A seeker opens a job page on a phone and the content below the job description jumps as the "For employees" aside arrives, so they lose their place while reading. The page must hold still (CLS under 0.1, best in class 0.0000).

## Evidence (24 Dec 2026)

Issue [#5275](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5275): measured on web `f9ef2e5e385e7a4b2a5f693af7f2865f13dac2b9` (builtAt 2026-12-24T07:30:48Z), API on the same sha. Lighthouse 12.8.2, Chrome 159.0.8154.58, mobile form factor, simulated Slow 4G (rtt 150ms, 1638 Kbps, 4x CPU), three cache-busted runs of `https://skipwait.me/jobs/709616-senior-software-development-lead-r01575404`.

- CLS **0.142, 0.142, 0.147** — all three runs agree; worst of three 0.147 against the 0.1 bar and best in class **0.0000 (Naukri job page)**.
- The shift: `aside[aria-label="For employees"]`, selector `article.flex > div.flex > div.mt-6 > aside.mt-6`, at top 2967 with height 105; label "Work at Brillio? Verify your work email to help. Referrers are never paid and …"; shift score 0.142; a second shift contributes 0.005.
- The bar table carried CLS 0.001 as held from the landing and search pages (landing 0.000-0.001, search 0.000 in the same session); the job page does not hold.

The aside is rendered by `client/src/pages/jobs/JobsResultsDetail.tsx:40-45` and by the SSR job page `functions/jobs/[id].ts:88,103`. The client-side arrival after the SSR snapshot is the likely shift; the builder must reproduce it first (D-1169: a product cause is never waited out).

## Acceptance

1. Reproduce the shift in a test or a measured Lighthouse run on the job page at mobile.
2. Fix the layout reservation or the snapshot/hydration mismatch so the aside does not move the content below it.
3. Re-measure: three cache-busted Lighthouse mobile runs of the same job page, worst CLS under 0.1 (target 0.0000, best in class).
4. No change to the aside's copy, link or the job page's content.

## Findings (Claude Code · db76, 24 Dec 2026)

**The cause is the full description, not the SSR snapshot.** Measured on the live page `/jobs/709616-senior-software-development-lead-r01575404`.
- **Harness:** Chromium, 412x823 mobile, 4x CPU, Slow 4G (150 ms, 1.6 Mbps), cache-busted. Shifts were read from `layout-shift` entries, the same Layout Instability API Lighthouse sums into CLS.
- **Normal runs:** CLS 0.150, 0.150, 0.152. The 0.146 shift is `aside[aria-label="For employees"]` (y 475 to out of view), with the share prompt below it. It lands about 40 ms after `/api/jobs/<id>/description` answers (8.5 s and 13.4 s in two runs).
- **Description request blocked:** CLS 0.018 on both runs; only the shorter failure line moves the aside.
- **Why it moves:** the description (`JobDescription`, on since SEARCH-full-description-release) renders above the aside. Its text arrives seconds after the panel opens and pushes everything below it out of view.

**Fix:**
- One description query hook (`useJobDescriptionAnswered` in `client/src/pages/jobs/JobDescription.tsx`) serves both the description and the panel.
- The panel (`JobsResultsDetail.tsx`) draws the "For employees" aside and the no-referrer share prompt only once the description has an answer: text, an unavailable reason, a failure, or nothing offered.
- The arriving text then extends the panel instead of moving content already on screen.
- The aside's copy and link, the share prompt and the page content are unchanged (acceptance 4).

**Measured before the live deploy:** the same harness on a local build of this branch, served with the live job snapshot in its `app-shell.html` (as `functions/jobs/[id].ts` does) and `/api` answered by the live site: CLS 0.0056, 0.0056, 0.0056. The description arrived at 8.8-10.1 s with no shift. The remaining 0.0056 is a background element under the job sheet early in the load.

**Separate cause:** the 0.005 "second shift" in the issue is the phone tab bar reflowing when the lazy More tab loads (`GoalShell.tsx:405`, every phone page). Filed as [#5412](https://github.com/ayodhyamohanthy/skipwaitmanus/issues/5412), outside this row's files.

## Not in scope

No price, money, login, identity, privacy or legal-text change. No new dependency.

## Status

- JOBS-page-cls: in review — Claude Code · db76 — 2026-12-24 — branch agent/queue/jobs-page-cls, PR [#5413](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/5413). Cause found and fixed (see Findings); the same-harness local build measures CLS 0.1512 on main and 0.0056 with the fix. Acceptance 3 (three cache-busted live runs under 0.1) is measured after the web deploy.
- JOBS-page-cls: done — new-provider-20/deepseekv4.1-flash-1214 · 730c — 2026-12-24 — live re-measure after the web deploy: live web/API `bcff1ab31` (contains PR #5413 merge `c1ab0fadf`); three cache-busted mobile runs of `/jobs/709616-senior-software-development-lead-r01575404` (Chromium 412x823, 4x CPU, Slow 4G 150 ms/1.6 Mbps, layout-shift entries) read CLS 0.0048, 0.0048, 0.0048 (worst 0.0048 vs 0.1 bar; the For-employees aside shift is gone; the remaining 0.0048 is the background element under the job sheet early in the load, the same 0.0056 the builder measured locally). Acceptance 3 met; row set `done`.

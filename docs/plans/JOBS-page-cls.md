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

## Not in scope

No price, money, login, identity, privacy or legal-text change. No new dependency.

## Status

- JOBS-page-cls: in progress — Claude Code · db76 — 2026-12-24 — branch agent/queue/jobs-page-cls.

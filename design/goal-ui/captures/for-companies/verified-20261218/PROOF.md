# `/for-companies` verification — FIRSTVISIT-employer-brands (D-323, D-569, D-528)

Date: 18 Dec 2026 · Session: `new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 564b` · branch `agent/queue/firstvisit-employer-brands`, PR #2934 (merged with `origin/main` on the takeover).

## What changed

The employer page no longer lists employer brands under "Companies on skipwait.me" (a wall of ~38 names that read as an endorsement). It shows one neutral, true `Company pages` note: public pages are built from public information; a page does not mean the company works with SkipWait and is not an endorsement; employees verify with their own work email, choose whether to refer and can always decline. The directory read and brand chips are removed; the heading and copy name no employer and show no logos.

## Evidence on the branch merged with `origin/main` (local production build)

- **Prerendered plain HTML** (`dist/public/for-companies.html`, from `QUALITY-public-agent-read` landed on main): own `<title>For companies — skipwait.me</title>`, canonical `https://skipwait.me/for-companies`, `<h1>Hire through people who know the work.</h1>`, and JSON-LD (`WebPage`, `BreadcrumbList`, `Organization`, `WebSite`) — **Agent read 2**.
- **Browser at 1280 and 390** (`results.json`; captures `for-companies-1280.png`, `for-companies-390.png`): h1 "Hire through people who know the work."; the neutral "Company pages" note is present and "not an endorsement" is stated; the old "Companies on skipwait.me" heading is absent; 0 `[aria-label="Companies"]` list items; 0 of 12 sampled brand names appear; the one primary action is "Request a demo"; **0 px horizontal overflow**; **WCAG 2.2 AA axe 0 violations, 0 findings** (repository bottom-bar remeasure); no page errors; requests are limited to `/api/trpc/auth.me` and `/api/auth/device-auto-prompt/availability` (no `/api/companies` read).
- **Slow 4G** (150 ms latency, 200 kbps, 4× CPU, cache disabled) on fresh contexts of the same built page: **LCP 3332 ms at 390** and **3332 ms at 1280** (within the 4000 ms budget).
- **Focused tests:** `forCompanies.goal.test.tsx` + `explore.test.tsx` 54 passed (red-first neutral note, no "Companies on skipwait.me" heading, no brand names/list items/logos, no directory request); `goalSurfaces.test.ts` unchanged in the neighbour set.
- **Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8** — intent: opens on its purpose ("Hire through people who know the work.") with one next step; win: prerendered HTML paints at 3332 ms LCP on slow-4G 390/1280; trust: the implied-endorsement brand wall is gone and the neutral note says a page is not an endorsement; return: "Request a demo" opens the email app addressed to the team.
- **Agent: read 2 · act 2 = 4/4** — own prerendered facts above; all controls are native named form controls/buttons and axe passes at both widths.
- **True today:** pass — no brand list, no "Companies on skipwait.me" heading, neutral statement matches the product.

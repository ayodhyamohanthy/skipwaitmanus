# WALL-front — local real-server browser proof

Dec 18 2026, `new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 0094`, branch `agent/queue/wall-front` (D-568 (3)(d), D-569).

## What this proves

- `/wall` is **Referrals offered**: the signed-in main navigation shows exactly one `Referrals offered` link to `/wall` at 1280 and 390 ([nav-1280-viewport.png](nav-1280-viewport.png), [nav-390-viewport.png](nav-390-viewport.png)).
- `/wall` lists live employee-shared posts and live referral drives beside them, and filters by company, role and location with a shareable URL (`?company=…&role=…&location=…`).
- The homepage (desktop `GoalLandingV9` and phone `GoalMobileLanding`) shows the strip only when real posts exist: 3 newest real posts at 1280/390/320 ([home-strip-*.png](home-strip-1280.png)); the prerendered landing carries no strip and no fetch.
- Empty, filtered-empty, loading and error states exist; every screen keeps the goal contract (one h1, one next-step block, one black commit).

## Environment and seed

- Local real server (`dist/index.js` from `E2E_PORT=3101 TZ=UTC node scripts/e2e-server.mjs start`, Node 22, `NODE_ENV=test`) against the local MySQL `skipwait` on `127.0.0.1:3306`. No production data, email or payment provider was touched.
- Synthetic seed, fictional domains only: 4 `companyOpportunities` posts (`wallfront-acme.example`, `wallfront-beta.example`, `wallfront-gamma.example`) and 1 active 30-day referral drive (`Platform team roles`, company `wallfront-acme.example`) created with a verified work-email referrer profile. Rows were deleted after the captures; pre-existing local rows were left untouched.
- Chromium via Playwright at **1280 × 900**, **390 × 844** and **320 × 568**; no API response was mocked except the two public wall reads for the true empty-state frame (documented below).
- The local Express server sends its production CSP header without `unsafe-inline`, so the browser console logs blocked inline snapshot scripts/styles (54 messages in every viewport); the client bundle rendered and all states behaved normally.

## Journey and findings (from [capture-results.json](capture-results.json))

| Viewport | Wall listings | Drives | Company `wallfront-acme` | + Location `Remote` | + Role `nothing-matches` | Home strip posts | Horizontal overflow |
|---|---|---|---|---|---|---|---|
| 1280 | 7 listed | 1 | Showing 3 of 7 (drive kept) | Showing 1 of 7 (drive hidden: no location field) | Showing 0 of 7, "No referrals match these filters." | 3 | 0 px |
| 390 | 7 listed | 1 | Showing 3 of 7 (drive kept) | Showing 1 of 7 | Showing 0 of 7 | 3 | 0 px |
| 320 | 7 listed | 1 | Showing 3 of 7 (drive kept) | Showing 1 of 7 | Showing 0 of 7 | 3 | 0 px |

- `axe-core` on `/wall` at 1280 and 390: **0 violations** after moving each opening row to a direct `<li>` and giving the discovery frame `<main id="main-content">`.
- Filter URL after typing Company `wallfront-acme`: `/wall?company=wallfront-acme`; Company + Location + Role: `/wall?company=wallfront-acme&location=Remote&role=nothing-matches`.
- Empty wall: `No referrals offered yet.` with the one next-step commit `Request a referral` ([wall-empty-*.png](wall-empty-1280.png)); the page HTML, bundle and server are real and `/api/opportunities` + `/api/drives` answered `{ "opportunities": [] }` / `{ "drives": [] }` for this frame only.

## Prerender and curl facts

`dist/public/wall.html` (what Cloudflare Pages serves at `/wall`) contains:

- `<title>Referrals offered by verified employees — skipwait.me</title>`
- `<h1>Referrals offered by verified employees.</h1>`
- the privacy line ("never an employee name, a candidate name or a resume unless the poster chose to show a first name")
- the public JSON endpoints (`GET /api/opportunities`, `GET /api/drives`)
- links `/wall`, `/jobs`, `/explore`, `/post-opportunity`, `/referrer`
- matching `WebPage` and `BreadcrumbList` JSON-LD; after hydration the wall writes an `ItemList` JSON-LD of the visible posts and drives (`diag`, `route-jsonld`).

```bash
curl -s http://127.0.0.1:3101/wall.html                  # prerendered Referrals offered HTML
curl -s http://127.0.0.1:3101/api/opportunities          # { "opportunities": [...] }, 6 public posts before cleanup
curl -s http://127.0.0.1:3101/api/drives                 # { "drives": [ ... ] }, 1 public drive before cleanup
```

Public `/api/drives` keys observed: `slug, companyDomain, companyName, companyInitials, employeeVerified, title, teamSummary, roles, createdAt, publishedAt, expiresAt`; no person, email, co-host, request or outcome field (`/canonicalPersonId|operationId|email|coHost/i` did not match).

## Captures

- **Wall, seeded:** [wall-list-1280.png](wall-list-1280.png), [wall-list-390.png](wall-list-390.png), [wall-list-320.png](wall-list-320.png), plus viewport shots ([1280](wall-list-1280-viewport.png), [390](wall-list-390-viewport.png), [320](wall-list-320-viewport.png))
- **Filtered by company:** [1280](wall-filtered-company-1280.png), [390](wall-filtered-company-390.png), [320](wall-filtered-company-320.png)
- **Company + location (drive hidden):** [1280](wall-filtered-company-location-1280.png), [390](wall-filtered-company-location-390.png), [320](wall-filtered-company-location-320.png)
- **Filtered-empty:** [1280](wall-empty-filter-1280.png), [390](wall-empty-filter-390.png), [320](wall-empty-filter-320.png)
- **Empty wall:** [1280](wall-empty-1280.png), [390](wall-empty-390.png), [320](wall-empty-320.png)
- **Homepage strip:** [1280](home-strip-1280.png), [390](home-strip-390.png), [320](home-strip-320.png) and viewport shots ([1280](home-strip-1280-viewport.png), [390](home-strip-390-viewport.png), [320](home-strip-320-viewport.png))
- **Signed-in navigation:** [1280 sidebar](nav-1280-viewport.png), [390 bottom bar](nav-390-viewport.png)

## Still separate / unverified

- Required CI on the exact head, merge to `main`, and the live post-deploy readback on skipwait.me remain unverified until the PR is green and merged. Local captures prove the built server path, not production.
- Local macOS full-suite note: `scripts/syncClone.test.ts`, `scripts/syncTidy.test.ts` and `scripts/branchHygiene.test.ts` fail on this machine's `/var` → `/private/var` path and missing hooks directory (`/var` paths); the same failures reproduce on `main`. `server/inviteUnfurlRoutes.test.ts` passed alone after a full-suite timing flake.

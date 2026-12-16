# SHARE-impact-card-release QA record

Status: Claude Code · db76 — 2026-12-10 — local release proof green in both switch states on branch `agent/queue/share-impact-card-release` (main `e15797f54` integrated). Required CI, the deploy and the live check of the flip are recorded after landing. Packet: [SHARE-impact-card-release](../plans/SHARE-impact-card-release.md) §4.2.

## Who this is for

Human: a verified referrer who has answered at least three requests opens their referrer home. They want recognition they can carry to a bio or a post. They fear exposing a seeker or looking like they sell referrals, and they expect the choice to share to stay theirs. Principle: autonomy (self-determination, Ryan & Deci 2000, [PSYCHOLOGY](../PSYCHOLOGY.md)). The card is optional, private until they copy it, shows a screen name only and never a seeker. They would thank us for seeing exactly how it works.

10/10 precheck: the card works for every referrer on desktop and phone (1280/390/320), keyboard and screen-reader users included (44px controls, a labelled region, status announcements). Below three distinct answered requests it shows nothing — no zero and no teaser. A failed read shows a retry, never old figures. Offline it says so and hides the figures. If the clipboard fails, the text is left on screen to copy by hand. Nothing a seeker wrote can reach the response, the DOM, the accessibility tree or the clipboard.

## What changed

| File | Change |
|---|---|
| `wrangler.jsonc` | `"SHARE_IMPACT_CARD_ENABLED": "true"` in `vars` (API) |
| `.github/workflows/deploy-pages.yml` | `VITE_SHARE_IMPACT_CARD: "true"` in the Build web app env (web), with the rollback note |
| `server/configContract.test.ts` | New pin: both production values exactly `"true"`, `.env.example` keeps both `false`, the Worker forwards the server key and not the web key. It failed first on the missing API value. |
| `e2e/impact-card.e2e.ts` | Real server, loader and MySQL proof in both switch states |
| `e2e/impactCardStepUp.ts` | Child-process helper: the real D-057 step-up handlers for the fictional referrer's dev session, with the code captured in-process (the seeder's own `stepUpSeededReferrer`) |

Server code, shared aggregation, schema, money, sign-in and legal text are unchanged. `src/worker.ts` already forwarded `SHARE_IMPACT_CARD_ENABLED`.

## Fixture

Every identity is fictional and lives only in the local e2e database. The file refuses any database that is not `127.0.0.1/localhost` `…/skipwait`.

- **Company:** a listed company `Cedar Proof <suffix>` with domain `cedar-<suffix>.example`.
- **Referrer:** a dev-plane account set up as a verified referrer at that domain.
  - It has an active fast-track link with a screen name.
  - Its session is stepped up through the real handlers (`codeRequired: false`, home bundle 200).
- **Requests:** three answered requests from canary seekers.
  - One approved, then "referred" this month.
  - One passed.
  - One approved.
- **Gate checks:** two extra rows exist only to exercise the gates. A repeat event sits on the first request, and the sandbox seeker sent one more answered request.

Expected card:
- `referredThisMonth` 1.
- `medianFirstReplyHours` 20 (first replies 10/20/30 h after visibility).
- `acceptRatePct` 67.
- `linkPath` `/refer/<slug>/<alias>`.

Cleanup deletes only this run's rows, children first:
1. Events, requests and jobs.
2. The link, domain and company.
3. The referrer's activity rows.
4. Profiles and users, including the sandbox seeker only if this run created it.

After both runs the database held no `cedar-proof-%` company, `impact%` link, canary seeker or fixture referrer.

## Results (2026-12-10, local)

| Run | Command | Result |
|---|---|---|
| Config pin, red first | `vitest run server/configContract.test.ts -t "impact card release"` before the values | 1 failed: `vars` lacked `SHARE_IMPACT_CARD_ENABLED: "true"` |
| Focused unit suites | `vitest run server/configContract.test.ts server/impactCardRoute.test.ts server/impactCard.test.ts shared/shareImpactCard.test.ts client/src/pages/goal/referrer-home/goalImpactCard.test.tsx client/src/pages/referrerHomeGoal.test.tsx` | 6 files, 95 tests passed |
| Typecheck | `pnpm check` | exit 0 |
| Released proof | `VITE_SHARE_IMPACT_CARD=true pnpm build`, then `SHARE_IMPACT_CARD_ENABLED=true VITE_SHARE_IMPACT_CARD=true IMPACT_CARD_CAPTURE_DIR=design/goal-ui/captures/share-impact-card/release/local pnpm e2e e2e/impact-card.e2e.ts` | 2 passed (12.2 s), the off test skipped |
| Switched-off proof (CI and rollback) | `pnpm build`, then `pnpm e2e e2e/impact-card.e2e.ts` with both switches unset | 1 passed (9.7 s), the released tests skipped |

### Released proof: gates and API

- **Below the floor (`insufficient`):**
  - A verified referrer with no answered request.
  - Two distinct answered requests plus a repeat event and a sandbox request.
- **Third request:** with it the route returns exactly the expected card.
  - Keys are limited to `state, screenName, companyName, companySlug, linkPath, stats`.
  - `Cache-Control: private, no-store`.
  - No canary in the JSON.
- **Other accounts:**
  - Another signed-in account gets its own `insufficient`.
  - A signed-out read gets 401.
- **Each change below gives `insufficient`, and the exact card returns once it is restored:**
  - a deactivated link;
  - a changed employer domain;
  - a lapsed work-email verification;
  - a hidden company.

### Released proof: referrer home

- **At 1280, 390 and 320:**
  - The card shows the verified line, "1 referral", 20h and 67%, plus the public link path.
  - Both copy controls are at least 44px tall.
  - There is no horizontal overflow.
  - No canary appears in the page HTML or the accessibility tree.
- **At 1280:**
  - "Copy card as text" announces "Copied." and the clipboard equals `impactCardText`.
  - "Copy for LinkedIn" leaves `impactCardLinkedIn` on the clipboard.
  - No canary appears in either copied text.
- **At 390 and 320, error and offline:**
  - A failed card read shows "We could not load your impact card. Try again." with no figures, and "Try again" recovers the card.
  - Offline shows "You’re offline. Reconnect to load your impact card." and hides the figures; reconnecting reads the card again.
- **At 390, clipboard failure:** a rejected write shows the recovery sentence and leaves the full card text on screen.
- **Below the floor (link paused):** at every width the home still reads the card, renders none, and leaves the private record unchanged.

### Switched-off proof

The same eligible fixture with three answered requests gets a 404 with `private, no-store` and no canary. The referrer home at 1280, 390 and 320 renders its private record, shows no card and makes zero `/api/referrer/impact-card` requests. This is the rollback state, and it is what ordinary CI runs.

## Captures (local; fictional data)

[`design/goal-ui/captures/share-impact-card/release/local/`](../../design/goal-ui/captures/share-impact-card/release/local/):
- **Ready:** `ready-home-{1280,390,320}.png` (full page) and `ready-card-{1280,390,320}.png`.
- **Error and offline:** `error-card-{390,320}.png` and `offline-card-{390,320}.png`.
- **Clipboard failure:** `copy-failed-card-390.png`.
- **Below the floor:** `insufficient-home-{1280,390,320}.png`.
- **Switched off:** `off-home-{1280,390,320}.png`.

Full-page captures draw the phone tab bar where it sat at capture time; that is a capture artifact, not a layout defect. The link panel on the home shows the local origin (`127.0.0.1:3100`). The card always prints `https://skipwait.me`.

## Notes and what remains

- **Local rate limit:** the step-up send allows 5 codes per IP per fixed 10-minute window. CI uses a fresh database, where the seeder's code and this file's code make two. Repeated local runs in one window return `429 step_up_rate_limited`; wait for the window to roll.
- **Private record and the sandbox fixture:** the private record's "People helped" counts the fixture's sandbox request too. The impact card excludes it (D-393 (a)). A real referrer never receives a sandbox request, so this affects only the fixture. The private record is outside this release.
- **After landing:** check the exact API and web SHAs with readiness. Then confirm `/api/referrer/impact-card` answers signed-out 401 (no longer 404), and that the demo referrer stays `insufficient` through Live QA, with no production seeding and no credentials in a session.
- **Watch:** under D-497 the 24-hour Sentry watch on `/api/referrer/impact-card` follows the flip as monitoring and holds nothing.
- **Rollback:** set both values to `false` and deploy through the protected path. The route and data stay, and the card disappears.

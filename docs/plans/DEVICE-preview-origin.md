# DEVICE-preview-origin

Every device journey runs against production, and there is no preview origin with its own database for the device lane to run against. A device journey that needs a seeded state can therefore only get it by writing that state into the production database. This row puts the question to the owner as money and effort, and deliberately does not design the answer.

## Why it matters now

The suspended-account journey is the first device journey to need a seeded state, and it will not be the last.

On run 52748083104 (30 December 2026, commit 705ce4d06) both devices failed it the same way, and neither failure named the real cause:

- ios-large: `Error: ios-large suspended-sign-in: expect(locator).toBeVisible() failed` on `getByText(/Your account is (suspended while we check a missed call|banned permanently)/)`, `Received: Element not found or stale`, 45 s. The device showed `https://skipwait.me/` with "Welcome, Demo. You're signed in as job seeker."
- Samsung Galaxy S23 Ultra: `Error: ... suspended-sign-in: locator.click: Timeout 45000ms exceeded.` The device showed `https://skipwait.me/explore?location=United+States`, also signed in as a job seeker.

The identity is not suspended, so the notice can never render. The two available answers were "seed a suspension into the production database" and "stop testing the notice". Seeding production was refused; #7181 makes the journey fail in its first seconds with the missing precondition named instead of spending the step timeout on a locator that was never going to appear.

## What it would take

- A second environment with its own database, separate from the one the live site writes to.
- Its own reviewer secrets, so the device journeys sign in to that environment rather than to production.
- The seed scripts run against it, so a journey that needs a state can ask for that state.
- The device lane's origin pointed at it, with the live device lane kept for the journeys that must run against the real thing.

## Cost shape

A second database, a second container, a second set of secrets, and someone to keep all three migrated and deployed. That is the shape of the purchase. It is written this way on purpose: the word "staging" sounds free and is not, and the owner is the person who decides money.

## The drift rule

A preview origin that quietly diverges from production gives green that means nothing, which is the exact failure the rest of this day was about. A second environment without a way to detect that divergence is worse than no second environment, because it turns an honest "untested" into a false "passed". Any environment bought here has to come with a way to see the divergence.

## The phantom-probe line, kept with this row

The scroll-lock probe that started this day inferred product state from an action the harness could perform regardless of that state: it dispatched a scroll and read the position, and a programmatic scroll moves the page whether or not a gesture lock is on. An assertion of that shape can only lie. It is the same defect class as a dispatch that reports a deploy, and a shard that skips and calls itself a pass: a check that answers a narrower question than the row needs, and reports green.

The product was never broken. The probe was, and it now measures the contract instead. The cost of not reading the probe's method on the first pass was a lane spent on a phantom while real work waited.

## What this does not decide

The provider, the price, the migration story, the secrets, the lane's wiring, and whether it should be bought at all. Those are the owner's, and this row exists so the question reaches him with its shape attached rather than as a remembered complaint.

## The placeholder does not defer the number to the merge

The decisions README reads as though the id is assigned "at merge time", and `scripts/decision-id-assign.mjs` does number a pending file. But `decisionIdAssign.test.ts > origin/main carries no pending decision file` reads `origin/main`, so a pending file that lands makes main red and takes the pipeline with it, which is what #5615 and #5581 did on 26 December 2026. The number is therefore assigned **on the branch, before the merge**, and the placeholder exists only to make the file legal while it is in a branch. A documented behaviour and an enforced behaviour that disagree, with nothing checking that they agree.

## Status

Registered as row `DEVICE-preview-origin` (`docs/plans/rows/800000-DEVICE-preview-origin.json`) on 30 Dec 2026 by the board red/blocked/re-sync CEO review (D-085, D-515 stand-in): D-710001 and this packet landed in PR #7185 without a row file, so the owner question never reached the board. Status `owner` — the owner decides whether to buy a preview origin (D-710001 (3)-(6)). No build until that answer; if the owner says yes, a build row is registered from what he approves.

DEVICE-preview-origin: in progress (build ahead of the owner hold, D-399) — DeepSeek · 484c — 2026-12-30 — branch agent/queue/device-preview-origin — nothing left to build without the owner's answer: the packet puts the provider, price, migration story, secrets, lane wiring and buy/no-buy with the owner (D-710001 (3)-(6), "What this does not decide"). No code, no design, no pull request; the owner question and drift rule stand as written.
DEVICE-preview-origin: takeover review — DeepSeek V4.1 Flash 1214 · 18f3 — 2026-12-30 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `112bbd49fb` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-393/D-434); merged origin/main cleanly (`eb16b71514`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover review — DeepSeek V4.1 Flash 1214 · 5123 — 2026-12-31 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `331118ed27` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-393/D-434); merged origin/main cleanly (`6397dff855`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover review — DeepSeek V4.1 Flash 1214 · 3fd8 — 2026-12-31 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `981d35b6a4` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-393/D-434, newest decisions D-30000000..D-7000000 — none names this row); merged origin/main cleanly (`115307b3ea`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover review — DeepSeek V4.1 Flash · 175c — 2026-12-31 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `83ef66655e` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-930000 — neither adds a buildable step before the answer); merged origin/main cleanly (`737e5f6dbc`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover review — ZCode DeepSeek V4.1 · d95d — 2026-12-31 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `343d4b978b` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-930000, newest decisions D-300000000..D-7000000 — none names this row); merged origin/main cleanly (`05f35ba6c3`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover review — DeepSeek V4.1 Flash · 3f88 — 2026-12-31 — nothing buildable without the owner's decision (D-399 build-ahead): preflight on origin/main `a4a5d436d` (AGENTS.md, docs/BRIEF.md, docs/BUILD_CONTINUITY.md, packet, D-710001/D-930000, newest decisions D-5000000000/D-4000000000/D-2340000000/D-2100000000 — none names this row); merged origin/main cleanly (`88e0e36f8`); the row stays at `owner` for the owner's preview-origin buy-or-refuse decision (provider, price, migration story, secrets, lane wiring, divergence visibility), and the packet already decides nothing runtime-side before that answer; no code, design, draft PR or owner call changed. Owner question stands: buy a preview origin with its own database, container, secrets and deploy/migration upkeep, or keep device journeys on production and refuse to seed production?
DEVICE-preview-origin: takeover — Claude Code · db76 — 2026-12-31 — the row now carries `needsAccess: owner-preview-origin-decision` (D-1028), so the picker stops handing it out as a build-ahead takeover. Seven takeovers on 30-31 Dec (484c, 18f3, 5123, 3fd8, 175c, d95d, 3f88) each found nothing buildable before the owner's buy-or-refuse answer (D-710001 (3)-(6)), and each cost a session about an hour. Nothing else changed: the status stays `owner` and the owner question stays as registered. When the owner answers, remove `needsAccess` in the same pull request that records the decision.

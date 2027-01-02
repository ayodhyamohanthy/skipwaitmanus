---
id: D-80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-02
status: active
affects: AGENT-READ-card
---
**CEO review (D-085, D-515 stand-in — agent readiness, D-443 Read half): the opt-in public giving card's three public reads `GET /api/giving-card/link/:linkCode`, `GET /api/giving-card/vanity/:companySlug/:vanityAlias` and `GET /api/giving-card/profile/:handle` are absent from llms.txt and llms-full.txt and blocked by robots.txt under `Disallow: /api/`; register AGENT-READ-card to document them with exact allows**

CEO review under D-085 and D-515 (stand-in — agent readiness focus), with D-443, D-557, D-153, D-437, D-434 and D-200. Registers [AGENT-READ-card](../plans/AGENT-READ-card.md) only.

## (1) Evidence, 2 Jan 2027 (origin/main `0577fc5d9e`; live API and web `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`; code, briefs, robots, tests and live probes read)

- **What a person sees.** The public profile page `/p/<handle>` (indexable: live `GET /p/zz-probe-none` 200 with no `X-Robots-Tag`) mounts `GivingCardPublic` for the referrer's opt-in card (`client/src/pages/goal/public-profile/GoalPublicProfile.tsx:197`), and the referrer's shared link pages `/fast/<linkCode>` and `/refer/<companySlug>/<vanityAlias>` mount it too (`client/src/pages/goal/links/GoalPrivateLinkLanding.tsx:88,110,122,124`). `GivingCardPublic.tsx:18-20` fetches the card from `GET /api/giving-card/link/:linkCode`, `GET /api/giving-card/vanity/:companySlug/:vanityAlias` or `GET /api/giving-card/profile/:handle`.
- **They are live, public, signed-out reads with one strict shape.** `server/givingCardRoutes.ts:417,427,437`; `publicCard` (`:408-415`) sets `Cache-Control: no-store`, answers 404 `{"error":"This giving card is not available."}` when the referrer has not opted in at that placement or is unknown, and 200 `{ card }` parsed by `givingCardPublicResponseSchema` (`shared/givingCard.ts:68`): `card = { counts: { referred, interviews, hired: { total, verified, reported } }, asOf: "YYYY-MM-DD" }` (`givingCardSchema`, `shared/givingCard.ts:54-58`; `verified + reported = total`; never a user id, email, name, rank, sort key or badge; off by default, `shared/givingCard.ts:10-16`). A store failure answers 503 `{"error":"The giving card is unavailable right now."}`. The routes have no dedicated limiter.
- **The two private giving-card reads must stay closed.** `GET /api/giving-card/me` (`server/givingCardRoutes.ts:371`) is the owner's settings and `GET /api/giving-card/request/:requestId` (`:447`) is the signed-in seeker's card beside an accepted referrer; neither belongs in the public brief or a robots allow.
- **Both briefs never mention the three public reads.** `/api/giving-card/link`, `/api/giving-card/vanity` and `/api/giving-card/profile` occur 0 times in `client/public/llms.txt` and `client/public/llms-full.txt`; the only `/api/giving-card` mention in each file is the private `GET /api/giving-card/request/:requestId` sentence beside the agent route `GET /api/agent/v1/requests/<requestId>/giving-card`. Live `https://skipwait.me/llms.txt` and `/llms-full.txt` also show 0 occurrences.
- **robots.txt blocks them.** `client/public/robots.txt:27` `Disallow: /api/`; the allow list (`:32-59`) has no giving-card rule (live `robots.txt` has 0 `giving-card` lines), so `crawlerMayRead` in `scripts/robotsTxt.test.ts` is false for all three while signed-out public. `scripts/llmsTxt.test.ts:75-99` asserts the exact sorted `/api/` allow list, so a robots allow and its pin must move together.
- **Live probes, 2 Jan 2027 ~03:50 UTC** (live API and web `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`):

| Call | Answer |
|---|---|
| `GET /api/giving-card/link/zz-probe` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store`, `content-type: application/json` |
| `GET /api/giving-card/vanity/acme/zz-probe` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store` |
| `GET /api/giving-card/profile/zz-probe-none` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store` |
| `GET /p/zz-probe-none` | `200`, no `X-Robots-Tag` (indexable public profile) |
| `GET https://skipwait.me/llms.txt`, `/llms-full.txt` | 0 occurrences of `/api/giving-card/link|vanity|profile` |
| `GET https://skipwait.me/robots.txt` | 0 `giving-card` rules |

- **Not covered** (2 Jan 2027, origin/main `0577fc5d9e`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): rows `1046` GIVING-card (done; the feature), `95000` AGENT-ACT-giving-card and `675000` AGENT-ACT-giving-card-request (done; agent API act routes for the owner's own card), `2094` AGENT-READ-public-profile-drive-html (renders `/p` and `/drive` HTML only) and open PR #7809 (`AGENT-READ-profile-drive-llms`: `/p/:handle`, `/drive/:slug`, `GET /api/p/:handle`, `GET /api/drives`, `GET /api/drives/:slug` only). No row, decision or open pull request names the three giving-card public reads.

## (2) Ruling

Register Tier 2 row `AGENT-READ-card` (packet [AGENT-READ-card](../plans/AGENT-READ-card.md), branch `agent/queue/agent-read-card`, lane `agent-read-card`, `syncedTo: D-80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000`), owned by `client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, `scripts/robotsTxt.test.ts`, the packet and the row file:

- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document `GET /api/giving-card/link/:linkCode`, `GET /api/giving-card/vanity/:companySlug/:vanityAlias` and `GET /api/giving-card/profile/:handle` as public, signed-out, `no-store` reads: 404 `{"error":"This giving card is not available."}` when the referrer has not opted in at that placement or is unknown, 503 `{"error":"The giving card is unavailable right now."}` on failure, 200 `{ card: { counts: { referred, interviews, hired: { total, verified, reported } }, asOf } }` with `verified + reported = total`, off by default and revocable, never a name, email, rank or badge; state that `GET /api/giving-card/me` and `GET /api/giving-card/request/:requestId` stay signed-in and private. Keep every existing pin, route paragraph and sentence unchanged.
- **`client/public/robots.txt`** — add exact allows for the three public reads while keeping `Disallow: /api/` and the private routes closed: `Allow: /api/giving-card/link/`, `Allow: /api/giving-card/vanity/` and `Allow: /api/giving-card/profile/` (no nested private path exists under any of the three; `/api/giving-card/me` and `/api/giving-card/request/` match no allow and stay disallowed).
- **`scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts`** — red-first pins: both briefs name the three public routes with their shape, `no-store` cache, 404 and 503 states and the private `/me` and `/request` boundary; add the three allows to the sorted `/api/` allow list (`scripts/llmsTxt.test.ts:75-99`); in `scripts/robotsTxt.test.ts` assert `crawlerMayRead` true for `/api/giving-card/link/abc`, `/api/giving-card/vanity/acme/alias` and `/api/giving-card/profile/asha-r` and false for `/api/giving-card/me`, `/api/giving-card/request/1`, `/api/giving-card/link`, `/api/agent/v1/giving-card` and `/api/giving-card/profile`.
- **This packet** and its row file.

**Not in scope:** no runtime, server, API, route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change; no change to giving-card visibility, `Cache-Control`, `X-Robots-Tag`, the `/p` or `/fast` or `/refer` pages, or any other read.

## (3) Why 6/10, and the case against

D-443 (1) requires public read endpoints to be documented with a stable schema and fair limits, and `/llms.txt` to say what is public. The giving card is explicitly opt-in public data (D-557) shown on the indexable public profile page `/p/<handle>` and on the referrer's shared `/fast` and `/refer` link pages; an assistant handed that profile or link sees the card in a browser but has no documented read and robots blocks the public JSON, so it cannot report the same counts. The fix is docs plus three prefix allows and pins; no runtime risk. Rating 6/10.

**Strongest counterargument:** the card only reports aggregate counts (referred, interviews, hired) and the `/fast` and `/refer` pages deliberately keep previews bare and noindex, so keeping the card reads undocumented may be intended privacy. **Answer:** the card is public by the referrer's own opt-in and appears on the indexable `/p/<handle>` profile too; the reads are already signed-out public (404 for a non-opted-in referrer, so nothing private is exposed by documenting or allowing them), and the privacy boundary is the card setting, not the route's discoverability.

**What would change the rating:** a decision that the giving card must not be agent- or crawler-readable (none: D-557 makes the card opt-in public and the private boundaries are `/me` and `/request/@); or evidence the profile HTML already includes the card (it does not: `server/profileRoutes.ts:208-220` returns `{ profile }` only and `GoalPublicProfile.tsx:197` fetches the card separately).

Affects tasks: AGENT-READ-card

## Read receipt

- Current main at registration: `0577fc5d9e` (2 Jan 2027); live API and web `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`; live probes 2 Jan 2027 ~03:50 UTC.
- Read `AGENTS.md`, `docs/BRIEF.md`, `docs/AGENT_READY.md`, `docs/BUILD_CONTINUITY.md`, the newest decisions shown by the picker, the sibling agent rows/packets (`AGENT-READ-public-reads-remaining`, `AGENT-READ-company-seo-public-reads`, `AGENT-ACT-giving-card`, `AGENT-READ-profile-drive-llms`), `server/givingCardRoutes.ts`, `shared/givingCard.ts`, both llms briefs, `client/public/robots.txt` and the llms/robots tests.
- Previous outcome this session: `AGENT-PAY-agents-grant-batch` delivered by PR #8019 (merge `6dbb52750d`; row marked done via PR #8095 merge `d64e99f8fe`); `AGENT-LLMS-TRUTH` registered in PR #8064 (merge `90b15fb976`) and built in PR #8085; two clean no-op stand-in reviews (red/blocked/re-sync focus).
- Goal contribution: an assistant given a shared profile or referrer link reads the same opt-in public proof counts a person sees, so requests and referrals through assistants stay truthful (D-443, D-557, D-010, D-026).
- Conflicts or missing evidence: none.

# AGENT-READ-card: the opt-in public giving card's three public reads are missing from llms.txt and robots.txt

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zvcy7i5lmjk4zpa9cgq1yi9zkykkw4rzi0llman7tz28zhudt8bmyleqe0kqa2f8les99evkxqxx9rpyv31ru4p4mjdbvac8tebsqb6ckvkf9f56yx7ccppgkxcw66596xy9v2g9u1w27mv16mmpjow47fb7nif7135z9a1qkl8irm3ysvluwdmhz1hyu9bqnx1gszs30nilh9f9otmzduj77zes1k69r09zlkgcqtro9b03q5gzi00e8.md) · row `docs/plans/rows/97000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000-AGENT-READ-card.json` · branch `agent/queue/agent-read-card`.

**Human:** An assistant handed a referrer's public profile link (`https://skipwait.me/p/<handle>`) or their shared referral link (`/fast/<linkCode>` or `/refer/<companySlug>/<vanityAlias>`) sees the referrer's opt-in giving card in a browser — referred, interviews and hired counts, each split verified and reported — but has no documented way to read the same JSON: `llms.txt` and `llms-full.txt` never name the three public giving-card reads, and `robots.txt` blocks every `/api/` path except its explicit allows. The card is opt-in public data on an indexable profile page and the referrer's own shared links, so an assistant cannot report what the person sees.

## Evidence (2 Jan 2027; origin/main `0577fc5d9e`; live API and web `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`; code, briefs, robots, tests and live probes read)

- **D-443 (1) pass.** `docs/AGENT_READY.md:10-13`: public read endpoints are documented with a stable schema and fair limits; `/llms.txt` says what is public, what needs sign-in and what agents can and cannot do today.
- **The card is rendered on public pages.** `client/src/pages/goal/public-profile/GoalPublicProfile.tsx:197` mounts `<GivingCardPublic source={{ kind: "handle", handle }} />` on the public profile `/p/<handle>` (live `GET /p/zz-probe-none` 200, no `X-Robots-Tag`). `client/src/pages/goal/links/GoalPrivateLinkLanding.tsx:88,110,122,124` mounts it with `cardSource` `{ kind: "link", linkCode }` on `/fast/<linkCode>` and `{ kind: "vanity", companySlug, vanityAlias }` on `/refer/<companySlug>/<vanityAlias>`.
- **The three public reads exist and share one strict shape.** `client/src/components/giving-card/GivingCardPublic.tsx:18-20` builds `/api/giving-card/link/:linkCode`, `/api/giving-card/vanity/:companySlug/:vanityAlias` and `/api/giving-card/profile/:handle`. Server routes at `server/givingCardRoutes.ts:417,427,437`; `publicCard` (`:408-415`) sets `Cache-Control: no-store`, answers 404 `{"error":"This giving card is not available."}` when the referrer has not opted in at that placement or is unknown, and 200 `{ card }` via `givingCardPublicResponseSchema` (`shared/givingCard.ts:68`): `card = { counts: { referred, interviews, hired: { total, verified, reported } }, asOf: "YYYY-MM-DD" }` (`givingCardSchema`, `shared/givingCard.ts:54-58`; `verified + reported = total`; never a user id, email, name, rank, sort key or badge; card off by default and revocable, `shared/givingCard.ts:10-16`). A store failure answers 503 `{"error":"The giving card is unavailable right now."}`. No dedicated route limiter exists.
- **The private reads stay private.** `GET /api/giving-card/me` (`server/givingCardRoutes.ts:371`) returns the owner's settings and share URL; `GET /api/giving-card/request/:requestId` (`:447`) returns the signed-in seeker's card beside an accepted referrer (401 signed out). Neither enters the public brief or a robots allow.
- **Neither brief names the three public reads.** `/api/giving-card/link`, `/api/giving-card/vanity` and `/api/giving-card/profile` occur 0 times in `client/public/llms.txt` and `client/public/llms-full.txt`; the only `/api/giving-card` mention in each is the private `GET /api/giving-card/request/:requestId` sentence in the agent giving-card route paragraph. Live `https://skipwait.me/llms.txt` and `/llms-full.txt` carry 0 occurrences.
- **robots.txt blocks them.** `client/public/robots.txt:27` `Disallow: /api/`; the `Allow` list (`:32-59`) has no giving-card rule (live `robots.txt` has 0 `giving-card` lines), so `crawlerMayRead` (defined in `scripts/robotsTxt.test.ts:7-15`) is false for all three. `scripts/llmsTxt.test.ts:75-99` asserts the exact sorted `/api/` allow list, so the robots allows and that list change together.
- **Live probes, 2 Jan 2027 ~03:50 UTC** (live API and web `9e48ba8ca3d6118a57edf87ad56aaa3045909e5a`):

| Call | Answer |
|---|---|
| `GET /api/giving-card/link/zz-probe` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store`, `content-type: application/json` |
| `GET /api/giving-card/vanity/acme/zz-probe` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store` |
| `GET /api/giving-card/profile/zz-probe-none` | `404 {"error":"This giving card is not available."}`, `cache-control: no-store` |
| `GET /p/zz-probe-none` | `200`, no `X-Robots-Tag` (indexable public profile) |
| `GET https://skipwait.me/llms.txt`, `/llms-full.txt` | 0 occurrences of `/api/giving-card/link|vanity|profile` |
| `GET https://skipwait.me/robots.txt` | 0 `giving-card` rules |

- **Not covered** (2 Jan 2027, origin/main `0577fc5d9e`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): rows `1046` GIVING-card (done; the feature), `95000` AGENT-ACT-giving-card and `675000` AGENT-ACT-giving-card-request (done; agent API act routes for the owner's own card), `2094` AGENT-READ-public-profile-drive-html (renders `/p` and `/drive` HTML only), and open PR #7809 (`AGENT-READ-profile-drive-llms`: `/p/:handle`, `/drive/:slug`, `GET /api/p/:handle`, `GET /api/drives`, `GET /api/drives/:slug` only). No row, decision or open pull request names the three giving-card public reads.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `client/public/robots.txt`, `scripts/llmsTxt.test.ts`, `scripts/robotsTxt.test.ts`, this packet and its row file.

- **`client/public/llms.txt` and `client/public/llms-full.txt`** — document `GET /api/giving-card/link/:linkCode`, `GET /api/giving-card/vanity/:companySlug/:vanityAlias` and `GET /api/giving-card/profile/:handle` as public, signed-out, `no-store` reads: 200 `{ card: { counts: { referred, interviews, hired: { total, verified, reported } }, asOf } }` with `verified + reported = total`, never a name, email, rank or badge, off by default and revocable; 404 `{"error":"This giving card is not available."}` when the referrer has not opted in at that placement or is unknown; 503 `{"error":"The giving card is unavailable right now."}` on failure; no dedicated rate limiter exists — state only what is live (D-153). State that `GET /api/giving-card/me` and `GET /api/giving-card/request/:requestId` stay signed-in and private. Keep every existing sentence and pin intact.
- **`client/public/robots.txt`** — add `Allow: /api/giving-card/link/`, `Allow: /api/giving-card/vanity/` and `Allow: /api/giving-card/profile/` with a comment naming the public giving-card read; keep `Disallow: /api/` and every existing rule; `/api/giving-card/me` and `/api/giving-card/request/` stay blocked (no allow matches them).
- **`scripts/llmsTxt.test.ts`** — add the three allows to the sorted `/api/` allow list (`:75-99`); add a red-first describe that both briefs name all three routes with the shape, `no-store`, 404, 503 and the private `/me` / `/request` boundary, and that existing D-443 pins stay green.
- **`scripts/robotsTxt.test.ts`** — add a pin: `crawlerMayRead("/api/giving-card/link/abc")`, `crawlerMayRead("/api/giving-card/vanity/acme/alias")` and `crawlerMayRead("/api/giving-card/profile/asha-r")` are true; `/api/giving-card/me`, `/api/giving-card/request/1`, `/api/giving-card/link`, `/api/giving-card/profile` and `/api/agent/v1/giving-card` stay false.
- **This packet** and its row file — row state only.

**Not in scope:** no runtime, server, API, route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy-text, legal-text or ranking-order change; no change to giving-card visibility, `Cache-Control`, `X-Robots-Tag`, the `/p`, `/fast` or `/refer` pages, or any other read.

## 10/10 precheck (D-437)

- **Any assistant, any public referrer card:** an assistant handed a public profile or referrer link finds the three giving-card reads in `llms.txt` and may fetch them politely; a non-opted-in referrer answers 404 and is never shown or compared.
- **Any crawler:** exact prefix allows open only the three public reads; `/api/giving-card/me`, `/api/giving-card/request/` and every other `/api/` path stay blocked.
- **Truth (D-153):** documents only the live shape, cache, states and the absence of a dedicated route limiter; no invented number, rank or badge.
- **No new cost or risk:** docs, robots allows and pins only; no route, provider, dependency, switch, money, privacy, login or ranking change.

## Acceptance

- Red-first: the new `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` pins fail on origin/main `0577fc5d9e` (both briefs lack the three routes, robots lacks the three allows and the sorted allow list lacks them) and pass after.
- `scripts/llmsTxt.test.ts` and `scripts/robotsTxt.test.ts` green; `pnpm check` and required CI on the exact head pass (D-082).
- Live readback once released: `GET https://skipwait.me/robots.txt` has the three giving-card allows and still `Disallow: /api/`; `llms.txt` and `llms-full.txt` name all three public reads with their shape and states; a live probe of `/api/giving-card/profile/zz-probe-none` still answers 404 `{"error":"This giving card is not available."}` with `cache-control: no-store`.
- No change to any route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text, ranking order or giving-card visibility.

## Sources

- Code on origin/main `0577fc5d9e`: `client/src/pages/goal/public-profile/GoalPublicProfile.tsx:197`; `client/src/pages/goal/links/GoalPrivateLinkLanding.tsx:88,110,122,124`; `client/src/components/giving-card/GivingCardPublic.tsx:18-20`; `server/givingCardRoutes.ts:371,408-415,417,427,437,447`; `server/profileRoutes.ts:208-220`; `shared/givingCard.ts:10-16,54-58,68`; `client/public/llms.txt`; `client/public/llms-full.txt`; `client/public/robots.txt`; `scripts/llmsTxt.test.ts:75-99`; `scripts/robotsTxt.test.ts:7-15`.
- Decisions: D-443, D-557, D-153, D-437, D-434, D-200, D-085, D-515.
- Rows: `1046-GIVING-card.json` (done), `95000-AGENT-ACT-giving-card.json` (done), `675000-AGENT-ACT-giving-card-request.json` (done), `2094-AGENT-READ-public-profile-drive-html` (owner); open PR #7809 (`AGENT-READ-profile-drive-llms`).
- Live probes, 2 Jan 2027 ~03:50 UTC: `/api/giving-card/link/zz-probe`, `/api/giving-card/vanity/acme/zz-probe`, `/api/giving-card/profile/zz-probe-none`, `/p/zz-probe-none`, `/llms.txt`, `/llms-full.txt`, `/robots.txt`.

## Status

- AGENT-READ-card: registered by CEO review (D-085, D-515 stand-in, agent readiness focus, D-443 Read half) on `docs/ceo-review-agent-read-card-20270102`. `todo`, no build yet.
- AGENT-READ-card: built — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 517c — 2027-01-02 — PR #8162; red-first pins (3 failed before), then `scripts/llmsTxt.test.ts` + `scripts/robotsTxt.test.ts` 166 passed and `pnpm check` green; docs, robots allows and pins only, no runtime change; live readback pending after release.
- AGENT-READ-card: done — 43c516c24a — DeepSeek · 0ef1 — 2027-01-02 — landing: merged latest origin/main; resolved the `llms-full.txt` conflict keeping main's six public-read bullets plus this task's giving-card bullet (same order as `llms.txt`); `scripts/llmsTxt.test.ts` + `scripts/robotsTxt.test.ts` 170 passed; row status set to done; landing waits the main-red fix (`shared/seekerAgents.ts` `AGENT_ERROR_CODE` missing `skippieSendScope`/`skippieAutoSend`).

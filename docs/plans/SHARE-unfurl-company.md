# SHARE-unfurl-company: share cards unfurl naming the company they were accepted at (#97)

| Field | Value |
|---|---|
| Task / tier | `SHARE-unfurl-company` / Tier 2 |
| Lane / branch | `share-unfurl-company` / `agent/queue/share-unfurl-company` |
| Packet | `docs/plans/SHARE-unfurl-company.md` |
| Checked | main `a934bb049`, D-1248 |
| Depends on | none |

## Why

P0 growth issue #97 (owner, 23 Sep 2026). `/fast` and `/refer` were fixed by D-475 and `/wall` has
its own card; `/share-card/:token` still answered the homepage card live (23 Dec 2026). A seeker
who shares an accepted referral's card should see the company they were accepted at named in the
unfurl, not the generic homepage card.

## What to build (`owns`)

- **`shared/inviteUnfurl.ts`**, **`shared/inviteUnfurl.test.ts`**, **`shared/inviteUnfurlPage.ts`**:
  add a share kind to the released invite unfurl. The token shell is hydrated with the card's
  company (listed name, else the domain) and the card's own honest line, with no referrer, seeker,
  role or note; a malformed token still 404s.
- **`server/inviteUnfurlStore.ts`**, **`server/inviteUnfurlShare.test.ts`**,
  **`server/inviteUnfurlRoutes.test.ts`**: resolve the share token to the accepted referral's
  company and card line, keeping the existing token rules and 404 for a malformed or unknown token.
- **`functions/share-card/[token].ts`**, **`scripts/shareCardFunction.test.ts`**: serve the
  company-named card for the share token, with the same honest line and no private facts.
- **This packet** and **`docs/plans/assignments.json`**: status and evidence only.

No other files are owned. No new scope, switch, environment key, MCP tool, schema, migration,
dependency, price, money, refund, login, identity, privacy or legal-text change.

## Acceptance

- A share card for an accepted referral unfurls naming the company (listed name, else the domain)
  and the card's own honest line, with no referrer, seeker, role or note.
- A malformed or unknown token still answers 404.
- The existing invite unfurl kinds (`/fast`, `/refer`, `/wall`) stay unchanged.
- Focused tests, `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass;
  required CI green on the exact head (D-082).

## Status

- SHARE-unfurl-company: todo — D-986 verification re-sync (fresh carrier; D-1209) — DeepSeek V4.1 Flash · 91f3 — 2026-12-24. Passed: [PR #4835](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/4835) (head `bd3a0b6af`, merged as `6a0fe88e1`) is an ancestor of live web/API `348742f87`, and its required checks (typecheck, unit shards, e2e shards, production build, queue gate) passed on that head; `shared/inviteUnfurl.test.ts`, `server/inviteUnfurlShare.test.ts`, `server/inviteUnfurlRoutes.test.ts` and `scripts/shareCardFunction.test.ts` pass 67/67 on main `fc2b667b0`. Live (24 Dec 2026): a well-formed unknown token at `/share-card/aaaaaaaaaaaaaaaa` answers 200 with the share-card preview head (`<title>Private referral link — skipwait.me</title>`, canonical and `og:url` `https://skipwait.me/share-card/aaaaaaaaaaaaaaaa`, `robots noindex, nofollow, noarchive`) so the old homepage card is gone (well-formed unknown tokens still serve the neutral preview and the app shows unavailable, as before); `/share-card/bogus` answers 404 with `x-robots-tag: noindex`; `GET /api/referral-share-cards/public/aaaaaaaaaaaaaaaa` answers 404; `GET /api/invite-unfurl?kind=share&token=…` answers the neutral `{available:false,company:null}`; `/fast/abc123`, `/refer/google/priya` and `/wall` previews are unchanged. Still unverified: the company-named preview for a real accepted-referral share card (listed name, else the domain, plus its honest line). No live accepted-referral share-card token is reachable signed out — creating one needs the seeker's session (`POST /api/referral-share-cards/:requestId`), the demo passwords live only in repository secrets, and no live QA mode creates a share card. That leg waits on the owner / a signed-in live QA run for a live token; nothing is left to build. Carrier moved to `agent/queue/share-unfurl-company-20261224` per D-1209 (#5357) so the picker does not re-issue this verification; the next session reports blocked rather than rebuilding.
- SHARE-unfurl-company: done — D-1248 — Claude Code · db76 — 2026-12-25.
  - **Build.** Merged and live: PR #4835 as `6a0fe88e1`, live API `15e0170d8`.
  - **Live checks:**
    - `GET /share-card/aaaaaaaaaaaaaaaa` answers the private card (`Private referral link — skipwait.me`, robots `noindex, nofollow, noarchive`, `og:url` set to the token address).
    - `/api/invite-unfurl?kind=share&token=…` answers `{"available":false,"company":null}`.
    - `/share-card/x` answers 404.
  - **Tests.** The company-named answer is proven by the row's 67 tests.
  - **What was not shown live.** It was never shown on a real card, because no screen has created a share card since commit `c8f99e4ae` (7 Oct 2026). That live leg moves to `SHARE-card-link` (packet `docs/plans/SHARE-card-link.md`). That row restores the seeker's link on the "Share the win?" card, and keeps the token stable across copies.

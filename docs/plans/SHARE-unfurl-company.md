# SHARE-unfurl-company: share cards unfurl naming the company they were accepted at

| Field | Value |
|---|---|
| Task / tier | `SHARE-unfurl-company` / Tier 2 |
| Lane / branch | `share-unfurl-company` / `agent/queue/SHARE-unfurl-company` |
| Depends on | none (extends the released `UNFURL-invite-release`, D-475) |
| Tracked issue | #97 (open, `growth` + `P0`, authored by the owner 2026-09-23) |
| Checked | main `c553897` (23 Dec 2026), live reads 23 Dec 2026, D-475, D-048-p3-links |

## Why

#97: the links SkipWait asks people to share unfurled as the generic homepage card. `/fast/:linkCode` and
`/refer/:companySlug/:vanityAlias` were fixed by the released invite unfurl (D-475) and `/wall` now carries its
own card. **`/share-card/:token` is still generic**, measured live 23 Dec 2026: a crawler request
(`facebookexternalhit/1.1`) to `/share-card/aaaaaaaaaaaaaaaa` returns `og:title` "Get referred by a verified
employee — skipwait.me" and `og:url` `https://skipwait.me/`, because `functions/share-card/[token].ts` serves the
bare token shell and never asks the API. The API's own `/share-card/:shareToken` page already renders per-card
tags, but the edge never routes to it.

## What to build (`owns`)

- **`shared/inviteUnfurl.ts`**: a fourth kind, `share` (token shape `[a-zA-Z0-9-]{16,64}`, the API's own), and
  the company schema's `slug` becomes optional because a share card's public payload carries only its domain.
  `inviteUnfurlPath("share")` → `/share-card/:token`. Render copy: title `Referral accepted at <Company> —
  skipwait.me`, description `A private referral request was accepted at <Company>. Shared voluntarily. No hiring
  outcome is implied.` (the card's own honest line; no referrer, seeker, role or note).
- **`shared/inviteUnfurlPage.ts`**: the `share` shell is `/token-share-card`, so a visitor still gets the app.
- **`server/inviteUnfurlStore.ts`**: read the card through the existing public reader
  (`getPublicReferralShareCard`, which already enforces active + post-approval + referrer employment), then name
  the listed directory company behind its domain, or the domain itself when the directory does not list it. A
  missing card stays neutral.
- **`functions/share-card/[token].ts`**: a well-formed token now hydrates the token shell through the existing
  unfurl page and falls back to the plain shell when the metadata read fails; a malformed token still answers 404.
- **Tests**: `shared/inviteUnfurl.test.ts` (descriptor + rendered tags), `server/inviteUnfurlShare.test.ts`
  (listed company, domain fallback, missing card), `server/inviteUnfurlRoutes.test.ts` (the new descriptor),
  `scripts/shareCardFunction.test.ts` (hydrated tags, shell fallback, malformed token).

No price, money, login, identity, privacy or ranking change; the preview carries only public facts already served
by `/api/referral-share-cards/public/:token` and the directory.

## Status

- SHARE-unfurl-company: in progress — Instinct · 23 Dec 2026 — branch `agent/queue/SHARE-unfurl-company`; the
  `share` unfurl kind, the store read, the Pages handler and their tests are built; focused suites green. Landing,
  deploy and the live crawler read remain.

# SHARE-unfurl-company: share cards unfurl naming the company they were accepted at (#97)

| Field | Value |
|---|---|
| Task / tier | `SHARE-unfurl-company` / Tier 2 |
| Lane / branch | `share-unfurl-company` / `agent/queue/share-unfurl-company` |
| Packet | `docs/plans/SHARE-unfurl-company.md` |
| Checked | main `47f63a607`, D-1125 |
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

- SHARE-unfurl-company: todo — registered by PR #4825; packet and branch slug repaired 23 Dec 2026
  so the queue validates (the row was added with an uppercase branch and no packet file).

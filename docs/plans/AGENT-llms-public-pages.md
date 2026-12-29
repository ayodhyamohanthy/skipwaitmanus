# AGENT-llms-public-pages: the files written for AI assistants omit two live public pages

**Registration only · 30 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-48000.md) · `agent/queue/agent-llms-public-pages` · no dependencies. Implementation needs a separate assignment.

**Human:** An assistant answering "how do I connect you to SkipWait?" or "how do I delete my SkipWait account?" reads `llms.txt` / `llms-full.txt` first; neither file links `/developers` (the MCP/API connection page) or `/account-deletion` (the public deletion page), so the agent brief does not send the person or the assistant to the page that has the steps.

## Evidence (30 Dec 2026, origin/main `0cc14672bb`; live reads)

- Live `GET https://skipwait.me/developers` HTTP 200, title `Developers — skipwait.me`, description "Connect an AI assistant with MCP or build with the skipwait.me API: personal tokens, your approval on every request, same rules and costs as people." (`shared/publicRoutes.ts:88`; listed in `sitemap-pages.xml`).
- Live `GET https://skipwait.me/account-deletion` HTTP 200, title `Delete your account — skipwait.me`, description "Delete your SkipWait account and its data yourself from Settings: what is deleted, what is kept, and how to get help if you cannot sign in." (`shared/publicRoutes.ts:96`; listed in `sitemap-pages.xml`).
- Live `GET https://skipwait.me/llms.txt` (75,393 bytes) and `GET https://skipwait.me/llms-full.txt` (65,604 bytes): 0 occurrences of `developers` and 0 of `account-deletion`.
- Source: `client/public/llms.txt:12-48` Public pages and Policies lists; `client/public/llms-full.txt:12-43` the same; neither has the two links. `scripts/llmsTxt.test.ts:37-42` only checks links stay outside robots Disallow; `:1376` the llms-full live-truth checks; no test names either page.
- Not covered (30 Dec 2026): searched rows, decisions and open pull requests for `llms` with `developers` / `account-deletion`; `AGENT-llms-full-routes` (D-9995), `AGENT-llms-full-truth` (D-1630), `AGENT-mcp-llms-truth` (D-1208), `AGENT-ACT-developer-apps` (row 1341) and `PUBLIC-reading-targets` (D-9996) did not add these links.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- Add these two bullets to the "Public pages" list in `client/public/llms.txt` and `client/public/llms-full.txt`:
  - `- [Developers](https://skipwait.me/developers): connect an AI assistant with MCP or build with the skipwait.me API; personal tokens, your approval on every request, same rules and costs as people`
  - `- [Delete your account](https://skipwait.me/account-deletion): delete your SkipWait account and its data yourself from Settings; what is deleted, what is kept, and where to get help if you cannot sign in`
- No price, no new claim, no private surface.
- Red-first test in `scripts/llmsTxt.test.ts`: both files link `https://skipwait.me/developers` and `https://skipwait.me/account-deletion`; the existing public-links rule stays. It fails before the copy change.

## Not in scope

No change to the pages, routes, API, server, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## Acceptance

- Red-first test fails before and passes after; `scripts/llmsTxt.test.ts` and `pnpm check` pass; docs-only build gate.
- Live readback after deploy: `GET https://skipwait.me/llms.txt` and `/llms-full.txt` contain both links.

## Sources

- Code on origin/main `0cc14672bb`: `shared/publicRoutes.ts:88,96`; `client/public/llms.txt:12-68`; `client/public/llms-full.txt:12-52`; `scripts/llmsTxt.test.ts:37-42,1376`.
- Live reads 30 Dec 2026: `/developers`, `/account-deletion`, `/llms.txt`, `/llms-full.txt`, `/sitemap-pages.xml`.
- Decisions: D-443, D-153, D-437, D-434, D-200, D-085, D-515, D-40000.

## Status

- AGENT-llms-public-pages: done — 9a4100e74f — DeepSeek · 0d4e — 2026-12-30 — branch `agent/queue/agent-llms-public-pages`: added the `Developers` (`/developers`) and `Delete your account` (`/account-deletion`) bullets to the Public pages list in `client/public/llms.txt` and `client/public/llms-full.txt`; red-first pin in `scripts/llmsTxt.test.ts` failed before and passes after (88/88); `pnpm check` passes; live readback of `/llms.txt` and `/llms-full.txt` pending deploy.

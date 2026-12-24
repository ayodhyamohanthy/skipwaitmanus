# AGENT-mcp-llms-truth: the public MCP says no agent acting API is open, and `/llms.txt` still states the retired referrer sign-in rule and scope names

| Field | Value |
|---|---|
| Task / tier | `AGENT-mcp-llms-truth` / Tier 2 |
| Lane / branch | `agent-mcp-llms-truth` / `agent/queue/agent-mcp-llms-truth` |
| Depends on | none (shares `client/public/llms.txt` with the todo agent rows `AGENT-ACT-data-export` / `AGENT-ACT-job-alerts`; whoever lands second merges current main and keeps both changes, D-309/D-314) |
| Tracked issue | none (measured live on 20 Dec 2026; D-443, D-153, D-178, D-444) |
| Checked | main `187afcc59`, live web `c4fc4ce79` / API `367d3d4c1`, D-780 |

## Why

D-443 (owner, Dec 2 2026): "our website platform app should be readable by agents llms chatbots not
only humans. agents if they cant interact with our website we are loosing sales. whatever a human can
do agents should be able to do it." The two surfaces an assistant reads before it decides what it can
do for a person are `GET /llms.txt` and the public MCP `how_it_works` tool
(`POST /api/mcp/public`). On live they contradict each other and the live website:

- **Live `POST https://skipwait.me/api/mcp/public` `tools/call` `how_it_works`** (20 Dec 2026, live API
  `367d3d4c1`) answers:
  - `assistants`: "This public server only reads. Acting for a person (sending, withdrawing or paying)
    happens only inside that person's own signed-in account. A public agent API for acting is not open
    yet."
  - `steps[1]`: "Sign in (email or a social sign-in) and send one private request …".
- **Live `GET https://skipwait.me/llms.txt`** documents the opposite, and the live site agrees with
  `llms.txt`: a signed-in member connects an assistant with OAuth 2.0 authorization code + PKCE
  (`/connect-assistant`, `POST /api/oauth/register`, `POST /api/oauth/token`), the authenticated
  `POST https://skipwait.me/api/mcp` exposes `search_jobs`, `list_my_requests`, `list_my_alerts`,
  `list_my_resumes` and `propose_ask`, a grant key reaches `/api/agent/v1/*`, and an agent "never acts
  as a referrer". Live `GET https://skipwait.me/.well-known/oauth-authorization-server` answers 200,
  and live `/developers` (1280/390, rendered) says: "Your assistant finds companies, drafts referrals,
  sends them with your approval or within a grant's limits when you turn on auto-send, withdraws
  requests, records progress, confirms the referral email, manages job alerts and answers your
  interested-in-you inbox."
- **The retired sentence is test-locked in the wrong place.** `scripts/llmsTxt.test.ts:57-65` requires
  that `llms.txt` NOT contain "A public agent API for acting is not open yet" or "only inside that
  person's own signed-in account", while `server/publicMcp.test.ts:304` still asserts `how_it_works`
  DOES contain "only inside that person's own signed-in account". So the llms.txt fix (D-178/D-444)
  never reached the public MCP tool, which every AI assistant calling the public endpoint reads first.
- **`llms.txt` line 9 still states the retired referrer sign-in rule:** `Employees ("referrers") sign in
  only with a one-time code sent to their work email. Referring is free.` The live referrer sign-in
  page (`/sign-in?intent=referrer`, 1280 and 390, rendered) offers **Use a passkey**, **Send sign-in
  code** and **Sign in with password instead**, and the founder-locked login rule (D-030) with D-406
  (the code email also carries a one-click link), D-494 (work-email password from the second sign-in;
  `PASSWORD_EVERYONE_ENABLED = true`), D-408/D-495 (work-email passkey, released) and D-057 says the
  same. The agent file tells assistants a referrer cannot sign in the way the site shows today.
- **`llms.txt` line 67 names the wrong grant scopes:** `A grant has scopes (read, draft and send)`.
  The grant schema accepts only `lookup`, `draft`, `send` (`shared/seekerAgents.ts:28` `AGENT_SCOPES`,
  `:75-80` `createAgentGrantInputSchema`; `server/seekerAgentRoutes.ts:2111-2127`), and an
  OAuth-connected grant is created `canLookup: true, canDraft: true, canSend: false`
  (`server/seekerAgentDeps.ts:187-212`). Live `/.well-known/oauth-authorization-server` and
  `/.well-known/oauth-protected-resource` advertise `scopes_supported: ["read", "draft"]`, and
  `POST /api/oauth/token` returns `scope: "read draft"` (`server/oauthRoutes.ts:55,60,136`), so an
  agent that follows `llms.txt` and asks for `read` on `POST /api/seeker/agents` is refused, and an
  MCP client sees different scope names from the grant it receives.

No open row or pull request covers this: `AGENT-PUBLIC-mcp` (done, D-443/D-448) built the public MCP
and its `how_it_works` text; `AGENT-ACT-*` rows add grant routes; `AGENT-ACT-data-export` (D-774) and
`AGENT-ACT-job-alerts` share `client/public/llms.txt` for their own lines; `AGENT-copy-auto-send-snapshot`
(todo) covers the `/developers` prerender snapshot only. No row corrects `how_it_works`, the two
stale `llms.txt` facts, or the OAuth metadata scope names.

## What to build (`owns`)

- **`server/publicMcp.ts`**:
  - `HOW_IT_WORKS.assistants` states what is live: this public server only reads; acting for a person
    (sending, withdrawing, replying in an accepted conversation, confirming, and the rest of the
    grant surface) happens only under that person's own live grant — OAuth 2.0 authorization code +
    PKCE through `/connect-assistant`, the authenticated `POST https://skipwait.me/api/mcp`, and
    `/api/agent/v1/*` — with approval by default, opt-in auto-send inside the grant's limits, and
    never as a referrer; point to `https://skipwait.me/llms.txt`. Remove "not open yet" and "only
    inside that person's own signed-in account".
  - `HOW_IT_WORKS.steps[1]` states the real seeker sign-in ways without a price: email (a one-click
    link and code, or a password) or a social account, then one private request.
  - `INSTRUCTIONS` keeps its read-only promise about this public endpoint and points acting at the
    person's own live grant (no claim that a request can only be made directly by the person).
  - Keep every existing key, the JSON shape, the no-price rule and the read-only tools unchanged.
- **`client/public/llms.txt`**:
  - Line 9: referrers sign in only with their work email — a one-time code (the same email carries a
    one-click sign-in link), a work-email passkey, or a work-email password set after the first
    sign-in — never a personal email or a social login; referring is free. No login rule change: the
    text states the existing founder-locked rule (D-030, D-406, D-408, D-494).
  - Line 67: the grant has scopes `lookup`, `draft` and `send`; an OAuth-connected assistant starts
    with `lookup` and `draft`, and a personal grant key can be created with `send` under `/agents`
    (approval by default, opt-in auto-send inside the grant's limits); keep the expiry (7 days by
    default, 30 at most), call-cap and per-grant-limit sentence unchanged.
- **`server/oauthRoutes.ts`**: the two metadata documents advertise `scopes_supported: ["lookup",
  "draft"]` (the scopes the OAuth-created grant actually holds) and the token response returns
  `scope: "lookup draft"`. Keep the consent, PKCE, expiry, allow-list, redirect and error behavior
  unchanged; no scope is added or removed.
- **`client/public/.well-known/oauth-authorization-server`** and
  **`client/public/.well-known/oauth-protected-resource`**: the Pages-served copies of the same two
  metadata documents (the `static discovery files` test in `server/oauthRoutes.test.ts` requires them
  to equal the API responses, and live `GET https://skipwait.me/.well-known/...` serves these files),
  so both advertise `scopes_supported: ["lookup", "draft"]` too. No other field changes.
- **Tests (red first):**
  - `server/publicMcp.test.ts`: replace the stale pin at `:304`; assert `how_it_works` describes the
    live OAuth/grant acting surface (and never says "not open yet" or "only inside that person's own
    signed-in account"), keeps the privacy, pricing-link, guarantee and no-price assertions.
  - `scripts/llmsTxt.test.ts`: pin the referrer sign-in sentence (work email only; one-time code/link,
    passkey, work-email password; never personal email or social login) and the scope names
    `lookup`, `draft`, `send`; refuse `read, draft and send`.
  - `server/oauthRoutes.test.ts`: update the token-scope assertion and pin `scopes_supported` in both
    metadata documents.

No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
legal-text change. The scope changes are response metadata only: OAuth still issues the same grant
(`lookup` + `draft`), and every authorization decision stays where it is today.

## 10/10 precheck (D-437)

- **Any assistant** calling the public MCP `how_it_works` or reading `/llms.txt` gets the same true
  facts as a person on `/developers` and the sign-in page: acting exists only under the person's own
  live grant and never as a referrer; the sign-in methods are the real ones; the scope names are the
  ones the API accepts.
- **Truth (D-153):** every sentence matches live behavior today; no claim of a capability that is not
  shipped; no price or currency amount; no private data.
- **Other inputs unchanged:** the public MCP stays read-only with the same three tools, schemas, rate
  limits and failures; OAuth consent, PKCE, expiry, allow-list and token issuance are unchanged.
- **Reversible and free:** copy, tests and two metadata strings; no new provider, dependency, table,
  key or paid service. Rollback is the previous commit.

## Acceptance

- Red-first `server/publicMcp.test.ts`, `scripts/llmsTxt.test.ts` and `server/oauthRoutes.test.ts`;
  affected public-MCP, llms, OAuth and developers suites pass; `pnpm check`, design-token audit,
  migration lint, deploy-trigger check and `pnpm build` pass; required CI green on the exact head
  (D-082).
- After deploy: live `POST https://skipwait.me/api/mcp/public` `how_it_works` no longer says "not open
  yet" and describes the grant surface; live `GET https://skipwait.me/llms.txt` states the real
  referrer sign-in methods and `lookup`, `draft`, `send`; live
  `GET https://skipwait.me/.well-known/oauth-authorization-server` and
  `/.well-known/oauth-protected-resource` answer `scopes_supported: ["lookup", "draft"]`, and
  `POST https://skipwait.me/api/oauth/token` answers `scope: "lookup draft"`.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy or
  legal-text change.

## Sources

- Live 20 Dec 2026 (web `c4fc4ce79`, API `367d3d4c1`): `POST https://skipwait.me/api/mcp/public`
  `tools/call` `how_it_works`; `GET https://skipwait.me/llms.txt` lines 9 and 67;
  `GET https://skipwait.me/.well-known/oauth-authorization-server` and
  `/.well-known/oauth-protected-resource`; rendered `/sign-in?intent=referrer` and `/developers`
  (1280 and 390).
- Main `187afcc59`: `server/publicMcp.ts:101-115`; `server/publicMcp.test.ts:299-305`;
  `scripts/llmsTxt.test.ts:56-65`; `client/public/llms.txt:9,67`; `shared/seekerAgents.ts:28,75-80`;
  `server/seekerAgentRoutes.ts:2111-2127`; `server/seekerAgentDeps.ts:187-212`;
  `server/oauthRoutes.ts:55,60,136`.
- D-443, D-153, D-178, D-444, D-494, D-408, D-406, D-030, D-141, D-437, D-434, D-200, D-085.

## Status

- AGENT-mcp-llms-truth: done — e16cc2ddd — new-provider-19/deepseekv4.1-flash-1214 · 4251 — 2026-12-20 — branch agent/queue/agent-mcp-llms-truth. Public MCP `how_it_works` (`assistants`, `steps[1]`) and `initialize` instructions state the live grant acting surface and the real seeker sign-in ways; `llms.txt` line 9 states the founder-locked referrer sign-in rule and line 67 the `lookup`, `draft`, `send` scopes; OAuth metadata (API and static `.well-known`) advertises `lookup` and `draft` and the token response returns `lookup draft`. Red-first tests in `server/publicMcp.test.ts`, `scripts/llmsTxt.test.ts` and `server/oauthRoutes.test.ts` (65 pass); `pnpm check`, token audit, migration lint, deploy triggers, `pnpm build` and scope-check (10 owned paths) pass; full vitest 25,703 passed / 4 failed (3 known macOS script flakes and one parallel timeout, passing alone or on main). Live readback pending the merge and deploys.

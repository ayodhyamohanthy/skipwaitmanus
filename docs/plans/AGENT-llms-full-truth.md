# AGENT-llms-full-truth: the served /llms-full.txt still carries four retired claims that llms.txt already fixed

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1367.md) · `agent/queue/agent-llms-full-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** Someone asks an AI assistant to help them get a job referral and the assistant fetches the site's own llms files. `/llms.txt` states the live rules. Its companion `/llms-full.txt`, served at the same site root, still says a referrer signs in only with a one-time code, that acting for a person is closed outside a signed-in account, and that an agent grant has the scopes `read` and `draft`. Each one is the opposite of what the live site and the owner's locked rules say (D-030/D-406/D-494/D-408, D-178/D-444).

## Evidence (27 Dec 2026; origin/main `bea7cf5bb`; live `https://skipwait.me`, read ~17:55Z)

- **Live `GET https://skipwait.me/llms-full.txt`** answers `200`, `10,166` bytes and is byte-identical to `client/public/llms-full.txt` on main. Its stale statements:
  - `client/public/llms-full.txt:9` — `Employees ("referrers") sign in only with a one-time code sent to their work email. Referring is free.`
  - `:47` — `Acting for a person (sending, withdrawing or paying for a referral request) happens only inside that person's own signed-in account. An agent never gets more access than the person it acts for, and never acts as a referrer.`
  - `:50` — `... A grant has scopes (read and draft), an expiry (7 days by default, 30 at most) ... A grant key also reaches the authenticated REST surface /api/agent/v1/* (/me, /requests, /companies, /prices, /drafts, /drafts/<id>/send-request). ...`
  - `:57` — `... It waits, nothing is spent, and it is delivered when one can.`
  - `:58` — `How do employees sign in? With a one-time code sent to their work email. Referring is free.`
- **Live truth.** `GET https://skipwait.me/llms.txt` on the same origin states the corrected lines:
  - `:9` — `Employees ("referrers") sign in only with their work email: a one-time code (the same email carries a one-click sign-in link), a work-email passkey, or a work-email password set after the first sign-in — never a personal email or a social login. Referring is free.`
  - `:51` — `Acting for a person happens only under that person's own live grant (the person can pause or revoke it under /agents): ...`
  - `:67` — `... A grant has scopes lookup, draft and send (an OAuth-connected assistant starts with lookup and draft; a personal grant key created under /agents can include send), an expiry (7 days by default, 30 at most) ...` and the current `/api/agent/v1/*` route list.
  - `GET https://skipwait.me/.well-known/oauth-authorization-server` answers `200`; `POST https://skipwait.me/api/mcp/public` `how_it_works` answers `Acting for a person ... happens only under that person's own live grant: OAuth 2.0 authorization code + PKCE through https://skipwait.me/connect-assistant, the authenticated POST https://skipwait.me/api/mcp, and https://skipwait.me/api/agent/v1/* — with approval by default, opt-in auto-send inside the grant's limits, and never as a referrer.`
- **How the drift happened.** `AGENT-mcp-llms-truth` (D-780, 20 Dec 2026) rewrote `client/public/llms.txt` lines 9 and 67 and the public MCP `how_it_works`, and added truth pins in `scripts/llmsTxt.test.ts` (`:64` forbids `only inside that person's own signed-in account`; `:73-77` requires the passkey and work-email-password ways and forbids `sign in only with a one-time code sent to their work email`). The test reads only `client/public/llms.txt` (`scripts/llmsTxt.test.ts:7`), and nothing reads `llms-full.txt`. `git log -1 -- client/public/llms-full.txt` is `8c1cfedc2` (22 Dec 2026), so it still carries the pre-D-780 sentences while `llms.txt` was corrected in `2188e0d65`.
- **Code anchors.** `shared/seekerAgents.ts:28` `AGENT_SCOPES = ["lookup", "draft", "send"]`; `scripts/llmsTxt.test.ts:7` reads only `client/public/llms.txt`; `client/public/llms.txt:9,51,67` carry the corrected sentences.
- **Not covered.** No row in `docs/plans/rows/` and no open pull request owns or edits `client/public/llms-full.txt` for truth (checked 27 Dec 2026 on main `bea7cf5bb`; the only rows naming it are done SEO/I18N rows that added its links). `AGENT-mcp-llms-truth` (D-780) is done and owned `client/public/llms.txt`, `scripts/llmsTxt.test.ts` and `server/publicMcp.ts` only. `AGENT-ACT-skippy` (D-1346, todo) owns `client/public/llms.txt` for its Skippy line only.

## What to build (`owns`)

- **`client/public/llms-full.txt`** — replace the stale statements with the same live truth `client/public/llms.txt` states, using its wording as the source:
  - line 9 and the FAQ line 58: the founder-locked referrer sign-in rule (work email only: one-time code whose email carries the one-click link, work-email passkey, work-email password from the second sign-in; never a personal email or social login);
  - line 47: the live-grant acting sentence (`Acting for a person happens only under that person's own live grant (the person can pause or revoke it under /agents): ...`);
  - line 50: grant scopes `lookup`, `draft` and `send` (an OAuth-connected assistant starts with `lookup` and `draft`; a personal grant key created under `/agents` can include `send`) and the current `/api/agent/v1/*` surface — copy `client/public/llms.txt:67` rather than inventing a list;
  - line 57: the waiting-request sentence `client/public/llms.txt` uses (`... it reaches the first employee there who verifies a work email.`).
  - Keep the headings, order and every true sentence; no price, private surface or employer name.
- **`scripts/llmsTxt.test.ts`** — read both `client/public/llms.txt` and `client/public/llms-full.txt` and run the shared truth pins over both: the retired sentences (`sign in only with a one-time code sent to their work email`, `only inside that person's own signed-in account`, `scopes (read and draft)`) are absent from both files; the required facts (work-email passkey, work-email password, one-time code + one-click link, `lookup`, `draft`, `send`) are present in both. Keep every existing `llms.txt` pin and the robots/shape pins green.
- **`docs/plans/AGENT-llms-full-truth.md`** and its row file **`docs/plans/rows/1630-AGENT-llms-full-truth.json`** — row state only.

Not in scope: `client/public/llms.txt` (D-780's pins stay as they are; `AGENT-ACT-skippy` edits it for its own line), `server/publicMcp.ts`, OAuth routes, sign-in code, any page copy, API, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** both served llms files state the live referrer sign-in rule, the live grant acting surface and the real scope names; no assistant-facing sentence contradicts a locked rule.
- **Any entry:** an assistant fetching `/llms.txt` or `/llms-full.txt` gets the same facts; crawlers get the same public shape.
- **Failures stay honest:** no runtime path, message or state changes.
- **No side effects:** text and tests only; no API, schema, switch or permission change.

## Acceptance

- Red-first: the added `llms-full.txt` assertions fail on main `bea7cf5bb` (the three retired sentences are present there) and pass after the edit; `scripts/llmsTxt.test.ts` and `pnpm check` pass on the branch merged with latest main.
- After release, `GET https://skipwait.me/llms-full.txt` carries the corrected referrer sign-in rule, live-grant acting sentence and `lookup`, `draft`, `send` scope names, and `GET https://skipwait.me/llms.txt` is unchanged.
- Required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- Live reads 27 Dec 2026 ~17:55Z: `GET https://skipwait.me/llms-full.txt` (`200`, 10,166 bytes, identical to repo), `GET https://skipwait.me/llms.txt`, `GET https://skipwait.me/.well-known/oauth-authorization-server` (`200`), `POST https://skipwait.me/api/mcp/public` `how_it_works`.
- Code on main `bea7cf5bb`: `client/public/llms-full.txt:9,47,50,57,58`; `client/public/llms.txt:9,51,67`; `scripts/llmsTxt.test.ts:7,64,73-77`; `shared/seekerAgents.ts:28`.
- History: `8c1cfedc2` (`llms-full.txt` last change), `2188e0d65` (`llms.txt` corrected, D-780), D-780 decision.
- D-443, D-780, D-153, D-437, D-434, D-200, D-178, D-444, D-494, D-408, D-406, D-030, D-085, D-515.

## Status

- AGENT-llms-full-truth: done — DeepSeek V4.1 Flash 1214 · 70a5 — 2026-12-28 — branch agent/queue/agent-llms-full-truth, [PR #6188](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/6188) merged as `c9708e674`: `client/public/llms-full.txt` lines 8, 9, 47, 50, 57 and 58 brought to `llms.txt`'s live truth (referrer sign-in rule, live-grant acting sentence, `lookup`/`draft`/`send` scopes and `/api/agent/v1/*` list, waiting-request sentence); red-first `llms-full.txt (D-1367)` pins in `scripts/llmsTxt.test.ts` (3 failed before, 77 passed after); `pnpm check` 0; required checks green on the exact head. Live readback verified 2026-12-28 ~22:24Z: `GET https://skipwait.me/llms-full.txt` lines 8, 9, 47, 50, 57 and 58 carry the corrected truth and 0 matches remain for the three retired sentences.

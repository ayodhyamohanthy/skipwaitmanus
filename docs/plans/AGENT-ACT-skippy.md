# AGENT-ACT-skippy: an agent acting for a seeker cannot use the live Skippy assistant

**Registration only · 27 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-1346.md) · `agent/queue/agent-act-skippy` · `syncedTo: D-1346` · no dependencies. Implementation needs a separate assignment.

**Human:** A signed-in seeker opens Skippy from the account menu or `/explore`, and their agent acting on the same account's grant cannot read the Skippy session or send a turn — the routes are session-only and the grant API has no Skippy route.

## Evidence (27 Dec 2026; main `8851f97b8`; live web/API `d0864f95f`)

**Skippy is live for every signed-in account (D-140, D-136):**

- `wrangler.jsonc:134-135`: `"SKIPPIE_SEEKER_ENABLED": "true"`, `"SKIPPIE_SEEKER_USER_IDS": "all"` — `skippieSeekerAllowed` (`server/skippieSeekerRoutes.ts:221-230`) opens the assistant to every signed-in account.
- `client/src/App.tsx:281` routes `/skippy` to `Skippy`; the account menu links it (`client/src/components/AccountMenu.tsx:105-109,225`) and `/explore` links it (`client/src/pages/explore/SkippyEntry.tsx:13`). `GET https://skipwait.me/skippy` answers `200`.
- The page's calls: `client/src/pages/goal/skippy/GoalSkippy.tsx:115` (`GET /api/skippie/state`), `:63` (`POST /api/skippie/turn`), `:198` (`POST /api/skippie/cards/:id/approve`).

**The person routes are session-only:**

- `server/skippieSeekerRoutes.ts:94-107` `gate()` resolves the browser session (`deps.resolveIdentity(req)`); signed out it answers `401 {"error":"Sign in to continue"}`, and while the flag is off or the account is not in the allow-list it answers `404 {"error":"Not found"}`.
- `:109` `GET /api/skippie/access`; `:128` `GET /api/skippie/state` answers `publicSession(session)`, the person's owned resumes, the daily cap (`SKIPPIE_SEEKER_DAILY_CAP = 20`, `shared/skippieSeeker.ts:23`); `:136` `POST /api/skippie/turn` accepts the `turnSchema` / `SkippieTurn` kinds (`server/skippieSeeker.ts:62-76`: `text`, `choose_resume`, `consent`, `submit_note`, `confirm_suggested_note`, `tailor_start`, `tailor_skip`, `tailor_skill`, `tailor_build`, `tailor_approve`, `confirm_send`, `buy_referrals`, `confirm_referrals`, `restart`), enforces the daily and global caps (`shared/skippieSeeker.ts:23-24`) and advances the state machine `advanceSkippieSeeker` (`server/skippieSeeker.ts`, deps `:43-60`), which can create a real ask through `createAsk` and record the same activity as the ask form; `:171` `POST /api/skippie/cards/:id/approve` approves one one-use money card through the same banded checkout, gated by `SKIPPIE_PURCHASE_ENABLED` (not set in `wrangler.jsonc`, so off today).
- The session map, caps, money-card store and turn handler live inside `registerSkippieSeekerRoutes` (`server/_core/index.ts:561-566`), with the banded checkout wiring passed in at `:559-570`.

**The agent surface today:**

- `server/seekerAgentRoutes.ts` carries 138 `/api/agent/v1/*` route registrations and none is a Skippy route: `grep -ci skippie` over `server/seekerAgentRoutes.ts`, `server/seekerAgentDeps.ts` and `shared/seekerAgents.ts` is 1, 0 and 0 (the one hit is the file header comment at `:3` about `SKIPPIE_AGENT_ENABLED`, the grant API switch itself). `client/public/llms.txt` mentions Skippy zero times; `:67` lists the grant REST surface with no Skippy route.
- Sibling rows cover other AI and read surfaces (`AGENT-ACT-ask-draft`, `AGENT-ACT-quote`, `AGENT-ACT-reasons-coach`, `AGENT-ACT-smart-pitch`, `AGENT-ACT-resume-autofill`, `AGENT-ACT-resume-upload`), none covers Skippy.

**Live probes, 27 Dec 2026, `https://skipwait.me`, with a well-formed unknown `swa_…` grant key (64 hex) as the Bearer token:**

| Call | Answer |
|---|---|
| `GET https://skipwait.me/api/skippie/state` (no auth) | `401 {"error":"Sign in to continue"}` (route live, session-only) |
| Same with `Authorization: Bearer swa_<64 hex>` | `401 {"error":"Sign in to continue"}` (grant bearer refused) |
| `POST https://skipwait.me/api/skippie/turn` (same Bearer) | `401 {"error":"Sign in to continue"}` (session-only) |
| `POST https://skipwait.me/api/skippie/cards/1/approve` (same Bearer) | `401 {"error":"Sign in to continue"}` (session-only; the purchase gate comes after sign-in) |
| `GET https://skipwait.me/api/agent/v1/skippie` (same Bearer) | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/skippie/state` (same Bearer) | `404 {"error":"Not found"}` (no agent route) |
| `GET https://skipwait.me/api/agent/v1/me` (same Bearer) | `401 {"error":"This agent key is not valid"}` (control: the bearer reaches the grant surface) |

**Not covered:** the board (`docs/plans/rows/`, 1,626 row files on main `8851f97b8`) and open pull requests checked 27 Dec 2026 show no row or PR for an agent Skippy path; of the 58 `AGENT-ACT-*` rows none names Skippy. The Skippy product rows (`SKIPPY-*`) are all done and cover the person surface only.

## What to build (`owns`)

- **`server/skippieSeekerRoutes.ts`** — factor the per-person Skippy session map, the daily caps, the resolve-resumes read and the turn handler into one shared surface (for example an exported `createSkippieSurface(...)` returning `{ gate, stateOf, turnOf, approveCardOf }`) that both the four person routes and the new agent routes call. Same `advanceSkippieSeeker` state machine, same `SkippieSeekerDeps`, same `SKIPPIE_SEEKER_ENABLED` + allow-list gate, same session map (a person and their agent see one conversation), same audit events and ask-creation path. Keep the person's routes, status codes, copy, caps and money-card flow unchanged.
- **`shared/seekerAgents.ts`** — strict response and error contracts for the agent routes (`GET` answer: the same `publicSession` shape, owned resumes and daily cap as `GET /api/skippie/state`; `POST` body: the same `SkippieTurn` kinds as `turnSchema`, validated strictly), plus `AGENT_ERROR.skippie*` sentences (for example `skippieUnavailable`, `skippieTurnInvalid`, `skippieCapped`). No new scope name; the route needs any live grant, like the sibling read/act routes.
- **`server/seekerAgentDeps.ts`** — add one `skippie` dependency wired to the same shared surface and the same `createSkippieSeekerDeps` the person route uses, with `enabled: () => process.env.SKIPPIE_SEEKER_ENABLED === "true"` and the same allow-list predicate (`skippieSeekerAllowed`).
- **`server/seekerAgentRoutes.ts`** — add:
  - `GET /api/agent/v1/skippie` — the grant owner's own Skippy state (`session`, owned resumes, daily cap); 404 while Skippy is off or the account is not allowed; never another person's session or resume;
  - `POST /api/agent/v1/skippie/turn` — one `SkippieTurn`, behind the same daily caps; the state machine's own consent, confirmation and purchase rules stay exactly as the person route enforces them (an agent can never skip a `consent` or `confirm_send` turn, and `buy_referrals` / card approval keep the `SKIPPIE_PURCHASE_ENABLED` gate and the provider-hosted checkout — no card data, no payment outside the person's approval);
  - both behind `deps.enabled()` (404 off), the existing `agentGuard` and an explicit route-level limiter (like `agentActLimit`); record one audit event (`agent.skippie_state`, `agent.skippie_turn` with the turn kind, outcome, never text or note content) and keep the person's activity events unchanged.
- **`server/seekerAgentSkippy.test.ts`** (new, red first): state read returns the owner's session; every turn kind validates and advances the same state machine as the person route; an unknown kind or malformed body answers 400; the daily cap answers 429; the flag off or the account not allowed answers 404 before identity or store work; revoked, expired and paused grants and over-cap calls are refused as sibling agent routes refuse them; the person's session is the same state and the person's routes are unchanged; no response carries another person's resume, note text or card, and audit detail names only the turn kind; the money-card approval stays unavailable while `SKIPPIE_PURCHASE_ENABLED` is off.
- **`client/public/llms.txt`** (`:67` grant REST surface and the acting sentence) — name that an assistant can read the grant owner's Skippy state and send a Skippy turn; **`scripts/llmsTxt.test.ts`** — pin the new route line.
- **This packet**, **`docs/plans/tasks/1497-AGENT-ACT-skippy.json`** and **`docs/plans/rows/1621-AGENT-ACT-skippy.json`** — row state only.

Not in scope: the person's `/skippy` UI or copy, the state machine's product rules, Skippy's admin surface, a second session store or state machine, any new feature, schema, migration, switch, environment key, dependency, price, money-movement, refund, login-rule, identity, privacy, legal-text or ranking-order change.

## 10/10 precheck (D-437)

- **Any signed-in seeker and their agent, desktop and phone:** the agent sees the same Skippy session and can advance the same turns the person sees on `/skippy`; an agent never sees another account's session, resumes or card.
- **Empty, error, offline:** no session yet reads as a fresh `publicSession`; malformed turn → 400; cap → 429 with the person's own sentence; switch/allow-list off → 404; grant refused → 401/403 as sibling routes answer.
- **Truth (D-153):** the agent's answer is the same strict state and the same state machine answers as the person's route; nothing claims a referral or outcome is bought or guaranteed.
- **Money (D-178, D-428, D-457):** the money-card approve path stays behind its purchase switch and the same provider-hosted checkout; the agent never stores card data and never pays outside the person's approved card.
- **Accessibility, screen reader, keyboard:** no visible UI change.

## Acceptance

- Red-first `server/seekerAgentSkippy.test.ts` fails before the change and passes after; the focused suites (`server/skippieSeeker.test.ts`, `scripts/llmsTxt.test.ts`, the seeker-agent route tests) pass.
- Live after deploy with a live grant for a test account: `GET https://skipwait.me/api/agent/v1/skippie` answers the person's same state; `POST https://skipwait.me/api/agent/v1/skippie/turn` with a `text` turn answers like the person route; with an unknown `swa_` key the routes answer `401 This agent key is not valid`; with no auth `401`.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs`, `pnpm build` and the full test run on the branch merged with latest main pass; required CI green on the exact head (D-082).
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- `docs/AGENT_READY.md` §2 (D-443); D-140, D-136, D-141, D-178, D-528, D-437, D-434, D-153, D-200, D-085.
- Code on main `8851f97b8`: `wrangler.jsonc:134-135`; `client/src/App.tsx:281`; `client/src/components/AccountMenu.tsx:105-109,225`; `client/src/pages/explore/SkippyEntry.tsx:13`; `client/src/pages/goal/skippy/GoalSkippy.tsx:63,115,198`; `server/skippieSeekerRoutes.ts:94-107,109,128,136,171,221-230`; `server/skippieSeeker.ts:43-60,62-76`; `shared/skippieSeeker.ts:23-24`; `server/_core/index.ts:561-570`; `server/seekerAgentRoutes.ts` (133 `/api/agent/v1/*` registrations, none for Skippy); `server/seekerAgentDeps.ts`; `shared/seekerAgents.ts:969` (`AGENT_ERROR`); `client/public/llms.txt:67`.
- Live probes 27 Dec 2026 (`https://skipwait.me`, live API `d0864f95f`).

## Status

- AGENT-ACT-skippy: in progress — new-provider-13/deepseek/deepseek-v4.1-flash-1214-fre · 2067 — 2026-12-27 — branch agent/queue/agent-act-skippy

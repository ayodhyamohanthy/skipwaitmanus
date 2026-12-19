# AGENT-copy-auto-send: the agent pages still promise the assistant never sends on its own while opt-in auto-send is live (D-153, D-444)

| Field | Value |
|---|---|
| Task / tier | `AGENT-copy-auto-send` / Tier 2 |
| Lane / branch | `agent-copy-auto-send` / `agent/queue/agent-copy-auto-send` |
| Depends on | none |
| Tracked issue | none open |
| Checked | main `7f0023dd5` (live web and API `2f889486a`, 2026-12-19), D-711 |

## Why

D-153 (writing rule, frozen) says names, CTAs and benefit wording state the actual action, outcome and cost
plainly, and promise only what works today. D-444 (owner, Dec 2 2026) made a seeker's agent able to apply
for referrals on its own: `SKIPPY-7` opt-in auto-send is built and live, and `SKIPPIE_AGENT_AUTOSEND_ENABLED`
is `"true"` in `wrangler.jsonc:87-89` beside `SKIPPIE_AGENT_ENABLED=true` and `SKIPPIE_AGENT_USER_IDS=all`,
forwarded to the container by `src/worker.ts:29`. The agent REST surface also grew past "look up, draft and
track replies": `POST /api/agent/v1/drafts/:id/send-request`, `/requests/:id/withdraw`, `/progress`,
`/reconfirm`, `/confirm-referred`, `/job-alerts`, `/interests` and the pre-accept clarification routes are
live behind the same grant (`client/public/llms.txt` documents them).

The live agent pages still promise the opposite:

- Signed-out `/agents` (`GoalAgents.tsx:180`, live 19 Dec 2026): "Give your own AI assistant limited,
  expiring access. It may look up companies and prices, draft referrals, and with the send permission ask
  you to approve a send. **It never sends on its own** and never buys referrals or plans." The signed-out
  next step (`:139`) says "It cannot send or buy referrals." The create form (`:143`) says "With the send
  permission it can ask you to approve a send; **it never sends on its own**", and the send scope checkbox
  (`:145`) says "Ask me to approve a send (**never sends on its own**)". The same page then offers
  "Turn on auto-send" (`:160`) and its confirm dialog says "Your assistant will send referral requests
  without asking you each time, within this grant's limits" (`:165`).
- `/developers` (`GoalDevelopers.tsx`, live 19 Dec 2026): "You approve every send." (`:42`), "Every ask it
  drafts waits for your approval." (`:44`), "You approve every ask before it is sent" (`:24`) and "each
  referral is sent only after you approve it." (`:77`). It also says "Your assistant finds companies,
  drafts asks and tracks replies." (`:42`) and "Personal tokens — ... Same tools, same limits." (`:20`),
  which understate the live grant REST surface and its `send` scope.
- Signed-in `/assistants` (`ConnectionPanels.tsx:20`): "You stay in control: **Always ask before a referral
  is sent.** Always ask before referrals are spent." The `/connect-assistant` consent screen
  (`GoalConnectAssistant.tsx:21`) labels the send scope "Send a referral — **only after you approve each
  one**". The `/assistants` heading (`GoalAssistants.tsx:14`) says "You stay in control of every referral."

Live evidence, 19 Dec 2026 (web and API `2f889486a`):

| Page | Live text |
|---|---|
| `GET https://skipwait.me/agents` (signed out) | "It may look up companies and prices, draft referrals, and with the send permission ask you to approve a send. It never sends on its own and never buys referrals or plans." |
| `GET https://skipwait.me/developers` | "You approve every send." · "Every ask it drafts waits for your approval." · "You approve every ask before it is sent" · "each referral is sent only after you approve it." |
| `GET https://skipwait.me/assistants` (signed out) | "You stay in control of every referral." (the signed-in control panel adds "Always ask before a referral is sent.") |

Code facts on `7f0023dd5`:

- `wrangler.jsonc:87-89` sets `SKIPPIE_AGENT_ENABLED: "true"`, `SKIPPIE_AGENT_USER_IDS: "all"` and
  `SKIPPIE_AGENT_AUTOSEND_ENABLED: "true"`; `src/worker.ts:29` forwards `SKIPPIE_AGENT_AUTOSEND_ENABLED`.
- `server/seekerAgentRoutes.ts:1314` runs the approval automatically when `autoSendOn() && grant.autoSend`;
  `GET /api/seeker/agents` returns `autoSendAvailable: true` (`:1421`) and `GoalAgents.tsx:155-160` renders
  "Turn on auto-send" for a grant with the `send` scope.
- `client/src/pages/seekerAgents.test.tsx:97-98,165`, `client/src/pages/goal/developers/developersGoal.test.tsx:98`
  and `client/src/pages/goal/assistants/retirement.behavior.test.tsx:75-76,206` pin the stale sentences, so a
  copy fix must update those pins to the truthful wording.
- No open row or pull request covers this (`AGENT-release` is the release proof row; `A11Y-developers-code-region`
  is the code-block keyboard fix; `COPY-referral-words` and `COPY-credit-words-public` are seeker copy).

What a seeker hits: a person reads on `/agents` and `/developers` that their assistant can never send on its
own, then the same `/agents` page offers "Turn on auto-send" and the confirm dialog says it will send without
asking. A person who wants an assistant that never sends without a tap is told the wrong thing about what the
grant does; a person who wants auto-send is told it does not exist. D-153 makes that a defect.

## What to build (`owns`)

- **`client/src/pages/goal/agents/GoalAgents.tsx`**: make every sentence truthful about opt-in auto-send.
  - The signed-out next step (`:139`), the create-form intro (`:143`), the send scope checkbox (`:145`) and
    the page description (`:180`) say that with the send permission the assistant can ask the person to
    approve a send, and that the person can opt in to auto-send within the grant's limits; it never buys
    referrals or plans. Remove "never sends on its own" and "It cannot send or buy referrals" as universal
    claims (for example: "With the send permission it can ask you to approve a send, or send within the
    grant's limits when you turn on auto-send. It never buys referrals or plans.").
  - Keep the auto-send confirm dialog (`:164-166`) and the "Turn on auto-send" control unchanged; they are
    already truthful.
  - Update the stale "Draft-only" file comment (`:13`).
- **`client/src/pages/goal/developers/GoalDevelopers.tsx`**: replace the four universal approval claims
  (`:24`, `:42`, `:44`, `:77`) with the live rule: a proposed ask waits for the person's approval, and a
  grant with the `send` scope can send directly when the person turns on auto-send within that grant's
  limits. Make the capability sentence truthful about the live grant REST surface (look up companies and
  prices, draft, send, withdraw, record progress, confirm the referral email, manage job alerts and answer
  the "Interested in you" inbox — the routes listed in `client/public/llms.txt`), and correct "Same tools,
  same limits" if it implies the REST surface has only the five MCP tools (the MCP tools stay read plus
  `propose_ask`; the grant REST surface has the extra routes). Keep the MCP tools table and quick start
  unchanged.
- **`client/src/pages/goal/assistants/ConnectionPanels.tsx`**: replace "Always ask before a referral is
  sent." with the truthful rule (for example: "Ask before a referral is sent unless you turn on auto-send
  for that grant, within its limits."). Keep "Always ask before referrals are spent." only if it stays true
  (auto-send spends inside the grant's limits; state that plainly, e.g. "Spending stays inside the grant's
  limits; it never buys referrals or plans.").
- **`client/src/pages/goal/assistants/GoalConnectAssistant.tsx`**: update the send scope label (`:21`) so it
  no longer says "only after you approve each one" (for example: "Send a referral — with your approval, or
  within the grant's limits when you turn on auto-send").
- **`client/src/pages/goal/assistants/GoalAssistants.tsx`**: only if the heading "You stay in control of
  every referral." still implies per-send approval after the other edits; otherwise leave it unchanged.
- **`client/src/pages/seekerAgents.test.tsx`**, **`client/src/pages/goal/developers/developersGoal.test.tsx`**
  and **`client/src/pages/goal/assistants/retirement.behavior.test.tsx`** (and
  **`retirement.test.tsx`** if its signed-out string changes): update the pinned strings to the new truthful
  wording and add assertions that the old "never sends on its own" / "You approve every send" / "Always ask
  before a referral is sent" / "only after you approve each one" sentences are gone.
- **This packet**: Status line and evidence.
- **`docs/plans/assignments.json`**: row state only.

No other files are in this row. No schema, migration, route, API, switch, environment key, dependency,
price, money, refund, login, identity, privacy or legal-text change. The auto-send behaviour, grant limits,
pause/revoke and approval queue stay unchanged.

## 10/10 precheck (D-437)

- **Any seeker who connects an assistant**, keyboard and screen-reader users included: the agent pages say
  what the grant can do today — ask for approval, or send within the grant's limits when the person turns on
  auto-send — and never promise a per-send approval that auto-send skips.
- **Truth:** every sentence matches the live switch (`SKIPPIE_AGENT_AUTOSEND_ENABLED=true`), the live grant
  REST surface and the live `/agents` auto-send control; the old universal claims are removed and pinned
  absent.
- **Money and timers:** no behaviour change; the copy states that auto-send spends inside the grant's limits
  and never buys referrals or plans, matching the confirm dialog and the server.
- **Failure stays honest:** no new state; the existing loading, error, offline and signed-out states keep
  their behaviour.
- **Privacy:** no data change; the copy names no person, email or employer.

## Acceptance

- Red-first tests in the three client suites fail before the copy change (old sentences pinned present) and
  pass after; the affected client suites (`seekerAgents`, `developersGoal`, `retirement.behavior`,
  `retirement`, `GoalAgents`/`GoalDevelopers` neighbours) stay green.
- `pnpm check`, `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`,
  `node scripts/check-deploy-triggers.mjs` and `pnpm build` pass on the branch merged with current `main`.
- Required CI green on the exact head; after deploy, live `/agents`, `/developers` and `/assistants` show
  the truthful wording and none of the old universal claims.
- No schema, migration, route, API, switch, environment key, dependency, price, money, login, identity,
  privacy or legal-text change.

## Sources

- Live reads 2026-12-19 (web and API `2f889486a`): `GET https://skipwait.me/agents`,
  `GET https://skipwait.me/developers`, `GET https://skipwait.me/assistants`.
- `client/src/pages/goal/agents/GoalAgents.tsx:13,139,143,145,155-166,180`;
  `client/src/pages/goal/developers/GoalDevelopers.tsx:20-24,42,44,77`;
  `client/src/pages/goal/assistants/ConnectionPanels.tsx:20`;
  `client/src/pages/goal/assistants/GoalConnectAssistant.tsx:21`;
  `client/src/pages/goal/assistants/GoalAssistants.tsx:14`;
  `client/src/pages/seekerAgents.test.tsx:97-98,165`;
  `client/src/pages/goal/developers/developersGoal.test.tsx:98`;
  `client/src/pages/goal/assistants/retirement.behavior.test.tsx:75-76,206`;
  `wrangler.jsonc:87-89`; `src/worker.ts:29`; `server/seekerAgentRoutes.ts:1314,1421`;
  `client/public/llms.txt:67`.
- D-153, D-444, D-443, D-141, D-181, D-434, D-085.

## Status

- AGENT-copy-auto-send-snapshot: in progress — DeepSeek V4.1 Flash 1214 · 7a81 — 2026-12-19 — branch agent/queue/agent-copy-auto-send-snapshot
- AGENT-copy-auto-send-snapshot: takeover — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-19 — branch agent/queue/agent-copy-auto-send-snapshot. Salvaged the half-built work (`617b445e6`) and updated the `/developers` no-JS prerender snapshot in `scripts/prerender-public-pages.tsx` to the truthful live copy: approval by default with opt-in auto-send inside a grant's limits, and the live grant REST surface (draft, send, withdraw, record progress, confirm the referral email, manage job alerts and answer the interested-in-you inbox); the old "You approve every send" / "drafts referral requests and tracks replies" claims are gone. Red-first pin in `scripts/prerenderPublicPages.test.ts` asserts the auto-send and REST-surface wording and the absence of the old universal claims; focused `prerenderPublicPages` 31/31 pass; `pnpm check`, token audit, migration lint, deploy triggers and `pnpm build` pass on the branch merged with current `main`; required CI and the post-deploy no-JS `/developers` readback follow.
- AGENT-copy-auto-send: done — ZCode · 6694 — 2026-12-19 — branch `agent/queue/agent-copy-auto-send`, PR #3521 — made the agent pages truthful about opt-in auto-send and the live grant REST surface: `/agents` (`GoalAgents.tsx`) signed-out next step, create-form intro, send scope checkbox and page description no longer say "never sends on its own"/"cannot send or buy referrals" and now state that with the send permission the assistant can ask for approval or send within the grant's limits when auto-send is turned on (never buys referrals or plans; auto-send control and confirm dialog unchanged); `/developers` (`GoalDevelopers.tsx`) removes "You approve every send", "Every ask it drafts waits for your approval", "You approve every ask before it is sent", "sent only after you approve it" and "Same tools, same limits", states the live rule (approval by default, or auto-send inside a grant's limits once turned on) and names the live grant REST surface (draft, send, withdraw, record progress, confirm the referral email, manage job alerts, interested-in-you inbox) while the MCP tools table and quick start stay unchanged; `/assistants` (`ConnectionPanels.tsx`) replaces "Always ask before a referral is sent." / "Always ask before referrals are spent." / "You review before it sends" with the truthful auto-send and grant-limits wording; `/connect-assistant` (`GoalConnectAssistant.tsx`) relabels the send scope "with your approval, or within the grant's limits when you turn on auto-send". Red-first test pins updated in `seekerAgents.test.tsx`, `developersGoal.test.tsx`, `retirement.behavior.test.tsx` and `retirement.test.tsx`, each also asserting the old universal claims are gone; focused 65 + neighbours 99 tests pass, `pnpm check` 0, `pnpm build` 0, token audit / migration lint / deploy triggers OK. No schema, migration, route, API, switch, env key, dependency, price, money, login, identity, privacy or legal-text change. Exact-head required CI, landing and live readback follow.

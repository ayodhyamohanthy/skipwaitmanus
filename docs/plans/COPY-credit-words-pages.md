# COPY-credit-words-pages: `/developers`, the `/employer` snapshot and three public guides still say "credits" (and the noun "ask")

| Field | Value |
|---|---|
| Task / tier | `COPY-credit-words-pages` / Tier 3 |
| Lane / branch | `copy-credit-words-pages` / `agent/queue/copy-credit-words-pages` |
| Depends on | none (shares `client/src/components/developers/mcpTools.ts` with the landed `COPY-referral-words` change; whoever lands second merges current main and keeps both, D-309/D-314) |
| Tracked issue | none (measured live on 20 Dec 2026; D-173, D-180, D-153) |
| Checked | main `49f4d239a`, live web `83ca3b8e6` / API `0600b719e`, D-787 |

## Why

D-173 (owner, Oct 23 2026) makes the buyer-facing unit a **referral** (formerly "credit");
D-180 (owner, Oct 24 2026) makes public terminology **referral only** and says no page uses the noun
"ask"; D-153 (frozen) says names, CTAs and benefit wording state the real action and cost plainly.
The two completed sweeps stopped short: `COPY-credit-words-public` (D-588, PR #3358) changed the footer,
`/plans` title and `/about` only, and `COPY-referral-words` (D-554, PR #3219) changed the seeker request
screens and the assistant/MCP "ask" strings. On live today the remaining public pages still call
SkipWait's own unit "credit(s)" (and the noun "ask"):

- **`/developers`** (rendered 1280 and 390, live web `83ca3b8e6`): "A proposed ask waits in skipwait.me
  until you approve it, with the **credit cost** shown first."; "Same open-request slots and **credit
  costs**"; "Quality checks on every **ask**"; "Bulk or spray **asks**"; and the `propose_ask` tool row
  "Create a draft **ask** — never sends. You approve it in skipwait.me, where the **credit cost** is
  shown." Source: `client/src/pages/goal/developers/GoalDevelopers.tsx:22` (approval card), `:25`
  (`SAME_RULES`), `:26` (`NEVER`), the `GoalNextStep` reason at `:38`, and
  `client/src/components/developers/mcpTools.ts:11`. (The no-JS `/developers` snapshot already uses
  referral words; the client page did not follow it.)
- **`/employer`** crawl/no-JS snapshot (live HTML, `curl https://skipwait.me/employer`): "Employer
  accounts feature open roles as a clearly labeled listing, unlock anonymized opt-in talent **with
  credits**, and manage a self-serve promotion budget." (`scripts/prerender-public-pages.tsx:334`; the
  other branch at `:333` also says "seekers get 3 free referrals every month and **use credits for
  more**"). The live page itself says "Employers never buy referrals; you pay only for talent unlocks
  and sponsored roles."
- **`/how-employees-refer-candidates`** (live guide FAQ): "On skipwait.me **the credit stays spent**,
  because an employee still gave your request their time…" and "Services that **spend a credit** only
  on acceptance charge nothing for a pass." (`client/src/content/guides.ts:304`).
- **`/choosing-a-job-referral-platform`** (live guide, `client/src/content/guides.ts:190,222,228,230`):
  "A **credit** reserved on submission and spent only once an employee picks your request up…",
  "check whether unused **credits** expire", "When is a **credit** consumed, and what is the refund
  window?", "a **credit** that costs nothing until a verified employee can see your request…".
- **`/job-referral-platforms`** (live guide, `client/src/content/guides.ts:127-128`): "Per-referral
  **credit**…", "A monthly fee that includes a set number of **credits**…".

No open row or pull request covers these strings: `COPY-credit-words-public` is merged (footer/plans/
about only), `COPY-referral-words` is merged (seeker request screens and `mcpTools.ts`'s
`list_my_resumes` row only), and `COPY-about-plans-on-sale` (D-732) covers `/about`. The policy pages
`/terms`, `/refunds`, `/cancellations` and `/shipping` also contain the word "credit" in owner-approved
legal text; they are **not** in this row and must not be reworded.

## What to build (`owns`)

- **`client/src/pages/goal/developers/GoalDevelopers.tsx`**: replace the buyer-facing "credit cost" and
  noun "ask" copy with referral words ("A proposed referral request waits in skipwait.me until you
  approve it, with its cost shown first."; "Same open-request slots and costs"; "Quality checks on
  every referral request"; "Bulk or spray requests"; update the `GoalNextStep` reason the same way).
  Keep the `propose_ask` tool name, `MCP_ENDPOINT`, every link, the approval/auto-send rule and the
  layout unchanged.
- **`client/src/components/developers/mcpTools.ts`**: `propose_ask` description becomes "Create a draft
  referral request — never sends. You approve it in skipwait.me, where its cost is shown" (keep the
  exact tool names and order; `mcpTools.test.ts` pins them).
- **`client/src/content/guides.ts`**: reword the five "credit" passages above to referral-request
  language (for example "A per-request charge. A referral request is used only when a verified
  employee can see it…", "a monthly fee that includes a set number of referral requests", "the
  referral request stays used", "Services that charge only on acceptance…"). Keep the D-034 sentence
  **"A referral request is used only when a verified employee can see it"** verbatim (pinned by
  `client/src/pages/trustCluster.test.tsx:124`) and keep the guide structure, routes, headings, FAQ
  count and the calm employer-rules answer unchanged.
- **`scripts/prerender-public-pages.tsx`**: the `/employer` snapshot (both branches of the free-asks
  condition, `:333-334`) drops "with credits" and "use credits for more": "Employer accounts feature
  open roles as a clearly labeled listing, unlock anonymized opt-in talent, and manage a self-serve
  promotion budget." and, on the on-sale branch, "seekers get ${FREE_ASKS_CHIP} and can add more
  referral requests with a plan". Keep every link, the FREE_ASKS_CHIP import and both branch shapes.
- **Tests (red first):**
  - `client/src/pages/goal/developers/developersGoal.test.tsx`: assert the rendered page has no
    `\bcredits?\b` and no noun "ask" (`/\ban ask\b|every ask|draft ask|spray asks/i`) while keeping the
    tool names, endpoint and approval/auto-send sentence.
  - `client/src/components/developers/mcpTools.test.ts`: assert `propose_ask`'s description has no
    "credit" and no "draft ask", and still states approval is needed.
  - `client/src/pages/trustCluster.test.tsx`: extend the guides copy pins: the English `GUIDES` blob
    has no `\bcredits?\b`; the reworded spend-rule and FAQ sentences are present; the D-034 pin and
    the D-323 employer-rules pin stay green.
  - `scripts/prerenderPublicPages.test.ts`: assert the `/employer` snapshot contains no `\bcredits?\b`
    (and keeps the existing links and "Employers never buy referrals" truth).
- **This packet** and **`docs/plans/assignments.json`** (row state).

No other files are in this row. The policy pages (`Terms`, `RefundPolicy`, `CancellationPolicy`,
`ShippingPolicy`) and translated guide files (`guidesEs.ts`, `guidesHi.ts`, `guidesPtBr.ts`, which
have no "credit" wording) stay untouched. No price, money, legal-text, login, identity, privacy,
switch, dependency, route, layout or behaviour change.

## 10/10 precheck (D-437)

- **Any visitor** — a person on `/developers`, the three guides' reader, or a crawler reading the
  `/employer` HTML without JavaScript — reads referral words, not "credits" or the noun "ask", matching
  the rest of the product.
- **Truth (D-153):** every sentence still states the real action and cost plainly; prices and the
  on-sale/paused truth stay as today.
- **Legal, privacy and money untouched:** owner-controlled legal text, prices, plans, refunds and
  credit rules are not edited.
- **Reversible and free:** copy and pins only; no new provider, dependency, table, key or paid
  service. Rollback is the previous commit.

## Acceptance

- Red-first `client/src/pages/goal/developers/developersGoal.test.tsx`,
  `client/src/components/developers/mcpTools.test.ts`, `client/src/pages/trustCluster.test.tsx` and
  `scripts/prerenderPublicPages.test.ts`; affected developers, guides, policy-adjacent and prerender
  suites pass; `pnpm check`, design-token audit, migration lint, deploy-trigger check and `pnpm build`
  pass; required CI green on the exact head (D-082).
- After deploy: live rendered `/developers` and live renders of `/how-employees-refer-candidates`,
  `/choosing-a-job-referral-platform`, `/job-referral-platforms` show no buyer-facing "credit"/
  "credits" or noun "ask" in the changed strings; live `curl https://skipwait.me/employer` snapshot
  has no "credits"; the legal pages are unchanged.
- No schema, migration, switch, environment key, dependency, price, money, legal-text, login,
  identity, privacy or behaviour change.

## Sources

- Live reads 20 Dec 2026 (web `83ca3b8e6`, API `0600b719e`): rendered `/developers` (1280 and 390);
  `curl https://skipwait.me/employer`; rendered `/how-employees-refer-candidates`,
  `/choosing-a-job-referral-platform`, `/job-referral-platforms`.
- Main `49f4d239a`: `client/src/pages/goal/developers/GoalDevelopers.tsx:22,25,26,38`;
  `client/src/components/developers/mcpTools.ts:11`; `client/src/content/guides.ts:127-128,190,222,228,230,304`;
  `scripts/prerender-public-pages.tsx:333-334`; `client/src/pages/trustCluster.test.tsx:117-150`;
  `client/src/pages/goal/developers/developersGoal.test.tsx:95-108`;
  `client/src/components/developers/mcpTools.test.ts`; `scripts/prerenderPublicPages.test.ts:162-182`.
- D-173, D-180, D-153, D-554, D-588, D-732, D-437, D-434, D-200, D-085.

## Status

- COPY-credit-words-pages: done — bf7749094 — new-provider-12/deepseek/deepseek-v4.1-flash-1214-fre · 4449 — 2026-12-20 — branch agent/queue/copy-credit-words-pages — referral words on `/developers`, `propose_ask`, the three guides and the `/employer` snapshot; 86 focused tests pass (dev, guides, trust, policy, prerender), full local suite green except 3 pre-existing macOS script-env tests; live readback pending after deploy.

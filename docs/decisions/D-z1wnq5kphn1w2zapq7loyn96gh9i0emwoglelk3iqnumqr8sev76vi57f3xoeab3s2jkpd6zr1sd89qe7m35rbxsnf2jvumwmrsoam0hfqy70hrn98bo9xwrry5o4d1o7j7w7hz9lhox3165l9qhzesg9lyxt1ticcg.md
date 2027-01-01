---
id: D-70000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
date: 2027-01-01
status: active
affects: AGENT-LLMS-TRUTH
---
**CEO review (D-085, D-515 stand-in — agent readiness, D-443 Act half): both llms briefs still tell assistants that claiming, reviewing, accepting, declining and one-click review stay person-only, while the same brief documents `POST /api/agent/v1/requests/:requestId/claim`, `/review` and `/one-click-review`; register AGENT-LLMS-TRUTH to state the truth in both briefs**

CEO review under D-085 and D-515 (stand-in — agent readiness focus), with D-443, D-153, D-437, D-434, D-690000, D-750000, D-940000 and D-200. Registers [AGENT-LLMS-TRUTH](../plans/AGENT-LLMS-TRUTH.md) only.

## (1) Evidence, 1 Jan 2027 (origin/main `a322201971`; live API and web `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`; code, briefs, tests and live probes read)

- **The stale sentence.** `client/public/llms.txt:72` and `client/public/llms-full.txt:55` (the single "Acting for an identified signed-in person (D-178, D-444)" line) read: "Claiming, reviewing, accepting, declining and one-click review stay person-only, and the audit log records only the outcome, never candidate name, note, contact, attachments, status or company." Live `https://skipwait.me/llms.txt` and `/llms-full.txt` carry the sentence verbatim at 20:20 UTC, 1 Jan 2027.
- **The shipped routes contradict it.** `server/seekerAgentRoutes.ts:2582` `POST /api/agent/v1/requests/:requestId/claim` (AGENT-ACT-referrer-claim, D-940000, commit `bfb55255ca`), `:2772` `POST /api/agent/v1/requests/:requestId/review` and `:2828` `POST /api/agent/v1/requests/:requestId/one-click-review` (AGENT-ACT-referrer-decision, D-750000, commit `7d69a0d501`) all sit on `agentGuard`, the `send` scope and a verified work email, and call the same `claimCompanyReferralRequest`, `reviewReferralRequest` and `oneClickReviewReferralRequest` services the person's routes call. Their strict bodies are `agentReferrerReviewBodySchema` (`shared/seekerAgents.ts:2974`, `decision: "approved" | "declined"`) and `agentReferrerOneClickReviewBodySchema` (`:2987`, `decision: "approved" | "declined"`). Claiming, reviewing, accepting and declining all have an agent path.
- **The same brief line says so later.** `client/public/llms.txt:72` documents "The referrer claim route covers claiming the grant owner's own pending referral request: `POST /api/agent/v1/requests/:requestId/claim` claims the pending request into the grant owner's own queue ..." and "The request review decision routes cover the grant owner's own accept or decline decision on a claimed referral request: `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review` both need the `send` scope ...". `client/public/llms-full.txt:55` mirrors it. Both briefs therefore state the agent paths and deny them in one line.
- **Chronology and the missed update.** `659f774d1f` (AGENT-ACT-request-detail, D-690000, 30 Dec 2026 18:36 +0530) wrote the sentence while those actions were still person-only; `7d69a0d501` (30 Dec 20:36 +0530) added the review and one-click-review routes and `bfb55255ca` added the claim route, and neither packet's llms section removed the clause. Later rows (referrer save D-5100000, availability D-1200000, handoff D-3100000) rewrote their own clauses as each route landed but none removed "Claiming, reviewing, accepting, declining and one-click review stay person-only".
- **Tests pin the stale sentence.** `scripts/llmsTxt.test.ts:1532` (referrer save test, D-5100000), `:1555` (referrer availability test, D-1200000) and `:1688` (referrer handoff test, D-3100000) each `expect(line).toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")`, so the truthful sentence fails all three until they change together.
- **Live probes, 20:20 UTC 1 Jan 2027** (`https://skipwait.me`, `Origin: https://skipwait.me`, `Content-Type: application/json`, unknown bearer `swa_` + 64 zeros, body `{}`):

| Call | Answer |
|---|---|
| `POST /api/agent/v1/requests/1/claim` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/review` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/one-click-review` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/nope-route-x` (control, no such route) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/llms.txt`, `/llms-full.txt` | both 200, both carry the stale sentence verbatim |
| `GET https://skipwait.me/api/health/ready` | `200 {"ok":true,"state":"ready",...,"commitSha":"d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4",...}`; home `<meta name="git-commit">` the same |

- **Not covered** (1 Jan 2027, origin/main `a322201971`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): rows `690000` AGENT-ACT-request-detail, `750000` AGENT-ACT-referrer-decision and `940000` AGENT-ACT-referrer-claim are all `done`; open PRs #7775 (`AGENT-ACT-wall-careers-picks`) and #7809 (`AGENT-READ-profile-drive-llms`) touch the llms files for their own clauses and name neither this sentence nor `AGENT-LLMS-TRUTH`; no row or decision on main names `AGENT-LLMS-TRUTH`.

## (2) Ruling

Register Tier 2 row `AGENT-LLMS-TRUTH` (packet [AGENT-LLMS-TRUTH](../plans/AGENT-LLMS-TRUTH.md), branch `agent/queue/agent-llms-truth`, lane `agent-llms-truth`, `syncedTo: D-70000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000`), owned by `client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, the packet and the row file:

- **`client/public/llms.txt:72` and `client/public/llms-full.txt:55`** — replace the false clause "Claiming, reviewing, accepting, declining and one-click review stay person-only" with the truth: claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email (the routes the same line documents: `POST /api/agent/v1/requests/:requestId/claim`, `/review` and `/one-click-review`). Keep the trailing audit-log clause ("the audit log records only the outcome, never candidate name, note, contact, attachments, status or company"), the "it never acts as a referrer" sentence and every other clause, route path and rule paragraph unchanged.
- **`scripts/llmsTxt.test.ts:1532, 1555, 1688`** — red first: replace the three `toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")` pins with the corrected sentence and add `expect(line).not.toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")` in each, so the stale clause cannot return; keep every other assertion and existing negative pin green.
- **This packet** and its row file.

**Not in scope:** no runtime, server, API, route, scope, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; no change to any agent route, person route, service, UI, audit event or test behaviour beyond the three pins.

## (3) Why 6/10, and the case against

D-443 makes `llms.txt` the plain statement of what agents can and cannot do today, and D-153 (truth) forbids denying a capability that ships as much as promising one that does not. The stale clause is the only sentence that answers a referrer's "can my assistant claim and accept this request for me?" — and it says no, while the same line documents three routes that do exactly that, so an assistant answering through the brief can contradict itself. The fix is one clause in two files and three test pins, with no runtime risk. Rating: 6/10 — a real truth defect with a small blast radius and a cheap fix.

**Strongest counterargument:** readers rarely reach the middle of a 120 KB acting line, and the claim and review route paragraphs later on the same line state the agent paths, so the stale clause may mislead nobody and the fix is cosmetic. **Answer:** an assistant given `llms.txt` retrieves chunks, and the "stay person-only" clause is the phrase written as the direct answer to "can an agent do this?"; the brief saying both is exactly the D-153 truth defect, and three tests pin the false version as current truth, so it is not mere historical prose.

**What would change the rating:** a decision that claiming or reviewing stay person-only by rule (none active: D-5000's 28 Dec list named referrer review actions before D-750000 and D-940000 shipped the routes and both rows are `done`), or evidence the sentence is intended as history (it is not: the three tests pin it as present-tense truth).

Affects tasks: AGENT-LLMS-TRUTH

## Read receipt

- Current main at registration: `a322201971` (1 Jan 2027); live API and web `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4` (`/api/health/ready` commitSha and home `git-commit`); live probes 20:20 UTC, 1 Jan 2027.
- Read `AGENTS.md`, `docs/BRIEF.md`, `docs/AGENT_READY.md`, `docs/BUILD_CONTINUITY.md`, the newest decisions shown by the picker, the sibling agent packets `AGENT-ACT-request-detail`, `AGENT-ACT-referrer-claim` and `AGENT-ACT-referrer-decision`, both llms briefs and `scripts/llmsTxt.test.ts`.
- Previous outcome this session: the picker (`DeepSeek · afb3`) served `CEO REVIEW (D-085)` with the landing slot held by `DeepSeek V4.1 Flash 1214 · a8ee`; an earlier try crashed in BUG-7998 (fixed by PR #8004, merge `a1a1f103aa`) before any assignment; no task was claimed by this stand-in.
- Goal contribution: an assistant acting for a referrer under the person's own grant tells the truth about claiming and deciding requests, so requests get decided faster through an assistant (D-443, D-010, D-026).
- Conflicts or missing evidence: none.

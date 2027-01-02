# AGENT-LLMS-TRUTH: both llms briefs still say claiming, reviewing, accepting, declining and one-click review stay person-only although the agent routes exist

**Registration only · 1 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-z1wnq5kphn1w2zapq7loyn96gh9i0emwoglelk3iqnumqr8sev76vi57f3xoeab3s2jkpd6zr1sd89qe7m35rbxsnf2jvumwmrsoam0hfqy70hrn98bo9xwrry5o4d1o7j7w7hz9lhox3165l9qhzesg9lyxt1ticcg.md) · `agent/queue/agent-llms-truth` · no dependencies. Implementation needs a separate assignment.

**Human:** A referrer asks their assistant "can you claim this request and accept it for me?" and the assistant reads `https://skipwait.me/llms.txt`, which says plainly that claiming, reviewing, accepting, declining and one-click review "stay person-only" — so it tells the person to open skipwait.me and do it by hand, while the same brief, a few sentences later, documents `POST /api/agent/v1/requests/:requestId/claim`, `/review` and `/one-click-review` as agent routes under the grant's `send` scope. The brief contradicts itself and the person does work the assistant could have done through their own grant.

## Evidence (1 Jan 2027; origin/main `a322201971`; live API and web `d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4`; code, briefs, tests and live probes read)

- **D-443 (1) and D-153.** `docs/AGENT_READY.md:12` requires `/llms.txt` to say in plain words what agents can and cannot do today; D-153 (truth) forbids promising what does not work and, equally, denying what does. The acting paragraph of both briefs is where an assistant learns both.
- **The stale sentence.** `client/public/llms.txt:72` and `client/public/llms-full.txt:55` (the single "Acting for an identified signed-in person (D-178, D-444)" line) read: "Claiming, reviewing, accepting, declining and one-click review stay person-only, and the audit log records only the outcome, never candidate name, note, contact, attachments, status or company." Live `https://skipwait.me/llms.txt` and `/llms-full.txt` carry the sentence verbatim (checked 20:20 UTC, 1 Jan 2027).
- **The shipped routes contradict it.** `server/seekerAgentRoutes.ts:2582` `POST /api/agent/v1/requests/:requestId/claim` (AGENT-ACT-referrer-claim, D-940000, commit `bfb55255ca`), `:2772` `POST /api/agent/v1/requests/:requestId/review` and `:2828` `POST /api/agent/v1/requests/:requestId/one-click-review` (AGENT-ACT-referrer-decision, D-750000, commit `7d69a0d501`) all exist on `agentGuard`, the `send` scope and a verified work email, and call the same `claimCompanyReferralRequest`, `reviewReferralRequest` and `oneClickReviewReferralRequest` services the person's `POST /api/company-referrals/:requestId/claim|review|one-click-review` routes call. Their strict bodies are `agentReferrerReviewBodySchema` (`shared/seekerAgents.ts:2974`, `decision: "approved" | "declined"`) and `agentReferrerOneClickReviewBodySchema` (`:2987`, `decision: "approved" | "declined"`). Claiming, reviewing, accepting and declining therefore all have an agent path.
- **The same brief line says so.** `client/public/llms.txt:72` also carries "The referrer claim route covers claiming the grant owner's own pending referral request: `POST /api/agent/v1/requests/:requestId/claim` claims the pending request into the grant owner's own queue ..." and "The request review decision routes cover the grant owner's own accept or decline decision on a claimed referral request: `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review` both need the `send` scope ...". `client/public/llms-full.txt:55` mirrors it.
- **Chronology and the missed update.** `659f774d1f` (AGENT-ACT-request-detail, D-690000, 30 Dec 2026 18:36 +0530) wrote the sentence when those actions were still person-only. `7d69a0d501` (30 Dec 20:36 +0530) added the review and one-click-review routes and `bfb55255ca` added the claim route; neither packet's llms section removed the clause. Later rows (referrer save D-5100000, availability D-1200000, handoff D-3100000) rewrote their own clauses as each route landed but none removed "Claiming, reviewing, accepting, declining and one-click review stay person-only".
- **Tests pin the stale sentence.** `scripts/llmsTxt.test.ts:1532` (`documents the agent referrer save route ... (D-443, D-5100000)`), `:1555` (`... referrer availability route ... (D-443, D-1200000)`) and `:1688` (`... referrer handoff route ... (D-443, D-3100000)`) each require `expect(line).toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")`; their negative pins (`:1533`, `:1556-1557`, `:1689`) only forbid older clauses. A corrected sentence fails all three tests until they change together.
- **Live probes, 20:20 UTC 1 Jan 2027** (`https://skipwait.me`, `Origin: https://skipwait.me`, `Content-Type: application/json`, unknown bearer `swa_` + 64 zeros, body `{}`):

| Call | Answer |
|---|---|
| `POST /api/agent/v1/requests/1/claim` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/review` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/one-click-review` | `401 {"error":"This agent key is not valid"}` (route exists) |
| `POST /api/agent/v1/requests/1/nope-route-x` (control, no such route) | `404 {"error":"Not found"}` |
| `GET https://skipwait.me/llms.txt`, `/llms-full.txt` | both 200, both carry the stale sentence verbatim |
| `GET https://skipwait.me/api/health/ready` | `200 {"ok":true,"state":"ready",...,"commitSha":"d1ae9c4a58a89711eaa59cac4e17f6aac5c1a2d4",...}`; home `<meta name="git-commit">` the same |

- **Not covered** (1 Jan 2027, origin/main `a322201971`; `docs/plans/rows/`, `docs/decisions/` and every open pull request's files read): rows `690000` AGENT-ACT-request-detail, `750000` AGENT-ACT-referrer-decision and `940000` AGENT-ACT-referrer-claim are `done`; open PRs #7775 (`AGENT-ACT-wall-careers-picks`) and #7809 (`AGENT-READ-profile-drive-llms`) touch the llms files for their own clauses and name neither this sentence nor `AGENT-LLMS-TRUTH`; no row or decision on main names `AGENT-LLMS-TRUTH`.

## What to build (`owns`)

`client/public/llms.txt`, `client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`client/public/llms.txt:72` and `client/public/llms-full.txt:55`** — replace the false clause "Claiming, reviewing, accepting, declining and one-click review stay person-only" with the truth: claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email, as the same line documents (`POST /api/agent/v1/requests/:requestId/claim`, `/review`, `/one-click-review`). Keep the trailing audit-log clause ("the audit log records only the outcome, never candidate name, note, contact, attachments, status or company") and every other clause of the acting line, every route path and rule paragraph, and the "it never acts as a referrer" sentence unchanged. Do not widen the change into any other sentence.
- **`scripts/llmsTxt.test.ts`** — red first: in the three tests at `:1532`, `:1555` and `:1688`, replace the `toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")` pin with the corrected sentence, and add `expect(line).not.toContain("Claiming, reviewing, accepting, declining and one-click review stay person-only")` beside it, so the stale clause cannot return. Keep every other assertion and the existing negative pins green.
- **This packet** and its row file — row state only.

**Not in scope:** no runtime, server, API, route, scope, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change; no change to any agent route, person route, service, UI, audit event or test behaviour beyond the three pins.

## 10/10 precheck (D-437)

- **Any assistant, any referrer asking what its agent can do:** `llms.txt` and `llms-full.txt` state one truth — claiming, reviewing, accepting, declining and one-click review run through the grant's `send` scope and a verified work email, with no sentence left saying they stay person-only.
- **Any reader, fast or chunked:** the sentence that answers "can my agent claim or decide this request?" is true whether retrieved alone or read in context; the brief no longer contradicts itself.
- **Truth (D-153):** states the shipped routes and their real requirement (the routes are live; probes answer 401 with an unknown key and 404 on a missing control route); promises nothing new.
- **No new cost or risk:** docs and test pins only; no route, provider, dependency, switch, money, privacy, login or ranking change; the audit-log sentence keeps its outcome-only promise.

## Acceptance

- Red-first: the three updated pins fail on origin/main `a322201971` because both briefs still say "stay person-only", and the new `not.toContain` pins fail there too; they pass after the two briefs and the three pins change.
- `scripts/llmsTxt.test.ts` (focused run) green; `pnpm check` and required CI on the exact head pass (D-082).
- Live readback once released: `GET https://skipwait.me/llms.txt` and `/llms-full.txt` no longer contain "Claiming, reviewing, accepting, declining and one-click review stay person-only", and both state the agent routes for claiming, reviewing, accepting, declining and one-click review.
- No change to any route, schema, migration, switch, environment key, dependency, price, money, login, identity, privacy text, legal text, ranking order or test behaviour beyond the three pins.

## Sources

- Code on origin/main `a322201971`: `client/public/llms.txt:72`; `client/public/llms-full.txt:55`; `server/seekerAgentRoutes.ts:2582,2772,2828`; `shared/seekerAgents.ts:2974,2987`; `scripts/llmsTxt.test.ts:1532-1533,1555-1557,1688-1689`.
- Decisions: D-443, D-153, D-437, D-434, D-690000 (`AGENT-ACT-request-detail`), D-750000 (`AGENT-ACT-referrer-decision`), D-940000 (`AGENT-ACT-referrer-claim`), D-5100000, D-1200000, D-3100000, D-200, D-085, D-515.
- Rows: `690000-AGENT-ACT-request-detail.json` (done), `750000-AGENT-ACT-referrer-decision.json` (done), `940000-AGENT-ACT-referrer-claim.json` (done); open PRs #7775, #7809.
- Commits: `659f774d1f` (sentence), `7d69a0d501` (review routes), `bfb55255ca` (claim route).
- Live probes, 20:20 UTC 1 Jan 2027: `/api/agent/v1/requests/1/claim|review|one-click-review`, `/api/agent/v1/requests/1/nope-route-x`, `/llms.txt`, `/llms-full.txt`, `/api/health/ready`, `/`.

## Status

- AGENT-LLMS-TRUTH: registered by CEO review (D-085, D-515 stand-in, agent readiness focus, D-443 Act half) on `docs/ceo-review-agent-llms-truth-20270101`. `todo`, no build yet.
- AGENT-LLMS-TRUTH: in progress — new-provider-14/deepseek/deepseek-v4.1-flash-1214-fre · 9df9 — 2027-01-02 — branch agent/queue/agent-llms-truth
- AGENT-LLMS-TRUTH: todo — new-provider-10/deepseek/deepseek-v4.1-flash-1214-fre · 167f — 2027-01-02 — verification re-sync (D-986): [PR #8085](https://github.com/ayodhyamohanthy/skipwaitmanus/pull/8085) (head `agent/queue/agent-llms-truth`) merged 2027-01-02T05:18:55Z as `036e58a2cc`, an ancestor of origin/main `b08f403f50`. Passed on main: both briefs carry 0 occurrences of "Claiming, reviewing, accepting, declining and one-click review stay person-only" and both carry the corrected sentence "Claiming, reviewing, accepting, declining and one-click review have agent routes under the `send` scope and a verified work email (`POST /api/agent/v1/requests/:requestId/claim`, `POST /api/agent/v1/requests/:requestId/review` and `POST /api/agent/v1/requests/:requestId/one-click-review`)" in `client/public/llms.txt` and `client/public/llms-full.txt`; `scripts/llmsTxt.test.ts` pins the corrected sentence and three `not.toContain` pins of the stale sentence; focused `scripts/llmsTxt.test.ts` 155/155 pass. Still unverified, so the row stays `todo` and its branch moves to the fresh carrier `agent/queue/agent-llms-truth-20270102`: live API and web read at 2027-01-02T05:35Z are still `291263d7ac70de72e727ffea19f67186ce4f543d` (does not contain `036e58a2cc`), so live `/llms.txt` and `/llms-full.txt` still carry the stale sentence; Deploy Web run 53253293790 resolved to `EXPECTED_SHA: 291263d7ac70de72e727ffea19f67186ce4f543d` because main CI had not completed green for a commit containing the merge. Live readback once the deployed commit contains `036e58a2cc`: both live briefs drop the stale sentence and state the agent routes for claiming, reviewing, accepting, declining and one-click review.

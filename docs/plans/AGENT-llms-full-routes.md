# AGENT-llms-full-routes: bring `/llms-full.txt` to the live agent-route surface `/llms.txt` already names (D-443, D-1367)

**Registration only · 29 Dec 2026 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-9995.md) · `agent/queue/agent-llms-full-routes` · no dependencies. Implementation needs a separate assignment.

**Human:** An assistant or crawler reading the long companion file `GET https://skipwait.me/llms-full.txt` — the one the llms.txt convention serves at the site root — is given an older `/api/agent/v1/*` route list than the live `llms.txt`: 124 paths against 143 on origin/main `e11c91613`, omitting `/impact-card` (live since 28 Dec 2026, D-9400), `/wall-link`, `/wall-link/revoke`, `/users/<id>/follow-state`, `/users/<id>/follow`, `/push`, `/push/preferences`, `/push/preview`, `/push/subscriptions/<id>`, `/assistants/connections`, `/assistants/connections/<id>`, `/assistants/tokens`, `/assistants/tokens/<id>`, `/assistants/activity`, `/personal-invite/claim`, `/both-roles-prompt` and `/both-roles-prompt/dismiss`, and dropping the `wall-link`, `impact-card`, `follow`, `connected-assistants` and `both-roles-prompt` route paragraphs plus the push-notification and `/personal-invite/claim` text (`llms.txt` mentions each; `llms-full.txt` mentions none). `scripts/llmsTxt.test.ts` reads `llms-full.txt` only for D-1367's four truth pins and never compares the two route lists, so every new agent route drifts it silently.

## Evidence (29 Dec 2026, origin/main `e11c91613`; live read on https://skipwait.me, API/web `faba2b379`)

- **The files and the live readback.** `GET https://skipwait.me/llms-full.txt` answers `200`, 57,107 bytes, byte-identical (`cmp` silent) to `git show origin/main:client/public/llms-full.txt`; the file has 83 lines with the `/api/agent/v1/*` route line at `:50` and the acting sentence at `:47`. `client/public/llms.txt` has 74 lines with the acting sentence at `:51` and the route line at `:67`. Cache-busted live `llms.txt` carries the `/impact-card` wording; live `llms-full.txt` has `grep -c /impact-card` = 0 and `/wall-link` = 0.
- **Exact missing route tokens** (same regex over the `/api/agent/v1/*` line of both files; 143 in `llms.txt` vs 124 in `llms-full.txt`, none only in the full file): `/impact-card`, `/wall-link`, `/wall-link/revoke`, `/users/<id>/follow-state`, `/users/<id>/follow`, `/push`, `/push/preferences`, `/push/preview`, `/push/subscriptions/<id>`, `/assistants/connections`, `/assistants/connections/<id>`, `/assistants/tokens`, `/assistants/tokens/<id>`, `/assistants/activity`, `/personal-invite/claim`, `/both-roles-prompt`, `/both-roles-prompt/dismiss`; plus the person-route references `/api/users/:userId/follow` and `/api/assistants/activity` carried only by the missing paragraphs.
- **Exact missing paragraphs** (present in `llms.txt`, absent from `llms-full.txt`): `The wall-link routes cover` (0), `The impact-card routes cover` (0), `The follow routes cover` (0), `The connected-assistants routes cover` (0), `The both-roles-prompt routes cover` (0); term counts on origin/main: `wall-link` 6 vs 0, `impact card` 3 vs 0, `follow state` 3 vs 0, `connected assistants` 3 vs 0, `both-roles-prompt` 6 vs 0, `personal-invite/claim` 2 vs 0. The old `/personal-invite` paragraph is true for the person path and stays; it omits the live agent claim route.
- **Why it matters.** `/llms-full.txt` is the long companion file in `client/public/`, served by Pages (live 200). D-1367 (row `AGENT-llms-full-truth`, done) fixed four retired claims in it and set the rule that it "states the same live truth" as `llms.txt`; `scripts/llmsTxt.test.ts:1358-1389` pins only those four truth points and compares no routes, so every new `/api/agent/v1/*` route since 22 Dec (wall-link, impact-card, follow, push, connected assistants, both-roles-prompt, personal-invite/claim) updated `llms.txt` alone.
- **Not covered** (29 Dec 2026, origin/main `e11c91613`; `docs/plans/rows/` and all open pull requests' files checked): only done row `AGENT-llms-full-truth` owns `client/public/llms-full.txt`; the done SEO and `I18N-es-pt-landing` rows added its links; no todo row or open pull request (through PR #6726) changes `client/public/llms-full.txt`. No dark switch (D-481 recount unchanged).

## What to build (`owns`)

`client/public/llms-full.txt`, `scripts/llmsTxt.test.ts`, this packet and its row file.

- **`client/public/llms-full.txt`** — bring it to parity with `client/public/llms.txt` for the agent surface: add the 17 missing agent route paths to the `/api/agent/v1/*` route line beside their sibling routes, and add the missing `wall-link`, `impact-card`, `follow`, `connected-assistants`, `both-roles-prompt`, `personal-invite/claim` and push-notification wording using `client/public/llms.txt` as the source wording so the two files agree. Keep the headings, file shape and every already-true sentence; no new claim, no invented count, no scope name.
- **`scripts/llmsTxt.test.ts`** — pin the two agent files together: extract the backticked `/` paths from the `/api/agent/v1/*` route line of `llms.txt` and `llms-full.txt` and assert every agent path in `llms.txt` is in `llms-full.txt` (compare agent paths, not the `/api/…` person-route references); assert the five topic sentences and the `personal-invite/claim` sentence are present in both; keep every existing `llms.txt` / `llms-full.txt` pin green.
- **Not in scope:** no change to `client/public/llms.txt` wording, `server/publicMcp.ts`, OAuth or agent routes, any API, sign-in behaviour, page copy, schema, migration, switch, environment key, dependency, price, money, login rule, identity, privacy, legal text or ranking order.

## 10/10 precheck (D-437)

- **Truth (D-153):** every added sentence is copied from `llms.txt`, which is checked against the live code; nothing new is claimed.
- **Any reader:** an assistant that reads only `/llms-full.txt` sees the same grant route list and the same limits as one reading `/llms.txt`; the files stay valid llms.txt format (H1, blockquote, headings).
- **Drift prevention:** the parity test fails if a future `/api/agent/v1/*` route is added to `llms.txt` and not to the full file.
- **No secret, price, private surface or employer name** is added to either public file.

## Acceptance

- The new parity assertions fail on origin/main `e11c91613` and pass after the edit; `scripts/llmsTxt.test.ts` and `pnpm check` pass; `node scripts/design-token-audit.mjs`, `bash scripts/lint-deploy-migrations.sh`, `node scripts/check-deploy-triggers.mjs` pass unchanged; required CI green on the exact head (D-082).
- A served readback after release shows `GET https://skipwait.me/llms-full.txt` carries `/impact-card`, `/wall-link`, `/follow-state`, `/both-roles-prompt` and their sentences, and `/llms.txt` is unchanged.
- No schema, migration, switch, environment key, dependency, price, money, login, identity, privacy, legal-text or ranking-order change.

## Sources

- D-1367, D-443, D-153, D-437, D-434, D-200, D-9400, D-178; `docs/plans/FINAL-open-all.md` switch recount.
- `client/public/llms.txt:51,67`; `client/public/llms-full.txt:47,50`; `scripts/llmsTxt.test.ts:1358-1389`; live reads 29 Dec 2026 (`https://skipwait.me/llms.txt`, `https://skipwait.me/llms-full.txt`, `https://skipwait.me/api/health/ready` `faba2b379`); origin/main `e11c91613`.

## Status

- AGENT-llms-full-routes: registered — DeepSeek V4.1 Flash 1214 · d9dd — 2026-12-29 — branch docs/ceo-review-agent-llms-full-routes-20261229
- AGENT-llms-full-routes: in progress — DeepSeek V4.1 Flash 1214 · e3ce — 2026-12-29 — branch agent/queue/agent-llms-full-routes.
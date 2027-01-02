# BEDROCK-ai-provider-release: the Bedrock AI provider (PR #8010) cannot receive its configuration in the container

**Registration only · 2 Jan 2027 · `todo` · Tier 2 · ROADMAP.** [Decision](../decisions/D-zwnzmteu0zdh76u6qhf51g1ekc0frgz5h9mi0q36nq0ucz35dy64f1auhllldhivgawfnazwb5kc5odjtdochvw6bh6dv39r6mfafen43qvrwb9wrdl5d8s0rsqxifeh2qd79v1y8sywaybbqeknm0fgdqg6gzottmsq85yt6g4djrj4r2x9oq6xq027sipq9wx1079r56hvdhbelcvfuxb00tdw7mij5msekyt19y0broylvqp6z90etf.md)

**Human:** SkipWait's AI features (Skippy, the request-quality coach, proofreading) were switched to Amazon Bedrock on the owner's decision (PR #8010, `f6b5800923`, merged 2 Jan 2027). The code landed, but the six environment keys it reads are declared nowhere in `.env.example` and are not forwarded to the API container by `src/worker.ts` `CONTAINER_ENV_KEYS`, so `bedrockConfig()` in `server/_core/bedrock.ts` can never return a config there and the feature stays dark in production. Nobody notices because a missing provider quietly falls back.

## Evidence (2 Jan 2027; origin/main `5819df7c2e4505f69107f44612a8e895db863b5b`; code and config read)

- **The provider reads six env keys in `server/_core/bedrock.ts:44-50`:** `bedrockConfig(env = process.env)` reads `env.AWS_ACCESS_KEY_ID`, `env.AWS_SECRET_ACCESS_KEY`, `env.AWS_SESSION_TOKEN`, `env.BEDROCK_REGION ?? env.AWS_REGION` and `env.BEDROCK_MODEL_ID`; `modelRouter.ts:138` sets `const bedrock = customProvider ? null : bedrockConfig();` and `:176` (`else if (bedrock)`) is the only path that calls Bedrock. `modelRouter.ts:87-102` (`BEDROCK_NAMES`, `bedrockMissing`) names the same keys and reports the provider `none` when they are absent.
- **The container never receives them.** The Worker and the API are separate: "Cloudflare Containers do not inherit Worker bindings automatically. Keep this allowlist explicit" (`src/worker.ts:68-70`). `src/worker.ts:5-63` `CONTAINER_ENV_KEYS` forwards `AI_MODEL`, `AI_PROVIDER_API_KEY` and `AI_PROVIDER_BASE_URL` (`:28`) but none of `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN`, `AWS_REGION`, `BEDROCK_REGION`, `BEDROCK_MODEL_ID`. A Worker secret set for Bedrock therefore never reaches `bedrockConfig()` inside the container.
- **`.env.example` declares none of them.** `.env.example:262-277` declares `AI_PROVIDER_BASE_URL=`, `AI_PROVIDER_API_KEY=` and `AI_MODEL=` (the previous provider) and no `AWS_*` or `BEDROCK_*` key (`grep -nE 'BEDROCK|AWS_' .env.example` returns nothing on `f6b5800923`).
- **Why the contract test misses it.** `server/configContract.test.ts:297,300` collects env keys only from `process.env.NAME` and `process.env["NAME"]` literals; `bedrock.ts` receives `env` as a parameter defaulting to `process.env` and reads `env.AWS_ACCESS_KEY_ID`, so its keys escape both "declares every referenced key in `.env.example`" (`:371`) and the container-passthrough check (`:309`). The commit changed no `.env.example`, `src/worker.ts` or `server/configContract.test.ts` line (`git show --stat f6b5800923`: 11 files, none of those three).
- **The PR itself says it is not a working feature yet.** PR #8010, "Not yet proven: A real Bedrock call ... Until one of those happens this PR is code, not a working feature. The model id and region. Both are required env, deliberately unset in code, so the first real call decides them." (owner-authored merge `f6b5800923`, labels none).
- **No finishing row exists.** `docs/plans/rows/`, `docs/decisions/` (`grep -il bedrock` finds only `D-094.md`, which names a "Bedrock plan" in passing), issues and every open PR's files were checked: no row, packet, decision or open PR names the Bedrock switch, its six keys, or a real-call proof. Open PR #6532 (draft, `JOIN-coverage-notice-release`) touches `src/worker.ts` and `server/configContract.test.ts` for a different flag; none names Bedrock.
- **Recount after §5.59 (68 commits; 13 after §5.60):** over `708a65ac72..5819df7c2e` no switch was added and no switch value changed — a diff of `wrangler.jsonc`, `.github/workflows/deploy-pages.yml`, `.env.example`, `server/billingSettings.ts`, `shared/runtimeFlag.ts`, `client/index.html`, `shared/clientRouteFlags.ts`, `shared/flagReport.ts` and `server/flagsRoute.ts` is empty; no new `= false` switch constant, `runtimeFlag` default-false declaration or `ENABLED`/`ENABLE` env name was added in production code; no new production comment calls an on switch off or dark. All 43 code/env `wrangler.jsonc` citations and 18 `deploy-pages.yml` citations resolve (config unchanged). One §0 inventory source cite drifted and is re-pointed in this PR: `server/creditCycles.ts:34` → `:35` (`freeCreditsLockedFor`; `server/db.ts:6908` → `:6921` was already re-pointed by §5.60).

## What to build (`owns`)

`.env.example`, `src/worker.ts`, `server/configContract.test.ts`, this packet and its row file.

- **`.env.example`** — declare the six Bedrock keys blank with a comment that names the provider, that they are the owner's worker secrets (never committed values), and that leaving them blank keeps the current fallback: `AWS_ACCESS_KEY_ID=`, `AWS_SECRET_ACCESS_KEY=`, `AWS_SESSION_TOKEN=` (optional), `BEDROCK_REGION=`, `AWS_REGION=`, `BEDROCK_MODEL_ID=`.
- **`src/worker.ts`** — add the same six names to `CONTAINER_ENV_KEYS` (sorted beside `AI_MODEL`, `AI_PROVIDER_API_KEY`, `AI_PROVIDER_BASE_URL`), forwarding only names already present in the Worker env (existing loop).
- **`server/configContract.test.ts` — red-first pins.** Add a test that reads `server/_core/bedrock.ts` (or its `bedrockConfig` key list) and requires every `AWS_*`/`BEDROCK_*` key it reads to be declared in `.env.example` and forwarded in `CONTAINER_ENV_KEYS`; it fails on current main (0 keys declared/forwarded) and passes after. Keep the existing config-contract assertions intact.
- **Owner provisioning (not a code change, D-434):** the owner sets `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (and `AWS_SESSION_TOKEN` if used), `BEDROCK_REGION` or `AWS_REGION`, and `BEDROCK_MODEL_ID` as Worker secrets/vars for skipwaitmanus; no agent sets a secret or reads a key value.
- **Proof and rollback:** after the owner sets the secrets, a real Bedrock call (Skippy or the reasons coach) returns model text; a failed call carries `AI_UNAVAILABLE_NOTICE` (`modelRouter.ts`), not a silent fallback; a deployment with no provider configured returns the plain fallback. Rollback: unset the six keys; `bedrockConfig()` returns null and `modelRouter` falls to `AI_*` env, legacy Forge, or static fallback.

**Not in scope:** any change to `server/_core/bedrock.ts`, `modelRouter.ts`, the `AI_*` provider path, model choice, spend, prices, schema, migration, another switch, or the provider's behaviour.

## 10/10 precheck (D-437)

- **Any AI surface:** Skippy and the coach work on the owner-chosen Bedrock account once the secrets are set; a missing or failing provider says the assistant is unavailable instead of pretending an answer is the model's.
- **Truth (D-153):** the keys are declared and forwarded exactly as `bedrock.ts` reads them; no invented model id or region (owner sets both).
- **Privacy and fairness:** provider credentials are owner-owned secrets, never logged or committed; no user data leaves to a new party beyond the AI call already documented; no ranking, price or visibility change.
- **Failure paths:** missing keys, a Bedrock error (`BedrockFailure` reason) and a throttled call each have a defined response and the documented rollback.

## Acceptance

- Red-first contract pins fail on current main and pass after; `pnpm check`, `node scripts/design-token-audit.mjs`, migration lint, deploy-trigger check, `pnpm build` and required CI on the exact head pass (D-082).
- `.env.example` declares all six keys blank; `src/worker.ts` `CONTAINER_ENV_KEYS` forwards all six; `server/_core/bedrock.ts` and `modelRouter.ts` are unchanged; no other switch or secret changes.
- With the owner's secrets set, one real Bedrock call returns text and a failed call carries `AI_UNAVAILABLE_NOTICE`; without them, the fallback is unchanged.

## Sources

- Code on origin/main `5819df7c2e`: `server/_core/bedrock.ts:41-50`; `server/_core/modelRouter.ts:87-102,138,176`; `src/worker.ts:5-63,68-70`; `.env.example:262-277`; `server/configContract.test.ts:297,300,309,371`.
- PR #8010 (`f6b5800923`, "ai: run the AI features on Bedrock, and say so when it cannot answer"), merged 2027-01-02T05:28:42Z; body "Not yet proven".
- Decisions: D-481, D-094, D-443, D-434, D-153, D-437, D-200, D-085, D-515, D-520 (4).

## Status

- BEDROCK-ai-provider-release: in progress — DeepSeek · 27b6 — 2027-01-02 — branch agent/queue/bedrock-ai-provider-release · PR #8253: six Bedrock keys declared blank in .env.example, forwarded in src/worker.ts CONTAINER_ENV_KEYS, red-first pins in server/configContract.test.ts (2 failed / 58 passed before, 60/60 after; focused 4 files / 125 tests pass; pnpm check, token audit, migration lint, deploy triggers, build pass; full local suite 12 unrelated env/flaky files) · still unverified: owner sets the six Worker secrets, then one real Bedrock call returns text and a failed call carries AI_UNAVAILABLE_NOTICE; without them the fallback is unchanged

# OPS-ai-model-on: turn on a real AI model on startup credits, behind a hard stop (D-466)

> Owner, Dec 3 2026: "check if these can help we can use any products which gives acess to or credits to students with educational mail and xxx for startups programs".

## Why

`AI_MODEL` is empty in `wrangler.jsonc`, so `server/_core/modelRouter.ts` is unconfigured. Every AI feature in `server/ai.ts` returns its fixed fallback text: the career copilot, the referral pitch drafts, the fit summary, referrer matching and the proactive brief. D-443 asks AI to do the person's work wherever it can. This row turns a real model on without a card ever being charged.

## Provider (D-466)

1. **Primary: Azure OpenAI on the Microsoft for Startups credits.** Its endpoint is OpenAI-compatible, so this is configuration only. The credits live in a sponsorship subscription that stops instead of charging a card. Microsoft does not train on the data sent.
2. **Fallback: Anthropic's API on the owner's Anthropic partner credits.** Its OpenAI-compatible endpoint also needs configuration only. Prepaid credits with auto-reload off and a monthly workspace spend limit are the hard stop. Anthropic does not train on API data by default.
3. AWS Bedrock (Activate credits) stays a third option: its API isn't OpenAI-compatible, so it needs code.

## Steps

| # | Who | Step |
|---|---|---|
| 1 | Agent | Drafts one line for the Privacy page naming the chosen provider, what is sent (the text a person submits to an AI helper, such as a role, a note or résumé excerpts) and that it isn't used for training. |
| 2 | Owner | Approves that line. Terms and Privacy text is reserved to him (D-434). Nothing turns on before it is live. |
| 3 | Owner | Creates the model deployment on his account, with a budget alert, and sets the three values as Worker secrets: `AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, `AI_MODEL`. Keys never go in chat or the repo (D-059). |
| 4 | Agent | Before step 3 takes effect: confirms per-person daily caps exist and hold across restarts (D-138), and adds them if the existing caps are process-local only. |
| 5 | Agent | Live check of each feature in `server/ai.ts` as the demo seeker and demo referrer, at 1280 and 390: real output, clearly labelled as a suggestion the person edits and approves, fallback still shown when the provider fails. Sentry watched for 24 hours. |

**Rollback:** remove `AI_MODEL`; every feature returns to its fallback text at once.

**Human (D-454):** a seeker staring at a blank note wants help to sound credible, and fears sounding generic. A draft they edit keeps them in control (self-determination). **Agent (D-443):** an agent acting for the person gets the same drafts under the person's grant.

## OPS-ai-durable-caps execution contract

- **Count caps:** start at 20 provider attempts per canonical person per UTC day (D-138), plus a conservative engineering global cap of 200 attempts per UTC day. The global cap is changeable; neither cap is a paid allowance or spending authorization. Cover all general AI helpers and both custom and legacy provider paths.
- **Identity and storage:** authenticated callers pass the server-resolved canonical person, never an account/client identity or a trusted client-body value. Consume the global and person buckets together in one atomic existing `consumeDurableLimits` transaction using `workEmailOtpRateLimits`; no new migration. Hash and namespace counter keys; store no prompt, email or position data in them.
- **Failure and recovery:** invalid identity or a missing/failing store means no provider call and a deterministic fallback. Failed or timed-out provider attempts remain spent. At a cap, plainly tell the person it resets at midnight UTC, preserve an editable fallback, and return valid JSON for structured features. Never retry through a second provider in the same request.
- **Release boundary:** these are count caps only, not a dollar-liability reservation or proof of a credit-backed hard stop. Provider hard stop, actual account settings, dataflow/consent and live proof remain owner release tasks. No activation, new dependency/environment variable or legal-page mutation; `AI_MODEL` stays empty.

**Exact planned targets:** `server/_core/modelRouter.ts`, existing `server/_core/modelRouter.test.ts`, `server/_core/llm.ts`, new `server/_core/llm.test.ts`, `server/ai.ts`, `server/ai.test.ts`, authenticated caller boundaries `server/routers.ts` + `server/routers.ai.test.ts` and `server/privateReferralRoutes.ts` + `server/privateReferralRoutes.integration.test.ts`, `docs/plans/OPS-ai-model-on.md`, and `docs/plans/assignments.json`. The primary approved the two legacy transport paths because four hidden retries could turn one admitted completion into five provider requests. All authenticated callers must pass the server-resolved `canonicalPersonId`, never the account id or client body. The separate prior-holder worktree and its untracked usage-test file remain untouched.

**Central admission contracts (GPT-6.1 Sol · 7c2b):** `admitAiProviderAttempt(canonicalPersonId: number | null | undefined): Promise<"allowed" | "rate_limited" | "unavailable">` checks a positive safe-integer identity before storage, then consumes exactly the hashed `ai-global` (200) and `ai-person` (20) buckets, global first, together in one existing transaction with 86,400,000 ms UTC windows. Missing/failing storage returns `unavailable`; a committed failed provider attempt stays spent. `AI_CAP_NOTICE: string` names midnight UTC; `aiCapFallback(fallback: string, format?: "json"): string` keeps the editable fallback and, for JSON objects, validates and retains its fields while adding `notice`. `routeChat` adds optional `canonicalPersonId`, `fallbackFormat: "json"` and `tool`; its return stays `Promise<string>`. It checks provider configuration before storage and chooses one provider only. Capped legacy calls use the backward-compatible second argument `LlmRequestOptions = { retry?: "none"; signal?: AbortSignal }` on `invokeLLM(params, options?)` and `listLLMModels(options?)`: one shared 30-second signal after admission, no hidden retry, cancellation terminal and no request for a pre-aborted signal. Existing transport callers retain four retries; payloads and cost logging remain unchanged. The optional `tool` is forwarded through legacy `costContext`. These paths add no environment key, table, dependency or activation.

**Test-first checkpoint (GPT-6.1 Sol · 9be2):** edit only the three existing router/caller test files and these two task documents. Proposed `routeChat` input adds `canonicalPersonId` and an optional `fallbackFormat: "json"`; its return remains a string. A capped JSON fallback retains its original fields and adds a plain `notice` containing the midnight UTC reset, rather than corrupting JSON with a prose suffix. Tests inject the existing transactional memory `DurableLimitStore` while exercising the real `consumeDurableLimits` admission logic. Runtime implementation is deferred; these regressions must first fail for missing admission and identity forwarding, with baseline controls still green.

**10/10 precheck (acceptance to prove, not proof):** every seeker/referrer and general helper, both provider paths, supported languages, keyboard/screen-reader use, desktop/phone, entry path and country must retain an honest editable suggestion/fallback. Prove canonical-person sharing across accounts, atomic person/global limits under concurrency and restarts, UTC rollover, invalid identity, missing/erroring storage, empty/error/slow/offline states, spent failures/timeouts, valid structured JSON and no second-provider retry. Cap/reset copy must be plain, with no false success; users remain in control. Source tests and signed-in desktop/phone live evidence remain unverified release requirements.

**Read receipt (takeover):** main `27d24e590` (refreshed from `4a125a8d5`); D-138/D-466/D-475 and latest D-477; `docs/BRIEF.md`, `docs/PRD.md`, `AGENTS.md`, `docs/BUILD_CONTINUITY.md`, `COLLABORATION.md`, `docs/BUGFREE_GATE.md` and `docs/KIT_V4_BUILD_PLAN.md` process sections read. Prior branch history: empty claim `6ed004133` and takeover `1446a4bb9` only; no PR.

## Privacy sentence — DRAFT FOR OWNER APPROVAL ONLY

Proposed sentence: “When you choose an AI helper, Microsoft Azure OpenAI processes the text and any profile or résumé information you submit to generate a suggestion; Microsoft does not use these prompts or responses to train foundation models without permission, and may process them for abuse monitoring.”

Source receipt: [Microsoft Azure OpenAI data privacy](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/openai/data-privacy), official page verified by parent; page changelog Nov 17 2026, retrieved Dec 6 2026. The sentence is a paraphrase, not a verbatim quote or legal recommendation. Neither zero retention nor deployed provider/account settings is verified. A provider change requires new owner review of the sentence. `TrustPrivacy` remains untouched.

## Status

- Dec 6 2026: `OPS-ai-durable-caps` — GPT-6.1 Sol · 7c2b; central admission/transport step on base `0ba4d1ada`. Scoped source proof passed serially: `pnpm exec vitest run server/_core/modelRouter.test.ts --maxWorkers=1 --no-color` **41/41**, then `pnpm exec vitest run server/_core/llm.test.ts --maxWorkers=1 --no-color` **17/17**. Covers the original admission regressions plus malformed output, safe logging, shared legacy deadline/no retries, GET/POST failures, pre-aborted/cancelled calls, unchanged default five attempts, multimodal serialization and cost logging. `git diff --check` passed. Helper/caller wiring is a separate concurrent step; integrated typecheck/build, real-MySQL acceptance and signed-in desktop/phone release evidence remain **UNVERIFIED**. No provider/account access, `AI_MODEL` change, legal-page edit or activation.
- Dec 6 2026: `OPS-ai-durable-caps` — GPT-6.1 Sol · 9be2; current base main `99fb0eaf` merged at `211173851`; test-first regression checkpoint only. Runtime implementation and acceptance testing **UNVERIFIED**. Baseline: 53/53 passed. Focused serial run (`pnpm exec vitest run server/_core/modelRouter.test.ts server/routers.ai.test.ts server/privateReferralRoutes.integration.test.ts --maxWorkers=1 --no-color`): **32 intended assertion failures / 53 passed / 85 total** — 24 admission regressions, six tRPC canonical-person forwarding cases and two smart-pitch forwarding cases; no added-test setup error. The preceding parallel rerun also hit one existing referral-link HTTP parse flake, absent on baseline, first regression run and final serial run. `git diff --check`, task JSON/owns validation and empty `AI_MODEL` check passed. Extra `pnpm check` stopped after over eight minutes; typecheck remains **UNVERIFIED**. `AI_MODEL` stays empty; no Privacy page edit, PR, landing or activation.
- Dec 6 2026: `OPS-ai-durable-caps` takeover — GPT-6.1 Sol · e0c2; source implementation/testing in progress **UNVERIFIED**; `AI_MODEL` kept empty.
- Dec 5 2026 (D-475): steps 1 and 4 split out as runnable `todo` row `OPS-ai-durable-caps` (durable per-person/global daily AI caps across restarts + drafted Privacy line in this packet, `AI_MODEL` kept empty); `OPS-ai-model-on` stays at `owner` solely for steps 2-3 (owner Privacy approval + Worker secrets) and step 5's post-secret live check.
- Dec 3 2026: registered by Claude Code · a746 (D-466). Parked at owner for steps 2 and 3. Nothing is switched on.

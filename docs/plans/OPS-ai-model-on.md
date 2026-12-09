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
| 3 | Owner | In Azure AI Foundry on the Microsoft for Startups sponsorship subscription, creates an Azure OpenAI resource, deploys the cheapest current "mini" chat model and sets a budget alert. He then sets two Worker secrets: `AI_PROVIDER_BASE_URL` = `https://<resource>.openai.azure.com/openai/v1` (Azure's OpenAI-compatible v1 endpoint, which accepts the key as `Authorization: Bearer`, as `server/_core/modelRouter.ts` sends it) and `AI_PROVIDER_API_KEY`. `AI_MODEL` is a plain variable in `wrangler.jsonc`, and a secret of the same name would clash with it, so he tells the agent only the deployment name (not secret). The agent puts it in `AI_MODEL` in the release pull request after steps 2 and 4. Keys never go in chat or the repo (D-059). |
| 4 | Agent | Before step 3 takes effect: confirms per-person daily caps exist and hold across restarts (D-138), and adds them if the existing caps are process-local only. |
| 5 | Agent | Live check of each feature in `server/ai.ts` as the demo seeker and demo referrer, at 1280 and 390: real output, clearly labelled as a suggestion the person edits and approves, fallback still shown when the provider fails. Sentry watched for 24 hours. |

**Rollback:** set `AI_MODEL` back to `""`; every feature returns to its fallback text at once.

**Human (D-454):** a seeker staring at a blank note wants help to sound credible, and fears sounding generic. A draft they edit keeps them in control (self-determination). **Agent (D-443):** an agent acting for the person gets the same drafts under the person's grant.

## Build now with a stand-in provider (D-484)

Row `OPS-ai-model-build` (Tier 2) does everything up to the flip without a real key.
- Add `scripts/mock-ai-provider.mjs`, a local OpenAI-compatible stand-in serving `POST /v1/chat/completions` with a Bearer check. It returns deterministic replies, and on request a 401, a 500 or a slow reply.
- Add `server/aiStandIn.test.ts`, which drives every function in `server/ai.ts` through `server/_core/modelRouter.ts` against it: real output when it answers, the fixed fallback on 401, 500 and timeout, and the D-138 durable caps refusing past the limit.
- Document the dummy values for local runs in `.env.example`: `AI_PROVIDER_BASE_URL=http://localhost:4010/v1`, `AI_PROVIDER_API_KEY=dummy`, `AI_MODEL=stand-in-mini`.
- Capture each AI surface at 1280 and 390 against the stand-in, showing output labelled as a suggestion the person edits and approves.
- Never put a dummy value in the Worker secrets or `wrangler.jsonc`. All three values set turn the router on, and every request would then fail.

**GPT-5 request shape (D-485 (3)):** the stand-in refuses `max_tokens` and a non-default `temperature` with a 400, as GPT-5-family deployments do, and can return an empty `content` after reasoning. `server/aiStandIn.test.ts` proves the router sends `max_completion_tokens`, sets the lowest `reasoning_effort`, and falls back on an empty reply.

`OPS-ai-model-on` is then: fix the request shape in `server/_core/modelRouter.ts` and `server/_core/llm.ts` (verified against Microsoft's current docs and one real call), then `AI_MODEL` = `gpt-5.4-mini` (D-485). That follows his two real secrets, then the live check and 24 hours of Sentry.

## Status

- Dec 9 2026: the owner set both Worker secrets, `AI_PROVIDER_BASE_URL` and `AI_PROVIDER_API_KEY`, on the `skipwaitmanus` Worker ("secrets set"), and set the Azure budget alert ("set the budget too"). Step 3 is done. The router stays off until `AI_MODEL` is set, so nothing changes for users yet. The row moves from `owner` to `todo`: after `OPS-ai-durable-caps` and `OPS-ai-model-build` land, the agent fixes the GPT-5 request shape (D-485 (3)), sets `AI_MODEL` = `gpt-5.4-mini` and runs step 5. If the first real call returns 401 or 404, report the exact status with `--report` and stop; the key and address are the owner's to recheck.

- Dec 9 2026 (D-485): the owner deployed `gpt-5.4-mini` (Data Zone Standard US, 50,000 tokens and 50 requests a minute). Step 3's remaining owner part is setting the two Worker secrets and the budget alert. `AI_MODEL` = `gpt-5.4-mini` after the request-shape fix.

- Dec 9 2026: the owner approved the D-483 (2) Privacy line ("approved, use that privacy line"). It is on `/privacy` (`client/src/pages/TrustPrivacy.tsx`, updated 9 Dec 2026), pinned by `client/src/pages/trustPrivacy.test.tsx`. Step 2 is done. Step 3 remains the owner's.

- Dec 9 2026 (D-483): the owner chose Azure OpenAI on the Microsoft for Startups credits ("use microsoft credits"). Step 1's draft line is in D-483 (2), waiting for his yes. Steps 2 and 3 remain his: approve the line, then create the deployment with a budget alert and set the three Worker secrets.

- Dec 7 2026 (D-480 (2)(f)): `OPS-ai-durable-caps` unblocked — any session hitting a local dirty worktree uses a fresh session-tagged worktree folder from `origin/agent/queue/ops-ai-durable-caps`, merges `origin/main`, fixes the shard test failures on PR #2296, and lands (`server/_core/llm.ts`, `server/_core/llm.test.ts`, `server/routers.ai.test.ts`, `server/privateReferralRoutes.integration.test.ts` added to `owns`).
- Dec 5 2026 (D-475): steps 1 and 4 split out as runnable `todo` row `OPS-ai-durable-caps` (durable per-person/global daily AI caps across restarts + drafted Privacy line in this packet, `AI_MODEL` kept empty); `OPS-ai-model-on` stays at `owner` solely for steps 2-3 (owner Privacy approval + Worker secrets) and step 5's post-secret live check.
- Dec 3 2026: registered by Claude Code · a746 (D-466). Parked at owner for steps 2 and 3. Nothing is switched on.

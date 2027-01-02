import { z } from "zod";
import { BedrockFailure, bedrockConfig, bedrockConverse } from "./bedrock";
import { ENV } from "./env";
import { consumeDurableLimits, durableLimiterKey } from "./durableRateLimit";
import type { LlmRequestOptions } from "./llm";

/**
 * Vendor-neutral OpenAI-compatible model router.
 *
 * Any provider exposing /v1/chat/completions works: Together, Groq, Fireworks,
 * DeepSeek, Qwen (DashScope), Mistral, OpenRouter, vLLM, Ollama, LM Studio...
 * Swapping models is a config change only — no code edits:
 *
 *   AI_PROVIDER_BASE_URL=https://api.groq.com/openai/v1
 *   AI_PROVIDER_API_KEY=gsk_...
 *   AI_MODEL=llama-3.3-70b-versatile
 *
 * Precedence: explicit AI_* env > Amazon Bedrock > legacy Forge (manus managed runtime) > none.
 * Callers must always pass a deterministic fallback string. When a provider is configured and the call fails, the
 * router returns that fallback WITH a notice saying the assistant is unavailable - a silent fallback reads to the member
 * as a real answer, which is the defect this notice removes. A deployment with no provider configured at all still
 * returns the plain fallback, because there is nothing to report a failure of.
 */

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

const UTC_DAY_MS = 86_400_000;
const completionSchema = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) });
const jsonFallbackSchema = z.record(z.string(), z.json());
export const AI_CAP_NOTICE = "The daily AI limit has been reached. It resets at midnight UTC. You can still edit this draft.";

export const AI_UNAVAILABLE_NOTICE = "The AI assistant is unavailable right now, so this is a saved draft you can edit.";

/** The fallback, plus the sentence that tells the member why it is a fallback and not the model's answer. */
export function aiUnavailableFallback(fallback: string, format?: "json"): string {
  if (format !== "json") return `${fallback}\n\n${AI_UNAVAILABLE_NOTICE}`;
  try {
    return JSON.stringify({ ...jsonFallbackSchema.parse(JSON.parse(fallback)), notice: AI_UNAVAILABLE_NOTICE });
  } catch {
    console.warn("[ModelRouter] invalid_json_fallback");
    return JSON.stringify({ fallback, notice: AI_UNAVAILABLE_NOTICE });
  }
}

export function aiCapFallback(fallback: string, format?: "json"): string {
  if (format !== "json") return `${fallback}\n\n${AI_CAP_NOTICE}`;
  try {
    return JSON.stringify({ ...jsonFallbackSchema.parse(JSON.parse(fallback)), notice: AI_CAP_NOTICE });
  } catch {
    console.warn("[ModelRouter] invalid_json_fallback");
    return JSON.stringify({ fallback, notice: AI_CAP_NOTICE });
  }
}

/** One committed provider attempt, shared by every general AI helper; failures stay spent. */
export async function admitAiProviderAttempt(canonicalPersonId: number | null | undefined): Promise<"allowed" | "rate_limited" | "unavailable"> {
  if (typeof canonicalPersonId !== "number" || !Number.isSafeInteger(canonicalPersonId) || canonicalPersonId <= 0) {
    console.warn("[ModelRouter] admission_invalid_identity");
    return "unavailable";
  }
  try {
    // Keep global first for a consistent lock order. Either both counters commit or neither does.
    const result = await consumeDurableLimits([
      { key: durableLimiterKey("ai-global", "all"), windowMs: UTC_DAY_MS, limit: 200 },
      { key: durableLimiterKey("ai-person", String(canonicalPersonId)), windowMs: UTC_DAY_MS, limit: 20 },
    ]);
    if (result.allowed) return "allowed";
    if (result.reason === "unavailable") console.warn("[ModelRouter] admission_unavailable");
    return result.reason;
  } catch {
    console.warn("[ModelRouter] admission_unavailable");
    return "unavailable";
  }
}

export function modelRouterConfigured(): boolean {
  return Boolean(process.env.AI_PROVIDER_BASE_URL && process.env.AI_PROVIDER_API_KEY && process.env.AI_MODEL);
}

// AI-UNCONFIGURED-LOUD (owner, 1 Jan 2027): production held no AI_PROVIDER_* and no BUILT_IN_FORGE_* at all, so
// modelRouterConfigured() was false, every AI surface answered its deterministic fallback, and nothing anywhere said
// so - the same silent substitution the unavailable notice removed, one level further out. A deployment with no
// provider is now visible in two places: this status (which /api/health reports as one fixed word) and a startup
// warning that names the variables that are missing.
export type AiProviderStatus = { configured: boolean; provider: "ai-env" | "bedrock" | "forge" | "none"; missing: string[] };

const AI_ENV_NAMES = ["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL"] as const;
const BEDROCK_NAMES = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "BEDROCK_REGION", "BEDROCK_MODEL_ID"] as const;
const FORGE_NAMES = ["BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY"] as const;

/** Which transport this process would use, and when there is none, exactly which variables are absent. */
export function aiProviderStatus(env: Record<string, string | undefined> = process.env): AiProviderStatus {
  const has = (key: string) => Boolean(env[key]?.trim());
  const regionPresent = has("BEDROCK_REGION") || has("AWS_REGION");
  const bedrockMissing = BEDROCK_NAMES.filter(key => (key === "BEDROCK_REGION" ? !regionPresent : !has(key)));
  if (AI_ENV_NAMES.every(has)) return { configured: true, provider: "ai-env", missing: [] };
  if (bedrockMissing.length === 0) return { configured: true, provider: "bedrock", missing: [] };
  if (FORGE_NAMES.every(has)) return { configured: true, provider: "forge", missing: [] };
  return {
    configured: false,
    provider: "none",
    missing: [...AI_ENV_NAMES.filter(key => !has(key)), ...bedrockMissing, ...FORGE_NAMES.filter(key => !has(key))],
  };
}

const reportedUnconfigured = new Set<string>();

/** Log the missing configuration once per distinct set of names; a fixed, closed line with no request data in it. */
export function reportAiUnconfigured(status: AiProviderStatus = aiProviderStatus()): void {
  if (status.configured) return;
  const key = status.missing.join(",");
  if (reportedUnconfigured.has(key)) return;
  reportedUnconfigured.add(key);
  console.warn(`[ModelRouter] ai_unconfigured missing=${key}`);
}

/**
 * D-485 (3) / AI-REASONING-EFFORT-PER-FAMILY (2 Jan 2027): the reasoning_effort a model family accepts, or
 * undefined when it takes no such field at all.
 *
 * The field is not universal. Groq rejects a value outside a model's supported set with a 400, and a plain
 * open-weight model such as llama-3.1-8b-instant rejects the field itself, so the router omits it there instead
 * of defaulting to a value the model will refuse. That is why this returns undefined rather than a value: the
 * body is built from what the family takes, not from one global default.
 *
 *   gpt-5 family  -> "minimal" for the original GPT-5 ids, "none" for gpt-5.1 and later (gpt-5.4-mini)
 *   gpt-oss       -> "low" (medium is the provider's default; ask for the least reasoning it allows)
 *   qwen3         -> "none" (documented to disable reasoning)
 *   anything else -> no field at all
 */
export function reasoningEffortFor(model: string | undefined): "minimal" | "low" | "none" | undefined {
  const id = (model ?? "").trim().toLowerCase();
  if (/^gpt-5/.test(id)) return /^gpt-5($|-)/.test(id) ? "minimal" : "none";
  if (/(^|\/)gpt-oss/.test(id)) return "low";
  if (/(^|\/)qwen3/.test(id)) return "none";
  return undefined;
}

/**
 * AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): no lane can read the Worker console, so the last completion failure is kept in
 * memory and served on /api/health. The code is a closed vocabulary derived from the status, never the provider's own
 * words: a message is configuration and a status is a fact. The record carries no model id, no body, no key and no
 * request text, so it can sit on a public route.
 */
export type AiFailureCode = "unauthorized" | "model_or_path_not_found" | "bad_request" | "rate_limited" | "provider_error" | "transport_error" | "not_attempted";
export type AiFailure = { at: number; transport: AiProviderStatus["provider"]; status: number | null; code: AiFailureCode };

export function aiFailureCodeForStatus(status: number | null): AiFailureCode {
  if (status === null) return "transport_error";
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "model_or_path_not_found";
  if (status === 400 || status === 422) return "bad_request";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_error";
  // A status outside every branch above is still a failed call, and "provider_error" is the only honest bucket for it.
  return "provider_error";
}

let lastAiFailure: AiFailure | null = null;

export function recordAiFailure(failure: Omit<AiFailure, "at">): void {
  lastAiFailure = { at: Date.now(), ...failure };
}

/** The last failed completion, or null when nothing has failed since this process started. */
export function lastAiFailureRecord(): AiFailure | null {
  return lastAiFailure;
}

/** Test seam: a process starts with no failure recorded. */
export function clearAiFailureRecord(): void {
  lastAiFailure = null;
}

const DEFAULT_CHAT_TIMEOUT_MS = 30_000;

/** Optional caller deadline (VOUCH-backend); invalid values keep the default 30,000 ms. */
function chatTimeoutMs(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_CHAT_TIMEOUT_MS;
}

export async function routeChat(input: {
  system: string; user: string; maxTokens?: number; fallback: string;
  canonicalPersonId?: number | null; fallbackFormat?: "json"; tool?: string; timeoutMs?: number;
}): Promise<string> {
  const customProvider = modelRouterConfigured();
  const bedrock = customProvider ? null : bedrockConfig();
  if (!customProvider && !bedrock && !(ENV.forgeApiUrl && ENV.forgeApiKey)) {
    // The member still gets the plain draft - there is no failed call to report - but the deployment is not allowed
    // to be quiet about having no model at all.
    reportAiUnconfigured();
    recordAiFailure({ transport: "none", status: null, code: "not_attempted" });
    return input.fallback;
  }
  const admission = await admitAiProviderAttempt(input.canonicalPersonId);
  if (admission === "rate_limited") return aiCapFallback(input.fallback, input.fallbackFormat);
  if (admission !== "allowed") return input.fallback;

  try {
    const signal = AbortSignal.timeout(chatTimeoutMs(input.timeoutMs));
    if (customProvider) {
      const base = (process.env.AI_PROVIDER_BASE_URL ?? "").replace(/\/$/, "");
      const effort = reasoningEffortFor(process.env.AI_MODEL);
      const response = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.AI_PROVIDER_API_KEY}` },
        body: JSON.stringify({
          model: process.env.AI_MODEL,
          messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
          // D-485 (3): the provider request shape — max_completion_tokens, no temperature, and the family's own
          // reasoning effort. AI-REASONING-EFFORT-PER-FAMILY (2 Jan 2027): the field is sent only where the model
          // takes it; a plain model gets no field rather than one it rejects.
          max_completion_tokens: input.maxTokens ?? 700,
          ...(effort === undefined ? {} : { reasoning_effort: effort }),
        }),
        signal,
      });
      if (!response.ok) {
        // AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): this used to log one word, so a provider's own answer was lost and a
        // failing deployment could only be guessed at. Name the transport, the status and the start of the body; the key
        // travels in the Authorization header and is never read here. Member-facing behaviour is unchanged: the same
        // fallback and the same notice go back to the member.
        let body = "";
        // A test double or a provider that answers with no body must not turn this log into a second failure.
        try { body = (await response.text()).replace(/\s+/g, " ").slice(0, 300); } catch { body = ""; }
        console.warn(`[ModelRouter] provider_error transport=ai-env status=${response.status} body=${body}`);
        recordAiFailure({ transport: "ai-env", status: response.status, code: aiFailureCodeForStatus(response.status) });
        return aiUnavailableFallback(input.fallback, input.fallbackFormat);
      }
      const result = completionSchema.safeParse(await response.json());
      signal.throwIfAborted();
      if (result.success) {
        const content = result.data.choices[0]?.message.content.trim();
        if (content) return content;
      }
      console.warn("[ModelRouter] invalid_completion transport=ai-env");
    } else if (bedrock) {
      const reply = await bedrockConverse({
        config: bedrock,
        system: input.system,
        messages: [{ role: "user", content: input.user }],
        maxTokens: input.maxTokens ?? 700,
        signal,
      });
      signal.throwIfAborted();
      if (reply.text) return reply.text;
      console.warn("[ModelRouter] bedrock_no_completion transport=bedrock");
    } else {
      const { invokeLLM, listLLMModels } = await import("./llm");
      const options: LlmRequestOptions = { retry: "none", signal };
      const { data } = await listLLMModels(options);
      signal.throwIfAborted();
      const model = data.find(m => m.id === "gpt-5-mini")?.id || data.find(m => m.id.startsWith("gpt-5"))?.id || data[0]?.id;
      if (model) {
        const response = await invokeLLM({
          model, messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
          maxTokens: input.maxTokens ?? 700, ...(input.tool ? { costContext: { tool: input.tool } } : {}),
        }, options);
        signal.throwIfAborted();
        const content = response.choices[0]?.message?.content;
        if (typeof content === "string" && content.trim()) return content.trim();
      }
      console.warn("[ModelRouter] legacy_no_completion transport=forge");
    }
  } catch (error) {
    // A configured provider that cannot answer is a failure to report, not a quiet substitution.
    // AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): the transport and the thrown error are named here too, because a timeout or
    // a thrown fetch says nothing about which of the three transports was answering, and the empty reason read as no
    // information at all.
    const name = error instanceof Error ? error.name : typeof error;
    const message = (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300);
    console.warn(`[ModelRouter] request_failed transport=${aiProviderStatus().provider} name=${name} message=${message}${error instanceof BedrockFailure ? ` reason=${error.reason}` : ""}`);
    recordAiFailure({ transport: aiProviderStatus().provider, status: null, code: "transport_error" });
  }
  return aiUnavailableFallback(input.fallback, input.fallbackFormat);
}

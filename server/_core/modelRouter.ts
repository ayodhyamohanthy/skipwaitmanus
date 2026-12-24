import { z } from "zod";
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
 * Precedence: explicit AI_* env > legacy Forge (manus managed runtime) > none.
 * Callers must always pass a deterministic fallback string; the router returns
 * it on any failure so the product keeps working without any model at all.
 */

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

const UTC_DAY_MS = 86_400_000;
const completionSchema = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1) });
const jsonFallbackSchema = z.record(z.string(), z.json());
export const AI_CAP_NOTICE = "The daily AI limit has been reached. It resets at midnight UTC. You can still edit this draft.";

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

/**
 * D-485 (3): the lowest reasoning_effort the GPT-5 family takes. The original GPT-5 models take
 * "minimal"; gpt-5.1 and later (including the deployed gpt-5.4-mini) take "none". Unknown ids use "none".
 */
export function lowestReasoningEffort(model: string | undefined): "none" | "minimal" {
  const id = (model ?? "").trim().toLowerCase();
  return /^gpt-5($|-)/.test(id) ? "minimal" : "none";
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
  if (!customProvider && !(ENV.forgeApiUrl && ENV.forgeApiKey)) return input.fallback;
  const admission = await admitAiProviderAttempt(input.canonicalPersonId);
  if (admission === "rate_limited") return aiCapFallback(input.fallback, input.fallbackFormat);
  if (admission !== "allowed") return input.fallback;

  try {
    const signal = AbortSignal.timeout(chatTimeoutMs(input.timeoutMs));
    if (customProvider) {
      const base = (process.env.AI_PROVIDER_BASE_URL ?? "").replace(/\/$/, "");
      const response = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.AI_PROVIDER_API_KEY}` },
        body: JSON.stringify({
          model: process.env.AI_MODEL,
          messages: [{ role: "system", content: input.system }, { role: "user", content: input.user }],
          // D-485 (3): GPT-5-family request shape — max_completion_tokens, no temperature, lowest reasoning effort.
          max_completion_tokens: input.maxTokens ?? 700,
          reasoning_effort: lowestReasoningEffort(process.env.AI_MODEL),
        }),
        signal,
      });
      if (!response.ok) {
        console.warn("[ModelRouter] provider_error");
        return input.fallback;
      }
      const result = completionSchema.safeParse(await response.json());
      signal.throwIfAborted();
      if (result.success) {
        const content = result.data.choices[0]?.message.content.trim();
        if (content) return content;
      }
      console.warn("[ModelRouter] invalid_completion");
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
      console.warn("[ModelRouter] legacy_no_completion");
    }
  } catch {
    console.warn("[ModelRouter] request_failed");
  }
  return input.fallback;
}

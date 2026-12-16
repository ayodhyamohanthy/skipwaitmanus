import { eq } from "drizzle-orm";
import { z } from "zod";
import { reasonsCoachControl } from "../drizzle/schema";
import {
  REASONS_COACH_ENABLED, REASONS_COACH_PROMPT, filterCoachQuestions, reasonsCoachInputSchema,
  type ReasonsCoachAdmission, type ReasonsCoachInput,
} from "../shared/reasonsCoach";
import { reasonsCoachPolicySchema, type ReasonsCoachPolicy } from "../shared/reasonsCoachBudget";
import type { CoachDatabase } from "./reasonsCoachBudgetAuthority";
import type { CoachAttempt } from "./reasonsCoachBudgetReservation";
import {
  createReasonsCoachBudgetStore, type ReasonsCoachBudgetAdmission, type ReasonsCoachCapability,
} from "./reasonsCoachBudgetStore";
import { captureServerError } from "./sentry";

export const REASONS_COACH_MAX_REQUEST_BYTES = 8192;
export const REASONS_COACH_MAX_RESPONSE_BYTES = 32 * 1024;
export const REASONS_COACH_MAX_CALL_MS = 10_000;
export const REASONS_COACH_MAX_OUTPUT_TOKENS = 240;

export type ReasonsCoachRuntimeEnv = {
  url: string | undefined;
  apiKey: string | undefined;
  model: string | undefined;
  fundingPoolId: string | undefined;
  hmacKey: string | undefined;
};

const uuidV4 = z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
// Mirrors the shared funding-policy endpoint/model rules (shared/reasonsCoachBudget.ts):
// one credential-free HTTPS endpoint (optional Azure dated api-version) and one pinned model.
const endpointSchema = z.string().max(2048).url().refine(value => {
  try {
    const url = new URL(value);
    return value === value.trim() && url.protocol === "https:" && !url.username && !url.password && !url.hash
      && (url.searchParams.size === 0 || (url.searchParams.size === 1 && url.searchParams.has("api-version")
        && /^\d{4}-\d{2}-\d{2}(?:-preview)?$/.test(url.searchParams.get("api-version") ?? "")));
  } catch { return false; }
}, "Use one credential-free HTTPS endpoint, with only an optional dated api-version");
const modelSchema = z.string().min(1).max(255).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/)
  .refine(value => value === value.trim() && value.toLowerCase() !== "auto", "Pin one model");
const apiKeySchema = z.string().min(1).max(4096)
  .refine(value => value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value), "Provide one provider API key");
const hmacKeySchema = z.string().max(4096)
  .refine(value => value.trim() === value && Buffer.byteLength(value, "utf8") >= 32, "Use at least 32 bytes of key material");
const runtimeConfigSchema = z.strictObject({
  url: endpointSchema,
  apiKey: apiKeySchema,
  model: modelSchema,
  fundingPoolId: uuidV4,
  hmacKey: hmacKeySchema,
});
export type ReasonsCoachRuntimeConfig = z.infer<typeof runtimeConfigSchema>;

/** Reads the five coach-only keys without interpreting blank values as enabled configuration. */
function readProcessReasonsCoachEnv(): ReasonsCoachRuntimeEnv {
  return {
    url: process.env.REASONS_COACH_PROVIDER_URL,
    apiKey: process.env.REASONS_COACH_PROVIDER_API_KEY,
    model: process.env.REASONS_COACH_MODEL,
    fundingPoolId: process.env.REASONS_COACH_FUNDING_POOL_ID,
    hmacKey: process.env.REASONS_COACH_HMAC_KEY,
  };
}

/** Validates the private coach configuration; any blank or malformed value denies every call. */
export function parseReasonsCoachRuntimeConfig(raw: ReasonsCoachRuntimeEnv): ReasonsCoachRuntimeConfig | null {
  const parsed = runtimeConfigSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type ReasonsCoachCallResult =
  | { state: "completed"; outcome: "succeeded" | "failed" | "unknown"; questions: string[] }
  | { state: "unavailable" };

export type ReasonsCoachService = {
  enabled(): boolean;
  ready(): boolean;
  admit(attempt: CoachAttempt): Promise<ReasonsCoachBudgetAdmission>;
  call(request: { capability: ReasonsCoachCapability; accountId: number; input: ReasonsCoachInput }): Promise<ReasonsCoachCallResult>;
};

export type ReasonsCoachServiceDeps = {
  database: () => Promise<CoachDatabase | null>;
  env?: () => ReasonsCoachRuntimeEnv;
  fetch?: typeof fetch;
  now?: () => number;
  enabled?: () => boolean;
  clock?: () => { now: Date; trusted: boolean };
  onFailure?: (stage: "storage" | "dispatch" | "completion") => void;
  onProviderFailure?: (code: string, status?: number) => void;
};

type ProviderFailureCode =
  | "config" | "input" | "policy" | "deadline" | "request_too_large" | "http_error" | "redirect"
  | "malformed_response" | "oversized_response" | "stream_error" | "network" | "timeout";
type CoachOperationResult = {
  state: "succeeded" | "failed" | "unknown";
  value: { questions: string[] };
};
type BoundedRead =
  | { ok: true; text: string }
  | { ok: false; code: "oversized_response" | "malformed_response" | "stream_error" };

const completionSchema = z.object({
  choices: z.array(z.object({
    message: z.object({ content: z.string() }),
    finish_reason: z.literal("stop"),
  })).min(1).max(1),
});

function isAzureEndpoint(endpoint: string): boolean {
  const url = new URL(endpoint);
  return /(^|\.)openai\.azure\.com$/i.test(url.hostname) || url.searchParams.has("api-version");
}

async function readBoundedBody(response: Response, maxBytes: number): Promise<BoundedRead> {
  const declared = response.headers.get("content-length");
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length < 0) return { ok: false, code: "malformed_response" };
    if (length > maxBytes) {
      try { await response.body?.cancel(); } catch { /* nothing to release */ }
      return { ok: false, code: "oversized_response" };
    }
  }
  if (!response.body) return { ok: false, code: "malformed_response" };
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      if (!step.value || step.value.byteLength === 0) continue;
      total += step.value.byteLength;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* nothing to release */ }
        return { ok: false, code: "oversized_response" };
      }
      chunks.push(step.value);
    }
  } catch {
    return { ok: false, code: "stream_error" };
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks.map(chunk => Buffer.from(chunk))));
    return { ok: true, text };
  } catch {
    return { ok: false, code: "malformed_response" };
  }
}

/**
 * Builds the coach-only service. The provider adapter is not exported on its own: the only
 * path to a provider call is `call()`, which hands the store-minted capability to
 * `store.dispatch`, so forged, reused, mismatched or stale capabilities never reach fetch.
 */
export function createReasonsCoachService(deps: ReasonsCoachServiceDeps): ReasonsCoachService {
  const env = deps.env ?? readProcessReasonsCoachEnv;
  const now = deps.now ?? (() => Date.now());
  const enabled = deps.enabled ?? (() => REASONS_COACH_ENABLED);
  const fetchImpl = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init));
  const clock = deps.clock ?? (() => ({ now: new Date(now()), trusted: true }));
  const report = (code: ProviderFailureCode, status?: number) => {
    if (deps.onProviderFailure) deps.onProviderFailure(code, status);
    else captureServerError(new Error("Reasons coach provider failure"), {
      feature: "reasons_coach_provider", code, ...(status === undefined ? {} : { status }),
    });
  };
  // The store knows the env pool id, not the control row's live revision. Refreshing this
  // binding from the control row inside every database acquisition keeps policy rotation
  // fail-closed: a stale or mismatched revision makes the store deny before admission.
  let configuration: { poolId: string; policyRevision: number } | null = null;
  const store = createReasonsCoachBudgetStore({
    database: async () => {
      configuration = null;
      const db = await deps.database();
      if (!db) return null;
      const config = parseReasonsCoachRuntimeConfig(env());
      if (!config) return db;
      try {
        const rows = await db.select({ activePoolId: reasonsCoachControl.activePoolId, policyRevision: reasonsCoachControl.policyRevision })
          .from(reasonsCoachControl).where(eq(reasonsCoachControl.id, 1)).limit(1);
        const row = rows[0];
        if (row && row.activePoolId === config.fundingPoolId && row.policyRevision >= 1) {
          configuration = { poolId: config.fundingPoolId, policyRevision: row.policyRevision };
        }
      } catch {
        configuration = null;
      }
      return db;
    },
    rootKey: () => parseReasonsCoachRuntimeConfig(env())?.hmacKey ?? "",
    clock,
    enabled,
    configuration: () => configuration,
    onFailure: deps.onFailure,
  });

  async function attempt(context: { input: ReasonsCoachInput; policy: ReasonsCoachPolicy; deadline: Date }): Promise<CoachOperationResult> {
    const empty = () => ({ questions: [] as string[] });
    const failed = (code: ProviderFailureCode, status?: number): CoachOperationResult => {
      report(code, status);
      return { state: "failed", value: empty() };
    };
    const uncertain = (code: ProviderFailureCode, status?: number): CoachOperationResult => {
      report(code, status);
      return { state: "unknown", value: empty() };
    };
    const config = parseReasonsCoachRuntimeConfig(env());
    if (!config) return failed("config");
    const parsedInput = reasonsCoachInputSchema.safeParse(context.input);
    if (!parsedInput.success) return failed("input");
    const parsedPolicy = reasonsCoachPolicySchema.safeParse(context.policy);
    if (!parsedPolicy.success) return failed("policy");
    const policy = parsedPolicy.data;
    if (config.url !== policy.endpoint || config.model !== policy.model
      || policy.billableOutputTokensMax < REASONS_COACH_MAX_OUTPUT_TOKENS) {
      return failed("policy");
    }
    const deadline = context.deadline instanceof Date ? context.deadline.getTime() : Number.NaN;
    const remaining = Math.min(deadline - now(), REASONS_COACH_MAX_CALL_MS);
    if (!Number.isFinite(remaining) || remaining <= 0) return failed("deadline");

    const body: Record<string, unknown> = {
      messages: [
        { role: "system", content: REASONS_COACH_PROMPT },
        { role: "user", content: JSON.stringify(parsedInput.data) },
      ],
      max_completion_tokens: REASONS_COACH_MAX_OUTPUT_TOKENS,
      stream: false,
    };
    const azure = isAzureEndpoint(config.url);
    if (!azure) body.model = policy.model;
    const serialized = JSON.stringify(body);
    if (Buffer.byteLength(serialized, "utf8") > REASONS_COACH_MAX_REQUEST_BYTES) return failed("request_too_large");
    const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
    if (azure) headers["api-key"] = config.apiKey;
    else headers.authorization = `Bearer ${config.apiKey}`;

    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observed = (async () => {
      const response = await fetchImpl(config.url, {
        method: "POST", headers, body: serialized, redirect: "error", signal: controller.signal,
      });
      if (response.redirected) return { kind: "redirect" as const };
      if (!response.ok) return { kind: "http" as const, status: response.status };
      const read = await readBoundedBody(response, REASONS_COACH_MAX_RESPONSE_BYTES);
      if (!read.ok) {
        if (read.code === "oversized_response") return { kind: "oversized_response" as const };
        if (read.code === "malformed_response") return { kind: "malformed_response" as const };
        return { kind: "stream_error" as const };
      }
      return { kind: "text" as const, text: read.text };
    })().then(
      value => ({ kind: "settled" as const, value }),
      () => ({ kind: "error" as const }),
    );
    const timeout = new Promise<{ kind: "timeout" }>(resolve => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve({ kind: "timeout" });
        controller.abort();
      }, remaining);
    });
    const winner = await Promise.race([observed, timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (winner.kind === "timeout") return uncertain("timeout");
    if (winner.kind === "error") return uncertain(timedOut ? "timeout" : "network");
    const value = winner.value;
    if (value.kind === "redirect") return failed("redirect");
    if (value.kind === "http") return failed("http_error", value.status);
    if (value.kind === "oversized_response" || value.kind === "malformed_response") return failed(value.kind);
    if (value.kind === "stream_error") return uncertain("stream_error");
    let parsed: unknown;
    try { parsed = JSON.parse(value.text); } catch { return failed("malformed_response"); }
    const completion = completionSchema.safeParse(parsed);
    if (!completion.success) return failed("malformed_response");
    const content = completion.data.choices[0]?.message.content ?? "";
    const questions = filterCoachQuestions(content.slice(0, 12_000).split(/\r?\n/), parsedInput.data);
    return { state: "succeeded", value: { questions } };
  }

  return {
    enabled,
    ready() {
      return parseReasonsCoachRuntimeConfig(env()) !== null;
    },
    async admit(input: CoachAttempt): Promise<ReasonsCoachBudgetAdmission> {
      if (!enabled()) return { state: "unavailable", reason: "disabled" };
      if (!parseReasonsCoachRuntimeConfig(env())) return { state: "unavailable", reason: "unfunded" };
      try {
        return await store.admit(input);
      } catch {
        captureServerError(new Error("Reasons coach admission failed"), { feature: "reasons_coach_provider", stage: "admit" });
        return { state: "unavailable", reason: "storage" };
      }
    },
    async call(request): Promise<ReasonsCoachCallResult> {
      try {
        const result = await store.dispatch(
          { capability: request.capability, accountId: request.accountId, input: request.input },
          async context => attempt(context),
        );
        if (result.state !== "completed") return { state: "unavailable" };
        return { state: "completed", outcome: result.outcome, questions: result.value.questions };
      } catch {
        captureServerError(new Error("Reasons coach dispatch failed"), { feature: "reasons_coach_provider", stage: "dispatch" });
        return { state: "unavailable" };
      }
    },
  };
}

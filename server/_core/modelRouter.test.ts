import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { admitAiProviderAttempt, aiCapFallback, aiProviderStatus, aiUnavailableFallback, modelRouterConfigured, routeChat, aiFailureCodeForStatus, clearAiFailureRecord, lastAiFailureRecord } from "./modelRouter";
import type { DurableLimitStore } from "./durableRateLimit";
import { createMemoryDurableLimitStore, type MemoryDurableLimitStore } from "./memoryDurableLimitStore";

const usageMocks = vi.hoisted(() => ({
  store: vi.fn<() => Promise<import("./durableRateLimit").DurableLimitStore | null>>(),
  legacy: { forgeApiUrl: "", forgeApiKey: "" },
  listLLMModels: vi.fn(),
  invokeLLM: vi.fn(),
}));
vi.mock("./durableRateLimit", async importOriginal => {
  const original = await importOriginal<typeof import("./durableRateLimit")>();
  return { ...original, mysqlDurableLimitStore: usageMocks.store,
    // Inject storage while retaining the real limiter's transactions and admission logic.
    async consumeDurableLimits(limits: Parameters<typeof original.consumeDurableLimits>[0], options: Parameters<typeof original.consumeDurableLimits>[1] = {}) {
      const store = options.store === undefined ? await usageMocks.store() : options.store;
      return original.consumeDurableLimits(limits, { ...options, store });
    },
  };
});
vi.mock("./env", () => ({ ENV: usageMocks.legacy }));
vi.mock("./llm", () => ({ listLLMModels: usageMocks.listLLMModels, invokeLLM: usageMocks.invokeLLM }));

const IDENTITY = { canonicalPersonId: 41001 };
const T0 = Date.UTC(2026, 11, 6, 12);
let usageStore: MemoryDurableLimitStore;
// Proposed typed input extension; a variable lets the current API run and fail on behavior.
function usageInput(canonicalPersonId: number | null | undefined = IDENTITY.canonicalPersonId) {
  return { system: "Draft only facts", user: "Private candidate note", fallback: FALLBACK, canonicalPersonId };
}
function expectCapFallback(result: string) {
  expect(result).toContain(FALLBACK);
  expect(result).toMatch(/midnight UTC/i);
}

const AI_KEYS = ["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL"] as const;
const CONFIGURED = { AI_PROVIDER_BASE_URL: "https://api.example.test/v1/", AI_PROVIDER_API_KEY: "sk_router_test_key", AI_MODEL: "model-from-config" };
const FALLBACK = "deterministic local draft";

const completion = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });

function stubFetch(handler: () => Promise<unknown>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init: unknown) => {
    calls.push({ url: String(url), init: init as RequestInit });
    return handler();
  }));
  return calls;
}

beforeEach(() => {
  usageStore = createMemoryDurableLimitStore();
  usageMocks.store.mockReset().mockResolvedValue(usageStore);
  usageMocks.legacy.forgeApiUrl = "";
  usageMocks.legacy.forgeApiKey = "";
  usageMocks.listLLMModels.mockReset().mockResolvedValue({ data: [{ id: "gpt-5-mini" }] });
  usageMocks.invokeLLM.mockReset().mockResolvedValue({ choices: [{ message: { content: "legacy provider draft" } }] });
  vi.spyOn(Date, "now").mockReturnValue(T0);
  for (const key of AI_KEYS) delete process.env[key];
  Object.assign(process.env, CONFIGURED);
});

afterEach(() => {
  for (const key of AI_KEYS) delete process.env[key];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("model router", () => {
  it("is configured only when the base URL, key, and model are all present", () => {
    expect(modelRouterConfigured()).toBe(true);
    delete process.env.AI_MODEL;
    expect(modelRouterConfigured()).toBe(false);
  });

  it("builds the request entirely from configuration, so a swap needs no code change", async () => {
    const calls = stubFetch(async () => completion("  swapped model answer  "));
    await expect(routeChat({ ...IDENTITY, system: "be brief", user: "draft my pitch", maxTokens: 64, fallback: FALLBACK })).resolves.toBe("swapped model answer");
    expect(calls).toHaveLength(1);
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    expect(calls[0].url).toBe("https://api.example.test/v1/chat/completions");
    expect(body).toMatchObject({ model: "model-from-config", max_completion_tokens: 64, messages: [{ role: "system", content: "be brief" }, { role: "user", content: "draft my pitch" }] });
    // AI-REASONING-EFFORT-PER-FAMILY (2 Jan 2027): a model id the router cannot place in a reasoning family gets no
    // reasoning_effort field at all. Before this change the body carried reasoning_effort: "none" for every id.
    expect(body).not.toHaveProperty("reasoning_effort");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk_router_test_key");
  });

  it("D-485: sends the GPT-5-family request shape that gpt-5.4-mini accepts", async () => {
    process.env.AI_MODEL = "gpt-5.4-mini";
    const calls = stubFetch(async () => completion("ok"));
    await expect(routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK })).resolves.toBe("ok");
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({ model: "gpt-5.4-mini", max_completion_tokens: 700, reasoning_effort: "none" });
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("temperature");
  });

  it("AI-REASONING-EFFORT-PER-FAMILY: sends reasoning_effort only where the model family takes it", async () => {
    // Groq rejects a value outside a model's supported set with a 400 and a plain open-weight model rejects the field
    // itself, so the body must carry the family's value where one exists and no field at all where none does.
    const cases: Array<[string, string | null]> = [
      ["gpt-5.4-mini", "none"],
      ["gpt-5", "minimal"],
      ["openai/gpt-oss-20b", "low"],
      ["qwen/qwen3.8-27b", "none"],
      ["llama-3.1-8b-instant", null],
      ["model-from-config", null],
    ];
    for (const [model, expected] of cases) {
      process.env.AI_MODEL = model;
      const calls = stubFetch(async () => completion("ok"));
      await routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK });
      const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
      if (expected === null) expect(body, model).not.toHaveProperty("reasoning_effort");
      else expect(body.reasoning_effort, model).toBe(expected);
    }
  });

  it("passes a deadline to the provider so a hung model cannot hang a request", async () => {    const timeout = vi.spyOn(AbortSignal, "timeout");
    const calls = stubFetch(async () => completion("ok"));
    await routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(timeout).toHaveBeenCalledWith(30_000);
    expect(z.object({ max_completion_tokens: z.literal(700) }).parse(JSON.parse(String(calls[0].init.body)))).toEqual({ max_completion_tokens: 700 });
  });

  // BEDROCK-ai-provider (1 Jan 2027): a configured provider that cannot answer now returns the fallback WITH the
  // unavailable notice. Before this change the test asserted the bare fallback, which is exactly the silent substitution
  // the owner asked to remove: the member saw a saved draft and no indication that no model had answered.
  it("falls back with an unavailable notice instead of throwing when the provider answers with an error", async () => {
    stubFetch(async () => ({ ok: false, status: 503, text: async () => "upstream unavailable" }));
    await expect(routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK })).resolves.toBe(aiUnavailableFallback(FALLBACK));
  });

  it("falls back with an unavailable notice when the provider call itself fails", async () => {
    stubFetch(async () => { throw new Error("ECONNREFUSED"); });
    await expect(routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK })).resolves.toBe(aiUnavailableFallback(FALLBACK));
  });

  it("treats a blank completion as no answer at all, and says so", async () => {
    stubFetch(async () => completion("   \n "));
    await expect(routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK })).resolves.toBe(aiUnavailableFallback(FALLBACK));
  });

  // AI-UNCONFIGURED-LOUD (owner, 1 Jan 2027): production had no provider configured at all and every AI surface
  // answered its fallback in silence. The member still gets the plain draft - nothing failed, so there is nothing to
  // report to them - but the deployment now says out loud which variables are missing.
  it("does not contact a provider when the configuration is incomplete", async () => {
    delete process.env.AI_PROVIDER_API_KEY;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const calls = stubFetch(async () => completion("should never be used"));
    await expect(routeChat({ ...IDENTITY, system: "s", user: "u", fallback: FALLBACK })).resolves.toBe(FALLBACK);
    expect(calls).toEqual([]);
    expect(usageMocks.store).not.toHaveBeenCalled();
    const logged = warn.mock.calls.map(call => String(call[0]));
    expect(logged.some(line => line.includes("ai_unconfigured") && line.includes("AI_PROVIDER_API_KEY"))).toBe(true);
    // A closed line: variable names only, never a value and never anything from the request.
    expect(logged.join(" ")).not.toMatch(/sk_router_test_key|Draft only facts|Private candidate note/);
  });

  it("names the provider it would use, and every variable that is missing when there is none", () => {
    expect(aiProviderStatus({ ...CONFIGURED })).toEqual({ configured: true, provider: "ai-env", missing: [] });
    expect(aiProviderStatus({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b", BEDROCK_REGION: "us-west-2", BEDROCK_MODEL_ID: "m" }))
      .toEqual({ configured: true, provider: "bedrock", missing: [] });
    expect(aiProviderStatus({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b", BEDROCK_REGION: "us-west-2", BEDROCK_MODEL_ID: "m", BUILT_IN_FORGE_API_URL: "u", BUILT_IN_FORGE_API_KEY: "k" }))
      .toEqual({ configured: true, provider: "bedrock", missing: [] });
    expect(aiProviderStatus({ BUILT_IN_FORGE_API_URL: "u", BUILT_IN_FORGE_API_KEY: "k" }))
      .toEqual({ configured: true, provider: "forge", missing: [] });
    const none = aiProviderStatus({});
    expect(none.configured).toBe(false);
    expect(none.provider).toBe("none");
    expect(none.missing).toEqual(expect.arrayContaining(["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "BEDROCK_REGION", "BEDROCK_MODEL_ID", "BUILT_IN_FORGE_API_URL", "BUILT_IN_FORGE_API_KEY"]));
    // AWS_REGION is the documented alternative to BEDROCK_REGION, so the region is not missing when it is set.
    expect(aiProviderStatus({ AWS_REGION: "us-west-2" }).missing).not.toContain("BEDROCK_REGION");
  });

  it.each([null, { choices: [] }, { choices: [{ message: { content: 42 } }] }])("keeps the fallback, marked unavailable, for malformed provider output %j", async body => {
    stubFetch(async () => ({ ok: true, json: async () => body }));
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([1, 1]);
  });

  // AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): this test used to pin the opposite - that the router never read the
  // provider's body, so every failure logged one word. The owner reversed that after four production AI calls failed
  // with nothing recorded but "provider_error": the body, the status and the transport are now recorded, because a
  // failure nobody can read is a failure nobody can fix. What must still never be logged is the member's own text and
  // the key, and that half of the test is unchanged.
  it("logs the provider's own answer, the transport and the status, and never the request text or the key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const providerBody = vi.fn(async () => '{"error":{"message":"Invalid API Key","type":"invalid_request_error"}}');
    stubFetch(async () => ({ ok: false, status: 401, text: providerBody }));
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    expect(providerBody).toHaveBeenCalled();
    const lines = warn.mock.calls.map(call => String(call[0]));
    const failure = lines.find(line => line.includes("provider_error"));
    expect(failure).toContain("transport=ai-env");
    expect(failure).toContain("status=401");
    expect(failure).toContain("Invalid API Key");
    stubFetch(async () => { throw new Error("private upstream exception"); });
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    const thrown = warn.mock.calls.map(call => String(call[0])).find(line => line.includes("request_failed"));
    expect(thrown).toContain("transport=ai-env");
    expect(thrown).toContain("private upstream exception");
    usageMocks.store.mockRejectedValue(new Error("private database exception"));
    await expect(routeChat(usageInput())).resolves.toBe(FALLBACK);
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/candidate|sk_router_test_key|Draft only facts/i);
  });

  it("uses one no-retry policy and shared deadline for legacy model discovery and completion", async () => {
    delete process.env.AI_MODEL;
    usageMocks.legacy.forgeApiUrl = "https://legacy.example.test";
    usageMocks.legacy.forgeApiKey = "test-only-legacy-key";
    const deadline = new AbortController().signal;
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline);
    await expect(routeChat({ ...usageInput(), tool: "smart_pitch" })).resolves.toBe("legacy provider draft");
    expect(timeout).toHaveBeenCalledExactlyOnceWith(30_000);
    expect(usageMocks.listLLMModels).toHaveBeenCalledExactlyOnceWith({ retry: "none", signal: deadline });
    expect(usageMocks.invokeLLM).toHaveBeenCalledExactlyOnceWith({
      model: "gpt-5-mini", messages: [{ role: "system", content: "Draft only facts" }, { role: "user", content: "Private candidate note" }],
      maxTokens: 700, costContext: { tool: "smart_pitch" },
    }, { retry: "none", signal: deadline });
  });

  it("does not start a legacy completion after model discovery exhausts the deadline", async () => {
    delete process.env.AI_MODEL;
    usageMocks.legacy.forgeApiUrl = "https://legacy.example.test";
    usageMocks.legacy.forgeApiKey = "test-only-legacy-key";
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    usageMocks.listLLMModels.mockImplementationOnce(async () => {
      controller.abort();
      return { data: [{ id: "gpt-5-mini" }] };
    });
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    expect(usageMocks.invokeLLM).not.toHaveBeenCalled();
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([1, 1]);
  });
});

describe("durable AI admission", () => {
  const attempt = vi.fn<typeof fetch>();
  beforeEach(() => {
    attempt.mockReset().mockImplementation(async () => Response.json({ choices: [{ message: { content: "provider draft" } }] }));
    vi.stubGlobal("fetch", attempt);
  });

  it("commits both hashed UTC-day buckets in one transaction before contacting the provider", async () => {
    const transaction = vi.spyOn(usageStore, "transaction");
    const atDispatch: number[][] = [];
    attempt.mockImplementation(async () => {
      atDispatch.push(Array.from(usageStore.rows.values(), row => row.hitCount));
      return Response.json({ choices: [{ message: { content: "provider draft" } }] });
    });
    await expect(routeChat(usageInput())).resolves.toBe("provider draft");
    expect(atDispatch).toEqual([[1, 1]]);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(usageStore.rows.size).toBe(2);
    for (const [key, row] of usageStore.rows) {
      expect(key).toMatch(new RegExp(`^ai-[a-z0-9-]+:[a-f0-9]{64}\\|${Date.UTC(2026, 11, 6)}$`));
      expect(key).not.toMatch(/41001|Private candidate note|Draft only facts/);
      expect(row.expiresAt).toBe(Date.UTC(2026, 11, 7));
    }
  });

  it("allows 20 attempts for a canonical person, then keeps an editable fallback with the UTC reset", async () => {
    for (let i = 0; i < 20; i++) await expect(routeChat(usageInput())).resolves.toBe("provider draft");
    expectCapFallback(await routeChat(usageInput()));
    expect(attempt).toHaveBeenCalledTimes(20);
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([20, 20]);
  });

  it("persists the 200-attempt global cap across a restart and refuses a new person's first attempt", async () => {
    for (let i = 0; i < 199; i++) await expect(routeChat(usageInput(42000 + Math.floor(i / 20)))).resolves.toBe("provider draft");
    vi.resetModules();
    const restarted = await import("./modelRouter");
    await expect(restarted.routeChat(usageInput(42009))).resolves.toBe("provider draft");
    expectCapFallback(await restarted.routeChat(usageInput(43000)));
    expect(attempt).toHaveBeenCalledTimes(200);
    expect(Array.from(usageStore.rows.values(), row => row.hitCount).sort((a, b) => a - b)).toEqual([...Array.from({ length: 10 }, () => 20), 200]);
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 7));
    await expect(restarted.routeChat(usageInput(43000))).resolves.toBe("provider draft");
    expect(attempt).toHaveBeenCalledTimes(201);
  });

  it("does not consume the global bucket when the person's bucket refuses admission", async () => {
    for (let i = 0; i < 20; i++) await routeChat(usageInput());
    for (let i = 0; i < 5; i++) await routeChat(usageInput());
    for (let i = 0; i < 180; i++) await routeChat(usageInput(44000 + Math.floor(i / 20)));
    expect(attempt).toHaveBeenCalledTimes(200);
    expectCapFallback(await routeChat(usageInput(45000)));
    expect(Array.from(usageStore.rows.values(), row => row.hitCount).sort((a, b) => a - b)).toEqual([...Array.from({ length: 10 }, () => 20), 200]);
  });

  it.each([{ attempts: 40, people: 1, admitted: 20 }, { attempts: 240, people: 12, admitted: 200 }])("atomically admits $admitted of $attempts concurrent attempts across $people people", async ({ attempts, people, admitted }) => {
    const results = await Promise.all(Array.from({ length: attempts }, (_, i) => routeChat(usageInput(46000 + i % people))));
    expect(attempt).toHaveBeenCalledTimes(admitted);
    expect(results.filter(result => result === "provider draft")).toHaveLength(admitted);
    for (const result of results.filter(result => result !== "provider draft")) expectCapFallback(result);
    const counts = Array.from(usageStore.rows.values(), row => row.hitCount).sort((a, b) => a - b);
    expect(counts).toHaveLength(people + 1);
    expect(counts.at(-1)).toBe(admitted);
    expect(counts.slice(0, -1).every(count => count > 0 && count <= 20)).toBe(true);
    expect(counts.slice(0, -1).reduce((sum, count) => sum + count, 0)).toBe(admitted);
  });

  it("retains admission across a router restart and resets exactly at midnight UTC", async () => {
    for (let i = 0; i < 19; i++) await routeChat(usageInput());
    vi.resetModules();
    const restarted = await import("./modelRouter");
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 7) - 1);
    await expect(restarted.routeChat(usageInput())).resolves.toBe("provider draft");
    expectCapFallback(await restarted.routeChat(usageInput()));
    expect(attempt).toHaveBeenCalledTimes(20);
    vi.mocked(Date.now).mockReturnValue(Date.UTC(2026, 11, 7));
    await expect(restarted.routeChat(usageInput())).resolves.toBe("provider draft");
    expect(attempt).toHaveBeenCalledTimes(21);
    const today = Array.from(usageStore.rows).filter(([key]) => key.endsWith(`|${Date.UTC(2026, 11, 7)}`));
    expect(today.map(([, row]) => row.hitCount)).toEqual([1, 1]);
  });

  it.each([null, undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])("refuses invalid canonical identity %s before any storage or provider access", async canonicalPersonId => {
    const input = { ...usageInput(), canonicalPersonId };
    await expect(routeChat(input)).resolves.toBe(FALLBACK);
    expect(usageMocks.store).not.toHaveBeenCalled();
    expect(attempt).not.toHaveBeenCalled();
  });

  it.each(["missing", "lookup failure", "transaction failure"])("fails closed with the deterministic fallback on %s storage", async failure => {
    if (failure === "missing") usageMocks.store.mockResolvedValue(null);
    else if (failure === "lookup failure") usageMocks.store.mockRejectedValue(new Error("store lookup failed"));
    else {
      const brokenStore: DurableLimitStore = { async transaction() { throw new Error("transaction failed"); } };
      usageMocks.store.mockResolvedValue(brokenStore);
    }
    await expect(routeChat(usageInput())).resolves.toBe(FALLBACK);
    expect(attempt).not.toHaveBeenCalled();
    expect(usageMocks.invokeLLM).not.toHaveBeenCalled();
  });

  it.each(["provider error", "network failure", "timeout"])("keeps a failed attempt spent after %s", async failure => {
    if (failure === "provider error") attempt.mockResolvedValueOnce(new Response("upstream unavailable", { status: 503 }));
    else attempt.mockRejectedValueOnce(failure === "timeout" ? new DOMException("deadline elapsed", "TimeoutError") : new Error("ECONNRESET"));
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    for (let i = 0; i < 19; i++) await routeChat(usageInput());
    expectCapFallback(await routeChat(usageInput()));
    expect(attempt).toHaveBeenCalledTimes(20);
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([20, 20]);
  });

  it("does not retry through a second provider after a configured provider fails", async () => {
    usageMocks.legacy.forgeApiUrl = "https://legacy.example.test";
    usageMocks.legacy.forgeApiKey = "test-only-legacy-key";
    attempt.mockResolvedValueOnce(new Response("upstream unavailable", { status: 503 }));
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(usageMocks.listLLMModels).not.toHaveBeenCalled();
    expect(usageMocks.invokeLLM).not.toHaveBeenCalled();
  });

  it("applies the same durable caps to the legacy-only provider path", async () => {
    delete process.env.AI_MODEL;
    usageMocks.legacy.forgeApiUrl = "https://legacy.example.test";
    usageMocks.legacy.forgeApiKey = "test-only-legacy-key";
    for (let i = 0; i < 20; i++) await expect(routeChat(usageInput())).resolves.toBe("legacy provider draft");
    expectCapFallback(await routeChat(usageInput()));
    expect(usageMocks.invokeLLM).toHaveBeenCalledTimes(20);
    expect(attempt).not.toHaveBeenCalled();
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([20, 20]);
  });

  it("keeps a structured fallback valid JSON with its original fields and the cap reset notice", async () => {
    const fallback = { items: [{ title: "Set your direction", body: "Edit your profile", action: "Review profile" }] };
    const input: ReturnType<typeof usageInput> & { fallbackFormat: "json" } = { ...usageInput(), fallback: JSON.stringify(fallback), fallbackFormat: "json" };
    for (let i = 0; i < 20; i++) await routeChat(input);
    const raw = await routeChat(input);
    expect(attempt).toHaveBeenCalledTimes(20);
    const result = z.object({ items: z.array(z.object({ title: z.string(), body: z.string(), action: z.string() })), notice: z.string() }).parse(JSON.parse(raw));
    expect(result.items).toEqual(fallback.items);
    expect(result.notice).toMatch(/midnight UTC/i);
  });

  it("shares admission with other AI helpers through the exported gate", async () => {
    for (let i = 0; i < 20; i++) await expect(admitAiProviderAttempt(IDENTITY.canonicalPersonId)).resolves.toBe("allowed");
    await expect(admitAiProviderAttempt(IDENTITY.canonicalPersonId)).resolves.toBe("rate_limited");
    expectCapFallback(await routeChat(usageInput()));
    expect(attempt).not.toHaveBeenCalled();
    usageMocks.store.mockResolvedValue(null);
    await expect(admitAiProviderAttempt(47000)).resolves.toBe("unavailable");
  });

  it.each(["not JSON", "null", "[]"])("returns valid structured cap feedback even for an invalid fallback %s", fallback => {
    const result = z.object({ fallback: z.string(), notice: z.string() }).parse(JSON.parse(aiCapFallback(fallback, "json")));
    expect(result.fallback).toBe(fallback);
    expect(result.notice).toMatch(/midnight UTC/i);
  });
});

// AI-FAILURE-LEGIBLE (owner, 2 Jan 2027): the last failed completion is served on /api/health, because no lane can read
// the Worker console. The code is a closed vocabulary derived from the status; the provider's own words never reach it.
describe("the last AI failure a public probe can read", () => {
  it("maps a status onto the closed vocabulary", () => {
    expect(aiFailureCodeForStatus(401)).toBe("unauthorized");
    expect(aiFailureCodeForStatus(403)).toBe("unauthorized");
    expect(aiFailureCodeForStatus(404)).toBe("model_or_path_not_found");
    expect(aiFailureCodeForStatus(400)).toBe("bad_request");
    expect(aiFailureCodeForStatus(422)).toBe("bad_request");
    expect(aiFailureCodeForStatus(429)).toBe("rate_limited");
    expect(aiFailureCodeForStatus(500)).toBe("provider_error");
    expect(aiFailureCodeForStatus(503)).toBe("provider_error");
    expect(aiFailureCodeForStatus(null)).toBe("transport_error");
  });

  it("records the transport, the status and the code, and never the body, the key or the request text", async () => {
    clearAiFailureRecord();
    expect(lastAiFailureRecord()).toBeNull();
    stubFetch(async () => ({ ok: false, status: 401, text: async () => '{"error":{"message":"Invalid API Key","key":"sk_router_test_key"}}' }));
    await expect(routeChat(usageInput())).resolves.toBe(aiUnavailableFallback(FALLBACK));
    const record = lastAiFailureRecord();
    expect(record).toMatchObject({ transport: "ai-env", status: 401, code: "unauthorized" });
    expect(typeof record?.at).toBe("number");
    expect(JSON.stringify(record)).not.toMatch(/Invalid API Key|sk_router_test_key|candidate|Draft only facts/i);
  });

  it("records a thrown call as a transport error, and a missing provider as not attempted", async () => {
    clearAiFailureRecord();
    stubFetch(async () => { throw new Error("ECONNREFUSED"); });
    await routeChat(usageInput());
    expect(lastAiFailureRecord()).toMatchObject({ transport: "ai-env", status: null, code: "transport_error" });
    clearAiFailureRecord();
    for (const key of AI_KEYS) delete process.env[key];
    await routeChat(usageInput());
    expect(lastAiFailureRecord()).toMatchObject({ transport: "none", status: null, code: "not_attempted" });
  });
});

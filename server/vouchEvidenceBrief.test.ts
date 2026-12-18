// VOUCH-backend (D-572): routeChat's optional hard deadline. The AI brief caller
// uses 12,000 ms; every other caller keeps the unchanged 30,000 ms default.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  consume: vi.fn(),
  legacy: { forgeApiUrl: "", forgeApiKey: "" },
}));
vi.mock("./_core/durableRateLimit", async importOriginal => ({
  ...(await importOriginal<typeof import("./_core/durableRateLimit")>()),
  consumeDurableLimits: mocks.consume,
}));
vi.mock("./_core/env", () => ({ ENV: mocks.legacy }));

import { routeChat } from "./_core/modelRouter";

const AI_KEYS = ["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL"] as const;

beforeEach(() => {
  for (const key of AI_KEYS) delete process.env[key];
  Object.assign(process.env, {
    AI_PROVIDER_BASE_URL: "https://api.example.test/v1/", AI_PROVIDER_API_KEY: "sk_vouch_test_key", AI_MODEL: "model-from-config",
  });
  mocks.consume.mockReset().mockResolvedValue({ allowed: true });
});

afterEach(() => {
  for (const key of AI_KEYS) delete process.env[key];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("routeChat timeoutMs (VOUCH-backend)", () => {
  it("aborts the provider request at the optional deadline and returns the deterministic fallback", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn((_url: unknown, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    }));
    const started = Date.now();
    const result = await routeChat({
      system: "system", user: "user", fallback: "deterministic fallback", maxTokens: 700, canonicalPersonId: 7, timeoutMs: 25,
    });
    expect(result).toBe("deterministic fallback");
    expect(signal?.aborted).toBe(true);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("keeps answering normally when timeoutMs is omitted", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "brief text" } }] }) };
    }));
    await expect(routeChat({ system: "system", user: "user", fallback: "fallback", maxTokens: 700, canonicalPersonId: 7 }))
      .resolves.toBe("brief text");
    expect(signal).toBeDefined();
    expect(signal?.aborted).toBe(false);
  });
});

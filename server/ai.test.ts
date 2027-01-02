import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProactiveBrief,
  draftHiringManagerEmail,
  draftReferralPitch,
  draftSmartReferralPitch,
  matchReferrers,
  runCareerCopilot,
  smartPitchFallback,
  summarizeReferralFit,
} from "./ai";
import { createMemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import { aiUnavailableFallback } from "./_core/modelRouter";
import type { MemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import type * as DurableRateLimit from "./_core/durableRateLimit";

const mocks = vi.hoisted(() => ({
  store: vi.fn<() => Promise<DurableRateLimit.DurableLimitStore | null>>(),
  legacy: { forgeApiUrl: "", forgeApiKey: "" },
  listLLMModels: vi.fn(), invokeLLM: vi.fn(),
}));
vi.mock("./_core/durableRateLimit", async importOriginal => {
  const original = await importOriginal<typeof DurableRateLimit>();
  return { ...original, async consumeDurableLimits(limits: Parameters<typeof original.consumeDurableLimits>[0]) {
    return original.consumeDurableLimits(limits, { store: await mocks.store() });
  } };
});
vi.mock("./_core/env", () => ({ ENV: mocks.legacy }));
vi.mock("./_core/llm", () => ({ listLLMModels: mocks.listLLMModels, invokeLLM: mocks.invokeLLM }));

const ACTOR = { canonicalPersonId: 41001 };
let usageStore: MemoryDurableLimitStore;

const AI_KEYS = ["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL"] as const;

const context = {
  jobs: [{ id: 1, title: "Staff Engineer", company: "Acme", location: "Bengaluru", seniority: "staff", workMode: "hybrid", description: "Platform team" }],
  referrers: [
    { userId: 11, name: "Aditi", company: "Acme", title: "Staff Engineer", expertise: "platform", capacity: 2 },
    { userId: 12, name: "Bhavna", company: "Acme", title: "EM", expertise: "infra", capacity: 0 },
  ],
  savedRoles: [{ title: "Staff Engineer", company: "Acme", seniority: "staff" }],
  referrals: [{ jobTitle: "Staff Engineer", company: "Acme", status: "awaiting_review", updatedAt: null }],
  recentMessageCount: 3,
  stats: { savedRoles: 1, activeReferralRequests: 1, incomingReferralRequests: 0, introductionsMade: 0, conversationsStarted: 1, peopleHired: 0 },
};

function provider(handler: () => Promise<unknown>) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async () => {
    calls.push("called");
    return handler();
  }));
  return calls;
}

const completion = (content: string) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) });

beforeEach(() => {
  usageStore = createMemoryDurableLimitStore();
  mocks.store.mockReset().mockResolvedValue(usageStore);
  mocks.legacy.forgeApiUrl = "";
  mocks.legacy.forgeApiKey = "";
  mocks.listLLMModels.mockReset().mockResolvedValue({ data: [{ id: "gpt-5-mini" }] });
  mocks.invokeLLM.mockReset().mockResolvedValue({ choices: [{ message: { content: "A factual editable sentence. ".repeat(24) } }] });
  vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 11, 8, 12));
  for (const key of AI_KEYS) delete process.env[key];
  Object.assign(process.env, { AI_PROVIDER_BASE_URL: "https://api.example.test/v1", AI_PROVIDER_API_KEY: "sk_ai_test_key", AI_MODEL: "model-from-config" });
});

afterEach(() => {
  for (const key of AI_KEYS) delete process.env[key];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("AI features under provider outage", () => {
  beforeEach(() => provider(async () => { throw new Error("ETIMEDOUT"); }));

  it("still answers with the built-in copy instead of failing the screen", async () => {
    await expect(runCareerCopilot({ ...ACTOR, message: "What should I do next?", context })).resolves.toMatch(/tell me which goal/i);
    await expect(draftReferralPitch({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", referrerName: "Aditi", notes: "I have shipped platform work" })).resolves.toMatch(/interested in the Staff Engineer role at Acme/);
    await expect(draftHiringManagerEmail({ ...ACTOR, candidateName: "Priya", targetRoleUrl: "https://jobs.acme.test/1" })).resolves.toMatch(/^Subject: Referral — Priya/);
    await expect(summarizeReferralFit({ ...ACTOR, candidateName: "Priya", jobTitle: "Staff Engineer", company: "Acme", personalPitch: "I ship platforms" })).resolves.toMatch(/Evidence of fit/);
    const brief = await createProactiveBrief({ ...ACTOR, context });
    expect(brief.items).toHaveLength(3);
    expect(brief.items[0].action).toBe("Explore with Copilot");
  });

  it("matches only against the referrers the member can actually see", async () => {
    const matches = await matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context });
    expect(matches.matches.map(match => match.userId)).toEqual([11]);
    expect(matches.strategy).toMatch(/capacity to review|expertise/i);
  });
});

describe("referrer matching against a model answer", () => {
  it("drops a Referrer the model invented and one with no capacity", async () => {
    provider(async () => completion(JSON.stringify({
      strategy: "Ask Aditi first.",
      matches: [
        { userId: 99999, name: "Someone Not In Your Network", rationale: "A strong match." },
        { userId: 12, name: "Bhavna", rationale: "She has capacity." },
        { userId: 11, name: "Aditi", rationale: "Platform expertise and two slots." },
      ],
    })));
    const matches = await matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context });
    expect(matches.matches).toEqual([{ userId: 11, name: "Aditi", rationale: "Platform expertise and two slots." }]);
    expect(matches.strategy).toBe("Ask Aditi first.");
  });

  it("falls back to the deterministic ranking when the model answers in prose", async () => {
    provider(async () => completion("I would suggest reaching out to your network."));
    const matches = await matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context });
    expect(matches.matches.map(match => match.userId)).toEqual([11]);
  });
});

// P0-referrer-exposure: whatever a caller puts in the context, no referrer field is
// serialized into a prompt, so it can neither leave for the model provider nor come
// back in a reply to the member.
describe("referrer rows never reach the model", () => {
  it("leaves every referrer field out of each prompt, even when a caller supplies them", async () => {
    const prompts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
      const sent = JSON.parse(String(init?.body)) as { messages: Array<{ content: string }> };
      prompts.push(sent.messages.map(message => message.content).join("\n"));
      return completion("{}");
    }));
    const supplied = { ...context, referrers: [{ userId: 77, name: "zoya.quill", company: "quasar-ledgers.com", title: "Principal Payments Engineer", expertise: "ledger reconciliation", capacity: 4 }] };
    await runCareerCopilot({ ...ACTOR, message: "Who can refer me?", context: supplied });
    await createProactiveBrief({ ...ACTOR, context: supplied });
    await matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context: supplied });
    expect(prompts).toHaveLength(3);
    for (const prompt of prompts) {
      expect(prompt).not.toMatch(/zoya|quill|quasar|Principal Payments|ledger reconciliation|availableReferrers|"userId":77/i);
      expect(prompt).toContain("Platform team");
    }
  });
});

describe("proactive brief against a model answer", () => {
  it("refuses to render an item the model left a field out of", async () => {
    provider(async () => completion(JSON.stringify({ items: [
      { title: "Review your strongest saved role", body: "You have one saved role in view.", action: "Explore with Copilot" },
      { title: "Move one request forward", action: "Review pathways" },
      { title: "Prepare for your conversation", body: "Three messages are waiting.", action: "Open messages" },
    ] })));
    const brief = await createProactiveBrief({ ...ACTOR, context });
    expect(JSON.stringify(brief)).not.toMatch(/undefined/);
    expect(brief.items).toHaveLength(3);
  });
});

describe("pitch drafting boundaries", () => {  it("stays fully offline without an attached PDF resume", async () => {
    const calls = provider(async () => completion("should never be used"));
    const input = { companyDomain: "acme.com", targetRoleUrl: "https://jobs.acme.com/staff" };
    await expect(draftSmartReferralPitch(input)).resolves.toBe(smartPitchFallback(input));
    await expect(draftSmartReferralPitch({ ...input, resumeUrl: "https://files.test/r.docx", resumeMimeType: "application/msword" })).resolves.toBe(smartPitchFallback(input));
    expect(calls).toEqual([]);
  });
});

describe("shared general-helper admission", () => {
  const pdf = { companyDomain: "acme.test", targetRoleUrl: "https://careers.acme.test/role", resumeUrl: "https://private.example.test/resume.pdf", resumeMimeType: "application/pdf" };
  const helpers = [
    { name: "Copilot", run: (canonicalPersonId?: number | null) => runCareerCopilot({ canonicalPersonId, message: "Next step?", context }) },
    { name: "pitch", run: (canonicalPersonId?: number | null) => draftReferralPitch({ canonicalPersonId, jobTitle: "Engineer", company: "Acme", referrerName: "Employee", notes: "I ship platforms" }) },
    { name: "manager email", run: (canonicalPersonId?: number | null) => draftHiringManagerEmail({ canonicalPersonId, candidateName: "Candidate", targetRoleUrl: pdf.targetRoleUrl }) },
    { name: "fit", run: (canonicalPersonId?: number | null) => summarizeReferralFit({ canonicalPersonId, candidateName: "Candidate", jobTitle: "Engineer", company: "Acme", personalPitch: "I ship platforms" }) },
    { name: "matching", run: (canonicalPersonId?: number | null) => matchReferrers({ canonicalPersonId, jobTitle: "Engineer", company: "Acme", context }) },
    { name: "brief", run: (canonicalPersonId?: number | null) => createProactiveBrief({ canonicalPersonId, context }) },
    { name: "PDF pitch", run: (canonicalPersonId?: number | null) => draftSmartReferralPitch({ canonicalPersonId, ...pdf }) },
  ];
  beforeEach(() => {
    mocks.legacy.forgeApiUrl = "https://legacy.example.test";
    mocks.legacy.forgeApiKey = "test-only-key";
  });

  it.each(helpers)("$name refuses a missing identity before storage or provider access", async ({ run }) => {
    const calls = provider(async () => completion("should not be used"));
    await run();
    expect(mocks.store).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(mocks.listLLMModels).not.toHaveBeenCalled();
    expect(mocks.invokeLLM).not.toHaveBeenCalled();
  });

  it.each(helpers)("$name fails closed when durable storage is unavailable", async ({ run }) => {
    mocks.store.mockResolvedValue(null);
    const calls = provider(async () => completion("should not be used"));
    await run(ACTOR.canonicalPersonId);
    expect(calls).toEqual([]);
    expect(mocks.listLLMModels).not.toHaveBeenCalled();
    expect(mocks.invokeLLM).not.toHaveBeenCalled();
  });

  it("shares one cap across text and PDF helpers and preserves structured reset notices", async () => {
    const calls = provider(async () => completion("Provider draft"));
    for (let i = 0; i < 19; i++) await helpers[0].run(ACTOR.canonicalPersonId);
    await expect(draftSmartReferralPitch({ ...ACTOR, ...pdf })).resolves.toBe("A factual editable sentence. ".repeat(24).trim());
    for (const helper of helpers) expect(JSON.stringify(await helper.run(ACTOR.canonicalPersonId))).toMatch(/midnight UTC/);
    const brief = await createProactiveBrief({ ...ACTOR, context });
    expect(brief.items[0].body).toMatch(/midnight UTC/);
    expect(brief.items[1].body).toContain("1 active or historical");
    const matches = await matchReferrers({ ...ACTOR, jobTitle: "Engineer", company: "Acme", context });
    expect(matches.strategy).toMatch(/midnight UTC/);
    expect(matches.matches.map(match => match.userId)).toEqual([11]);
    expect(calls).toHaveLength(19);
    expect(mocks.listLLMModels).toHaveBeenCalledTimes(1);
    expect(mocks.invokeLLM).toHaveBeenCalledTimes(1);
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([20, 20]);
  });

  it("admits the PDF request before discovery and disables retries under one deadline", async () => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    mocks.listLLMModels.mockImplementationOnce(async () => {
      expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([1, 1]);
      return { data: [{ id: "gpt-5-mini" }] };
    });
    await draftSmartReferralPitch({ ...ACTOR, ...pdf });
    expect(mocks.listLLMModels).toHaveBeenCalledExactlyOnceWith({ retry: "none", signal: controller.signal });
    expect(mocks.invokeLLM).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ model: "gpt-5-mini", messages: expect.arrayContaining([expect.objectContaining({ role: "user", content: expect.arrayContaining([expect.objectContaining({ type: "file_url", file_url: { url: pdf.resumeUrl, mime_type: "application/pdf" } })]) })]) }), { retry: "none", signal: controller.signal });
  });

  it.each(["discovery", "completion"])("keeps a PDF %s deadline failure spent without retry or provider failover", async stage => {
    const controller = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const calls = provider(async () => completion("must not fail over"));
    if (stage === "discovery") mocks.listLLMModels.mockImplementationOnce(async () => { controller.abort(); return { data: [{ id: "gpt-5-mini" }] }; });
    else mocks.invokeLLM.mockRejectedValueOnce(new DOMException("private error", "TimeoutError"));
    // BEDROCK-ai-provider (1 Jan 2027): a deadline failure on this path now returns the fallback with the unavailable
    // notice, because draftSmartReferralPitch calls the provider itself rather than through routeChat.
    await expect(draftSmartReferralPitch({ ...ACTOR, ...pdf })).resolves.toBe(aiUnavailableFallback(smartPitchFallback(pdf)));
    expect(mocks.listLLMModels).toHaveBeenCalledTimes(1);
    expect(mocks.invokeLLM).toHaveBeenCalledTimes(stage === "discovery" ? 0 : 1);
    expect(calls).toEqual([]);
    expect(Array.from(usageStore.rows.values(), row => row.hitCount)).toEqual([1, 1]);
  });
});

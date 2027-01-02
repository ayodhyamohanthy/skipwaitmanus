// OPS-ai-model-build (D-484, D-485 (3)): drives every helper in server/ai.ts through the real model router against
// the local stand-in provider in scripts/mock-ai-provider.mjs. It proves real output when the stand-in answers, the
// fixed fallback on 401, 500, timeout and an empty completion, the GPT-5 request shape, and the D-138 durable caps.
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as ai from "./ai";
import { aiUnavailableFallback } from "./_core/modelRouter";
import { createMemoryDurableLimitStore, type MemoryDurableLimitStore } from "./_core/memoryDurableLimitStore";
import type * as DurableRateLimit from "./_core/durableRateLimit";

const mocks = vi.hoisted(() => ({
  store: { current: null as MemoryDurableLimitStore | null },
  env: { forgeApiUrl: "", forgeApiKey: "" },
}));

vi.mock("./_core/durableRateLimit", async importOriginal => {
  const original = await importOriginal<typeof DurableRateLimit>();
  return {
    ...original,
    async consumeDurableLimits(
      limits: Parameters<typeof original.consumeDurableLimits>[0],
      options: Parameters<typeof original.consumeDurableLimits>[1] = {},
    ) {
      const store = options.store === undefined ? mocks.store.current : options.store;
      return original.consumeDurableLimits(limits, { ...options, store });
    },
  };
});
vi.mock("./_core/env", () => ({ ENV: mocks.env }));

// Must match scripts/mock-ai-provider.mjs deterministic replies.
const MOCK_CHAT_TEXT = "I can help you agree on a clear next step from the facts you shared. Start with the role you care about most, name one relevant strength from your experience, and keep your note short and respectful. Ask for a review or a perspective rather than a favour, and leave room for the other person to say no. I would welcome the chance to share how my background fits the team and why this role matters to me. If you have a moment, please tell me whether an introduction would make sense. Edit these words so they sound like you, then send only when they are accurate.";
const MOCK_MATCH_STRATEGY = "Focus on the available referrer whose expertise best matches this role.";
const MOCK_BRIEF_ITEMS = [
  { title: "Review your strongest saved role", body: "Open the saved role that best matches your profile and plan one concrete step.", action: "Explore with Copilot" },
  { title: "Move one referral request forward", body: "Open one active request and keep the next step clear and short.", action: "Review pathways" },
  { title: "Prepare for your next conversation", body: "Keep your notes ready for when a referrer replies.", action: "Open messages" },
];

const ACTOR = { canonicalPersonId: 41001 };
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
const pdf = {
  companyDomain: "acme.test",
  targetRoleUrl: "https://careers.acme.test/role",
  resumeUrl: "https://private.example.test/resume.pdf",
  resumeMimeType: "application/pdf",
};
const helpers = [
  { name: "career copilot", run: (canonicalPersonId?: number | null) => ai.runCareerCopilot({ canonicalPersonId, message: "What should I do next?", context }) },
  { name: "referral pitch", run: (canonicalPersonId?: number | null) => ai.draftReferralPitch({ canonicalPersonId, jobTitle: "Staff Engineer", company: "Acme", referrerName: "Aditi", notes: "I have shipped platform work" }) },
  { name: "hiring manager email", run: (canonicalPersonId?: number | null) => ai.draftHiringManagerEmail({ canonicalPersonId, candidateName: "Priya", targetRoleUrl: pdf.targetRoleUrl }) },
  { name: "fit summary", run: (canonicalPersonId?: number | null) => ai.summarizeReferralFit({ canonicalPersonId, candidateName: "Priya", jobTitle: "Staff Engineer", company: "Acme", personalPitch: "I ship platforms" }) },
  { name: "referrer matching", run: (canonicalPersonId?: number | null) => ai.matchReferrers({ canonicalPersonId, jobTitle: "Staff Engineer", company: "Acme", context }) },
  { name: "proactive brief", run: (canonicalPersonId?: number | null) => ai.createProactiveBrief({ canonicalPersonId, context }) },
  { name: "PDF pitch", run: (canonicalPersonId?: number | null) => ai.draftSmartReferralPitch({ canonicalPersonId, ...pdf }) },
];

let provider: ChildProcess | null = null;
let baseUrl = "";
const savedEnv = {
  AI_PROVIDER_BASE_URL: process.env.AI_PROVIDER_BASE_URL,
  AI_PROVIDER_API_KEY: process.env.AI_PROVIDER_API_KEY,
  AI_MODEL: process.env.AI_MODEL,
};

async function startProvider(): Promise<{ child: ChildProcess; url: string }> {
  const script = fileURLToPath(new URL("../scripts/mock-ai-provider.mjs", import.meta.url));
  const child = spawn(process.execPath, [script, "--port", "0", "--key", "dummy", "--slow-ms", "1000"], { stdio: ["ignore", "pipe", "pipe"] });
  return await new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`mock provider did not start: ${stderr}`)); }, 10_000);
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", chunk => { stderr += chunk; });
    child.stdout?.on("data", chunk => {
      stdout += chunk;
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+)\/v1/.exec(stdout);
      if (match) { clearTimeout(timer); resolve({ child, url: match[1] }); }
    });
    child.once("exit", code => { clearTimeout(timer); reject(new Error(`mock provider exited (${code}): ${stderr}`)); });
  });
}

async function control(path: string, body?: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`mock control ${path} failed: ${response.status}`);
}

async function seenRequests(): Promise<{ count: number; last: Record<string, unknown> | null }> {
  const response = await fetch(`${baseUrl}/__requests`);
  if (!response.ok) throw new Error(`mock requests failed: ${response.status}`);
  return await response.json() as { count: number; last: Record<string, unknown> | null };
}

/** Calls the helper with every provider disabled to capture its exact deterministic fallback. */
async function withoutProvider<T>(run: () => Promise<T>): Promise<T> {
  const saved = {
    url: process.env.AI_PROVIDER_BASE_URL,
    key: process.env.AI_PROVIDER_API_KEY,
    model: process.env.AI_MODEL,
    forgeUrl: mocks.env.forgeApiUrl,
    forgeKey: mocks.env.forgeApiKey,
  };
  delete process.env.AI_PROVIDER_BASE_URL;
  delete process.env.AI_PROVIDER_API_KEY;
  delete process.env.AI_MODEL;
  mocks.env.forgeApiUrl = "";
  mocks.env.forgeApiKey = "";
  try {
    return await run();
  } finally {
    if (saved.url === undefined) delete process.env.AI_PROVIDER_BASE_URL; else process.env.AI_PROVIDER_BASE_URL = saved.url;
    if (saved.key === undefined) delete process.env.AI_PROVIDER_API_KEY; else process.env.AI_PROVIDER_API_KEY = saved.key;
    if (saved.model === undefined) delete process.env.AI_MODEL; else process.env.AI_MODEL = saved.model;
    mocks.env.forgeApiUrl = saved.forgeUrl;
    mocks.env.forgeApiKey = saved.forgeKey;
  }
}

beforeAll(async () => {
  const started = await startProvider();
  provider = started.child;
  baseUrl = started.url;
});

afterAll(() => {
  provider?.kill("SIGTERM");
  for (const key of ["AI_PROVIDER_BASE_URL", "AI_PROVIDER_API_KEY", "AI_MODEL"] as const) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

beforeEach(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  mocks.store.current = createMemoryDurableLimitStore();
  mocks.env.forgeApiUrl = baseUrl;
  mocks.env.forgeApiKey = "dummy";
  process.env.AI_PROVIDER_BASE_URL = `${baseUrl}/v1`;
  process.env.AI_PROVIDER_API_KEY = "dummy";
  process.env.AI_MODEL = "stand-in-mini";
  await control("/__reset", {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("local stand-in provider (scripts/mock-ai-provider.mjs)", () => {
  it("checks the Bearer key, enforces the GPT-5 request shape and returns a deterministic reply", async () => {
    const url = `${baseUrl}/v1/chat/completions`;
    const body = { model: "stand-in-mini", messages: [{ role: "user", content: "Say hello" }], max_completion_tokens: 64, reasoning_effort: "none" };
    const send = (payload: Record<string, unknown>, token = "dummy") => fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    expect((await send(body, "wrong")).status).toBe(401);
    expect((await send({ ...body, max_tokens: 64 })).status).toBe(400);
    expect((await send({ ...body, temperature: 0.4 })).status).toBe(400);
    expect((await send({ ...body, temperature: 1 })).status).toBe(200);
    const good = await send(body);
    expect(good.status).toBe(200);
    const payload = await good.json() as { choices: Array<{ message: { content: string } }> };
    expect(payload.choices[0]?.message.content).toBe(MOCK_CHAT_TEXT);
  });

  it("can answer a request with a 401, a 500, a slow reply or an empty completion on request", async () => {
    const url = `${baseUrl}/v1/chat/completions`;
    const body = { model: "stand-in-mini", messages: [{ role: "user", content: "Say hello" }], max_completion_tokens: 64, reasoning_effort: "none" };
    const send = (mode: string) => fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer dummy", "x-mock-mode": mode },
      body: JSON.stringify(body),
    });
    expect((await send("401")).status).toBe(401);
    expect((await send("500")).status).toBe(500);
    const empty = await send("empty");
    expect(empty.status).toBe(200);
    expect((await empty.json() as { choices: Array<{ message: { content: string } }> }).choices[0]?.message.content).toBe("");
    await control("/__mode", { mode: "slow", delayMs: 20 });
    expect((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer dummy" }, body: JSON.stringify(body) })).status).toBe(200);
  });
});

describe("server/ai.ts against the stand-in provider", () => {
  it("drives every helper through the router and returns real model output", async () => {
    await expect(ai.runCareerCopilot({ ...ACTOR, message: "What should I do next?", context })).resolves.toBe(MOCK_CHAT_TEXT);
    await expect(ai.draftReferralPitch({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", referrerName: "Aditi", notes: "I have shipped platform work" })).resolves.toBe(MOCK_CHAT_TEXT);
    await expect(ai.draftHiringManagerEmail({ ...ACTOR, candidateName: "Priya", targetRoleUrl: pdf.targetRoleUrl })).resolves.toBe(MOCK_CHAT_TEXT);
    await expect(ai.summarizeReferralFit({ ...ACTOR, candidateName: "Priya", jobTitle: "Staff Engineer", company: "Acme", personalPitch: "I ship platforms" })).resolves.toBe(MOCK_CHAT_TEXT);
    const matches = await ai.matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context });
    expect(matches.strategy).toBe(MOCK_MATCH_STRATEGY);
    expect(matches.matches.map(match => match.userId)).toEqual([11]);
    const brief = await ai.createProactiveBrief({ ...ACTOR, context });
    expect(brief.items).toEqual(MOCK_BRIEF_ITEMS);
    await expect(ai.draftSmartReferralPitch({ ...ACTOR, ...pdf })).resolves.toBe(MOCK_CHAT_TEXT);
    expect((await seenRequests()).count).toBe(7);
  });

  it("sends the configured provider's own request shape and the legacy GPT-5 shape", async () => {
    await expect(ai.runCareerCopilot({ ...ACTOR, message: "Next step?", context })).resolves.toBe(MOCK_CHAT_TEXT);
    const configured = (await seenRequests()).last;
    expect(configured).toMatchObject({ model: "stand-in-mini", max_completion_tokens: 700 });
    // AI-REASONING-EFFORT-PER-FAMILY (2 Jan 2027): stand-in-mini is not in a reasoning family, so the configured
    // body carries no reasoning_effort field. Before this change it carried "none" for every configured model id.
    expect(configured).not.toHaveProperty("reasoning_effort");
    expect(configured).not.toHaveProperty("max_tokens");
    expect(configured).not.toHaveProperty("temperature");

    await expect(ai.draftSmartReferralPitch({ ...ACTOR, ...pdf })).resolves.toBe(MOCK_CHAT_TEXT);
    const legacy = (await seenRequests()).last;
    expect(legacy).toMatchObject({ model: "gpt-5-mini", max_completion_tokens: 360, reasoning_effort: "minimal" });
    expect(legacy).not.toHaveProperty("max_tokens");
    expect(legacy).not.toHaveProperty("temperature");
  });

  it.each(["401", "500"] as const)("falls back to the fixed copy for every helper on %s", async failure => {
    const fallbacks = await Promise.all(helpers.map(helper => withoutProvider(() => helper.run(ACTOR.canonicalPersonId))));
    if (failure === "401") {
      process.env.AI_PROVIDER_API_KEY = "wrong-dummy";
      mocks.env.forgeApiKey = "wrong-dummy";
    } else {
      await control("/__mode", { mode: "500" });
    }
    for (const [index, helper] of helpers.entries()) {
      await expect(helper.run(ACTOR.canonicalPersonId), helper.name).resolves.toEqual(fallbacks[index]);
    }
  });

  it("falls back when the provider times out", async () => {
    const copilotFallback = await withoutProvider(() => helpers[0].run(ACTOR.canonicalPersonId));
    const pitchFallback = await withoutProvider(() => helpers[6].run(ACTOR.canonicalPersonId));
    await control("/__mode", { mode: "slow", delayMs: 1000 });
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => realTimeout(ms >= 1000 ? 150 : ms));
    // BEDROCK-ai-provider (1 Jan 2027): a configured provider that times out now answers with the fallback plus the
    // unavailable notice, so the member is told no model answered instead of receiving a draft that reads like one.
    await expect(helpers[0].run(ACTOR.canonicalPersonId)).resolves.toBe(aiUnavailableFallback(copilotFallback as string));
    await expect(helpers[6].run(ACTOR.canonicalPersonId)).resolves.toBe(aiUnavailableFallback(pitchFallback as string));
  });

  it("falls back on an empty completion after reasoning", async () => {
    const fallbacks = await Promise.all([0, 4, 5, 6].map(index => withoutProvider(() => helpers[index].run(ACTOR.canonicalPersonId))));
    await control("/__mode", { mode: "empty" });
    for (const [position, index] of [0, 4, 5, 6].entries()) {
      await expect(helpers[index].run(ACTOR.canonicalPersonId), helpers[index].name).resolves.toEqual(fallbacks[position]);
    }
  });

  it("refuses a missing canonical identity before any provider request", async () => {
    const expected = await withoutProvider(() => helpers[0].run(undefined));
    await expect(helpers[0].run(undefined)).resolves.toEqual(expected);
    expect((await seenRequests()).count).toBe(0);
  });

  it("enforces the D-138 durable caps and keeps structured fallbacks valid JSON with the reset notice", async () => {
    const fallback = await withoutProvider(() => ai.runCareerCopilot({ ...ACTOR, message: "What next?", context }));
    for (let index = 0; index < 20; index++) {
      await expect(ai.runCareerCopilot({ ...ACTOR, message: "What next?", context })).resolves.toBe(MOCK_CHAT_TEXT);
    }
    const capped = await ai.runCareerCopilot({ ...ACTOR, message: "What next?", context });
    expect(capped).toContain(fallback);
    expect(capped).toMatch(/midnight UTC/i);
    expect((await seenRequests()).count).toBe(20);

    const matches = await ai.matchReferrers({ ...ACTOR, jobTitle: "Staff Engineer", company: "Acme", context });
    expect(matches.strategy).toMatch(/midnight UTC/i);
    expect(matches.matches.map(match => match.userId)).toEqual([11]);
    const brief = await ai.createProactiveBrief({ ...ACTOR, context });
    expect(brief.items).toHaveLength(3);
    expect(brief.items[0]?.body).toMatch(/midnight UTC/i);
    expect((await seenRequests()).count).toBe(20);

    expect(Array.from(mocks.store.current?.rows.values() ?? [], row => row.hitCount).sort((a, b) => a - b)).toEqual([20, 20]);
  });
});

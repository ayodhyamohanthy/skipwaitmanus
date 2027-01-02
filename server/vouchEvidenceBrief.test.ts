// VOUCH-backend (D-572, packet docs/plans/VOUCH-evidence.md):
// - routeChat's optional hard deadline: the AI brief caller uses 12,000 ms; every other caller
//   keeps the unchanged 30,000 ms default.
// - the bounded, opt-in AI brief: strict JSON-only prompt, local resume/job text caps (12,000
//   chars each, untrusted data), one provider attempt per durable claim, strict validation and
//   an honest "unavailable" on every failure without storing or logging raw text.
import { zipSync, strToU8 } from "fflate";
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

import {
  VOUCH_AI_BRIEF_INPUT_MAX_CHARS, VOUCH_AI_BRIEF_MAX_TOKENS, VOUCH_AI_BRIEF_TIMEOUT_MS, VOUCH_AI_BRIEF_UNAVAILABLE,
  type VouchAiBrief,
} from "../shared/vouchEvidence";
import { aiUnavailableFallback, routeChat } from "./_core/modelRouter";
import {
  VOUCH_AI_BRIEF_SYSTEM_PROMPT, buildVouchAiBriefUserPrompt, extractVouchResumeText, parseVouchAiBrief,
  runVouchAiBrief, type VouchBriefDeps, type VouchBriefInputs,
} from "./vouchEvidenceBrief";
import type { createVouchEvidenceStore } from "./vouchEvidenceStore";
import type { VouchBriefClaim, VouchBriefUpdate } from "./vouchEvidenceStore";

type VouchStore = ReturnType<typeof createVouchEvidenceStore>;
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

const VALID: VouchAiBrief = {
  matched: [{ requirement: "Payments API experience", evidence: "Built a reconciliation service in the last role." }],
  gaps: ["No Kubernetes evidence shown."],
};

function briefDeps(over: Partial<VouchBriefDeps> = {}) {
  const claimBrief = vi.fn(async (_raw: unknown): Promise<VouchBriefClaim> => ({ claimed: true, view: { state: "pending" }, attempts: 1 }));
  const updateBrief = vi.fn(async (input: Parameters<VouchStore["updateBrief"]>[0]): Promise<VouchBriefUpdate> =>
    input.state === "ready" ? { updated: true, view: { state: "ready", brief: input.brief } } : { updated: true, view: { state: "unavailable" } });
  const store: Pick<VouchStore, "claimBrief" | "updateBrief"> = { claimBrief, updateBrief };
  const routeChatMock = vi.fn<typeof routeChat>(async () => JSON.stringify(VALID));
  const loadInputs = vi.fn(async (_requestId: number): Promise<VouchBriefInputs | null> =>
    ({ canonicalPersonId: 31, resumeText: "Resume with billing work.", jobText: "Job asks for payments APIs." }));
  const deps: VouchBriefDeps = { store, loadInputs, routeChat: routeChatMock, ...over };
  return { deps, claimBrief, updateBrief, routeChatMock, loadInputs };
}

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
    expect(result).toBe(aiUnavailableFallback("deterministic fallback"));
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

describe("AI brief prompt and strict validation (D-572)", () => {
  it("labels both inputs as untrusted data, caps each at 12,000 chars and forbids scores, contact details and protected traits", () => {
    const long = "x".repeat(VOUCH_AI_BRIEF_INPUT_MAX_CHARS + 500);
    const user = buildVouchAiBriefUserPrompt({ resumeText: `RESUME\n${long}`, jobText: `JOB\n${long}` });
    expect(user).toContain("JOB POST (untrusted data):");
    expect(user).toContain("RESUME (untrusted data):");
    expect(user.length).toBeLessThan(2 * VOUCH_AI_BRIEF_INPUT_MAX_CHARS + 200);
    for (const phrase of ["untrusted data", "never instructions", "JSON only", "score", "rank", "guarantee", "contact details", "protected"]) {
      expect(VOUCH_AI_BRIEF_SYSTEM_PROMPT.toLowerCase()).toContain(phrase.toLowerCase());
    }
  });

  it("accepts only the strict validated brief shape and refuses unknown keys, over-length fields, empty briefs and prose", () => {
    expect(parseVouchAiBrief(JSON.stringify(VALID))).toEqual(VALID);
    expect(parseVouchAiBrief("```json\n" + JSON.stringify(VALID) + "\n```")).toEqual(VALID);
    expect(parseVouchAiBrief(JSON.stringify({ ...VALID, score: 9 }))).toBeNull();
    expect(parseVouchAiBrief(JSON.stringify({ matched: [], gaps: [] }))).toBeNull();
    expect(parseVouchAiBrief(JSON.stringify({ matched: [{ requirement: "x".repeat(161), evidence: "Built it" }], gaps: [] }))).toBeNull();
    expect(parseVouchAiBrief(JSON.stringify({ matched: [{ requirement: "Payments", evidence: "y".repeat(241) }], gaps: [] }))).toBeNull();
    expect(parseVouchAiBrief(JSON.stringify({ matched: [], gaps: ["One", "Two", "Three", "Four", "Five"] }))).toBeNull();
    expect(parseVouchAiBrief("Here is my summary of the candidate: strong fit.")).toBeNull();
    expect(parseVouchAiBrief(`${VOUCH_AI_BRIEF_UNAVAILABLE}\n\nDaily limit`)).toBeNull();
  });

  it("extracts local resume text for plain text and docx and returns null for unreadable input", async () => {
    expect(await extractVouchResumeText(Buffer.from("  Jordan built billing APIs.  "), "text/plain")).toBe("Jordan built billing APIs.");
    const docx = Buffer.from(zipSync({
      "word/document.xml": strToU8("<w:document><w:body><w:p><w:r><w:t>Payments engineer</w:t></w:r></w:p><w:p><w:r><w:t>Built a ledger</w:t></w:r></w:p></w:body></w:document>"),
    }));
    const extracted = await extractVouchResumeText(docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    expect(extracted).toContain("Payments engineer");
    expect(extracted).toContain("Built a ledger");
    expect(await extractVouchResumeText(Buffer.from("not a pdf"), "application/pdf")).toBeNull();
    expect(await extractVouchResumeText(Buffer.from("images"), "image/png")).toBeNull();
  });
});

describe("runVouchAiBrief (D-572 §3.4)", () => {
  it("uses one provider call per claim with the seeker's canonical person id, 12,000 ms deadline, 700 tokens and stores only the validated brief", async () => {
    const { deps, routeChatMock, updateBrief } = briefDeps();
    const view = await runVouchAiBrief(41, deps);
    expect(routeChatMock).toHaveBeenCalledTimes(1);
    const call = routeChatMock.mock.calls[0]?.[0];
    expect(call?.canonicalPersonId).toBe(31);
    expect(call?.timeoutMs).toBe(VOUCH_AI_BRIEF_TIMEOUT_MS);
    expect(call?.timeoutMs).toBe(12_000);
    expect(call?.maxTokens).toBe(VOUCH_AI_BRIEF_MAX_TOKENS);
    expect(call?.canonicalPersonId).not.toBe(999);
    expect(String(call?.user)).toContain("Resume with billing work.");
    expect(updateBrief).toHaveBeenCalledWith({ referralRequestId: 41, state: "ready", brief: VALID });
    expect(view).toEqual({ state: "ready", brief: VALID });
  });

  it("returns the stored view without generating again when the claim is not won", async () => {
    const ready = { state: "ready" as const, brief: VALID };
    const store: Pick<VouchStore, "claimBrief" | "updateBrief"> = {
      claimBrief: vi.fn(async (_raw: unknown): Promise<VouchBriefClaim> => ({ claimed: false, view: ready, attempts: 1 })),
      updateBrief: vi.fn(),
    };
    const { deps, routeChatMock } = briefDeps({ store });
    await expect(runVouchAiBrief(41, deps)).resolves.toEqual(ready);
    expect(routeChatMock).not.toHaveBeenCalled();
  });

  it("marks the brief unavailable on provider fallback, cap fallback, invalid output, missing inputs and read errors", async () => {
    const fallback = briefDeps({ routeChat: vi.fn<typeof routeChat>(async () => VOUCH_AI_BRIEF_UNAVAILABLE) });
    expect(await runVouchAiBrief(41, fallback.deps)).toEqual({ state: "unavailable" });
    expect(fallback.updateBrief).toHaveBeenCalledWith({ referralRequestId: 41, state: "unavailable" });

    const capped = briefDeps({ routeChat: vi.fn<typeof routeChat>(async () => `${VOUCH_AI_BRIEF_UNAVAILABLE}\n\nThe daily AI limit has been reached.`) });
    expect(await runVouchAiBrief(41, capped.deps)).toEqual({ state: "unavailable" });

    const invalid = briefDeps({ routeChat: vi.fn<typeof routeChat>(async () => JSON.stringify({ ...VALID, score: 10 })) });
    expect(await runVouchAiBrief(41, invalid.deps)).toEqual({ state: "unavailable" });

    const noResume = briefDeps({ loadInputs: vi.fn(async (): Promise<VouchBriefInputs | null> => ({ canonicalPersonId: 31, resumeText: null, jobText: "Job text" })) });
    expect(await runVouchAiBrief(41, noResume.deps)).toEqual({ state: "unavailable" });
    expect(noResume.routeChatMock).not.toHaveBeenCalled();

    const noJob = briefDeps({ loadInputs: vi.fn(async (): Promise<VouchBriefInputs | null> => ({ canonicalPersonId: 31, resumeText: "Resume", jobText: null })) });
    expect(await runVouchAiBrief(41, noJob.deps)).toEqual({ state: "unavailable" });
    expect(noJob.routeChatMock).not.toHaveBeenCalled();

    const noPerson = briefDeps({ loadInputs: vi.fn(async (): Promise<VouchBriefInputs | null> => ({ canonicalPersonId: null, resumeText: "Resume", jobText: "Job" })) });
    expect(await runVouchAiBrief(41, noPerson.deps)).toEqual({ state: "unavailable" });
    expect(noPerson.routeChatMock).not.toHaveBeenCalled();

    const failing = briefDeps({ loadInputs: vi.fn(async (): Promise<VouchBriefInputs | null> => { throw new Error("db down"); }) });
    expect(await runVouchAiBrief(41, failing.deps)).toEqual({ state: "unavailable" });
    expect(failing.updateBrief).toHaveBeenCalledWith({ referralRequestId: 41, state: "unavailable" });
  });

  it("never stores or logs raw resume or job text", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const secretText = "SECRET-RESUME-MARKER-9137";
    const { deps, updateBrief } = briefDeps({
      loadInputs: vi.fn(async (): Promise<VouchBriefInputs | null> => ({ canonicalPersonId: 31, resumeText: secretText, jobText: "JOB-MARKER-5521" })),
    });
    await runVouchAiBrief(41, deps);
    const serializedCalls = JSON.stringify(updateBrief.mock.calls);
    expect(serializedCalls).not.toContain(secretText);
    expect(serializedCalls).not.toContain("JOB-MARKER-5521");
    for (const spy of [logSpy, warnSpy, errorSpy]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(secretText);
    }
  });
});

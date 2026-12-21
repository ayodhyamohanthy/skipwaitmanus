import { describe, expect, it } from "vitest";
import { REASONS_COACH_ENABLED, filterCoachQuestions, reasonsCoachInputSchema, reasonsCoachResponseSchema } from "./reasonsCoach";
import {
  reasonsCoachRequestKeySchema, reasonsCoachPrincipalSchema, serializeReasonsCoachInput,
  serializeReasonsCoachReplayKey, reasonsCoachFundingSchema, reasonsCoachAdmissionSchema,
  reasonsCoachReceiptSchema, reasonsCoachControlSchema,
} from "./reasonsCoach";

const key = "12345678-1234-4123-8123-123456789abc";
const digest = "a".repeat(64);
const timestamp = "2026-12-03T12:00:00.000Z";
const policy = {
  endpoint: "https://model.example.invalid/chat/completions", model: "pinned-model",
  termsEvidenceRef: digest, pricingEvidenceRef: digest, tokenBoundEvidenceRef: digest,
  freeEntitlementEvidenceRef: null, evidenceExpiresAt: "2026-12-04T00:00:00.000Z",
  inputTokensMax: 8192, billableOutputTokensMax: 1024,
  inputMicrosPerMillion: "100000", outputMicrosPerMillion: "200000", fixedChargeMicros: "0",
};
const receipt = {
  principal: "person:42", accountId: 7, keyDigest: digest, inputHmac: digest,
  inputVersion: 1, hmacVersion: 1, poolId: key, policyRevision: 1,
  dayUtc: "2026-12-03", liabilityMicros: "1024", reservedAt: timestamp,
};

const input = { reasons: ["I improved the support flow.", "I work with designers.", "I know the product."] as [string, string, string] };

describe("reasons coach contract (D-094)", () => {
  it("ships disabled", () => { expect(REASONS_COACH_ENABLED).toBe(false); });
  it("accepts only the bounded reasons and optional public role/company context", () => {
    expect(reasonsCoachInputSchema.safeParse({ ...input, roleTitle: "Designer", companyName: "Acme" }).success).toBe(true);
    for (const body of [
      { reasons: ["one"] }, { reasons: ["one", "two", "three", "four"] },
      { reasons: ["x".repeat(141), "two", "three"] },
      { ...input, roleTitle: "x".repeat(121) }, { ...input, companyName: "x".repeat(201) },
      { ...input, resumeId: 1 }, { ...input, name: "Private Name" },
      { ...input, email: "private@example.invalid" }, { ...input, jobLink: "https://example.invalid/job" },
    ]) expect(reasonsCoachInputSchema.safeParse(body).success).toBe(false);
  });
  it("keeps questions but rejects invented figures, proper nouns, statements and oversized lines", () => {
    expect(filterCoachQuestions([
      "Which result did you get there?", "You grew revenue 40%?", "Did you work at Contoso?",
      "Explain your results.", `What ${"x".repeat(160)}?`, "How did you measure the change?",
    ], input)).toEqual(["Which result did you get there?", "How did you measure the change?"]);
  });
  it("allows context already supplied, deduplicates and keeps at most three questions", () => {
    const context = { reasons: ["I reduced time by 20%.", "Design work.", "Product work."] as [string, string, string], companyName: "Acme" };
    const questions = ["What changed by 20%?", "Which result matters for Acme?", "What changed by 20%?", "How did you measure it?", "What did you learn?"];
    expect(filterCoachQuestions(questions, context)).toEqual(questions.filter((_, index) => [0, 1, 3].includes(index)));
  });
  it("requires a bounded, strict response instead of accepting arbitrary provider text", () => {
    expect(reasonsCoachResponseSchema.safeParse({ questions: ["Which result did you get there?"] }).success).toBe(true);
    expect(reasonsCoachResponseSchema.safeParse({ questions: ["Question?"], resume: "private" }).success).toBe(false);
    expect(reasonsCoachResponseSchema.safeParse({ questions: ["x".repeat(161)] }).success).toBe(false);
  });
});

describe("durable coach boundaries", () => {
  it("classifies legacy requests without issuing keyed authority and rejects malformed or repeated headers", () => {
    expect(reasonsCoachRequestKeySchema.parse(undefined)).toEqual({ state: "legacy" });
    expect(reasonsCoachRequestKeySchema.parse(key.toUpperCase())).toEqual({ state: "keyed", key });
    for (const value of [null, "", ` ${key}`, [key, key], key.replace("4123", "3123"), key.replace("8123", "7123")]) {
      expect(reasonsCoachRequestKeySchema.safeParse(value).success).toBe(false);
    }
  });
  it("separates canonical-person and fallback-account identities without unsafe or ambiguous ids", () => {
    expect(reasonsCoachPrincipalSchema.parse("person:42")).not.toBe(reasonsCoachPrincipalSchema.parse("account:42"));
    for (const value of ["42", "person:0", "person:042", "person:-1", "person:2147483648", "person:1.2", "person:1\n", "email:a@b.invalid"]) {
      expect(reasonsCoachPrincipalSchema.safeParse(value).success).toBe(false);
    }
  });
  it("canonicalizes field order, not the seeker's text, and keeps absent context distinct from empty context", () => {
    const canonical = serializeReasonsCoachInput({ ...input, companyName: "Acme", roleTitle: "Designer" });
    expect(serializeReasonsCoachInput({ companyName: "Acme", roleTitle: "Designer", reasons: input.reasons })).toBe(canonical);
    expect(JSON.parse(canonical)).toEqual(["skipwait/reasons-coach/input/v1", ...input.reasons, "Designer", "Acme"]);
    expect(serializeReasonsCoachInput(input)).not.toBe(serializeReasonsCoachInput({ ...input, roleTitle: "" }));
    expect(serializeReasonsCoachInput({ reasons: ["é", "", ""] })).not.toBe(serializeReasonsCoachInput({ reasons: ["e\u0301", "", ""] }));
    expect(() => serializeReasonsCoachInput({ ...input, reasons: ["x".repeat(141), "", ""] })).toThrow();
  });
  it("reuses one owner/key namespace across days and policy rotations but never across owners", () => {
    const serialized = serializeReasonsCoachReplayKey("person:42", key);
    expect(serializeReasonsCoachReplayKey("person:42", key.toUpperCase())).toBe(serialized);
    expect(JSON.parse(serialized)).toEqual(["skipwait/reasons-coach/replay/v1", "person:42", key]);
    expect(serializeReasonsCoachReplayKey("account:42", key)).not.toBe(serialized);
    expect(serializeReasonsCoachReplayKey("person:43", key)).not.toBe(serialized);
    expect(() => serializeReasonsCoachReplayKey("person:0", key)).toThrow();
  });
  it("accepts only fully bounded authorized funding and never an unknown, free-boolean or partial authorization", () => {
    const funding = {
      state: "authorized", poolId: key, fundingAccountRef: digest, policyRevision: 1,
      lifetimeCeilingMicros: "100000", consumedMicros: "0", dailyCeilingMicros: "5000",
      expiresAt: "2026-12-04T00:00:00.000Z", fundingEvidenceRef: digest, hardStopEvidenceRef: digest, policy,
    };
    expect(reasonsCoachFundingSchema.parse(JSON.parse(JSON.stringify(funding)))).toEqual(funding);
    for (const value of [
      { ...funding, state: "free" }, { ...funding, free: true }, { ...funding, hardStopEvidenceRef: undefined },
      { ...funding, policyRevision: Number.MAX_SAFE_INTEGER + 1 }, { ...funding, consumedMicros: "100001" },
      { ...funding, lifetimeCeilingMicros: "0" }, { ...funding, dailyCeilingMicros: "0" },
      { ...funding, policy: { ...policy, endpoint: "http://model.example.invalid" } },
      { ...funding, policy: { ...policy, endpoint: "https://user:secret@model.example.invalid" } },
      { ...funding, policy: { ...policy, endpoint: "https://model.example.invalid/chat#secret" } },
      { ...funding, policy: { ...policy, endpoint: "https://model.example.invalid/chat?api_key=secret" } },
      { ...funding, policy: { ...policy, pricingEvidenceRef: undefined } },
      { ...funding, policy: { ...policy, inputMicrosPerMillion: "0", outputMicrosPerMillion: "0" } },
    ]) expect(reasonsCoachFundingSchema.safeParse(value).success).toBe(false);
    const freePolicy = { ...policy, inputMicrosPerMillion: "0", outputMicrosPerMillion: "0", freeEntitlementEvidenceRef: digest };
    expect(reasonsCoachFundingSchema.safeParse({ ...funding, lifetimeCeilingMicros: "0", dailyCeilingMicros: "0", policy: freePolicy }).success).toBe(true);
    for (const state of ["disabled", "unfunded", "expired", "revoked"]) {
      expect(reasonsCoachFundingSchema.parse({ state })).toEqual({ state });
      expect(reasonsCoachFundingSchema.safeParse({ state, policy }).success).toBe(false);
    }
  });
  it("requires an initialized root-bound singleton before enabled control can be represented", () => {
    const control = { id: 1, enabled: false, activePoolId: null, policyRevision: 0, rootKeyCheck: null, highWaterAt: null };
    expect(reasonsCoachControlSchema.safeParse(control).success).toBe(true);
    expect(reasonsCoachControlSchema.safeParse({ ...control, enabled: true }).success).toBe(false);
    const initialized = { ...control, enabled: true, activePoolId: key, policyRevision: 1, rootKeyCheck: digest, highWaterAt: timestamp };
    expect(reasonsCoachControlSchema.safeParse(initialized).success).toBe(true);
    for (const patch of [{ id: 2 }, { rootKeyCheck: "" }, { policyRevision: 0 }, { highWaterAt: "2026-02-30T00:00:00.000Z" }, { rootKeyCheck: null }]) {
      expect(reasonsCoachControlSchema.safeParse({ ...initialized, ...patch }).success).toBe(false);
    }
  });
  it("keeps retained receipts private, versioned and non-refundable in every outcome", () => {
    const reserved = { ...receipt, state: "reserved", dispatchedAt: null };
    expect(reasonsCoachReceiptSchema.parse(JSON.parse(JSON.stringify(reserved)))).toEqual(reserved);
    for (const patch of [
      { inputVersion: 2 }, { hmacVersion: 2 }, { keyDigest: key }, { inputHmac: "raw reasons" },
      { state: "refunded" }, { state: "retryable" }, { questions: ["What happened?"] },
      { reasons: input.reasons }, { providerError: "private" }, { liabilityMicros: "1.5" },
      { dayUtc: "2026-12-04" }, { accountId: 0 }, { policyRevision: 0 },
    ]) expect(reasonsCoachReceiptSchema.safeParse({ ...reserved, ...patch }).success).toBe(false);
    for (const state of ["succeeded", "failed", "unknown"]) {
      const completed = { ...receipt, state, dispatchedAt: timestamp, completedAt: "2026-12-03T12:00:01.000Z" };
      expect(reasonsCoachReceiptSchema.safeParse(completed).success).toBe(true);
      expect(reasonsCoachReceiptSchema.safeParse({ ...completed, completedAt: "2026-12-03T11:59:59.000Z" }).success).toBe(false);
      expect(reasonsCoachReceiptSchema.safeParse({ ...completed, state: "succeeded", dispatchedAt: null }).success).toBe(false);
    }
    expect(reasonsCoachReceiptSchema.safeParse({ ...receipt, state: "unknown", dispatchedAt: null, completedAt: null }).success).toBe(true);
  });
  it("gives replay no dispatch material and rejects secret-bearing refusal results", () => {
    expect(reasonsCoachAdmissionSchema.parse({ state: "replay" })).toEqual({ state: "replay" });
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "replay", receipt }).success).toBe(false);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "admitted" }).success).toBe(false);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "admitted", receipt: { ...receipt, state: "reserved", dispatchedAt: null }, deadline: "2026-12-03T12:00:10.000Z" }).success).toBe(true);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "admitted", receipt: { ...receipt, state: "reserved", dispatchedAt: timestamp }, deadline: timestamp }).success).toBe(false);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "key_conflict", inputHmac: digest }).success).toBe(false);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "exhausted", retryAfterSeconds: 1 }).success).toBe(true);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "exhausted", retryAfterSeconds: 0 }).success).toBe(false);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "unavailable", reason: "root_mismatch" }).success).toBe(true);
    expect(reasonsCoachAdmissionSchema.safeParse({ state: "unavailable", reason: "provider secret" }).success).toBe(false);
  });
});

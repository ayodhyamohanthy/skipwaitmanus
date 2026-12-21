import { describe, expect, it } from "vitest";
import {
  parseReasonsCoachMicros, calculateReasonsCoachLiability, canReserveReasonsCoachLiability,
  reasonsCoachLiabilitySchema, reasonsCoachPolicySchema,
} from "./reasonsCoachBudget";

const bounds = {
  inputTokensMax: 8192, billableOutputTokensMax: 1024,
  inputMicrosPerMillion: "100000", outputMicrosPerMillion: "200000", fixedChargeMicros: "7",
};
const max = "18446744073709551615";

describe("coach maximum billable liability", () => {
  it("reads unsigned SQL BIGINT amounts exactly, including beyond JS safe integers", () => {
    expect(parseReasonsCoachMicros("9007199254740993")).toBe(BigInt("9007199254740993"));
    expect(parseReasonsCoachMicros(max)).toBe(BigInt(max));
    for (const value of ["", "-1", "+1", "01", "1.0", "1e6", " 1", "1\n", "18446744073709551616", "9".repeat(1000)]) {
      expect(() => parseReasonsCoachMicros(value)).toThrow();
    }
  });
  it("rounds the combined maximum liability up once, then adds every fixed charge", () => {
    expect(calculateReasonsCoachLiability(bounds)).toBe(BigInt(1031));
    expect(calculateReasonsCoachLiability({ ...bounds, inputTokensMax: 1, billableOutputTokensMax: 240, inputMicrosPerMillion: "1", outputMicrosPerMillion: "1", fixedChargeMicros: "0" })).toBe(BigInt(1));
    expect(calculateReasonsCoachLiability({ ...bounds, inputTokensMax: 1_000_000, billableOutputTokensMax: 1_000_000, inputMicrosPerMillion: "1", outputMicrosPerMillion: "2", fixedChargeMicros: "0" })).toBe(BigInt(3));
  });
  it("does not lose fractional liability or wrap when the intermediate token-rate product exceeds BIGINT", () => {
    expect(calculateReasonsCoachLiability({ ...bounds, inputTokensMax: 1_000_000, billableOutputTokensMax: 240, inputMicrosPerMillion: max, outputMicrosPerMillion: "0", fixedChargeMicros: "0" })).toBe(BigInt(max));
    expect(() => calculateReasonsCoachLiability({ ...bounds, inputTokensMax: 1_000_000, inputMicrosPerMillion: max })).toThrow();
    expect(() => calculateReasonsCoachLiability({ ...bounds, fixedChargeMicros: max })).toThrow();
  });
  it("rejects unknown charges, unsafe counts, visible-only output bounds and provider metadata in the cost contract", () => {
    for (const patch of [
      { inputTokensMax: -1 }, { inputTokensMax: Number.MAX_SAFE_INTEGER + 1 }, { inputTokensMax: 1.5 },
      { billableOutputTokensMax: 239 }, { inputMicrosPerMillion: undefined }, { outputMicrosPerMillion: "unknown" },
      { fixedChargeMicros: undefined }, { cachedDiscount: "0.5" }, { currency: "INR" }, { fixedChargeMicros: 0 },
    ]) expect(reasonsCoachLiabilitySchema.safeParse({ ...bounds, ...patch }).success).toBe(false);
  });
  it("checks the remaining ceiling by subtraction so exact limits cannot overflow", () => {
    expect(canReserveReasonsCoachLiability("9007199254740993", "1", "9007199254740994")).toBe(true);
    expect(canReserveReasonsCoachLiability("9007199254740993", "2", "9007199254740994")).toBe(false);
    expect(canReserveReasonsCoachLiability(max, "0", max)).toBe(true);
    expect(canReserveReasonsCoachLiability(max, "1", max)).toBe(false);
    expect(canReserveReasonsCoachLiability("2", "0", "1")).toBe(false);
    expect(() => canReserveReasonsCoachLiability("0", "unknown", max)).toThrow();
  });
  it("requires dated terms, rate and token-bound evidence even when the quoted rates are zero", () => {
    const digest = "a".repeat(64);
    const policy = {
      ...bounds, endpoint: "https://model.example.invalid/chat/completions", model: "pinned-model",
      termsEvidenceRef: digest, pricingEvidenceRef: digest, tokenBoundEvidenceRef: digest,
      freeEntitlementEvidenceRef: null, evidenceExpiresAt: "2026-12-04T00:00:00.000Z",
    };
    expect(reasonsCoachPolicySchema.safeParse(policy).success).toBe(true);
    expect(reasonsCoachPolicySchema.safeParse({ ...policy, endpoint: "https://model.example.invalid/chat/completions?api-version=2024-10-21" }).success).toBe(true);
    for (const patch of [
      { evidenceExpiresAt: "2026-02-30T00:00:00.000Z" }, { termsEvidenceRef: "" },
      { evidenceExpiresAt: "0000-12-04T00:00:00.000Z" }, { model: "pinned-model\n" },
      { endpoint: "https://model.example.invalid/chat?api-version=2024-10-21&api-version=2024-10-21" },
      { tokenBoundEvidenceRef: null }, { model: "" }, { model: "auto" },
      { inputMicrosPerMillion: "0", outputMicrosPerMillion: "0", fixedChargeMicros: "0" },
    ]) expect(reasonsCoachPolicySchema.safeParse({ ...policy, ...patch }).success).toBe(false);
    expect(reasonsCoachPolicySchema.safeParse({ ...policy, inputMicrosPerMillion: "0", outputMicrosPerMillion: "0", fixedChargeMicros: "0", freeEntitlementEvidenceRef: digest }).success).toBe(true);
  });
});

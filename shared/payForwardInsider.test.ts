import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PAY_FORWARD_INSIDER_ENABLED, PAY_FORWARD_INSIDER_PATH,
  payForwardInsiderQuerySchema, payForwardInsiderResponseSchema,
} from "./payForwardInsider";

afterEach(() => vi.unstubAllEnvs());

describe("private pay-forward eligibility contract", () => {
  it("documents its false source constant without accepting an environment activation", async () => {
    expect(readFileSync(new URL("../.env.example", import.meta.url), "utf8"))
      .toMatch(/^PAY_FORWARD_INSIDER_ENABLED=false$/m);
    vi.stubEnv("PAY_FORWARD_INSIDER_ENABLED", "true");
    vi.resetModules();
    expect((await import("./payForwardInsider")).PAY_FORWARD_INSIDER_ENABLED).toBe(false);
  });
  it("starts off and uses an account-only read", () => {
    expect(PAY_FORWARD_INSIDER_ENABLED).toBe(false);
    expect(PAY_FORWARD_INSIDER_PATH).toBe("/api/account/pay-forward-insider");
    expect(payForwardInsiderQuerySchema.parse({ requestId: "501" })).toEqual({ requestId: 501 });
    expect(payForwardInsiderQuerySchema.parse({ requestId: "2147483647" }).requestId).toBe(2147483647);
  });

  it.each([
    {}, { requestId: "" }, { requestId: "0" }, { requestId: "-1" },
    { requestId: "1.5" }, { requestId: "1e2" }, { requestId: "0x10" },
    { requestId: " 501 " }, { requestId: "0501" }, { requestId: "2147483648" },
    { requestId: ["501", "502"] }, { requestId: 501 },
    { requestId: { id: "501" } }, { requestId: "501", userId: "8" },
    { requestId: "501", companyDomain: "other.example" },
  ])("rejects malformed or caller-selected identity input %j", input => {
    expect(payForwardInsiderQuerySchema.safeParse(input).success).toBe(false);
  });

  it("returns a strict boolean with no private referral, company or identity fields", () => {
    for (const eligible of [true, false]) {
      const response = { eligible };
      expect(payForwardInsiderResponseSchema.parse(JSON.parse(JSON.stringify(response)))).toEqual(response);
    }
    for (const input of [{}, { eligible: "true" }, { eligible: 1 }, { eligible: null },
      { eligible: true, company: "Private company" }, { eligible: true, workEmail: "private@example.test" },
      { eligible: false, requestId: 501 }]) {
      expect(payForwardInsiderResponseSchema.safeParse(input).success).toBe(false);
    }
  });
});

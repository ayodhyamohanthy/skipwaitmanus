import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PAY_FORWARD_INSIDER_ENABLED, PAY_FORWARD_INSIDER_PATH, PAYFORWARD_MILESTONE_COMPANY_MAX,
  payForwardInsiderQuerySchema, payForwardInsiderResponseSchema, payForwardMilestoneText,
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

describe("pay-forward milestone copy", () => {
  it("names the company in the exact one-line milestone", () => {
    expect(payForwardMilestoneText("Quillmint"))
      .toBe("An insider opened the door for me at Quillmint. Now I'm paying it forward on SkipWait.");
  });

  it("trims, collapses whitespace and removes control characters before naming the company", () => {
    expect(payForwardMilestoneText("  Quillmint\n\tLabs  "))
      .toBe("An insider opened the door for me at Quillmint Labs. Now I'm paying it forward on SkipWait.");
    expect(payForwardMilestoneText("Acme\u0000\u0007 Co"))
      .toBe("An insider opened the door for me at Acme Co. Now I'm paying it forward on SkipWait.");
  });

  it("keeps a truthful sentence without a company when none is given", () => {
    for (const company of ["", "   \u0001 ", null, undefined]) {
      expect(payForwardMilestoneText(company))
        .toBe("An insider opened the door for me. Now I'm paying it forward on SkipWait.");
    }
  });

  it("bounds a long company so the copied line stays one short milestone", () => {
    const suffix = ". Now I'm paying it forward on SkipWait.";
    const prefix = "An insider opened the door for me at ";
    const text = payForwardMilestoneText("A".repeat(500));
    const company = text.slice(prefix.length, -suffix.length);
    expect(company).toBe(`${"A".repeat(PAYFORWARD_MILESTONE_COMPANY_MAX - 1)}…`);
    expect(text.length).toBe(prefix.length + PAYFORWARD_MILESTONE_COMPANY_MAX + suffix.length);
    expect(text.endsWith(suffix)).toBe(true);
  });

  it("never claims a job, referral, score, rank or promise and never uses the retired noun", () => {
    const text = payForwardMilestoneText("Quillmint");
    expect(text).not.toMatch(/\b(asks?|score|rank|guarantee|promise|offer|hired)\b/i);
  });
});

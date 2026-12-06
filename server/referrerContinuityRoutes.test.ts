import { describe, expect, it } from "vitest";
import { employmentChangeConfirmSchema } from "../shared/referrerContinuity";
import type { createReferrerEmploymentService } from "./referrerEmployment";

type EmploymentChangeVerificationInput = Parameters<
  ReturnType<typeof createReferrerEmploymentService>["verifyEmploymentChange"]
>[1];

const workCodeProof: EmploymentChangeVerificationInput = {
  intentId: "bda81db5-53f9-49f7-88d2-f2b8a740e405",
  email: "mira@northstar.example",
  code: "482915",
};

describe("public referrer employment routes", () => {
  it("public employment-confirm accepts the service's work-code proof", () => {
    const parsed = employmentChangeConfirmSchema.safeParse(workCodeProof);

    expect(
      parsed.success,
      parsed.success ? undefined : JSON.stringify(parsed.error.issues, null, 2),
    ).toBe(true);
  });

  it("keeps a leading zero in the six-digit work-code proof", () => {
    const input = { ...workCodeProof, code: "012345" };
    expect(employmentChangeConfirmSchema.parse(input)).toEqual(input);
  });

  it.each(["", "12345", "1234567", "12345a", "１２３４５６", " 482915", "482915 ", "482915\n", 482915])(
    "rejects a malformed work code (%j)",
    code => {
      expect(employmentChangeConfirmSchema.safeParse({ ...workCodeProof, code }).success).toBe(false);
    },
  );

  it("never accepts an enrollment receipt instead of or alongside the public work code", () => {
    const receipt = "A".repeat(43);
    expect(employmentChangeConfirmSchema.safeParse({
      intentId: workCodeProof.intentId, email: workCodeProof.email, receipt,
    }).success).toBe(false);
    expect(employmentChangeConfirmSchema.safeParse({ ...workCodeProof, receipt }).success).toBe(false);
  });
});

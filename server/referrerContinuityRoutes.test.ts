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
});

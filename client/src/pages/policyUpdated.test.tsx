// Owner, 23 Dec 2026: a payment reviewer reads /terms, /refunds, /cancellations and /guidelines
// together, so one corrected body with a stale date beside it stalls the review. The date comes
// from one source and these pages move as one; this test fails if any of them drifts again.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PAYMENT_POLICY_PAGES, PAYMENT_POLICY_UPDATED, POLICY_UPDATED_AT } from "@shared/policyUpdated";

const FILES: Record<(typeof PAYMENT_POLICY_PAGES)[number], string> = {
  terms: "Terms.tsx", refunds: "RefundPolicy.tsx", cancellations: "CancellationPolicy.tsx", guidelines: "Guidelines.tsx",
};

describe("public policy dates", () => {
  it("holds every payment-facing page to the same day", () => {
    const days = PAYMENT_POLICY_PAGES.map(page => POLICY_UPDATED_AT[page]);
    expect(new Set(days)).toEqual(new Set([PAYMENT_POLICY_UPDATED]));
  });

  it("reads the date from the one source on every payment-facing page", () => {
    for (const page of PAYMENT_POLICY_PAGES) {
      const source = readFileSync(join(__dirname, FILES[page]), "utf8");
      expect(source, `${FILES[page]} must take its date from POLICY_UPDATED_AT`).toContain(`updated={POLICY_UPDATED_AT.${page}}`);
      // A hardcoded date beside the imported one would win in review and lose in the next edit.
      expect(source, `${FILES[page]} still hardcodes a date`).not.toMatch(/updated="[^"]*\d{4}[^"]*"/);
    }
  });

  it("renders the line on /guidelines, which had none", () => {
    const source = readFileSync(join(__dirname, "Guidelines.tsx"), "utf8");
    expect(source).toContain("POLICY_UPDATED_AT.guidelines");
  });
});

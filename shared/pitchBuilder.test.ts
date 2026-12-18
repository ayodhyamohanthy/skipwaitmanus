import { describe, expect, it } from "vitest";
import {
  PITCH_BUILDER_ENABLED,
  composePeerPitch,
  evaluatePitchReadiness,
} from "./pitchBuilder";

describe("pitchBuilder contracts (D-476)", () => {
  it("ships PITCH_BUILDER_ENABLED on after release (rollback: false)", () => {
    expect(PITCH_BUILDER_ENABLED).toBe(true);
  });

  it("scores 3/3 when note has factual depth, measurable digits, and zero pleading phrases", () => {
    const res = evaluatePitchReadiness({
      note: "Built payment reconciliation microservices processing 4M daily events with 99.98% SLA across Stripe and Razorpay.",
    });
    expect(res.score).toBe(3);
    expect(res.maxScore).toBe(3);
    expect(res.hasLength).toBe(true);
    expect(res.hasConcreteScope).toBe(true);
    expect(res.isDignified).toBe(true);
    expect(res.warnings).toEqual([]);
  });

  it("flags begging/pleading phrasing non-destructively and lowers dignity score", () => {
    const res = evaluatePitchReadiness({
      note: "Dear sir kindly do the needful, I am desperately looking for any role available.",
    });
    expect(res.isDignified).toBe(false);
    expect(res.warnings.map(w => w.code)).toEqual(["formal_pleading", "desperate_generic"]);
  });

  it("composes a calm 3-slot peer brief and rejects HTML tags or control characters", () => {
    const text = composePeerPitch({
      shippedWork: "TypeScript billing pipelines",
      measurableImpact: "sub-50ms p99 latency across 2M requests",
      whyThisTeam: "Excited by Wipro's cloud platform expansion.",
      companyName: "Wipro",
      roleTitle: "Senior Backend Engineer",
    });
    expect(text).toContain("TypeScript billing pipelines");
    expect(text).toContain("sub-50ms p99 latency across 2M requests");
    expect(text).toContain("Wipro's cloud platform expansion");
    expect(text).not.toMatch(/guarantee|promise/i);

    expect(() =>
      composePeerPitch({
        shippedWork: "<script>alert(1)</script>",
        measurableImpact: "",
        whyThisTeam: "",
      }),
    ).toThrow();
  });
});

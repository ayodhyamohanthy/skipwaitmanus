import { describe, expect, it } from "vitest";
import { VERIFICATION_KINDS, VERIFICATION_MAX_PROOF, validateAssignments, verificationCounts, verificationOf } from "./nextTaskCore.mjs";

// D-1031 (owner, 21 Dec 2026): a row records what proves it, of what kind, and when. An absent field is unknown and
// is never backfilled by inference - which is exactly what made tonight's "how many rows are unproven" question
// uncountable.
const row = (extra = {}) => ({
  id: "ROW-x", title: "A row", row: "ROADMAP", packet: "docs/plans/row-x.md", tier: 2, lane: "row-x",
  branch: "agent/queue/row-x", status: "todo", dependsOn: [], ...extra,
});
const doc = tasks => ({ version: 1, repo: "ayodhyamohanthy/skipwaitmanus", tasks });
const exists = () => true;

describe("the verification field (D-1031)", () => {
  it("accepts a row that records its proof, its kind and when", () => {
    const errors = validateAssignments(doc([row({ verification: { proof: "GET /api/health answered 200", kind: "live-read", at: "2026-12-21T17:57:19Z" } })]), exists);
    expect(errors).toEqual([]);
  });

  it("accepts a row with no field at all, and calls it unknown rather than guessing", () => {
    const errors = validateAssignments(doc([row()]), exists);
    expect(errors).toEqual([]);
    expect(verificationOf(row())).toEqual({ status: "unknown" });
    expect(verificationOf({ verification: { proof: "   " } })).toEqual({ status: "unknown" });
  });

  it("refuses a kind that is not one of the four", () => {
    const errors = validateAssignments(doc([row({ verification: { proof: "looked fine", kind: "vibes", at: "2026-12-21" } })]), exists).join("\n");
    expect(errors).toContain("verification.kind must be one of");
    expect(VERIFICATION_KINDS).toEqual(["live-read", "test", "measurement", "screenshot"]);
  });

  it("refuses an empty proof, an overlong proof and a date that is not ISO", () => {
    const empty = validateAssignments(doc([row({ verification: { proof: "", kind: "test", at: "2026-12-21" } })]), exists).join("\n");
    expect(empty).toContain("verification.proof must be text");
    const long = validateAssignments(doc([row({ verification: { proof: "x".repeat(VERIFICATION_MAX_PROOF + 1), kind: "test", at: "2026-12-21" } })]), exists).join("\n");
    expect(long).toContain("at most 500 characters");
    const bad = validateAssignments(doc([row({ verification: { proof: "suite green", kind: "test", at: "last tuesday" } })]), exists).join("\n");
    expect(bad).toContain("verification.at must be an ISO date");
  });

  it("counts verified rows by kind and leaves the rest unknown", () => {
    const counts = verificationCounts([
      { verification: { proof: "live", kind: "live-read", at: "2026-12-21" } },
      { verification: { proof: "suite", kind: "test", at: "2026-12-21" } },
      { verification: { proof: "suite", kind: "test", at: "2026-12-21" } },
      {},
    ]);
    expect(counts).toMatchObject({ verified: 3, unknown: 1, kinds: { "live-read": 1, test: 2, measurement: 0, screenshot: 0 } });
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("talent discovery client privacy", () => {
  it("keys and calls every talent action by displayRef, never userId or undefined", () => {
    // The page that makes these calls is the goal page; the kit body of
    // TalentDiscovery.tsx retired with D-048-K-employer-talent (D-332).
    const source = readFileSync(new URL("../client/src/pages/goal/employer-talent/GoalEmployerTalent.tsx", import.meta.url), "utf8");
    expect(source).not.toContain("userId");
    expect(source).not.toContain("row.userId");
    expect(source).toContain("encodeURIComponent(row.displayRef)");
    expect(source).toContain("/intro");
    expect(source).not.toContain("${row.displayRef}/unlock");
  });
});

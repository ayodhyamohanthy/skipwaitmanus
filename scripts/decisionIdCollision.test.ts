import { describe, expect, it } from "vitest";
import { addedDecisionIds, contestedIds } from "./decisionIdCollision.mjs";

// The rule this enforces, from docs/decisions/README.md: a decision is a file, so a claimed id is an added
// docs/decisions/D-<id>.md. Two branches taking the same next free id must fail on the branch that loses,
// before merge - on 22 Dec 2026 that collision was caught only when the second merge collided.
const at = (n: number) => `2026-12-22T0${n}:00:00Z`;

describe("what a pull request claims", () => {
  it("reads the ids its added decision files claim", () => {
    expect(addedDecisionIds([
      { filename: "docs/decisions/D-1094.md", status: "added" },
      { filename: "docs/decisions/D-1095.md", status: "added" },
      { filename: "docs/decisions/D-1090.md", status: "modified" },
      { filename: "docs/DECISIONS.md", status: "modified" },
    ])).toEqual(["D-1094", "D-1095"]);
  });
  it("claims nothing when it only edits an existing decision", () => {
    expect(addedDecisionIds([{ filename: "docs/decisions/D-1090.md", status: "modified" }])).toEqual([]);
  });
});

describe("who keeps a contested id", () => {
  const mine = (createdAt: string, added: string[]) => ({ number: 2, createdAt, added });
  it("passes the earlier claimant", () => {
    expect(contestedIds({ mine: mine(at(1), ["D-1094"]), others: [{ number: 1, createdAt: at(5), added: ["D-1094"] }] })).toEqual([]);
  });
  it("fails the later claimant and names the one that keeps it", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1094"] }] }))
      .toEqual([{ id: "D-1094", against: 1, keep: 1 }]);
  });
  it("fails both when they were opened at the same time, so a person breaks the tie", () => {
    expect(contestedIds({ mine: mine(at(1), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1094"] }] }))
      .toEqual([{ id: "D-1094", against: 1, keep: null }]);
  });
  it("ignores ids only one side claims", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1095"] }] })).toEqual([]);
  });
  it("never loses to itself", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 2, createdAt: at(1), added: ["D-1094"] }] })).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { PASSKEY_STEPS, VIEWPORTS, stepLine } from "./live-qa-passkey.mjs";

describe("live passkey journey contract (D-437 (3))", () => {
  it("walks add, sign out, both sign-in paths and removal, on desktop and phone", () => {
    expect(PASSKEY_STEPS).toEqual(["sign-in", "offer", "add", "sign-out", "autofill-sign-in", "button-sign-in", "remove"]);
    expect(VIEWPORTS.map(v => v.width)).toEqual([1280, 375]);
  });
  it("writes a summary row that cannot break the table", () => {
    expect(stepLine("phone", "add", true, "list 200 | 1")).toBe("| phone | add | pass | list 200 / 1 |");
    expect(stepLine("desktop", "remove", false)).toBe("| desktop | remove | FAIL |  |");
  });
});

import { readFileSync } from "node:fs";
const WORKFLOW = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
describe("live-qa workflow passkey mode", () => {
  it("runs the passkey journey only on a manual dispatch, with only the seeker password", () => {
    const at = WORKFLOW.indexOf("node scripts/live-qa-passkey.mjs");
    const step = WORKFLOW.slice(at - 500, at);
    expect(step).toMatch(/if: \$\{\{ github\.event_name == 'workflow_dispatch' && inputs\.mode == 'passkey' \}\}/);
    expect(step).toContain("REVIEWER_SEEKER_PASSWORD");
    expect(step).not.toContain("REVIEWER_REFERRER_PASSWORD");
  });
  it("keeps the navigate run and the bug filer away from passkey runs", () => {
    expect(WORKFLOW).toContain("(inputs.mode != 'journeys' && inputs.mode != 'passkey')");
  });
});

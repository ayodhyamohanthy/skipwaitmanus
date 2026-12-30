// QA-live-agent-seeker-approves: the decline-no-side-effect step compared the post-decline ledger
// against an undefined variable (ledgerAfterApproval), which would throw when a live run reached it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const script = readFileSync(path.join(ROOT, "scripts/live-qa-agent.mjs"), "utf8");

describe("live agent decline proof (QA-live-agent-seeker-approves)", () => {
  it("compares the decline step against the ledger read after approval, not an undefined variable", () => {
    expect(script).not.toMatch(/\bledgerAfterApproval\b/);
    expect(script).toContain("ledgerAfterDecline) === JSON.stringify(ledgerAfterApprove)");
  });
});

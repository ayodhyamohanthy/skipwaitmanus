// QA-device-ask-confirmation-read (D-2115): the device journey reported `ask.confirmation_heading = absent` on every
// phone run because it asked for a heading the Explore drawer's sent view never renders. The drawer keeps its dialog
// open and shows "Referral request sent to <company>." as a <p> inside its role="status" region (beside the shorter
// Dialog.Title "Referral request sent"); only the desktop /ask page renders the sentence as an <h1>, inside its own
// role="status" region. The measurement must match a locator the rendered page fulfils: the visible sentence in the
// status region, required within 5 s after a 201 send. These tests read the journey and both sent views from source,
// red first.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");
const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
const askDrawer = readFileSync(path.join(root, "client/src/pages/explore/AskDrawer.tsx"), "utf8");
const askPage = readFileSync(path.join(root, "client/src/pages/Ask.tsx"), "utf8");

/** The send-confirmation measurement between the coverage reading and the composer-collection comment. */
function confirmationBlock(source: string): string {
  const start = source.indexOf('name: "ask.coverage_status"');
  const end = source.indexOf("The composer's own numbers", start);
  return start >= 0 && end > start ? source.slice(start, end) : "";
}

const block = confirmationBlock(journeys);

describe("the device journey's send-confirmation measurement (QA-device-ask-confirmation-read)", () => {
  it("reads the visible sentence in the status region instead of a heading", () => {
    expect(block).not.toBe("");
    expect(block).not.toMatch(/getByRole\(\s*["']heading["']/);
    expect(block).not.toContain("ask.confirmation_heading");
    expect(block).toMatch(/getByRole\(\s*["']status["']\s*\)\s*\.getByText\(\s*["']Referral request sent to Wipro\.["']\s*,\s*\{\s*exact:\s*true\s*\}\s*\)/);
    expect(block).toContain('name: "ask.confirmation"');
  });

  it("requires the confirmation within 5 s after the 201 and records what an absent reading means", () => {
    expect(block).toMatch(/waitFor\(\s*\{\s*state:\s*["']visible["']\s*,\s*timeout:\s*5_000\s*\}\s*\)/);
    expect(block).toContain('"absent"');
    expect(block).toMatch(/throw new Error\([^)]*Referral request sent to Wipro\./);
    expect(block).toMatch(/throw new Error\([^)]*sent view/i);
    expect(block.indexOf('"absent"')).toBeLessThan(block.indexOf("throw new Error("));
  });

  it("drops the stale 51286994802 comment that claimed the phone flow lands back on /explore", () => {
    expect(journeys).not.toContain("51286994802");
    expect(journeys).not.toContain("landed back on /explore");
  });
});

describe("the rendered sent views the measurement has to match", () => {
  it("keeps the Explore drawer's sent line as a paragraph inside its role=status region", () => {
    expect(askDrawer).toMatch(/<div[^>]*role="status"[^>]*>\s*<p[^>]*>\{sent\.waitingForCoverage \? `Referral request saved for \$\{sent\.company\}\.` : `Referral request sent to \$\{sent\.company\}\.`\}<\/p>/);
  });

  it("keeps the desktop /ask sent line as the heading inside its role=status region", () => {
    expect(askPage).toMatch(/<div[^>]*role="status"[^>]*>\s*<h1[^>]*>\{sent\.waitingForCoverage \? `Referral request saved for \$\{sent\.company\}\.` : `Referral request sent to \$\{sent\.company\}\.`\}<\/h1>/);
  });
});

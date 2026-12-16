import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PUBLIC_ENDPOINT_FILES, needsTenGate, parseTenGateBody, tenGateViolations } from "./ten-gate.mjs";

const GAUGE_OK = "Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8 — evidence: [ask.test.tsx](https://github.com/ayodhyamohanthy/skipwaitmanus/blob/main/client/src/pages/goal/ask.test.tsx)";
const AGENT_OK = "Agent: read 2 · act 2 = 4/4 — evidence: https://github.com/ayodhyamohanthy/skipwaitmanus/pull/1";
const BODY_OK = `${GAUGE_OK}\n${AGENT_OK}`;
const CLIENT_CHANGE = ["client/src/pages/ask.tsx"];
const PUBLIC_ENDPOINT_CHANGE = ["server/searchRoutes.ts"];

describe("PROCESS-ten-gate (D-528): which pull requests need 10/10 evidence", () => {
  it("requires evidence for a change under client/", () => {
    expect(needsTenGate(CLIENT_CHANGE)).toBe(true);
    expect(needsTenGate(["client/public/robots.txt"])).toBe(true);
  });

  it("requires evidence for a public endpoint or its shared contract", () => {
    expect(needsTenGate(PUBLIC_ENDPOINT_CHANGE)).toBe(true);
    expect(needsTenGate(["functions/api/[[path]].ts"])).toBe(true);
    expect(needsTenGate(["shared/search.ts"])).toBe(true);
  });

  it("names only real files as public endpoints, so the list cannot rot", () => {
    const root = path.join(__dirname, "..");
    const missing = [...PUBLIC_ENDPOINT_FILES].filter(file => !fs.existsSync(path.join(root, file)));
    expect(missing).toEqual([]);
  });

  it("does not require evidence for docs, scripts or private server work", () => {
    expect(needsTenGate(["docs/plans/QUALITY-ten.md", "scripts/ten-gate.mjs"])).toBe(false);
    expect(needsTenGate(["server/db.ts", "server/privateReferralRoutes.ts"])).toBe(false);
    expect(needsTenGate([])).toBe(false);
  });
});

describe("PROCESS-ten-gate (D-528): the body carries Gauge 8/8 and Agent 4/4 with links, or the P0 exception", () => {
  it("passes a client pull request with Gauge 8/8 and Agent 4/4 lines, each linked", () => {
    expect(tenGateViolations({ changed: CLIENT_CHANGE, body: BODY_OK })).toEqual([]);
  });

  it("passes a public endpoint pull request with linked Gauge and Agent lines", () => {
    expect(tenGateViolations({ changed: PUBLIC_ENDPOINT_CHANGE, body: BODY_OK })).toEqual([]);
  });

  it("refuses a missing Gauge line", () => {
    const violations = tenGateViolations({ changed: CLIENT_CHANGE, body: AGENT_OK });
    expect(violations.join("\n")).toMatch(/missing `Gauge: \.\.\. = 8\/8` line/);
  });

  it("refuses a missing Agent line", () => {
    const violations = tenGateViolations({ changed: CLIENT_CHANGE, body: GAUGE_OK });
    expect(violations.join("\n")).toMatch(/missing `Agent: \.\.\. = 4\/4` line/);
  });

  it("refuses a Gauge score below the 8/8 bar", () => {
    const violation = tenGateViolations({
      changed: CLIENT_CHANGE,
      body: "Gauge: intent 2 · win 2 · trust 2 · return 1 = 7/8 — evidence: client/src/pages/goal/ask.test.tsx",
    });
    expect(violation.join("\n")).toMatch(/Gauge score 7\/8 is below the 8\/8 bar/);
  });

  it("refuses an Agent score below the 4/4 bar", () => {
    const violation = tenGateViolations({
      changed: PUBLIC_ENDPOINT_CHANGE,
      body: `${GAUGE_OK}\nAgent: read 1 · act 2 = 3/4 — evidence: server/searchRoutes.test.ts`,
    });
    expect(violation.join("\n")).toMatch(/Agent score 3\/4 is below the 4\/4 bar/);
  });

  it("refuses a Gauge line with no evidence link", () => {
    const violation = tenGateViolations({
      changed: CLIENT_CHANGE,
      body: `Gauge: intent 2 · win 2 · trust 2 · return 2 = 8/8\n${AGENT_OK}`,
    });
    expect(violation.join("\n")).toMatch(/Gauge line has no evidence link/);
  });

  it("refuses an Agent line with no evidence link", () => {
    const violation = tenGateViolations({
      changed: PUBLIC_ENDPOINT_CHANGE,
      body: `${GAUGE_OK}\nAgent: read 2 · act 2 = 4/4`,
    });
    expect(violation.join("\n")).toMatch(/Agent line has no evidence link/);
  });

  it("accepts a P0 exception with a row id even without Gauge or Agent lines", () => {
    expect(tenGateViolations({ changed: CLIENT_CHANGE, body: "P0 exception: P0-search-500" })).toEqual([]);
    expect(tenGateViolations({ changed: PUBLIC_ENDPOINT_CHANGE, body: "- P0 exception: AUTH-password-everyone" })).toEqual([]);
  });

  it("refuses a P0 exception without a row id", () => {
    const violation = tenGateViolations({ changed: CLIENT_CHANGE, body: "P0 exception: " });
    expect(violation.length).toBeGreaterThan(0);
  });

  it("allows a docs-only or private-server pull request without any 10/10 lines", () => {
    expect(tenGateViolations({ changed: ["docs/plans/QUALITY-ten.md"], body: "" })).toEqual([]);
    expect(tenGateViolations({ changed: ["server/db.ts"], body: "no gauge here" })).toEqual([]);
  });

  it("parses the Gauge, Agent and P0 exception lines from the body", () => {
    const parsed = parseTenGateBody(`${BODY_OK}\nP0 exception: PROCESS-ten-gate`);
    expect(parsed.gauge).toHaveLength(1);
    expect(parsed.agent).toHaveLength(1);
    expect(parsed.p0Exception).toBe("PROCESS-ten-gate");
  });
});

describe("PROCESS-ten-gate (D-528): the check runs in required CI", () => {
  it("wires the gate as a step in the required typecheck job", () => {
    const ci = fs.readFileSync(path.join(__dirname, "..", ".github", "workflows", "ci.yml"), "utf8");
    const start = ci.indexOf("\n  check:\n");
    const end = ci.indexOf("\n  test-shard:\n");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(ci.slice(start, end)).toContain("node scripts/ten-gate.mjs");
  });

  it("asks for the 10/10 evidence in the pull-request template", () => {
    const template = fs.readFileSync(path.join(__dirname, "..", ".github", "pull_request_template.md"), "utf8");
    expect(template).toContain("10/10 evidence (D-528");
    expect(template).toContain("Gauge: intent n · win n · trust n · return n = n/8");
    expect(template).toContain("Agent: read n · act n = n/4");
    expect(template).toContain("P0 exception: <row id>");
    for (const item of ["D-437 precheck", "1280 and 390", "Every sentence is true today", "Required CI is green"]) {
      expect(template).toContain(item);
    }
  });
});

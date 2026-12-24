// P0-device-no-show-state (D-1165): the device runners must prove the no-show state they are pointed at,
// and check the warning (or its absence) at both real decision points. Red first: this file parses the
// workflow's actual step structure and exercises the shared expectation logic with controlled responses,
// signed-in state, ready forms and device allocation counters.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  NO_SHOW_EXPECTED_ENV,
  evaluateNoShowPreflight,
  noShowWarningVerdict,
  parseNoShowExpectation,
  suspendedJourneyRequired,
  verifyNoShowIdentity,
} from "../e2e/devices/noShowExpectation";

const root = path.resolve(__dirname, "..");
const workflowText = readFileSync(path.join(root, ".github/workflows/live-qa-devices-live.yml"), "utf8");

type WorkflowStep = { name: string; id?: string; if?: string; env: Record<string, string>; run: string; uses?: string };

function unquote(value: string): string {
  const trimmed = value.trim();
  return trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
}

function parseStep(lines: string[]): WorkflowStep {
  const step: WorkflowStep = { name: "", env: {}, run: "" };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const name = /^        name:\s*(.*)$/.exec(line);
    if (name) { step.name = unquote(name[1]); i += 1; continue; }
    const id = /^        id:\s*(.*)$/.exec(line);
    if (id) { step.id = unquote(id[1]); i += 1; continue; }
    const cond = /^        if:\s*(.*)$/.exec(line);
    if (cond) { step.if = unquote(cond[1]); i += 1; continue; }
    const uses = /^        uses:\s*(.*)$/.exec(line);
    if (uses) { step.uses = unquote(uses[1]); i += 1; continue; }
    if (/^        env:\s*$/.test(line)) {
      i += 1;
      while (i < lines.length && /^          \S/.test(lines[i])) {
        const match = /^          ([A-Z0-9_]+):\s*(.*)$/.exec(lines[i]);
        if (match) step.env[match[1]] = unquote(match[2]);
        i += 1;
      }
      continue;
    }
    if (/^        run:\s*\|/.test(line)) {
      i += 1;
      const runLines: string[] = [];
      while (i < lines.length && (/^          /.test(lines[i]) || lines[i].trim() === "")) {
        runLines.push(lines[i].replace(/^          /, ""));
        i += 1;
      }
      step.run = runLines.join("\n");
      continue;
    }
    const runInline = /^        run:\s*(.*)$/.exec(line);
    if (runInline) { step.run = unquote(runInline[1]); i += 1; continue; }
    i += 1;
  }
  return step;
}

function parseWorkflow(text: string): { jobEnv: Record<string, string>; steps: WorkflowStep[] } {
  const lines = text.split(/\r?\n/);
  const jobStart = lines.findIndex(line => /^  devices:\s*$/.test(line));
  if (jobStart < 0) throw new Error("devices job missing");
  const jobEnd = lines.findIndex((line, index) => index > jobStart && /^  [a-zA-Z0-9_-]+:\s*$/.test(line));
  const jobLines = lines.slice(jobStart, jobEnd < 0 ? lines.length : jobEnd);
  const jobEnv: Record<string, string> = {};
  const envStart = jobLines.findIndex(line => /^    env:\s*$/.test(line));
  if (envStart >= 0) {
    for (let i = envStart + 1; i < jobLines.length; i += 1) {
      if (/^    \S/.test(jobLines[i])) break;
      const match = /^      ([A-Z0-9_]+):\s*(.*)$/.exec(jobLines[i]);
      if (match) jobEnv[match[1]] = unquote(match[2]);
    }
  }
  const stepsStart = jobLines.findIndex(line => /^    steps:\s*$/.test(line));
  if (stepsStart < 0) throw new Error("steps missing");
  const steps: WorkflowStep[] = [];
  let current: string[] | null = null;
  for (let i = stepsStart + 1; i < jobLines.length; i += 1) {
    const line = jobLines[i];
    if (/^      - /.test(line)) {
      if (current) steps.push(parseStep(current));
      current = [line.replace(/^      - /, "")];
    } else if (current) {
      current.push(line);
    }
  }
  if (current) steps.push(parseStep(current));
  return { jobEnv, steps };
}

const { jobEnv, steps } = parseWorkflow(workflowText);
const preflight = steps.find(step => step.id === "no_show_preflight");
const ios = steps.find(step => step.run.includes("playwright.devices.config.ts"));
const android = steps.find(step => step.run.includes("browserstack-node-sdk"));

/** The Android step's parsed `if:` semantics: always() && preflight success && browserstack.yml exists. */
function androidRuns(condition: string | undefined, state: { preflight: "success" | "failure" | "skipped"; config: boolean }): boolean {
  if (!condition) return state.preflight === "success";
  if (!condition.includes("always()")) return state.preflight === "success" && state.config;
  const gated = /steps\.no_show_preflight\.(?:outcome|conclusion) == 'success'/.test(condition);
  return gated && state.preflight === "success" && state.config;
}

describe("P0-device-no-show-state: one explicit expectation for the preflight and both runners", () => {
  it("declares NO_SHOW_EXPECTED once at job level, preserving on, and binds it to the preflight and both runners", () => {
    // The ladder is on in production since the reviewed release change of 24 Dec 2026, so the device preflight
    // proves the on-state: {"enabled":true} and 401 from the endpoints rather than 404.
    expect(jobEnv[NO_SHOW_EXPECTED_ENV]).toBe("on");
    expect(preflight).toBeDefined();
    expect(ios).toBeDefined();
    expect(android).toBeDefined();
    for (const step of [preflight!, ios!, android!]) {
      expect(step.env[NO_SHOW_EXPECTED_ENV]).toBe("${{ env.NO_SHOW_EXPECTED }}");
    }
  });

  it("runs the preflight before both runners, with the shared validator and the unauthenticated calls read", () => {
    const preflightIndex = steps.indexOf(preflight!);
    expect(preflightIndex).toBeGreaterThanOrEqual(0);
    expect(preflightIndex).toBeLessThan(steps.indexOf(ios!));
    expect(preflightIndex).toBeLessThan(steps.indexOf(android!));
    expect(preflight!.run).toContain("e2e/devices/noShowExpectation.ts");
    expect(preflight!.run).toContain("/api/no-show/state");
    expect(preflight!.run).toContain("/api/referrals/1/calls");
  });

  it("keeps the iOS runner command and binds the suspended password", () => {
    expect(ios!.run).toContain("pnpm exec playwright test -c e2e/devices/playwright.devices.config.ts");
    expect(ios!.env.REVIEWER_SUSPENDED_PASSWORD).toBe("${{ secrets.REVIEWER_SUSPENDED_PASSWORD }}");
    expect(ios!.if ?? "").not.toContain("always()");
  });

  it("keeps the Android SDK runner command, binds the suspended password and gates always() on preflight success", () => {
    expect(android!.run).toContain("browserstack-node-sdk/src/bin/runner.js");
    expect(android!.run).toContain("playwright test");
    expect(android!.env.REVIEWER_SUSPENDED_PASSWORD).toBe("${{ secrets.REVIEWER_SUSPENDED_PASSWORD }}");
    expect(android!.if).toContain("always()");
    expect(android!.if).toMatch(/steps\.no_show_preflight\.(outcome|conclusion) == 'success'/);
    expect(android!.if).toContain("hashFiles('browserstack.yml') != ''");
  });

  it("allocates zero devices when the preflight fails and still runs Android when only iOS fails", () => {
    const run = (input: Parameters<typeof evaluateNoShowPreflight>[0], iosPasses: boolean, config: boolean) => {
      let allocations = 0;
      try { evaluateNoShowPreflight(input); } catch { return { allocations, preflight: "failed" as const }; }
      allocations += 1; // iOS step (no always()) opens one device after a successful preflight.
      if (androidRuns(android!.if, { preflight: "success", config })) allocations += 1;
      return { allocations, preflight: "passed" as const };
    };
    const off = { expectation: "off", stateStatus: 200, stateBody: '{"enabled":false}', callsStatus: 404 };
    const on = { expectation: "on", stateStatus: 200, stateBody: '{"enabled":true}', callsStatus: 401 };
    expect(run(off, true, true)).toEqual({ allocations: 2, preflight: "passed" });
    expect(run(on, true, true)).toEqual({ allocations: 2, preflight: "passed" });
    expect(run({ ...off, stateStatus: 503 }, true, true)).toEqual({ allocations: 0, preflight: "failed" });
    expect(run({ ...off, expectation: undefined }, true, true)).toEqual({ allocations: 0, preflight: "failed" });
    expect(run({ ...off, callsStatus: 401 }, true, true)).toEqual({ allocations: 0, preflight: "failed" });
    expect(run(off, false, true)).toEqual({ allocations: 2, preflight: "passed" }); // iOS failure alone still permits Android
    expect(run(off, true, false)).toEqual({ allocations: 1, preflight: "passed" }); // no Android config: iOS only
  });
});

describe("P0-device-no-show-state: preflight responses", () => {
  const off = { expectation: "off", stateStatus: 200, stateBody: '{"enabled":false}', callsStatus: 404 };
  const on = { expectation: "on", stateStatus: 200, stateBody: '{"enabled":true}', callsStatus: 401 };

  it("accepts the off row and the on row with their exact state and calls status", () => {
    expect(evaluateNoShowPreflight(off)).toEqual({
      expectation: "off", enabled: false, callsStatus: 404, warningsExpected: false, suspendedJourneyRequired: false,
    });
    expect(evaluateNoShowPreflight(on)).toEqual({
      expectation: "on", enabled: true, callsStatus: 401, warningsExpected: true, suspendedJourneyRequired: true,
    });
  });

  it("rejects a missing or invalid expectation before any device allocation", () => {
    for (const expectation of [undefined, "", "   ", "true", "ON", "1", "maybe", "off on"]) {
      expect(() => parseNoShowExpectation(expectation)).toThrow(/NO_SHOW_EXPECTED/);
      expect(() => evaluateNoShowPreflight({ ...off, expectation })).toThrow(/NO_SHOW_EXPECTED/);
    }
    expect(parseNoShowExpectation(" off ")).toBe("off");
    expect(parseNoShowExpectation("on")).toBe("on");
  });

  it("rejects an unavailable state read", () => {
    for (const stateStatus of [0, "000", 404, 500, 502, 503]) {
      expect(() => evaluateNoShowPreflight({ ...off, stateStatus })).toThrow(/state read/);
    }
  });

  it("rejects a malformed or non-strict state body", () => {
    for (const stateBody of ["", "not json", "{}", "[]", '{"enabled":"false"}', '{"enabled":null}', '{"enabled":false,"extra":true}', '{"enabled":false} trailing']) {
      expect(() => evaluateNoShowPreflight({ ...off, stateBody })).toThrow(/state read/);
    }
  });

  it("rejects either mismatch between the expectation, the state and the unauthenticated calls status", () => {
    expect(() => evaluateNoShowPreflight({ ...off, stateBody: '{"enabled":true}' })).toThrow(/expected off/);
    expect(() => evaluateNoShowPreflight({ ...off, callsStatus: 401 })).toThrow(/404/);
    expect(() => evaluateNoShowPreflight({ ...off, callsStatus: 200 })).toThrow(/404/);
    expect(() => evaluateNoShowPreflight({ ...on, stateBody: '{"enabled":false}' })).toThrow(/expected on/);
    expect(() => evaluateNoShowPreflight({ ...on, callsStatus: 404 })).toThrow(/401/);
    expect(() => evaluateNoShowPreflight({ ...on, callsStatus: 200 })).toThrow(/401/);
  });
});

describe("P0-device-no-show-state: signed-in auth.me readback", () => {
  const seeker = "seeker@reviewer.skipwait.me";
  it("accepts the matching identity and noShowBan for each expectation", () => {
    expect(() => verifyNoShowIdentity("off", { email: seeker, noShowBan: false }, seeker)).not.toThrow();
    expect(() => verifyNoShowIdentity("on", { email: seeker, noShowBan: true }, seeker)).not.toThrow();
  });

  it("rejects a missing identity, a different account or a conflicting noShowBan", () => {
    for (const me of [null, undefined, {}, { email: seeker }, { noShowBan: false }, { email: "other@reviewer.skipwait.me", noShowBan: false }, { email: seeker, noShowBan: "false" }]) {
      expect(() => verifyNoShowIdentity("off", me, seeker)).toThrow();
    }
    expect(() => verifyNoShowIdentity("off", { email: seeker, noShowBan: true }, seeker)).toThrow(/noShowBan/);
    expect(() => verifyNoShowIdentity("on", { email: seeker, noShowBan: false }, seeker)).toThrow(/noShowBan/);
  });
});

describe("P0-device-no-show-state: ready forms and the warning at both decision points", () => {
  it("accepts the warning absent when off and visible when on on a ready online screen", () => {
    expect(noShowWarningVerdict("off", { ready: true, online: true, visible: false })).toEqual({ ok: true });
    expect(noShowWarningVerdict("on", { ready: true, online: true, visible: true })).toEqual({ ok: true });
  });

  it("rejects a visible warning when off and a missing warning when on", () => {
    expect(noShowWarningVerdict("off", { ready: true, online: true, visible: true }).ok).toBe(false);
    expect(noShowWarningVerdict("on", { ready: true, online: true, visible: false }).ok).toBe(false);
  });

  it("cannot prove absence from a loading, empty, failed or offline screen", () => {
    for (const observation of [
      { ready: false, online: true, visible: false },
      { ready: true, online: false, visible: false },
      { ready: false, online: false, visible: false },
    ]) {
      expect(noShowWarningVerdict("off", observation).ok).toBe(false);
    }
    expect(noShowWarningVerdict("on", { ready: false, online: true, visible: true }).ok).toBe(false);
  });
});

describe("P0-device-no-show-state: suspended-account journey skip", () => {
  it("skips only the suspended-account journey when off, before opening an extra device or requesting an SDK page", () => {
    expect(suspendedJourneyRequired("off")).toBe(false);
    expect(suspendedJourneyRequired("on")).toBe(true);
    const allocations = (expectation: "off" | "on") => (suspendedJourneyRequired(expectation) ? 1 : 0);
    expect(allocations("off")).toBe(0);
    expect(allocations("on")).toBe(1);
    for (const file of ["e2e/devices/production-journeys.devices.ts", "e2e/devices/production-journeys.sdk.devices.ts"]) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source).toContain("suspendedJourneyRequired");
      expect(source).toMatch(/test\.skip\(!suspendedJourneyRequired\(expectation\)/);
    }
  });

  it("keeps the suspended-account journey strict when on and wires the shared checks into the journey", () => {
    const journeys = readFileSync(path.join(root, "e2e/devices/journeys.ts"), "utf8");
    expect(journeys).toContain("verifyNoShowIdentity");
    expect(journeys).toContain("noShowWarningVerdict");
    expect(journeys).toContain("no-show-consequence-");
    expect(journeys).toContain("NO_SHOW_EXPECTED=on");
  });
});

// @vitest-environment node
// DEPLOY-journeys-gate (owner, 31 Dec 2026): the gate refuses the deploy when anything about it is not success, and
// from outside that refusal looks the same whether the commit is broken or the pipeline is. These pin the distinction,
// because the person paged reads the reason before anything else and the two have different first moves.
import { describe, expect, it } from "vitest";
import { GATE_VERDICT, gateAnnotation, journeyGateVerdict, main } from "./journeyGateVerdict.mjs";

const SHA = "a".repeat(40);
const shard = (n: number, stage: string, journeysRan = 0) => ({ shard: n, stage, journeysRan });
const all = (stage: string, journeysRan: number) => [1, 2, 3, 4].map(n => shard(n, stage, journeysRan));

describe("what the deploy journeys gate means", () => {
  it("passes only when journeys actually ran, and counts them", () => {
    const verdict = journeyGateVerdict({ imageResult: "success", journeysResult: "success", outcomes: all("journeys", 210) });
    expect(verdict.kind).toBe(GATE_VERDICT.PASSED);
    expect(verdict.ran).toBe(840);
    expect(verdict.reason).toContain("840 journeys");
  });

  it("calls a broken commit a journey failure, not a pipeline problem", () => {
    const verdict = journeyGateVerdict({
      imageResult: "success",
      journeysResult: "failure",
      outcomes: [shard(1, "journeys", 200), shard(2, "journeys", 200), shard(3, "journeys", 0), shard(4, "journeys", 210)],
    });
    expect(verdict.kind).toBe(GATE_VERDICT.JOURNEYS_FAILED);
    expect(verdict.reason).toContain("the journeys ran and failed");
    expect(verdict.reason).toContain("shard 3");
  });

  it("calls a shard that never reached a browser a pipeline problem", () => {
    const verdict = journeyGateVerdict({
      imageResult: "success",
      journeysResult: "failure",
      outcomes: [shard(1, "journeys", 200), shard(2, "infra-database", 0), shard(3, "journeys", 0), shard(4, "journeys", 0)],
    });
    expect(verdict.kind).toBe(GATE_VERDICT.COULD_NOT_RUN);
    expect(verdict.reason).toContain("shard 2 stopped at infra-database");
  });

  it("calls an unbuilt image a pipeline problem before anything else is considered", () => {
    const verdict = journeyGateVerdict({ imageResult: "failure", journeysResult: "skipped", outcomes: [] });
    expect(verdict.kind).toBe(GATE_VERDICT.COULD_NOT_RUN);
    expect(verdict.reason).toContain("image");
  });

  it("refuses a green that ran nothing, with its own reason", () => {
    const verdict = journeyGateVerdict({ imageResult: "success", journeysResult: "success", outcomes: all("journeys", 0) });
    expect(verdict.kind).toBe(GATE_VERDICT.RAN_NOTHING);
    expect(verdict.reason).toContain("ran nothing");
  });

  it("refuses when no shard reported at all, rather than reading silence as success", () => {
    const verdict = journeyGateVerdict({ imageResult: "success", journeysResult: "cancelled", outcomes: [] });
    expect(verdict.kind).toBe(GATE_VERDICT.COULD_NOT_RUN);
    expect(verdict.reason).toContain("no shard reported an outcome");
  });

  it("names the image-identity and seed stages as pipeline stages too", () => {
    for (const stage of ["infra-image", "infra-image-identity", "infra-seed"]) {
      const verdict = journeyGateVerdict({ imageResult: "success", journeysResult: "failure", outcomes: [shard(1, stage, 0)] });
      expect(verdict.kind, stage).toBe(GATE_VERDICT.COULD_NOT_RUN);
    }
  });
});

// The workflow calls the CLI, not the function, so the CLI is what has to be right: it reads the outcomes directory,
// writes the summary block a person reads first, and exits non-zero with the annotation that names the incident.
describe("the CLI the workflow runs", () => {
  const outcomes = {
    "a.json": JSON.stringify(shard(1, "journeys", 200)),
    "b.json": JSON.stringify(shard(2, "infra-database", 0)),
  };
  const run = async (env: Record<string, string>, files: Record<string, string> = outcomes) => {
    const printed: string[] = [];
    const summary: string[] = [];
    const verdict = await main({
      argv: ["--summary", "/summary.md"],
      env: { OUTCOMES: "/outcomes", ...env },
      readDir: () => Object.keys(files),
      readFile: (file: string) => files[file.split("/").pop() as string] ?? "{}",
      append: (_file: string, line: string) => summary.push(line),
      out: (line: string) => printed.push(line),
    });
    return { verdict, printed, summary };
  };

  it("refuses a shard that never reached a browser as a pipeline incident, and says so in the summary", async () => {
    const { verdict, summary } = await run({ IMAGE_RESULT: "success", JOURNEYS_RESULT: "failure", TARGET: "api", EXPECTED_SHA: SHA, IMAGE: "registry.cloudflare.com/acct/x:y" });
    expect(verdict.kind).toBe(GATE_VERDICT.COULD_NOT_RUN);
    expect(summary.join("\n")).toContain("gate-could-not-run");
    expect(summary.join("\n")).toContain("shard 2: infra-database");
    expect(summary.join("\n")).toContain(SHA);
  });

  it("passes when the journeys ran, and names how many", async () => {
    const { verdict, summary } = await run(
      { IMAGE_RESULT: "success", JOURNEYS_RESULT: "success" },
      { "a.json": JSON.stringify(shard(1, "journeys", 210)), "b.json": JSON.stringify(shard(2, "journeys", 210)) },
    );
    expect(verdict.kind).toBe(GATE_VERDICT.PASSED);
    expect(summary.join("\n")).toContain("420 journeys");
  });

  // GATE-scope-as-a-class (owner, 1 Jan 2027): the gate can only measure container routes. A run where every failure
  // was a route it cannot represent has no verdict about the site, and must not borrow "the commit is broken".
  it("names a scope-only failure as the gate's own limit, never as a broken commit", () => {
    const verdict = journeyGateVerdict({
      imageResult: "success",
      journeysResult: "failure",
      outcomes: [
        { shard: 1, stage: "journeys", journeysRan: 149, failed: 10, scope: 10 },
        { shard: 2, stage: "journeys", journeysRan: 210, failed: 13, scope: 13 },
      ],
    });
    expect(verdict.kind).toBe(GATE_VERDICT.SCOPE_GAP);
    expect(verdict.reason).toContain("every failure (23) was on a route this gate cannot represent");
    expect(verdict.reason).toContain("23 could not be measured here");
    expect(verdict.reason).not.toContain("the commit is broken");
    expect(gateAnnotation(verdict)).toContain("scope, not a verdict about the site");
  });

  it("splits a mixed run into container failures and scope, and still says the commit is broken", () => {
    const verdict = journeyGateVerdict({
      imageResult: "success",
      journeysResult: "failure",
      outcomes: [{ shard: 3, stage: "journeys", journeysRan: 283, failed: 35, scope: 21 }],
    });
    expect(verdict.kind).toBe(GATE_VERDICT.JOURNEYS_FAILED);
    expect(verdict.reason).toContain("14 failed on container routes and 21 could not be measured here");
  });
});

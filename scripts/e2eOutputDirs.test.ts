// @vitest-environment node
// BUG-5287: Playwright empties a run's outputDir before it starts. CI runs the no-show warning proof on shard 1 after
// the journeys and before the uploads, so a proof config that shared the journeys' outputDir deleted the phone speed
// report and every shard-1 capture. The two real configs are loaded in a child process, exactly as Playwright loads
// them, and their output folders compared.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const E2E = path.resolve("e2e");

function outputDirOf(config: string): string {
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
    const { default: config } = await import("./e2e/${config}");
    console.log(JSON.stringify({ outputDir: config.outputDir ?? null }));
  `], {
    cwd: process.cwd(),
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
    encoding: "utf8",
    // Real Playwright/tsx imports need headroom on shared CI/developer machines.
    timeout: 60_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  const { outputDir } = JSON.parse(result.stdout.trim().split("\n").at(-1) ?? "{}") as { outputDir: string | null };
  // Playwright's own default when a config names none.
  return path.resolve(E2E, outputDir ?? "test-results");
}

/** True when emptying `outer` would delete `inner`: the same folder or one of its ancestors. */
const covers = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer}${path.sep}`);

describe("the no-show proof run keeps the journeys' results", () => {
  it("empties only its own output folder, never the journeys' or an ancestor of it", () => {
    const journeys = outputDirOf("playwright.config.ts");
    const proof = outputDirOf("no-show-warning.config.ts");
    expect(journeys).toBe(path.join(E2E, ".results"));
    expect(covers(proof, journeys)).toBe(false);
    // The shard-1 uploads read these after the proof run; none may sit under the folder it empties.
    for (const upload of [path.join(journeys, "perfBudget-phone", "perf-budget"), path.join(journeys, "no-show-warning")]) {
      expect(covers(proof, upload)).toBe(false);
    }
  }, 150_000);

  it("flags a shared or ancestor folder, so the check above cannot pass vacuously", () => {
    const journeys = path.join(E2E, ".results");
    expect(covers(journeys, journeys)).toBe(true);
    expect(covers(E2E, journeys)).toBe(true);
    expect(covers(path.join(journeys, "no-show-warning-output"), journeys)).toBe(false);
    expect(covers(path.join(E2E, ".results-other"), journeys)).toBe(false);
  });
});

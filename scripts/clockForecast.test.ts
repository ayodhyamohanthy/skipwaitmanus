// @vitest-environment node
// CI-clock-forecast (D-100000000000000000000000): a test that compares a fixed date with the real
// clock turns main red the moment that date passes. The preload moves Date forward for the scheduled
// clock-forecast workflow so the failure shows up one to three days early; an unset, zero or invalid
// shift changes nothing; the shift reaches the vitest forks workers through NODE_OPTIONS; and the
// workflow runs only on schedule and workflow_dispatch.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");
const preload = resolve(root, "scripts/clockForecast.cjs");
const workflow = readFileSync(resolve(root, ".github/workflows/clock-forecast.yml"), "utf8");
const DAY_MS = 86_400_000;
const THREE_DAYS_MS = 259_200_000;
const TOLERANCE_MS = 1_000;
const JAN_1_2027_UTC = 1_798_761_600_000;

const PROBE = [
  "const real = performance.timeOrigin + performance.now();",
  "process.stdout.write(JSON.stringify({",
  "  real,",
  "  now: Date.now(),",
  "  newDate: new Date().getTime(),",
  "  call: Date.parse(Date()),",
  "  epoch: new Date(0).getTime(),",
  "  utc: Date.UTC(2027, 0, 1),",
  "  parse: Date.parse('2027-01-01T00:00:00.000Z'),",
  "  instance: new Date() instanceof Date,",
  "  explicit: new Date(2020, 0, 1).getTime(),",
  "}));",
].join("\n");

type RunResult = { status: number | null; stdout: string; stderr: string };

function run(command: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: root, env, shell: false });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout?.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", status => {
      clearTimeout(timer);
      resolvePromise({ status, stdout, stderr });
    });
  });
}

/** Env for a child with no inherited preload or shift. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.CLOCK_FORECAST_SHIFT_MS;
  return { ...env, ...extra };
}

type ProbeResult = {
  real: number;
  now: number;
  newDate: number;
  call: number;
  epoch: number;
  utc: number;
  parse: number;
  instance: boolean;
  explicit: number;
};

async function probe(shift?: string): Promise<ProbeResult> {
  const env = cleanEnv(shift === undefined ? {} : { CLOCK_FORECAST_SHIFT_MS: shift });
  const result = await run(process.execPath, ["--require", preload, "-e", PROBE], env, 30_000);
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as ProbeResult;
}

function expectNearRealClock(p: ProbeResult): void {
  expect(Math.abs(p.now - p.real)).toBeLessThan(TOLERANCE_MS);
  expect(Math.abs(p.newDate - p.real)).toBeLessThan(TOLERANCE_MS);
  expect(p.instance).toBe(true);
}

describe("clockForecast preload", () => {
  it("leaves Date untouched when CLOCK_FORECAST_SHIFT_MS is unset", async () => {
    expectNearRealClock(await probe());
  });

  it("leaves Date untouched when the shift is zero", async () => {
    expectNearRealClock(await probe("0"));
  });

  it("leaves Date untouched when the shift is not a number", async () => {
    expectNearRealClock(await probe("not-a-number"));
  });

  it("leaves Date untouched when the shift is not an integer", async () => {
    expectNearRealClock(await probe("1.5"));
  });

  it("moves Date.now(), new Date() and Date() forward by one day", async () => {
    const p = await probe(String(DAY_MS));
    for (const value of [p.now, p.newDate]) {
      expect(value - p.real).toBeGreaterThan(DAY_MS - TOLERANCE_MS);
      expect(value - p.real).toBeLessThan(DAY_MS + TOLERANCE_MS);
    }
    // Date() called without new returns the shifted time's string at second resolution.
    expect(p.call - p.real).toBeGreaterThan(DAY_MS - 2 * TOLERANCE_MS);
    expect(p.call - p.real).toBeLessThan(DAY_MS + TOLERANCE_MS);
  });

  it("keeps explicit dates, Date.UTC and Date.parse unchanged", async () => {
    const p = await probe(String(DAY_MS));
    expect(p.epoch).toBe(0);
    expect(p.utc).toBe(JAN_1_2027_UTC);
    expect(p.parse).toBe(JAN_1_2027_UTC);
    expect(p.explicit).toBe(new Date(2020, 0, 1).getTime());
    expect(new Date(0).getTime()).toBe(0);
  });

  it("keeps instanceof Date true for shifted dates", async () => {
    expect((await probe(String(DAY_MS))).instance).toBe(true);
  });

  // #7988: vi.spyOn(Date, "now").mockReturnValue(T) replaces `now` on the real Date. A pinned clock
  // must read T, not T plus the shift, and restoring the original must bring the shifted clock back.
  it("leaves a replaced Date.now alone and shifts again once it is restored", async () => {
    const script = [
      "const real = () => performance.timeOrigin + performance.now();",
      "const original = Object.getOwnPropertyDescriptor(Date, 'now');",
      "const before = Date.now;",
      "Object.defineProperty(Date, 'now', { value: () => 1234, configurable: true, writable: true });",
      "const spied = Date.now();",
      "const freshWhileSpied = new Date().getTime() - real();",
      "Object.defineProperty(Date, 'now', original);",
      "const restored = Date.now() - real();",
      "Date.now = () => 5678;",
      "const assigned = Date.now();",
      "Date.now = before;",
      "const reassigned = Date.now() - real();",
      "process.stdout.write(JSON.stringify({ spied, freshWhileSpied, restored, assigned, reassigned }));",
    ].join("\n");
    const result = await run(process.execPath, ["--require", preload, "-e", script], cleanEnv({ CLOCK_FORECAST_SHIFT_MS: String(DAY_MS) }), 30_000);
    expect(result.status, result.stderr).toBe(0);
    const p = JSON.parse(result.stdout) as { spied: number; freshWhileSpied: number; restored: number; assigned: number; reassigned: number };
    expect(p.spied).toBe(1234);
    expect(p.assigned).toBe(5678);
    // new Date() ignores a Date.now spy without the preload, so it keeps the shifted clock here too.
    for (const drift of [p.freshWhileSpied, p.restored, p.reassigned]) {
      expect(drift).toBeGreaterThan(DAY_MS - TOLERANCE_MS);
      expect(drift).toBeLessThan(DAY_MS + TOLERANCE_MS);
    }
  });
});

describe("clockForecast preload in vitest workers", () => {
  it("carries a +1 day shift into a vitest worker through NODE_OPTIONS", async () => {
    const dir = mkdtempSync(join(tmpdir(), "clock-forecast-"));
    try {
      writeFileSync(
        join(dir, "worker.test.ts"),
        [
          'import { expect, it } from "vitest";',
          'it("reads the shifted clock in the worker", () => {',
          "  const real = performance.timeOrigin + performance.now();",
          "  const drift = Date.now() - real;",
          "  expect(drift).toBeGreaterThan(86_400_000 - 60_000);",
          "  expect(drift).toBeLessThan(86_400_000 + 60_000);",
          "});",
          "",
        ].join("\n"),
      );
      const env = cleanEnv({ NODE_OPTIONS: `--require ${preload}`, CLOCK_FORECAST_SHIFT_MS: String(DAY_MS) });
      const result = await run("npx", ["vitest", "run", "--root", dir, "worker.test.ts"], env, 180_000);
      expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 240_000);
});

describe("clock-forecast workflow", () => {
  const triggers = workflow.match(/^on:\n([\s\S]*?)(?=^[a-z])/m)?.[1] ?? "";

  it("runs only on schedule and workflow_dispatch, never on push or pull_request", () => {
    expect(triggers).toMatch(/^\s+schedule:\s*\n\s+- cron: "43 4 \* \* \*"$/m);
    expect(triggers).toMatch(/^\s+workflow_dispatch:\s*$/m);
    expect(triggers).not.toMatch(/^\s*(push|pull_request|merge_group|workflow_run|workflow_call):/m);
  });

  it("runs the three unit shards at a +1 day and a +3 day shift with the preload", () => {
    expect(workflow).toContain(`shift: [${DAY_MS}, ${THREE_DAYS_MS}]`);
    expect(workflow).toContain("shard: [1, 2, 3]");
    expect(workflow).toContain("--shard=${{ matrix.shard }}/3");
    expect(workflow).toContain('NODE_OPTIONS: "--require ${{ github.workspace }}/scripts/clockForecast.cjs"');
    expect(workflow).toContain("CLOCK_FORECAST_SHIFT_MS: ${{ matrix.shift }}");
  });

  // #7988: every child node process inherits NODE_OPTIONS, and the test fixtures start picker, sync and
  // deploy scripts inside temporary repositories. A relative preload path crashed each of them.
  it("loads the preload in a child started outside the repository root", async () => {
    const value = workflow.match(/^\s+NODE_OPTIONS: "([^"]+)"$/m)?.[1] ?? "";
    expect(value).not.toBe("");
    const dir = mkdtempSync(join(tmpdir(), "clock-forecast-cwd-"));
    try {
      const env = cleanEnv({ NODE_OPTIONS: value.replace("${{ github.workspace }}", root), CLOCK_FORECAST_SHIFT_MS: String(DAY_MS) });
      const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(Date.now() - (performance.timeOrigin + performance.now())))"], { cwd: dir, env, encoding: "utf8" });
      expect(child.status, child.stderr).toBe(0);
      expect(Number(child.stdout)).toBeGreaterThan(DAY_MS - TOLERANCE_MS);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("runs git through the shim that dates new commits on the shifted clock", () => {
    expect(workflow).toContain('CLOCK_FORECAST_REAL_GIT="$(command -v git)"');
    expect(workflow).toContain('ln -sf "$GITHUB_WORKSPACE/scripts/clockForecastGit.sh" "$RUNNER_TEMP/clock-forecast-bin/git"');
    expect(workflow).toContain('PATH="$RUNNER_TEMP/clock-forecast-bin:$PATH"');
  });

  it("files one deduplicated bug + automated issue per failing file and closes it when the file passes", () => {
    expect(workflow).toContain("Clock forecast: ${rel} fails within ${n} days");
    expect(workflow).toContain('["bug", "automated"]');
    expect(workflow).toMatch(/state: "closed"/);
    expect(workflow).toContain("createComment");
    expect(workflow).toContain("Pin the test's dates to its own clock");
  });

  it("has read-only contents and issue write on the reporting job only", () => {
    expect(workflow).toMatch(/^permissions:\n  contents: read$/m);
    expect(workflow).toMatch(/^    permissions:\n      contents: read\n      issues: write$/m);
  });
});

// #7988: Node reads the shifted clock and git did not, so a fixture commit made "now" read a day old to
// the picker. The shim dates a new commit on the shifted clock and keeps any date the caller chose.
describe("clockForecast git shim", () => {
  const shim = resolve(root, "scripts/clockForecastGit.sh");
  const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

  function commitTime(extra: Record<string, string>): number {
    const dir = mkdtempSync(join(tmpdir(), "clock-forecast-git-"));
    try {
      const env = cleanEnv({ CLOCK_FORECAST_REAL_GIT: realGit, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", ...extra });
      const git = (...args: string[]) => execFileSync(shim, args, { cwd: dir, env, encoding: "utf8" });
      git("init", "-q");
      git("-c", "user.name=forecast", "-c", "user.email=forecast@example.invalid", "commit", "-q", "--allow-empty", "-m", "probe");
      return Number(git("log", "-1", "--format=%ct").trim()) * 1000;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("dates a new commit one day ahead under a one-day shift", () => {
    const drift = commitTime({ CLOCK_FORECAST_SHIFT_MS: String(DAY_MS) }) - Date.now();
    expect(drift).toBeGreaterThan(DAY_MS - 5_000);
    expect(drift).toBeLessThan(DAY_MS + 5_000);
  });

  it("keeps the real clock with no shift and keeps an explicit committer date", () => {
    expect(Math.abs(commitTime({}) - Date.now())).toBeLessThan(5_000);
    expect(commitTime({ CLOCK_FORECAST_SHIFT_MS: String(DAY_MS), GIT_COMMITTER_DATE: "1700000000 +0000", GIT_AUTHOR_DATE: "1700000000 +0000" })).toBe(1_700_000_000_000);
  });
});

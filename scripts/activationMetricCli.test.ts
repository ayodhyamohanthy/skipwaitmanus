import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { activationMetricReportSchema, type ActivationMetricEvent } from "../shared/activationMetric";
import { ACTIVATION_SNAPSHOT_MAX_BYTES, runActivationMetricCli } from "./activation-metric";

const now = new Date("2026-11-30T08:00:00.000Z");
const start = "2026-11-23T00:00:00.000Z";
const end = "2026-11-30T00:00:00.000Z";
const roots: string[] = [];
const event = (subjectKey: string, kind: ActivationMetricEvent["kind"], occurredAt = start,
  audience: ActivationMetricEvent["audience"] = "seeker"): ActivationMetricEvent => ({
  eventId: `${subjectKey}-${audience}-${kind}`, subjectKey, kind, audience, occurredAt,
  analyticsConsent: true, population: "external",
});
const rows = [
  event("private-person-a", "first_visit"), event("private-person-a", "request_sent", "2026-11-23T00:00:02.000Z"),
  event("private-person-b", "first_visit"), event("private-employee-a", "first_visit", start, "referrer"),
  event("private-employee-a", "referrer_decision", "2026-11-23T00:00:03.000Z", "referrer"),
];
const snapshot = (events = rows, history = "complete") => ({
  version: 1, source: "sandbox", history, observedThrough: end, events,
});
async function source(text: string) {
  const root = await mkdtemp(join(tmpdir(), "activation-cli-"));
  roots.push(root);
  const path = join(root, "private-source-canary.json");
  await writeFile(path, text);
  return path;
}
async function run(argv: string[]) {
  let stdout = "", stderr = "";
  const code = await runActivationMetricCli(argv, {
    stdout: text => { stdout += text; }, stderr: text => { stderr += text; },
  }, now);
  return { code, stdout, stderr };
}
const reportOf = (text: string) => activationMetricReportSchema.parse(JSON.parse(text));
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe("read-only activation snapshot CLI", () => {
  it("reads both audience cohorts, emits only aggregates and leaves the source unchanged", async () => {
    const text = JSON.stringify(snapshot());
    const path = await source(text);
    const result = await run(["--input", path]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const report = reportOf(result.stdout);
    expect(report).toMatchObject({ history: "complete", status: "ok", weekStart: start, weekEndExclusive: end,
      seeker: { visitors: 2, activatedVisitors: 1, activationRate: 0.5, medianTimeToActivationMs: 2000 },
      referrer: { visitors: 1, activatedVisitors: 1, activationRate: 1, medianTimeToActivationMs: 3000 } });
    expect(result.stdout).not.toMatch(/private-person|private-employee|subjectKey|eventId|private-source-canary/);
    expect(await readFile(path, "utf8")).toBe(text);
  });

  it("prints the actual Monday summary with a labelled sandbox source", async () => {
    const path = await source(JSON.stringify(snapshot()));
    const result = await run(["--input", path, "--format", "summary", "--at", now.toISOString()]);
    expect(result.code).toBe(0);
    expect(result.stdout).toBe("Activation 2026-11-23–2026-11-30 UTC [sandbox]: seekers 1/2 (50.0%), median 2000 ms; referrers 1/1 (100.0%), median 3000 ms. Consented first-visit cohorts; actions before week end.\n");
  });

  it("distinguishes no export, partial history, a short watermark and a measured empty cohort", async () => {
    const missing = await run([]);
    expect(missing.code).toBe(1);
    expect(reportOf(missing.stdout)).toMatchObject({ status: "unavailable", history: "unavailable", reason: "source_unavailable", seeker: null, referrer: null });
    const partial = await run(["--input", await source(JSON.stringify(snapshot([], "partial")))]);
    expect(partial.code).toBe(1);
    expect(reportOf(partial.stdout)).toMatchObject({ history: "partial", reason: "incomplete_history", seeker: null, referrer: null });
    const short = await run(["--input", await source(JSON.stringify({ ...snapshot([]), observedThrough: start }))]);
    expect(short.code).toBe(1);
    expect(reportOf(short.stdout)).toMatchObject({ history: "complete", reason: "incomplete_window", seeker: null, referrer: null });
    const empty = await run(["--input", await source(JSON.stringify(snapshot([])))]);
    expect(empty.code).toBe(0);
    expect(reportOf(empty.stdout).seeker).toEqual({ visitors: 0, activatedVisitors: 0, activationRate: null, medianTimeToActivationMs: null });
    expect((await run(["--format", "summary"])).stdout).toContain("history: unavailable); no measured baseline");
  });

  it.each(["{private-source-canary", "null", JSON.stringify({ ...snapshot(), email: "private-source-canary@example.test" })])("closes malformed or unapproved input without printing it", async text => {
    const result = await run(["--input", await source(text)]);
    expect(result.code).toBe(1);
    expect(reportOf(result.stdout)).toMatchObject({ history: "unavailable", reason: "invalid_source", seeker: null, referrer: null });
    expect(result.stdout + result.stderr).not.toContain("private-source-canary");
  });

  it("refuses missing paths, directories and oversized files without leaking filesystem details", async () => {
    const path = await source("{}");
    for (const invalid of [join(path, "not-found"), roots[roots.length - 1]]) {
      const result = await run(["--input", invalid]);
      expect(result.code).toBe(1);
      expect(reportOf(result.stdout).reason).toBe("source_unavailable");
      expect(result.stdout + result.stderr).not.toMatch(/activation-cli-|private-source-canary|ENOENT|ENOTDIR|EISDIR/);
    }
    await truncate(path, ACTIVATION_SNAPSHOT_MAX_BYTES + 1);
    expect(reportOf((await run(["--input", path])).stdout).reason).toBe("source_unavailable");
    await truncate(path, ACTIVATION_SNAPSHOT_MAX_BYTES);
    // The exact boundary is admitted to parsing; its sparse NUL payload is invalid JSON.
    expect(reportOf((await run(["--input", path])).stdout).reason).toBe("invalid_source");
  });

  it("excludes refused consent and operators while deduplicating replayed receipts", async () => {
    const optedOut = event("refused-canary", "first_visit");
    optedOut.analyticsConsent = false;
    const operator = event("operator-canary", "first_visit");
    operator.population = "operator";
    const result = await run(["--input", await source(JSON.stringify(snapshot([...rows, ...rows, optedOut, operator])))]);
    expect(reportOf(result.stdout).seeker).toMatchObject({ visitors: 2, activatedVisitors: 1 });
    expect(result.stdout).not.toMatch(/refused-canary|operator-canary/);
    const conflicting = [...rows, { ...rows[0], occurredAt: "2026-11-23T01:00:00.000Z" }];
    expect(reportOf((await run(["--input", await source(JSON.stringify(snapshot(conflicting)))])).stdout).reason).toBe("invalid_source");
  });

  it.each([["--input"], ["--format", "csv"], ["--at", "2026-02-30T00:00:00.000Z"],
    ["--at", "2026-11-30T00:00:00+00:00"], ["--input", "private-canary", "--input", "other"],
    ["--unknown", "private-canary"], ["--help", "--format", "summary"]])("refuses invalid CLI options without echoing private arguments: %j", async argv => {
    const result = await run(argv);
    expect(result.code).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/^Usage:/);
    expect(result.stderr).not.toContain("private-canary");
  });

  it("runs through the real Node/tsx entry point with observable exit codes", async () => {
    const require = createRequire(import.meta.url);
    const script = fileURLToPath(new URL("./activation-metric.ts", import.meta.url));
    const path = await source(JSON.stringify(snapshot()));
    const invoke = (argv: string[]) => spawnSync(process.execPath, ["--import", require.resolve("tsx"), script, ...argv], { encoding: "utf8", timeout: 10_000 });
    const measured = invoke(["--input", path, "--at", now.toISOString()]);
    expect(measured.error).toBeUndefined();
    expect(measured.status).toBe(0);
    expect(reportOf(measured.stdout).seeker?.medianTimeToActivationMs).toBe(2000);
    const unavailable = invoke(["--at", now.toISOString()]);
    expect(unavailable.status).toBe(1);
    expect(reportOf(unavailable.stdout)).toMatchObject({ history: "unavailable", seeker: null });
    expect(invoke(["--bad-option"]).status).toBe(2);
    const help = invoke(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toMatch(/^Usage:/);
  });
});

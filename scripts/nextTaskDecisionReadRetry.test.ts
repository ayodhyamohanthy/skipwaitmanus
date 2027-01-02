// @vitest-environment node
// PICKER-register-read-retry: readDecisionRegister takes the decision file names from the pinned
// commit's own `git ls-tree`, so a `git show` that returns null for one of them is a failed read,
// never absence. A transient read failure is retried a bounded number of times and the run
// completes; a persistent failure says the file could not be read, never "is missing ... fix the
// register"; a genuinely missing or malformed register still stops the picker unchanged.
import { execFileSync, spawnSync } from "node:child_process";
import { writeSplit } from "./splitAssignments.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { DECISION_FILE_READ_ATTEMPTS } from "./next-task.mjs";

const CLI = fileURLToPath(new URL("./next-task.mjs", import.meta.url));
const dirs: string[] = [];
afterAll(() => dirs.forEach(dir => rmSync(dir, { recursive: true, force: true })));

type ShowMode = "once" | "always";
type RegisterShape = "healthy" | "missing-table" | "malformed";

/** A real clone against a bare origin, plus a preload that fails the `git show` of one decision file. */
function fixture({ show = "healthy", register = "healthy" }: { show?: ShowMode | "healthy"; register?: RegisterShape } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "register-read-retry-"));
  dirs.push(dir);
  const work = path.join(dir, "work");
  const remote = path.join(dir, "origin.git");
  const mock = path.join(dir, "mock.mjs");
  const log = path.join(dir, "show.log");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  mkdirSync(path.join(work, "docs/decisions"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
  writeSplit({
    version: 1, repo: "o/r",
    tasks: [{ id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 2, lane: "a",
      branch: "agent/queue/a", status: "todo", dependsOn: [], syncedTo: "D-001" }],
  }, path.join(work, "docs/plans/rows"));
  if (register !== "missing-table") {
    writeFileSync(path.join(work, "docs/DECISIONS.md"), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
      "|---|---|---|---|---|---|", "| D-001 | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |", ""].join("\n"));
  }
  writeFileSync(path.join(work, "docs/decisions/D-002.md"), register === "malformed"
    ? "**No front matter**\n"
    : ["---", "id: D-002", "date: 2027-01-02", "status: active", "affects: none", "---", "**Fixture decision two**", ""].join("\n"));
  git("add", "docs");
  git("commit", "-m", "fixture");
  git("push", "-u", "origin", "main");
  const sha = git("rev-parse", "HEAD");
  writeFileSync(mock, `
import cp from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const real = cp.spawnSync;
let failures = 0;
const target = ${JSON.stringify(`${sha}:docs/decisions/D-002.md`)};
const mode = ${JSON.stringify(show)};
cp.spawnSync = (command, args, options) => {
  const list = Array.isArray(args) ? args : [];
  if (command === 'git' && list[0] === 'show' && list[1] === target) {
    appendFileSync(${JSON.stringify(log)}, "show\\n");
    if (mode === 'always' || (mode === 'once' && failures === 0)) {
      failures += 1;
      appendFileSync(${JSON.stringify(log)}, "failed\\n");
      return { error: undefined, status: 1, stdout: '', stderr: 'fatal: unable to read object' };
    }
  }
  return real(command, args, options);
};
syncBuiltinESMExports();
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [
    { status: 'completed', conclusion: 'success', head_sha: '${"a".repeat(40)}', head_branch: 'main', updated_at: '2026-01-02T00:00:00Z', html_url: 'https://example.test/ci/main', id: 1 },
  ] });
  if (url.includes('/actions/workflows/ci.yml/runs?per_page=100')) return response({ workflow_runs: [] });
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response([]);
  if (url.includes('/issues?state=open')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
  const reads = (kind: "show" | "failed") => {
    try { return readFileSync(log, "utf8").split("\n").filter(line => line === kind).length; }
    catch { return 0; }
  };
  const picker = (args: string[]) => spawnSync(process.execPath, ["--import", mock, CLI, ...args], {
    cwd: work, encoding: "utf8", env: { ...process.env, GH_TOKEN: "fixture-not-real", NODE_USE_ENV_PROXY: "1" },
  });
  return { picker, reads };
}

describe("a listed decision file whose read fails transiently", () => {
  it("is retried and the run completes with its assignment", () => {
    const f = fixture({ show: "once" });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(out).not.toContain("is missing on");
    expect(out).not.toContain("could not be read");
    expect(out).not.toContain("fix the register");
    expect(out).toContain("NEXT: BUILD");
    expect(res.status).toBe(0);
    expect(f.reads("failed")).toBe(1);
    expect(f.reads("show")).toBeGreaterThanOrEqual(2);
  }, 120_000);

  it("stops with a read-failure wording when every attempt fails, never 'is missing'", () => {
    const f = fixture({ show: "always" });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(1);
    expect(out).toContain("could not be read");
    expect(out).not.toContain("is missing");
    expect(out).not.toContain("fix the register");
    expect(out).not.toContain("NEXT:");
    expect(f.reads("failed")).toBe(DECISION_FILE_READ_ATTEMPTS);
  }, 120_000);
});

describe("a genuinely missing or malformed register still stops the picker", () => {
  it("stops when the register table is missing", () => {
    const f = fixture({ register: "missing-table" });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(1);
    expect(out).toContain("docs/DECISIONS.md is missing on origin/main");
    expect(out).not.toContain("NEXT:");
  }, 120_000);

  it("stops when a decision file is malformed", () => {
    const f = fixture({ register: "malformed" });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(1);
    expect(out).toContain("fix the register before any work is picked");
    expect(out).not.toContain("NEXT:");
  }, 120_000);
});

import { spawnSync } from "node:child_process";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/catchUpOncePerHead.mjs");
const directories: string[] = [];

function run({ runs, headSha = "abc123", runId = "999", fail = false, api, ciUpdatedAt }: { runs?: unknown[]; headSha?: string | null; runId?: string; fail?: boolean; api?: string; ciUpdatedAt?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "catch-up-once-"));
  directories.push(dir);
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify(headSha === null ? {} : { workflow_run: { head_sha: headSha, ...(ciUpdatedAt ? { updated_at: ciUpdatedAt } : {}) } }));
  const env = {
    PATH: process.env.PATH,
    GITHUB_TOKEN: "t",
    GITHUB_REPOSITORY: "o/r",
    GITHUB_RUN_ID: runId,
    GITHUB_EVENT_PATH: event,
    GITHUB_API_URL: api ?? "http://127.0.0.1:9",
  };
  const result = spawnSync(process.execPath, [script, "deploy-api-catch-up.yml"], { env, encoding: "utf8", timeout: 20_000 });
  return result;
}

// A separate process, because spawnSync blocks this one and an in-process server would never answer.
async function serveRuns(runs: unknown[], jobs: Record<string, unknown[]> = {}) {
  const source = `const { createServer } = require("node:http");
const jobs = ${JSON.stringify(jobs)};
const server = createServer((request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  const match = /\\/runs\\/(\\d+)\\/jobs/.exec(String(request.url || ""));
  if (match) { response.end(JSON.stringify({ jobs: jobs[match[1]] || [] })); return; }
  response.end(JSON.stringify({ workflow_runs: ${JSON.stringify(runs)} }));
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));`;
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.setEncoding("utf8");
    child.stdout.once("data", chunk => resolve(Number(String(chunk).trim())));
    child.once("error", reject);
  });
  return { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>(resolve => { child.once("exit", () => resolve()); child.kill(); }) };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("one catch-up decision per head", () => {
  it("runs the catch-up when its own history cannot be read, because being late is worse than being repeated", () => {
    const result = run({ fail: true });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("running the catch-up");
  });

  it("skips when a sibling run for the same head is still in flight, because the three catch-ups start together", async () => {
    const api = await serveRuns([{ id: 1, status: "in_progress", conclusion: null, created_at: "2026-12-20T11:27:53Z" }], { "1": [] });
    const result = run({ api: api.url, runId: "2" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=true");
    expect(result.stderr).toContain("skipping this repeat");
  });

  it("decides the head again when the earlier run skipped at this very guard, so a skip never spends a head", async () => {
    const api = await serveRuns(
      [{ id: 1, status: "completed", conclusion: "success", created_at: "2026-12-21T13:53:04Z" }],
      { "1": [{ steps: [{ name: "Decide this head once", conclusion: "success" }, { name: "Decide whether the live web is owed a deploy", conclusion: "skipped" }] }] },
    );
    const result = run({ api: api.url, runId: "2" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("skipped before deciding");
  });

  it("decides the head when the earlier decision ran before the head's own CI concluded (#5808)", async () => {
    const api = await serveRuns(
      [{ id: 51964332976, status: "completed", conclusion: "success", created_at: "2026-12-26T14:54:56Z", updated_at: "2026-12-26T14:55:32Z" }],
      { "51964332976": [{ steps: [{ name: "Decide this head once", conclusion: "success" }, { name: "Decide whether the live API is owed a deploy", conclusion: "success" }] }] },
    );
    const result = run({ api: api.url, runId: "51965690092", ciUpdatedAt: "2026-12-26T15:07:02Z" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("before");
    expect(result.stderr).toContain("2026-12-26T14:55:32Z");
    expect(result.stderr).toContain("2026-12-26T15:07:02Z");
  });

  it("skips when the earlier decision ran after the head's own CI concluded", async () => {
    const api = await serveRuns(
      [{ id: 1, status: "completed", conclusion: "success", created_at: "2026-12-26T15:07:03Z", updated_at: "2026-12-26T15:07:35Z" }],
      { "1": [{ steps: [{ name: "Decide this head once", conclusion: "success" }, { name: "Decide whether the live API is owed a deploy", conclusion: "success" }] }] },
    );
    const result = run({ api: api.url, runId: "2", ciUpdatedAt: "2026-12-26T15:07:02Z" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=true");
    expect(result.stderr).toContain("already decided by run 1");
  });

  it("skips when the earlier run reached its decision step, so one head still gets one real decision", async () => {
    const api = await serveRuns(
      [{ id: 1, status: "completed", conclusion: "success", created_at: "2026-12-21T13:53:04Z" }],
      { "1": [{ steps: [{ name: "Decide this head once", conclusion: "success" }, { name: "Decide whether the live web is owed a deploy", conclusion: "success" }] }] },
    );
    const result = run({ api: api.url, runId: "2" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=true");
  });

  it("decides the head when its only earlier run was cancelled", async () => {
    const api = await serveRuns([{ id: 1, status: "completed", conclusion: "cancelled", created_at: "2026-12-20T11:27:53Z" }]);
    const result = run({ api: api.url, runId: "2" });
    await api.close();
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("no earlier run for this head");
  });

  it("runs the catch-up when the event names no head", () => {
    const result = run({ headSha: null });
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("names no head sha");
  });
});

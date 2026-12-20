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

function run({ runs, headSha = "abc123", runId = "999", fail = false, api }: { runs?: unknown[]; headSha?: string | null; runId?: string; fail?: boolean; api?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "catch-up-once-"));
  directories.push(dir);
  const event = join(dir, "event.json");
  writeFileSync(event, JSON.stringify(headSha === null ? {} : { workflow_run: { head_sha: headSha } }));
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
async function serveRuns(runs: unknown[]) {
  const source = `const { createServer } = require("node:http");
const server = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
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
    const api = await serveRuns([{ id: 1, status: "in_progress", conclusion: null, created_at: "2026-12-20T11:27:53Z" }]);
    const result = run({ api: api.url, runId: "2" });
    await api.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("skip=true");
    expect(result.stderr).toContain("skipping this repeat");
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

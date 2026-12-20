import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/catchUpOncePerHead.mjs");
const directories: string[] = [];

function run({ runs, headSha = "abc123", runId = "999", fail = false }: { runs?: unknown[]; headSha?: string | null; runId?: string; fail?: boolean }) {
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
    GITHUB_API_URL: fail ? "http://127.0.0.1:9" : "http://127.0.0.1:9",
  };
  const result = spawnSync(process.execPath, [script, "deploy-api-catch-up.yml"], { env, encoding: "utf8", timeout: 20_000 });
  return result;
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

  it("runs the catch-up when the event names no head", () => {
    const result = run({ headSha: null });
    expect(result.stdout).toContain("skip=false");
    expect(result.stderr).toContain("names no head sha");
  });
});

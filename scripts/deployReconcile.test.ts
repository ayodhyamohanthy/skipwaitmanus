import { spawn, spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./deployReconcile.mjs", import.meta.url));
const directories: string[] = [];

type Answers = {
  health?: { commitSha?: string } | null;
  webHtml?: string | null;
  commits?: string[];
  ci?: Record<string, string | null>;
  compare?: { status?: string; files?: Array<{ filename: string }> } | null;
  deployRuns?: string[];
  deployRunObjects?: Array<{ status: string; conclusion: string | null; updated_at?: string; head_sha?: string; created_at?: string }>;
  dispatchStatus?: number;
  // #7797: what the newest successful push-run of main's CI answers (newest first), for the fallback read.
  ciGreenRuns?: string[];
};

// The script talks to two URLs and blocks synchronously, so the server lives in its own process.
async function serve(answers: Answers) {
  const source = `
const { createServer } = require("node:http");
const answers = ${JSON.stringify(answers)};
const dispatched = [];
const server = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const json = body => { response.writeHead(200, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
  if (url.pathname === "/api/health") {
    if (!answers.health) { response.writeHead(503); response.end("down"); return; }
    return json(answers.health);
  }
  if (url.pathname === "/") {
    if (answers.webHtml === null || answers.webHtml === undefined) { response.writeHead(503); response.end("down"); return; }
    response.writeHead(200, { "content-type": "text/html" }); response.end(answers.webHtml); return;
  }
  if (url.pathname === "/dispatched") return json({ dispatched });
  if (url.pathname.includes("/compare/")) return json(answers.compare ?? { status: "ahead", files: [] });
  if (url.pathname.endsWith("/commits")) return json((answers.commits ?? []).map(sha => ({ sha })));
  if (url.pathname.endsWith("/actions/runs")) {
    const sha = url.searchParams.get("head_sha");
    const conclusion = answers.ci?.[sha] ?? null;
    return json({ workflow_runs: conclusion ? [{ name: "CI", status: "completed", conclusion }] : [] });
  }
  if (url.pathname.endsWith("/dispatches")) {
    dispatched.push(url.pathname);
    if (request.method === "POST") { response.writeHead(answers.dispatchStatus ?? 204); response.end(); return; }
  }
  if (url.pathname.endsWith("/actions/workflows/ci.yml/runs")) {
    const q = url.searchParams;
    const exact = q.get("branch") === "main" && q.get("event") === "push" && q.get("status") === "success";
    return json({ workflow_runs: exact ? (answers.ciGreenRuns ?? []).map(sha => ({ name: "CI", head_sha: sha, status: "completed", conclusion: "success" })) : [] });
  }
  if (url.pathname.includes("/actions/workflows/") && url.pathname.endsWith("/runs")) {
    if (answers.deployRunObjects) {
      const head = url.searchParams.get("head_sha");
      const runs = answers.deployRunObjects;
      return json({ workflow_runs: head && runs.some(run => run.head_sha !== undefined) ? runs.filter(run => run.head_sha === head) : runs });
    }
    return json({ workflow_runs: (answers.deployRuns ?? []).map(sha => ({ status: "queued", head_sha: sha })) });
  }
  response.writeHead(404); response.end("{}");
});
server.listen(0, "127.0.0.1", () => console.log(server.address().port));`;
  const child = spawn(process.execPath, ["-e", source], { stdio: ["ignore", "pipe", "inherit"] });
  const port = await new Promise<number>((resolve, reject) => {
    child.stdout.setEncoding("utf8");
    child.stdout.once("data", chunk => resolve(Number(String(chunk).trim())));
    child.once("error", reject);
  });
  return {
    url: `http://127.0.0.1:${port}`,
    async dispatched() {
      const res = await fetch(`http://127.0.0.1:${port}/dispatched`);
      return (await res.json()).dispatched as string[];
    },
    close: () => new Promise<void>(resolve => { child.once("exit", () => resolve()); child.kill(); }),
  };
}

function run(base: string, env: Record<string, string> = {}) {
  return spawnSync(process.execPath, [script], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      GITHUB_TOKEN: "t",
      GITHUB_REPOSITORY: "o/r",
      GITHUB_API_URL: base,
      SKIPWAIT_HEALTH_URL: `${base}/api/health`,
      // #7988: the fixtures stamp run times from this process's clock, so under the clock forecast the
      // script must read the same shifted clock rather than the real one.
      ...(process.env.CLOCK_FORECAST_SHIFT_MS ? { NODE_OPTIONS: process.env.NODE_OPTIONS ?? "", CLOCK_FORECAST_SHIFT_MS: process.env.CLOCK_FORECAST_SHIFT_MS } : {}),
      ...env,
    },
  });
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("reconcile production with main", () => {
  it("dispatches the deploy when the live commit is behind the newest green main commit", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["new2222", "old1111"], ci: { new2222: "success", old1111: "success" } });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("dispatching deploy-api.yml");
    expect(dispatched).toHaveLength(1);
  });

  it("does nothing when production already serves the newest green commit", async () => {
    const server = await serve({ health: { commitSha: "same333" }, commits: ["same333"], ci: { same333: "success" } });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("nothing owed");
    expect(dispatched).toHaveLength(0);
  });

  it("skips a commit whose own CI is red and takes the newest one that passed", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["red2222", "green333", "old1111"], ci: { red2222: "failure", green333: "success", old1111: "success" } });
    const result = run(server.url);
    await server.close();
    expect(result.stderr).toContain("dispatching deploy-api.yml");
    expect(result.stderr).toContain("green333");
  });

  it("never deploys a commit whose CI has not run at all", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["noCi222", "old1111"], ci: { old1111: "success" } });
    const result = run(server.url);
    await server.close();
    expect(result.stderr).toContain("nothing owed");
  });

  it("does not queue a second deploy when one is already waiting for that commit", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["new2222"], ci: { new2222: "success" }, deployRuns: ["new2222"] });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toMatch(/is (queued|pending|in_progress|waiting) since/);
    expect(dispatched).toHaveLength(0);
  });

  it("does not retry a deploy that failed for this head minutes ago", async () => {
    const recent = new Date(Date.now() - 5 * 60_000).toISOString();
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["new2222"], ci: { new2222: "success" }, deployRunObjects: [{ status: "completed", conclusion: "failure", updated_at: recent }] });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("failed in the last half hour");
    expect(dispatched).toHaveLength(0);
  });

  it("does dispatch again when the only failed deploy for this head is old", async () => {
    const old = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
    const server = await serve({ health: { commitSha: "old1111" }, commits: ["new2222"], ci: { new2222: "success" }, deployRunObjects: [{ status: "completed", conclusion: "failure", updated_at: old }] });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("dispatching deploy-api.yml");
    expect(dispatched).toHaveLength(1);
  });

  // #7797: on 31 Dec 2026 every main CI run after the green 484f0e3fbd was cancelled by the next merge, so nothing in
  // the five-commit walk was green, the reconcile said "nothing to deploy" every ten minutes, and production stayed on
  // d31da0a2fd - 53 merges behind - although main had a green commit the deploy itself would have shipped.
  const cancelledWalk = { commits: ["c5", "c4", "c3", "c2", "c1"], ci: { c5: "cancelled", c4: "cancelled", c3: "cancelled", c2: "cancelled", c1: "cancelled" } };

  it("falls back to the newest successful main CI run when nothing in the walk is green, and dispatches when production is behind it (#7797)", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, ...cancelledWalk, ciGreenRuns: ["green999"], compare: { status: "ahead", files: [] } });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("green999");
    expect(result.stderr).toContain("dispatching deploy-api.yml");
    expect(dispatched).toHaveLength(1);
  });

  it("does not dispatch the fallback commit when production already contains it (#7797)", async () => {
    const server = await serve({ health: { commitSha: "new1111" }, ...cancelledWalk, ciGreenRuns: ["green999"], compare: { status: "behind", files: [] } });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("not overriding");
    expect(dispatched).toHaveLength(0);
  });

  it("does nothing when production already serves the fallback commit (#7797)", async () => {
    const server = await serve({ health: { commitSha: "green999" }, ...cancelledWalk, ciGreenRuns: ["green999"] });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("nothing owed");
    expect(dispatched).toHaveLength(0);
  });

  it("still deploys nothing when main has no successful CI run at all (#7797)", async () => {
    const server = await serve({ health: { commitSha: "old1111" }, ...cancelledWalk, ciGreenRuns: [] });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("nothing to deploy");
    expect(dispatched).toHaveLength(0);
  });

  it("refuses to guess when production reports no commit", async () => {
    const server = await serve({ health: {}, commits: ["new2222"], ci: { new2222: "success" } });
    const result = run(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("no commit sha");
    expect(dispatched).toHaveLength(0);
  });
});

const webHtml = (sha: string) => `<html><head><meta name="git-commit" content="${sha}" /></head><body>skipwait</body></html>`;
const webRun = (base: string, env: Record<string, string> = {}) => run(base, { DEPLOY_TARGET: "web", SKIPWAIT_WEB_URL: `${base}/`, ...env });
const OLD = "1".repeat(40);
const NEW = "2".repeat(40);
const SAME = "3".repeat(40);
const LIVE = "4".repeat(40);

describe("reconcile the live web with main (D-982)", () => {
  it("dispatches Deploy Web when the live web is behind the newest green main commit with web-path changes", async () => {
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW, OLD],
      ci: { [NEW]: "success", [OLD]: "success" },
      compare: { status: "ahead", files: [{ filename: "client/src/pages/Explore.tsx" }] },
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("dispatching deploy-pages.yml");
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]).toContain("deploy-pages.yml");
  });

  it("uses the same fallback for the web when nothing in the walk is green (#7797)", async () => {
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: ["c5", "c4", "c3", "c2", "c1"],
      ci: { c5: "cancelled", c4: "cancelled", c3: "cancelled", c2: "cancelled", c1: "cancelled" },
      ciGreenRuns: [NEW],
      compare: { status: "ahead", files: [{ filename: "client/src/pages/Explore.tsx" }] },
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("dispatching deploy-pages.yml");
    expect(dispatched).toHaveLength(1);
  });

  it("does nothing when the live web already carries the newest green commit", async () => {
    const server = await serve({ webHtml: webHtml(SAME), commits: [SAME], ci: { [SAME]: "success" } });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("nothing owed");
    expect(dispatched).toHaveLength(0);
  });

  it("does nothing when no web-path file changed since the live web", async () => {
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "ahead", files: [{ filename: "docs/DEPLOY.md" }, { filename: "server/db.ts" }] },
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("no web-path change");
    expect(dispatched).toHaveLength(0);
  });

  it("does nothing when a Deploy Web run for that commit is already queued or running", async () => {
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "ahead", files: [{ filename: "client/src/App.tsx" }] },
      deployRunObjects: [{ status: "queued", conclusion: null, head_sha: NEW, created_at: new Date().toISOString() }],
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toMatch(/is (queued|pending|in_progress|waiting) since/);
    expect(dispatched).toHaveLength(0);
  });

  // DEPLOY-web-reconcile-bounded (29 Dec 2026): a target the web cannot reach must cost a bounded number of runs.
  it("stops dispatching after a streak of failed Deploy Web runs", async () => {
    const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "ahead", files: [{ filename: "client/src/App.tsx" }] },
      deployRunObjects: [
        { status: "completed", conclusion: "failure", head_sha: NEW, created_at: iso(240), updated_at: iso(239) },
        { status: "completed", conclusion: "failure", head_sha: NEW, created_at: iso(180), updated_at: iso(179) },
        { status: "completed", conclusion: "failure", head_sha: NEW, created_at: iso(120), updated_at: iso(119) },
        { status: "completed", conclusion: "failure", head_sha: NEW, created_at: iso(60), updated_at: iso(59) },
      ],
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toMatch(/4 Deploy Web runs have failed since the last success/);
    expect(dispatched).toHaveLength(0);
  });

  it("does not count a cancelled run in that streak", async () => {
    const iso = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "ahead", files: [{ filename: "client/src/App.tsx" }] },
      deployRunObjects: [
        { status: "completed", conclusion: "cancelled", head_sha: NEW, created_at: iso(200), updated_at: iso(199) },
        { status: "completed", conclusion: "failure", head_sha: NEW, created_at: iso(150), updated_at: iso(149) },
      ],
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("dispatching deploy-pages.yml");
    expect(dispatched).toHaveLength(1);
  });

  it("refuses to guess when the live web commit cannot be read", async () => {
    const server = await serve({ webHtml: null, commits: [NEW], ci: { [NEW]: "success" } });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("could not read the live web commit");
    expect(result.stderr).toContain("refusing to guess");
    expect(dispatched).toHaveLength(0);
  });

  it("refuses to guess when the live web page has no full git-commit meta tag", async () => {
    const server = await serve({ webHtml: "<html><head></head></html>", commits: [NEW], ci: { [NEW]: "success" } });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("could not read the live web commit");
    expect(dispatched).toHaveLength(0);
  });

  it("refuses to override a live web commit that is not an ancestor of the target", async () => {
    const server = await serve({
      webHtml: webHtml(LIVE),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "diverged", files: [{ filename: "client/src/App.tsx" }] },
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toContain("not an ancestor");
    expect(dispatched).toHaveLength(0);
  });

  it("does nothing when a Deploy Web run for another commit is pending, so the clock does not replace it", async () => {
    const OTHER = "5".repeat(40);
    const server = await serve({
      webHtml: webHtml(OLD),
      commits: [NEW],
      ci: { [NEW]: "success" },
      compare: { status: "ahead", files: [{ filename: "client/src/App.tsx" }] },
      deployRunObjects: [{ status: "queued", conclusion: null, head_sha: OTHER, created_at: new Date().toISOString() }],
    });
    const result = webRun(server.url);
    const dispatched = await server.dispatched();
    await server.close();
    expect(result.stderr).toMatch(/is queued since/);
    expect(dispatched).toHaveLength(0);
  });
});

// DEPLOY-reconcile-on-api-ship (29 Dec 2026): a deploy is not a CI run, so waiting only for a CI completion leaves
// the web behind whenever the API moves on its own. The reconcile now also fires when a Deploy API run completes.
describe("the reconcile trigger", () => {
  const wf = readFileSync(new URL("../.github/workflows/deploy-reconcile.yml", import.meta.url), "utf8");

  it("fires when a Deploy API run completes, not only when CI does", () => {
    expect(wf).toMatch(/workflows: \["CI", "Deploy API \(Cloudflare Containers\)"\]/);
    expect(wf).toMatch(/types: \[completed\]/);
    expect(wf).toMatch(/branches: \[main\]/);
  });

  it("runs one reconcile at a time, so two of them cannot dispatch the same build twice", () => {
    // Measured 29 Dec 2026: runs 52449547486 and 52449549608 started one second apart and each dispatched Deploy Web
    // (52449611460 and 52449613807) for the same tree.
    expect(wf).toMatch(/^concurrency:\n {2}group: deploy-reconcile\n {2}cancel-in-progress: true$/m);
  });

  it("still reconciles on a clock as the backstop", () => {
    expect(wf).toMatch(/cron: "\*\/10 \* \* \* \*"/);
  });
});

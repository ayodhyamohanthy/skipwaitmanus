// @vitest-environment node
// REL-rollback-skew (D-212): the web recovery takes a deliberate, green, typed-twice target and
// verifies what Cloudflare serves; the web deploy waits for its API before it goes live.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { REQUIRED_JOBS } from "./require-green-release.mjs";
import { apiConverged, apiWaitNeeded, deployedCommitProblem, evaluateWebTarget, isTimeoutError, liveApiCommit, newestGreenMainTarget, pageCommit, readLiveApiWithRetry, readWithOneRetry, runWebGate, verifyWeb, waitForApi, webRecoveryProblem } from "./rollbackTarget.mjs";

const root = path.resolve(__dirname, "..");
const T = "a".repeat(40);
const NEWER = "b".repeat(40);
const OLDER = "c".repeat(40);
const ok = { system: "web", commit: T, confirm: T, reason: "web release broke sign-in" };
const MAIN = { ref: "refs/heads/main", event: "workflow_dispatch" };

type Run = { id: number; path: string; event: string; head_branch: string; head_sha: string; status: string; conclusion: string | null; run_attempt: number };
const run = (extra: Partial<Run> = {}): Run => ({ id: 1, path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: T, status: "completed", conclusion: "success", run_attempt: 1, ...extra });
// The journey lane as CI reports it: four shards, each with a "Journeys" step that ran. ciVerdict refuses a
// commit whose journeys did not execute, so a fixture that wants a green verdict has to carry them.
const journeys = (sha = T, conclusion = "success") =>
  [1, 2, 3, 4].map(n => ({ name: `e2e journeys (shard ${n}/4)`, status: "completed", conclusion, head_sha: sha, steps: [{ name: "Journeys", status: "completed", conclusion }] }));
// GATE-unit-ran (23 Dec 2026): the unit shard has to show that "Vitest" ran, not only that the job concluded
// success, so the fixture carries the step the gate now reads.
const units = (sha = T, conclusion = "success") =>
  [{ name: "unit tests (shard 1/1)", status: "completed", conclusion, head_sha: sha, steps: [{ name: "Vitest", status: "completed", conclusion }] }];
const jobs = (sha = T, conclusion = "success") => [...REQUIRED_JOBS.map((name: string) => ({ name, status: "completed", conclusion, head_sha: sha })), ...units(sha, conclusion), ...journeys(sha, conclusion)];
function fake({ runs = [run()], jobsOf = { 1: jobs() } as Record<number, ReturnType<typeof jobs>>, onMain = "behind", fail = 0 } = {}) {
  const calls: string[] = [];
  let failures = fail;
  const gate = (what: string) => { calls.push(what); if (failures > 0) { failures--; throw new Error("HTTP 502 from GitHub"); } };
  return {
    calls,
    async compare(base: string, head: string) { gate(`compare ${base}...${head}`); return onMain === "behind" ? { status: "ahead", ahead_by: 2, behind_by: 0 } : onMain === "identical" ? { status: "identical", ahead_by: 0, behind_by: 0 } : { status: "diverged", ahead_by: 1, behind_by: 1 }; },
    async ciRuns(sha: string) { gate(`runs ${sha}`); return runs; },
    async ciJobs(id: number) { gate(`jobs ${id}`); return jobsOf[id] ?? []; },
  };
}

describe("web recovery request", () => {
  it("accepts web or all with the full commit typed twice and a reason", () => {
    expect(webRecoveryProblem(ok)).toBeNull();
    expect(webRecoveryProblem({ ...ok, system: "all" })).toBeNull();
  });

  it("refuses a confirmation that differs from the commit", () => {
    expect(webRecoveryProblem({ ...ok, confirm: NEWER })).toMatch(/confirmation does not repeat/);
    expect(webRecoveryProblem({ ...ok, confirm: T.slice(0, 39) })).toMatch(/confirmation does not repeat/);
  });

  it("refuses an empty or blank reason, a short or uppercase SHA, and the API-only target", () => {
    expect(webRecoveryProblem({ ...ok, reason: "" })).toMatch(/needs a reason/);
    expect(webRecoveryProblem({ ...ok, reason: "   " })).toMatch(/needs a reason/);
    expect(webRecoveryProblem({ ...ok, reason: "x".repeat(501) })).toMatch(/longer than 500/);
    expect(webRecoveryProblem({ ...ok, commit: "abc1234", confirm: "abc1234" })).toMatch(/full 40-character/);
    expect(webRecoveryProblem({ ...ok, commit: T.toUpperCase(), confirm: T.toUpperCase() })).toMatch(/full 40-character/);
    expect(webRecoveryProblem({ ...ok, system: "api" })).toMatch(/web or all/);
  });
});

describe("web recovery gate", () => {
  it("passes a main commit whose own main CI is green, without reading anything about the live web", async () => {
    const gh = fake();
    const r = await runWebGate({ gh, intent: ok, ...MAIN });
    expect(r.ok).toBe(true);
    expect(gh.calls).toEqual([`compare ${T}...main`, `runs ${T}`, "jobs 1"]);
  });

  it("accepts a target equal to the live release (REL-self-heal redeploys it)", async () => {
    expect((await runWebGate({ gh: fake({ onMain: "identical" }), intent: ok, ...MAIN })).ok).toBe(true);
  });

  it("refuses a target with no green main CI run", async () => {
    const none = await runWebGate({ gh: fake({ runs: [] }), intent: ok, ...MAIN });
    expect(none).toMatchObject({ ok: false });
    expect(none.reason).toMatch(/no CI run/);
    const red = await runWebGate({ gh: fake({ runs: [run({ conclusion: "failure" })] }), intent: ok, ...MAIN });
    expect(red.ok).toBe(false);
    expect(red.reason).toMatch(/concluded failure/);
    const prOnly = await runWebGate({ gh: fake({ runs: [run({ event: "pull_request" })] }), intent: ok, ...MAIN });
    expect(prOnly.ok).toBe(false);
    const running = await runWebGate({ gh: fake({ runs: [run({ status: "in_progress", conclusion: null })] }), intent: ok, ...MAIN });
    expect(running.ok).toBe(false);
    const badJob = await runWebGate({ gh: fake({ jobsOf: { 1: jobs(T, "failure") } }), intent: ok, ...MAIN });
    expect(badJob.ok).toBe(false);
  });

  it("refuses a commit that is not on main", async () => {
    const r = await runWebGate({ gh: fake({ onMain: "diverged" }), intent: ok, ...MAIN });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/not on main/);
  });

  it("refuses a bad request or a run that is not a dispatch of main before reading GitHub", async () => {
    for (const [intent, ctx] of [[{ ...ok, confirm: NEWER }, MAIN], [{ ...ok, reason: "" }, MAIN], [ok, { ...MAIN, event: "push" }], [ok, { ...MAIN, ref: "refs/heads/agent/x" }]] as const) {
      const gh = fake();
      expect((await runWebGate({ gh, intent, ...ctx })).ok).toBe(false);
      expect(gh.calls).toEqual([]);
    }
  });

  it("retries GitHub errors at most five times in a row, then refuses", async () => {
    expect((await runWebGate({ gh: fake({ fail: 4 }), intent: ok, ...MAIN })).ok).toBe(true);
    const r = await runWebGate({ gh: fake({ fail: 50 }), intent: ok, ...MAIN });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/5 attempts in a row/);
  });

  it("evaluates the target, never a newer commit", async () => {
    const gh = fake();
    expect((await evaluateWebTarget({ gh, sha: OLDER })).state).toBe("missing");
  });
});

describe("web recovery verification", () => {
  it("reports failure when Cloudflare's production deployment is not the target, and deploys nothing", async () => {
    let pages = 0;
    const r = await verifyWeb({ expected: T, readCanonical: async () => NEWER, readPage: async () => { pages++; return ""; }, attempts: 3 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(new RegExp(`production deployment is ${NEWER}, not the target ${T}`));
    expect(r.reason).toMatch(/Nothing else was deployed/);
    expect(pages).toBe(0);
  });

  it("reports failure when Cloudflare names no commit or the live page serves another build", async () => {
    expect((await verifyWeb({ expected: T, readCanonical: async () => null, readPage: async () => "", attempts: 2 })).reason).toMatch(/no commit/);
    const page = await verifyWeb({ expected: T, readCanonical: async () => T, readPage: async () => `<meta name="git-commit" content="${NEWER}">`, attempts: 2 });
    expect(page.ok).toBe(false);
    expect(page.reason).toMatch(new RegExp(`serves ${NEWER}`));
  });

  it("passes when Cloudflare and the live page both carry the target, after the edge catches up", async () => {
    let n = 0;
    const r = await verifyWeb({ expected: T, readCanonical: async () => T, readPage: async () => (++n < 3 ? `<meta name="git-commit" content="${NEWER}">` : `<meta name="git-commit" content="${T}">`), attempts: 5 });
    expect(r.ok).toBe(true);
  });

  it("treats a Cloudflare error as a failed look, not a pass", async () => {
    const r = await verifyWeb({ expected: T, readCanonical: async () => { throw new Error("Cloudflare API HTTP 403 for the Pages project"); }, readPage: async () => "", attempts: 2 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/HTTP 403/);
  });

  it("reads the commit names exactly", () => {
    expect(deployedCommitProblem({ deployed: T, expected: T })).toBeNull();
    expect(deployedCommitProblem({ deployed: T.slice(0, 7), expected: T })).toMatch(/not the target/);
    expect(pageCommit(`<head><meta name="git-commit" content="${T}"></head>`)).toBe(T);
    expect(pageCommit("<head></head>")).toBeNull();
  });
});

describe("the web waits for its API", () => {
  const ancestry = new Map([[`${T}>${NEWER}`, true], [`${T}>${OLDER}`, false]]);
  const isAncestor = (a: string, b: string) => ancestry.get(`${a}>${b}`) ?? false;

  it("converges on this SHA or a descendant, never an older or unknown one", () => {
    expect(apiConverged({ sha: T, live: T, isAncestor })).toBe(true);
    expect(apiConverged({ sha: T, live: NEWER, isAncestor })).toBe(true);
    expect(apiConverged({ sha: T, live: OLDER, isAncestor })).toBe(false);
    expect(apiConverged({ sha: T, live: null, isAncestor })).toBe(false);
    expect(apiConverged({ sha: T, live: NEWER, isAncestor: () => { throw new Error("not in checkout"); } })).toBe(false);
  });

  it("waits while the API still runs the old release, then goes on", async () => {
    let clock = 0;
    const seen = [OLDER, OLDER, NEWER];
    const r = await waitForApi({ sha: T, readLive: async () => seen.shift() ?? null, isAncestor, timeoutMs: 45 * 60_000, intervalMs: 30_000, now: () => clock, sleep: async (ms: number) => { clock += ms; } });
    expect(r.converged).toBe(true);
    expect(clock).toBe(60_000);
  });

  it("web-target is the head of the newest green ci.yml run on main, read from GitHub", async () => {
    const reads: string[] = [];
    const fetchImpl = vi.fn(async (url: string | URL) => {
      reads.push(String(url));
      return new Response(JSON.stringify({ workflow_runs: [{ head_sha: NEWER }, { head_sha: T }] }), { status: 200 });
    });
    expect(await newestGreenMainTarget({ fetchImpl: fetchImpl as unknown as typeof fetch, apiUrl: "https://api.github.test", repo: "o/r", token: "tok" })).toBe(NEWER);
    expect(reads).toEqual(["https://api.github.test/repos/o/r/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1"]);
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("refuses a non-2xx answer, an unreadable body or no green run, and never reads health", async () => {
    const bad = (status: number, body: unknown) => ({ fetchImpl: (async () => new Response(typeof body === "string" ? body : JSON.stringify(body), { status })) as unknown as typeof fetch, repo: "o/r", token: "tok" });
    await expect(newestGreenMainTarget(await bad(502, {}))).rejects.toThrow(/HTTP 502/);
    await expect(newestGreenMainTarget(await bad(200, "not json"))).rejects.toThrow(/no green ci\.yml run/);
    await expect(newestGreenMainTarget(await bad(200, { workflow_runs: [] }))).rejects.toThrow(/no green ci\.yml run/);
    await expect(newestGreenMainTarget(await bad(200, { workflow_runs: [{ head_sha: "not-a-sha" }] }))).rejects.toThrow(/no green ci\.yml run/);
    await expect(newestGreenMainTarget({ fetchImpl: (async () => { throw new Error("network down"); }) as unknown as typeof fetch, repo: "o/r", token: "tok" })).rejects.toThrow(/network down/);
    await expect(newestGreenMainTarget({ fetchImpl: (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch, repo: "", token: "tok" })).rejects.toThrow(/GITHUB_REPOSITORY/);
  });

  const API_PATHS = ["server/**", "shared/**", "src/worker.ts", "vite.config.ts"];

  it("api-wait-needed skips a client-only diff and the same commit", () => {
    expect(apiWaitNeeded({ liveApi: T, target: NEWER, changedFiles: ["client/src/pages/MyCompanyInbox.tsx", "docs/x.md"], apiPaths: API_PATHS })).toMatchObject({ wait: false });
    const same = apiWaitNeeded({ liveApi: T, target: T, changedFiles: ["server/x.ts"], apiPaths: API_PATHS });
    expect(same.wait).toBe(false);
    expect(same.reason).toMatch(/already serves the target/);
  });

  it("api-wait-needed keeps the API wait when an API runtime path changed", () => {
    for (const file of ["server/x.ts", "shared/jobsResults.ts", "src/worker.ts", "vite.config.ts"]) {
      const r = apiWaitNeeded({ liveApi: T, target: NEWER, changedFiles: ["client/a.tsx", file], apiPaths: API_PATHS });
      expect(r.wait).toBe(true);
      expect(r.reason).toContain(file);
    }
    expect(() => apiWaitNeeded({ liveApi: "short", target: NEWER, changedFiles: [], apiPaths: API_PATHS })).toThrow(/full commit SHAs/);
  });

  it("gives up after the timeout and says the API did not converge", async () => {
    let clock = 0;
    const r = await waitForApi({ sha: T, readLive: async () => { throw new Error("HTTP 503 without JSON"); }, isAncestor, timeoutMs: 45 * 60_000, intervalMs: 30_000, now: () => clock, sleep: async (ms: number) => { clock += ms; } });
    expect(r.converged).toBe(false);
    expect(r.reason).toMatch(/did not converge/);
    expect(clock).toBe(45 * 60_000);
  });

  it("the CLI refuses an unknown command", () => {
    const r = spawnSync(process.execPath, [path.join(root, "scripts/rollbackTarget.mjs"), "nope"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/unknown command/);
  });
});

// Instinct, Oct 30: a 503 JSON naming the target SHA was read as convergence because the SHA was
// read without checking HTTP success or readiness. Only a 200 `state: "ready"` answer proves the
// live API runs a release, so every other answer is "not yet", never "converged".
describe("the API wait believes only a ready health answer", () => {
  it("reads the commit of a 200 ready answer", () => {
    expect(liveApiCommit({ status: 200, body: { ok: true, state: "ready", commitSha: T } })).toBe(T);
    expect(liveApiCommit({ status: 200, body: { ok: true, state: "ready", commitSha: ` ${T} ` } })).toBe(T);
  });

  it("refuses a 503 that names the target SHA: a rollout, a failure and a refusal are not readiness", () => {
    for (const state of ["validating", "failed", undefined]) {
      expect(() => liveApiCommit({ status: 503, body: { ok: false, state, commitSha: T } })).toThrow(/HTTP 503/);
    }
    expect(() => liveApiCommit({ status: 401, body: { commitSha: T } })).toThrow(/HTTP 401/);
  });

  it("refuses a 200 that is not ready or names no full SHA", () => {
    expect(() => liveApiCommit({ status: 200, body: { state: "validating", commitSha: T } })).toThrow(/not ready/);
    expect(() => liveApiCommit({ status: 200, body: { ok: true, commitSha: T } })).toThrow(/not ready/);
    expect(() => liveApiCommit({ status: 200, body: null })).toThrow(/not ready/);
    expect(() => liveApiCommit({ status: 200, body: { state: "ready", commitSha: T.slice(0, 7) } })).toThrow(/full commit SHA/);
  });
});

// The real script as a process against a local HTTP stand-in for the live API.
function serveApi(answer: (n: number, url: string, cache: string) => { status: number; body: unknown; location?: string }) {
  let calls = 0;
  const server = createServer((req, res) => {
    const { status, body, location } = answer(++calls, req.url ?? "", req.headers["cache-control"] ?? "");
    if (location) res.setHeader("location", location);
    res.writeHead(status, { "content-type": "application/json" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  });
  return new Promise<{ base: string; calls: () => number; close: () => void }>(resolve => server.listen(0, "127.0.0.1", () => {
    resolve({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls: () => calls, close: () => server.close() });
  }));
}
function waitCli(base: string, extra: Record<string, string> = {}) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "", API_BASE_URL: base, EXPECTED_SHA: T, GITHUB_SHA: T,
    RELEASE_API_WAIT_MINUTES: "0.005", RELEASE_API_WAIT_INTERVAL_SECONDS: "0.001", ...extra,
  };
  return new Promise<{ code: number | null; out: string }>(resolve => {
    const child = spawn(process.execPath, ["scripts/rollbackTarget.mjs", "wait-api"], { cwd: root, env });
    let out = "";
    child.stdout.on("data", d => { out += d; });
    child.stderr.on("data", d => { out += d; });
    child.on("close", code => resolve({ code, out }));
  });
}

describe("wait-api as a process", () => {
  it("exits 0 on a ready API running this commit", async () => {
    const s = await serveApi(() => ({ status: 200, body: { ok: true, state: "ready", commitSha: T } }));
    try {
      const { code, out } = await waitCli(s.base);
      expect(out).toContain(`API WAIT CONVERGED: ${T}`);
      expect(code).toBe(0);
    } finally { s.close(); }
  });

  it.each([
    ["a 503 whose JSON names the target SHA", () => ({ status: 503, body: { ok: false, state: "validating", commitSha: T } })],
    ["a 503 failed rollout naming the target SHA", () => ({ status: 503, body: { ok: false, state: "failed", commitSha: T } })],
    ["a 401", () => ({ status: 401, body: { commitSha: T } })],
    ["an HTML error page", () => ({ status: 200, body: "<html>oops</html>" })],
  ])("exits 1 on %s and never reports convergence", async (_label, answer) => {
    const s = await serveApi(answer as () => { status: number; body: unknown });
    try {
      const { code, out } = await waitCli(s.base);
      expect(out).toContain("DID NOT CONVERGE");
      expect(out).not.toContain(`API WAIT CONVERGED: ${T}`);
      expect(code).toBe(1);
    } finally { s.close(); }
  });
});

function targetFixture() {
  const dir = mkdtempSync(path.join(tmpdir(), "web-target-"));
  const local = { PATH: process.env.PATH ?? "", HOME: dir, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file" };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: local, encoding: "utf8" }).trim();
  git("init", "-q", "--template=");
  const commit = (name: string, files: Record<string, string>, parent?: string) => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    git("add", "-A");
    const tree = git("write-tree");
    return git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit-tree", tree, "-m", name, ...(parent ? ["-p", parent] : []));
  };
  const merge = (name: string, files: Record<string, string>, parents: string[]) => {
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    git("add", "-A");
    const tree = git("write-tree");
    return git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit-tree", tree, "-m", name, ...parents.flatMap(p => ["-p", p]));
  };
  const live = commit("live", { "client/a.ts": "a" });
  const clientOnly = commit("client only", { "client/b.ts": "b" }, live);
  const apiChange = commit("api change", { "server/c.ts": "c" }, clientOnly);
  // RELEASE-target-journey-tested: a merge commit on main and the pull-request head it came from. The journeys ran
  // on that head's pull-request run, which is the only run that can carry them - a push to main never does.
  const prHead = commit("pr head", { "client/d.ts": "d" }, apiChange);
  const mergeTip = merge("merge tip", { "docs/x.md": "x" }, [apiChange, prHead]);
  const target = (base: string, args: { repo?: string; command?: string; expected?: string; env?: Record<string, string> } = {}) => new Promise<{ code: number | null; out: string; written: string }>(resolve => {
    const output = path.join(dir, "output");
    const env: Record<string, string> = { ...local, GITHUB_OUTPUT: output, GITHUB_REPOSITORY: args.repo ?? "o/r", GITHUB_API_URL: base, GITHUB_TOKEN: "test-token", API_BASE_URL: base, LIVE_SITE_URL: base, EXPECTED_SHA: args.expected ?? "", ...args.env };
    const child = spawn(process.execPath, [path.join(root, "scripts/rollbackTarget.mjs"), args.command ?? "web-target"], { cwd: dir, env });
    let text = "";
    child.stdout.on("data", d => { text += d; });
    child.stderr.on("data", d => { text += d; });
    child.on("close", code => {
      let written = "";
      try { written = readFileSync(output, "utf8"); } catch { /* refusal writes no output */ }
      resolve({ code, out: text, written });
    });
  });
  return { target, live, clientOnly, apiChange, prHead, mergeTip, close: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("web-target as a process", () => {
  const runs = (sha: string) => ({ status: 200, body: { workflow_runs: [{ head_sha: sha }] } });

  // RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the web target is the newest main commit whose own
  // tree actually executed the journeys, resolved through the same function the API resolver uses, and anchored on what
  // the live site serves so it can never go backwards. It still reads no health endpoint.
  const journeyJobs = (head: string) => [1, 2, 3, 4].map(n => ({ name: `e2e journeys (shard ${n}/4)`, status: "completed", conclusion: "success", head_sha: head, steps: [{ name: "Journeys", status: "completed", conclusion: "success" }] }));
  const journeyApi = (fixture: ReturnType<typeof targetFixture>, urls: string[]) => (n: number, url: string) => {
    urls.push(url);
    if (url === "/") return { status: 200, body: `<html><head><meta name="git-commit" content="${fixture.apiChange}"></head></html>` };
    if (url.startsWith("/repos/o/r/commits/")) return { status: 200, body: { parents: [{ sha: fixture.apiChange }, { sha: fixture.prHead }] } };
    // The gate's own journey evidence (RELEASE-target-gate-agreement, 28 Dec 2026) walks from the merge's first parent
    // back to the pull request's merge base, so the resolver now makes this read too. The base is the first parent
    // itself here, which is the ordinary shape: the branch was cut from the commit it merged on top of.
    if (url.includes("/compare/")) return { status: 200, body: { merge_base_commit: { sha: fixture.apiChange } } };
    if (url.includes("head_sha=")) return { status: 200, body: { workflow_runs: [{ id: 5, path: ".github/workflows/ci.yml", event: "pull_request", head_branch: "feat/x", head_sha: fixture.prHead, status: "completed", conclusion: "success", run_attempt: 1 }] } };
    if (url.startsWith("/repos/o/r/actions/runs/5/jobs")) return { status: 200, body: { jobs: journeyJobs(fixture.prHead) } };
    if (url.includes("status=success")) return { status: 200, body: { workflow_runs: [{ id: 9, path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: fixture.mergeTip, status: "completed", conclusion: "success", run_attempt: 1 }] } };
    return { status: 200, body: {} };
  };

  // REL-web-follows-api-exactly (owner, 28 Dec 2026): the web targets the commit the live API runs, not main's
  // newest green. The old shape raced the API with a twelve-minute wait and lost whenever main moved; the page must
  // never serve ahead of its API, and the simplest way to honour that is to serve exactly what the API serves. This
  // test used to assert the opposite contract - a journey-tested target and no health read - so it is rewritten
  // deliberately, not relaxed: it now requires the health read and the API's commit as the target.
  it("writes the commit the live API runs", async () => {
    const fixture = targetFixture();
    const urls: string[] = [];
    const s = await serveApi((n: number, url: string) => {
      urls.push(url);
      if (url.startsWith("/api/health/ready")) return { status: 200, body: { ok: true, state: "ready", commitSha: fixture.mergeTip } };
      return journeyApi(fixture, urls)(n, url);
    });
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(out).toContain(`web deploy target: ${fixture.mergeTip}`);
      expect(written).toBe(`sha=${fixture.mergeTip}\n`);
      expect(code).toBe(0);
      expect(urls.some(u => u.includes("/api/health/ready"))).toBe(true);
      // REL-skew-one-line: the API's live sha and the served page's sha on one line, so a skew is one reading.
      expect(out).toMatch(new RegExp(`web/api skew: api ${fixture.mergeTip} target ${fixture.mergeTip} served ${fixture.apiChange}`));
    } finally { s.close(); fixture.close(); }
  });

  // The no-backwards rule survives the change: an API commit the served page does not descend from is refused.
  it("refuses an API commit the served page does not descend from", async () => {
    const fixture = targetFixture();
    const s = await serveApi((n: number, url: string) => {
      if (url.startsWith("/api/health/ready")) return { status: 200, body: { ok: true, state: "ready", commitSha: fixture.clientOnly } };
      return journeyApi(fixture, [])(n, url);
    });
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(code).toBe(1);
      expect(out).toContain("does not descend from");
      expect(written).toBe("");
    } finally { s.close(); fixture.close(); }
  });

  it.each([
    ["a non-2xx answer", { status: 502, body: {} }],
    ["no green run", { status: 200, body: { workflow_runs: [] } }],
    ["a malformed run sha", { status: 200, body: { workflow_runs: [{ head_sha: "short" }] } }],
    ["an unreadable body", { status: 200, body: "<html>oops</html>" }],
  ])("refuses %s and writes no target", async (_label, answer) => {
    const fixture = targetFixture();
    const s = await serveApi(() => answer as { status: number; body: unknown });
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(out).toContain("WEB TARGET REFUSED");
      expect(written).toBe("");
      expect(code).toBe(1);
    } finally { s.close(); fixture.close(); }
  });

  it("refuses when the repository is unset", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => runs(fixture.live));
    try {
      const { code, out, written } = await fixture.target(s.base, { repo: "" });
      expect(code).toBe(1);
      expect(out).toContain("WEB TARGET REFUSED");
      expect(written).toBe("");
    } finally { s.close(); fixture.close(); }
  });

  // DEPLOY-web-target-503-retry (incident #4462): a 503 from /api/health/ready is what the live API answers while
  // its container starts or the schema reconcile validates, so one 503 read must not refuse the web deploy.
  it("retries a transient 503 from the health endpoint and resolves to the live API commit", async () => {
    const fixture = targetFixture();
    let health = 0;
    const s = await serveApi((n: number, url: string) => {
      if (url.startsWith("/api/health/ready")) {
        health += 1;
        return health <= 2 ? { status: 503, body: { ok: false, state: "validating", commitSha: fixture.mergeTip } } : { status: 200, body: { ok: true, state: "ready", commitSha: fixture.mergeTip } };
      }
      return journeyApi(fixture, [])(n, url);
    });
    try {
      const { code, out, written } = await fixture.target(s.base, { env: { RELEASE_WEB_TARGET_RETRY_INTERVAL_SECONDS: "0.001" } });
      expect(out).toContain(`web deploy target: ${fixture.mergeTip}`);
      expect(written).toBe(`sha=${fixture.mergeTip}\n`);
      expect(code).toBe(0);
      expect(health).toBe(3);
    } finally { s.close(); fixture.close(); }
  });

  it("refuses after the bounded attempts when the health endpoint keeps answering 503", async () => {
    const fixture = targetFixture();
    let health = 0;
    const s = await serveApi((n: number, url: string) => {
      if (url.startsWith("/api/health/ready")) {
        health += 1;
        return { status: 503, body: { ok: false, state: "validating", commitSha: fixture.mergeTip } };
      }
      return journeyApi(fixture, [])(n, url);
    });
    try {
      const { code, out, written } = await fixture.target(s.base, { env: { RELEASE_WEB_TARGET_RETRY_INTERVAL_SECONDS: "0.001", RELEASE_WEB_TARGET_RETRY_ATTEMPTS: "3" } });
      expect(code).toBe(1);
      expect(out).toContain("WEB TARGET REFUSED: the health endpoint answered HTTP 503");
      expect(written).toBe("");
      expect(health).toBe(3);
    } finally { s.close(); fixture.close(); }
  });
});

describe("api-wait-needed as a process", () => {
  const ready = (commitSha: string) => ({ status: 200, body: { ok: true, state: "ready", commitSha } });

  it("skips the wait for a client-only diff", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => ready(fixture.live));
    try {
      const { code, out, written } = await fixture.target(s.base, { command: "api-wait-needed", expected: fixture.clientOnly });
      expect(code).toBe(0);
      expect(written).toBe("wait=false\n");
      expect(out).toContain("no API runtime path changed");
    } finally { s.close(); fixture.close(); }
  });

  it("keeps the wait when an API runtime path changed", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => ready(fixture.live));
    try {
      const { code, out, written } = await fixture.target(s.base, { command: "api-wait-needed", expected: fixture.apiChange });
      expect(code).toBe(0);
      expect(written).toBe("wait=true\n");
      expect(out).toContain("server/c.ts");
    } finally { s.close(); fixture.close(); }
  });

  it("refuses when the live API commit cannot be read", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => ({ status: 503, body: { state: "validating", commitSha: fixture.live } }));
    try {
      const { code, out, written } = await fixture.target(s.base, { command: "api-wait-needed", expected: fixture.clientOnly });
      expect(code).toBe(1);
      expect(out).toContain("API WAIT DECISION REFUSED");
      expect(written).toBe("");
    } finally { s.close(); fixture.close(); }
  });
});

function deployJob(job: "release-gate" | "deploy") {
  const text = readFileSync(path.join(root, ".github/workflows/deploy-pages.yml"), "utf8");
  const lines = text.split("\n");
  const start = lines.indexOf(`  ${job}:`);
  const body: string[] = [];
  for (const line of lines.slice(start + 1)) { if (/^ {2}\S/.test(line) || /^\S/.test(line)) break; body.push(line); }
  const steps: string[][] = [];
  for (const line of body) { if (/^ {6}- /.test(line)) steps.push([line]); else if (steps.length && /^ {8}/.test(line)) steps[steps.length - 1].push(line); }
  return steps.map(s => s.join("\n"));
}

describe("deploy-pages.yml waits for its API before the Pages deploy", () => {
  const steps = deployJob("deploy");
  const at = (re: RegExp) => steps.findIndex(s => re.test(s));

  it.each(["release-gate", "deploy"] as const)("%s checks out full history before web-target", job => {
    const jobSteps = deployJob(job);
    const checkout = jobSteps.findIndex(step => /uses: actions\/checkout@v4/.test(step));
    const target = jobSteps.findIndex(step => /node scripts\/rollbackTarget\.mjs web-target/.test(step));
    expect(checkout).toBeGreaterThanOrEqual(0);
    expect(target).toBeGreaterThan(checkout);
    expect(jobSteps[checkout]).toMatch(/^ {10}fetch-depth: 0(?: +#.*)?$/m);
  });

  it("resolves the API's commit first and checks that commit out with full history", () => {
    // REL-web-follows-api (owner, 21 Dec 2026): the web deploys what the API serves, so the target is resolved
    // before the target checkout and that checkout uses it.
    //
    // DEPLOY-pages-target-checkout (owner, 21 Dec 2026): the target step runs a script from this repo, so a plain
    // checkout now comes first. Without it the step ran in an empty workspace and every Pages run since
    // REL-web-follows-api died on "Cannot find module scripts/rollbackTarget.mjs". The guard now asserts that
    // order instead of pinning the target step to index 0, which is what it was really protecting.
    const firstCheckout = steps.findIndex(step => /uses: actions\/checkout@v4/.test(step) && !/steps\.target\.outputs\.sha/.test(step));
    const target = at(/node scripts\/rollbackTarget\.mjs web-target/);
    expect(firstCheckout).toBeGreaterThanOrEqual(0);
    expect(target).toBeGreaterThan(firstCheckout);
    expect(steps[firstCheckout]).toMatch(/fetch-depth: 0/);
    expect(steps[target]).toMatch(/^ {8}id: target$/m);
    expect(steps[target + 1]).toMatch(/uses: actions\/checkout@v4\n {8}with:\n {10}ref: \$\{\{ steps\.target\.outputs\.sha \}\}\n {10}fetch-depth: 0/);
  });

  it("waits for the API only when the target's diff from the live API touches an API runtime path", () => {
    const classify = at(/^ {8}run: bash "\$RUNNER_TEMP\/pages-tools\/classify-api-changes\.sh" >> "\$GITHUB_OUTPUT"$/m);
    const decide = at(/^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/rollbackTarget\.mjs" api-wait-needed$/m);
    const wait = at(/^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/rollbackTarget\.mjs" wait-api$/m);
    const deploy = at(/wrangler pages deploy/);
    expect(classify).toBeGreaterThanOrEqual(0);
    expect(steps[classify]).toMatch(/BEFORE_SHA: \$\{\{ github\.event\.before \}\}/);
    // DEPLOY-web-own-target (D-1312): a client-only merge ships without waiting for the API; the wait step runs
    // only when the diff between the live API commit and this target touched an API runtime path.
    expect(steps[decide]).toMatch(/EXPECTED_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[wait]).toMatch(/^ {8}if: steps\.api-wait-needed\.outputs\.wait == 'true'$/m);
    expect(steps[wait]).toMatch(/EXPECTED_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[wait]).toMatch(/RELEASE_API_WAIT_MINUTES: "12"/);
    expect([classify < decide, decide < wait, wait < deploy]).toEqual([true, true, true]);
  });

  it.each(["release-gate", "deploy"] as const)("%s gives the target resolver the GitHub token and repository", job => {
    const jobSteps = deployJob(job);
    const target = jobSteps.findIndex(step => /node scripts\/rollbackTarget\.mjs web-target/.test(step));
    expect(jobSteps[target]).toMatch(/GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
    expect(jobSteps[target]).toMatch(/GITHUB_REPOSITORY: \$\{\{ github\.repository \}\}/);
  });

  it("builds, verifies and records the resolved target, not the tip", () => {
    const build = at(/pnpm build/);
    const verify = at(/Verify live site carries the deployed commit/);
    expect(steps[build]).toMatch(/VITE_GIT_COMMIT_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[verify]).toMatch(/EXPECTED_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[verify]).not.toMatch(/github\.sha/);
  });

  it("REL-web-target-verify: records the deployed target as release/web-target after the live-site verification", () => {
    const text = readFileSync(path.join(root, ".github/workflows/deploy-pages.yml"), "utf8");
    const top = text.slice(0, text.indexOf("\njobs:"));
    expect(top).toMatch(/^permissions:\n/m);
    expect(top).toMatch(/^ {2}statuses: write$/m);
    const verify = at(/Verify live site carries the deployed commit/);
    const record = at(/Record the deployed web target/);
    expect(verify).toBeGreaterThanOrEqual(0);
    expect(record).toBeGreaterThan(verify);
    expect(steps[record]).toMatch(/release\/web-target/);
    expect(steps[record]).toMatch(/description="\$\{TARGET_SHA\}"/);
    expect(steps[record]).toMatch(/TARGET_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[record]).toMatch(/statuses\/\$\{GITHUB_SHA\}/);
    expect(steps[record]).not.toMatch(/^ {8}if:/m);
  });

  it("fails closed: a failed wait stops the job before any production write and records why", () => {
    const wait = at(/^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/rollbackTarget\.mjs" wait-api$/m);
    const deploy = at(/wrangler pages deploy/);
    const record = at(/steps\.api-wait\.outcome == 'failure'/);
    // The wait is an ordinary step, so its non-zero exit skips every later step but the record.
    expect(steps[wait]).not.toMatch(/continue-on-error/);
    expect(deploy).toBeGreaterThan(wait);
    // No condition may let the Pages deploy run after a failed wait, and no record step deploys.
    expect(steps[deploy]).not.toMatch(/^ {8}if:/m);
    expect(record).toBeGreaterThan(wait);
    expect(steps[record]).toMatch(/^ {8}if: failure\(\)/m);
    expect(steps[record]).toMatch(/TARGET_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[record]).toMatch(/REL-rollback-skew/);
    expect(steps[record]).toMatch(/NOT deployed/);
    expect(steps[record]).not.toMatch(/wrangler pages deploy/);
    // The old fail-open shape is gone: nothing deploys and then fails afterwards.
    expect(steps.some(s => /steps\.api-wait\.outputs\.converged == 'false'/.test(s))).toBe(false);
  });
});

// DEPLOY-web-read-retry (29 Dec 2026): a web deploy refuses at the first slow read of the live site. Run
// 52389589420 died 20.8s in with "The operation was aborted due to timeout" and the web half stayed behind
// until someone dispatched it. One retry, and only for a timeout, tells a slow read from a dead one.
describe("readWithOneRetry (DEPLOY-web-read-retry)", () => {
  const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });

  it("reads once more after a timeout and returns the second answer", async () => {
    let calls = 0;
    const read = vi.fn(async () => { calls += 1; if (calls === 1) throw timeout(); return "ok"; });
    const retried: string[] = [];
    expect(await readWithOneRetry(read, { onRetry: () => retried.push("retry") })).toBe("ok");
    expect(read).toHaveBeenCalledTimes(2);
    expect(retried).toEqual(["retry"]);
  });

  it("never retries a read that failed for any other reason", async () => {
    const read = vi.fn(async () => { throw new Error("GitHub answered HTTP 500"); });
    await expect(readWithOneRetry(read)).rejects.toThrow(/HTTP 500/);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("still refuses when the retry times out too, so a hung read fails closed", async () => {
    const read = vi.fn(async () => { throw timeout(); });
    await expect(readWithOneRetry(read)).rejects.toThrow(/aborted due to timeout/);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("counts an abort and a Node timeout message as timeouts, and nothing else", () => {
    expect(isTimeoutError(Object.assign(new Error("x"), { name: "AbortError" }))).toBe(true);
    expect(isTimeoutError(new Error("The operation was aborted due to timeout"))).toBe(true);
    expect(isTimeoutError(new Error("The operation timed out after 20000ms"))).toBe(true);
    expect(isTimeoutError(new Error("HTTP 502 from GitHub"))).toBe(false);
    expect(isTimeoutError(null)).toBe(false);
  });
});

// DEPLOY-web-target-503-retry (incident #4462): /api/health/ready answers 503 while the API container starts or
// the schema reconcile validates, so the web-target read polls a 503 for a bounded time and still fails closed.
describe("readLiveApiWithRetry (DEPLOY-web-target-503-retry)", () => {
  const answer = (status: number, body: unknown) => ({ status, body });
  const ready = answer(200, { ok: true, state: "ready", commitSha: T });
  const validating = answer(503, { ok: false, state: "validating", commitSha: T });

  it("resolves a 503 followed by a 200 ready answer, sleeping between attempts", async () => {
    const answers = [validating, validating, ready];
    const read = vi.fn(async () => answers.shift() ?? ready);
    const sleeps: number[] = [];
    const retries: number[] = [];
    const sha = await readLiveApiWithRetry({ read, attempts: 6, intervalMs: 3_000, sleep: async (ms: number) => { sleeps.push(ms); }, onRetry: (_error: unknown, attempt: number) => retries.push(attempt) });
    expect(sha).toBe(T);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([3_000, 3_000]);
    expect(retries).toEqual([1, 2]);
  });

  it("refuses after the bound on a persistent 503 with the existing message", async () => {
    const read = vi.fn(async () => validating);
    const sleeps: number[] = [];
    await expect(readLiveApiWithRetry({ read, attempts: 4, intervalMs: 50, sleep: async (ms: number) => { sleeps.push(ms); } })).rejects.toThrow(/the health endpoint answered HTTP 503/);
    expect(read).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([50, 50, 50]);
  });

  it("defaults to 6 attempts over 15 s", async () => {
    const read = vi.fn(async () => validating);
    const sleeps: number[] = [];
    await expect(readLiveApiWithRetry({ read, sleep: async (ms: number) => { sleeps.push(ms); } })).rejects.toThrow(/HTTP 503/);
    expect(read).toHaveBeenCalledTimes(6);
    expect(sleeps).toEqual([3_000, 3_000, 3_000, 3_000, 3_000]);
  });

  it.each([
    ["a 401", answer(401, { commitSha: T }), /HTTP 401/],
    ["a 200 that is not ready", answer(200, { ok: false, state: "validating", commitSha: T }), /not ready/],
    ["a 200 without a full SHA", answer(200, { ok: true, state: "ready", commitSha: "short" }), /full commit SHA/],
  ])("never retries %s", async (_label, reply, message) => {
    const read = vi.fn(async () => reply);
    const slept = vi.fn(async () => {});
    await expect(readLiveApiWithRetry({ read, sleep: slept })).rejects.toThrow(message);
    expect(read).toHaveBeenCalledTimes(1);
    expect(slept).not.toHaveBeenCalled();
  });
});

// DEPLOY-web-target-5xx-retry (D-140000, incident #7017): a single transient HTTP 5xx from /api/health/ready during a
// rollout is the same edge/container answer as the 503 class, so the web-target read retries any 5xx inside the same
// bounded window and still fails closed; a 401, a non-ready 200 and a short SHA still refuse at once.
describe("readLiveApiWithRetry 5xx retry (DEPLOY-web-target-5xx-retry)", () => {
  const answer = (status: number, body: unknown) => ({ status, body });
  const ready = answer(200, { ok: true, state: "ready", commitSha: T });

  it("resolves a 500 followed by a 200 ready answer, sleeping between attempts", async () => {
    const answers = [answer(500, null), ready];
    const read = vi.fn(async () => answers.shift() ?? ready);
    const sleeps: number[] = [];
    const retries: number[] = [];
    const sha = await readLiveApiWithRetry({ read, attempts: 6, intervalMs: 3_000, sleep: async (ms: number) => { sleeps.push(ms); }, onRetry: (_error: unknown, attempt: number) => retries.push(attempt) });
    expect(sha).toBe(T);
    expect(read).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([3_000]);
    expect(retries).toEqual([1]);
  });

  it.each([
    ["502", 502],
    ["504", 504],
  ])("retries a transient %s answer the same way", async (_label, status) => {
    const answers = [answer(status, null), answer(status, null), ready];
    const read = vi.fn(async () => answers.shift() ?? ready);
    const sleeps: number[] = [];
    const sha = await readLiveApiWithRetry({ read, attempts: 6, intervalMs: 3_000, sleep: async (ms: number) => { sleeps.push(ms); } });
    expect(sha).toBe(T);
    expect(read).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([3_000, 3_000]);
  });

  it("refuses after the bound on a persistent 500 with the existing message", async () => {
    const read = vi.fn(async () => answer(500, null));
    const sleeps: number[] = [];
    await expect(readLiveApiWithRetry({ read, attempts: 4, intervalMs: 50, sleep: async (ms: number) => { sleeps.push(ms); } })).rejects.toThrow(/the health endpoint answered HTTP 500/);
    expect(read).toHaveBeenCalledTimes(4);
    expect(sleeps).toEqual([50, 50, 50]);
  });
});

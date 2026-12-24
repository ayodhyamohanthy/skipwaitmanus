// @vitest-environment node
// REL-rollback-skew (D-212): the web recovery takes a deliberate, green, typed-twice target and
// verifies what Cloudflare serves; the web deploy waits for its API before it goes live.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { REQUIRED_JOBS } from "./require-green-release.mjs";
import { apiConverged, deployedCommitProblem, evaluateWebTarget, liveApiCommit, pageCommit, runWebGate, verifyWeb, waitForApi, webRecoveryProblem, webTarget } from "./rollbackTarget.mjs";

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

  const targetInputs = { readTag: async () => NEWER, isAncestor, sleep: async () => {} };

  it("prefers the verified runtime tag as soon as an instance serves it", async () => {
    const readLive = vi.fn().mockResolvedValueOnce(T).mockResolvedValueOnce(NEWER);
    const sleep = vi.fn(async () => {});
    expect(await webTarget({ ...targetInputs, readLive, sleep })).toEqual({ sha: NEWER });
    expect(readLive).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    readLive.mockClear().mockResolvedValueOnce(NEWER);
    sleep.mockClear();
    expect(await webTarget({ ...targetInputs, readLive, sleep })).toEqual({ sha: NEWER });
    expect(readLive).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("keeps a proven ancestor when later samples are off the tag's line", async () => {
    const readLive = vi.fn().mockResolvedValueOnce(T).mockResolvedValue(OLDER);
    expect(await webTarget({ ...targetInputs, readLive })).toEqual({ sha: T });
    expect(readLive).toHaveBeenCalledTimes(5);
  });

  it("refuses unreadable samples, off-line samples, or an unreadable tag", async () => {
    await expect(webTarget({ ...targetInputs, readLive: async () => { throw new Error("HTTP 503"); } })).rejects.toThrow(/HTTP 503/);
    await expect(webTarget({ ...targetInputs, readLive: async () => OLDER })).rejects.toThrow(/diverges from api-runtime/);
    await expect(webTarget({ ...targetInputs, readLive: async () => "" })).rejects.toThrow(/no full commit SHA/);
    const readLive = vi.fn();
    for (const invalid of [null, "not-a-sha", T.slice(0, 7), T.toUpperCase(), [T]]) {
      await expect(webTarget({ ...targetInputs, readLive: async () => invalid, isAncestor: () => true })).rejects.toThrow(/no full commit SHA/);
      await expect(webTarget({ ...targetInputs, readLive, readTag: async () => invalid })).rejects.toThrow(/tag is unreadable/);
    }
    expect(readLive).not.toHaveBeenCalled();
  });

  it("never treats missing ancestry evidence as a target", async () => {
    for (const check of [() => null, () => { throw new Error("missing commit"); }]) {
      await expect(webTarget({ ...targetInputs, readLive: async () => T, isAncestor: check })).rejects.toThrow();
    }
  });

  it("does not start a request or sleep when reading the tag used the whole minute", async () => {
    let clock = 0;
    const readLive = vi.fn(async () => NEWER);
    const sleep = vi.fn(async () => {});
    const readTag = async () => { clock = 60_000; return NEWER; };
    await expect(webTarget({ ...targetInputs, readTag, readLive, sleep, now: () => clock })).rejects.toThrow();
    expect(readLive).not.toHaveBeenCalled();
    expect(sleep).not.toHaveBeenCalled();
  });

  it("caps the request at the remaining budget and rejects a late exact match", async () => {
    let clock = 0;
    const readTag = async () => { clock = 59_750; return NEWER; };
    const readLive = vi.fn(async () => { clock = 60_001; return NEWER; });
    const sleep = vi.fn(async () => {});
    await expect(webTarget({ ...targetInputs, readTag, readLive, sleep, now: () => clock })).rejects.toThrow();
    expect(readLive.mock.calls).toEqual([[250]]);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("does not replace a timely ancestor with a late answer", async () => {
    let clock = 0;
    const readLive = vi.fn().mockResolvedValueOnce(T).mockImplementationOnce(async () => { clock = 60_001; return NEWER; });
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    expect(await webTarget({ ...targetInputs, readLive, sleep, now: () => clock })).toEqual({ sha: T });
    expect(readLive).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("requires the ancestry proof in time and skips a delay that cannot leave another attempt", async () => {
    for (const finished of [59_999, 60_001]) {
      let clock = 0;
      const readLive = vi.fn(async () => T);
      const sleep = vi.fn(async (ms: number) => { clock += ms; });
      const check = () => { clock = finished; return true; };
      const target = webTarget({ ...targetInputs, readLive, isAncestor: check, sleep, now: () => clock });
      if (finished < 60_000) await expect(target).resolves.toEqual({ sha: T });
      else await expect(target).rejects.toThrow();
      expect(readLive).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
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
    res.end(JSON.stringify(body));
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
  const tree = git("write-tree");
  const commit = (name: string, parent?: string) => git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "commit-tree", tree, "-m", name, ...(parent ? ["-p", parent] : []));
  const older = commit("older");
  const newer = commit("newer", older);
  const sha = commit("runtime", newer);
  const ahead = commit("ahead", sha);
  const unrelated = commit("unrelated");
  git("tag", "api-runtime", sha);
  git("remote", "add", "origin", dir);
  const target = (base: string) => new Promise<{ code: number | null; out: string; written: string }>(resolve => {
    const output = path.join(dir, "output");
    const env = { ...local, API_BASE_URL: base, GITHUB_OUTPUT: output };
    const child = spawn(process.execPath, [path.join(root, "scripts/rollbackTarget.mjs"), "web-target"], { cwd: dir, env });
    let text = "";
    child.stdout.on("data", d => { text += d; });
    child.stderr.on("data", d => { text += d; });
    child.on("close", code => {
      let written = "";
      try { written = readFileSync(output, "utf8"); } catch { /* refusal writes no output */ }
      resolve({ code, out: text, written });
    });
  });
  return { target, sha, older, newer, ahead, unrelated, deleteTag: () => git("tag", "-d", "api-runtime"),
    close: () => rmSync(dir, { recursive: true, force: true }) };
}

describe("web-target as a process", () => {
  const ready = (commitSha: string) => ({ status: 200, body: { ok: true, state: "ready", commitSha } });

  it("writes the verified runtime commit to the step output", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => ready(fixture.sha));
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(out).toContain(`web deploy target: ${fixture.sha}`);
      expect(written).toContain(`sha=${fixture.sha}`);
      expect(code).toBe(0);
      expect(s.calls()).toBe(1);
    } finally { s.close(); fixture.close(); }
  });

  it("refuses a deleted runtime tag before reading health", async () => {
    const fixture = targetFixture();
    const s = await serveApi(() => ready(fixture.sha));
    try {
      fixture.deleteTag();
      const { code, out, written } = await fixture.target(s.base);
      expect(out).toContain("WEB TARGET REFUSED");
      expect(code).toBe(1);
      expect(written).toBe("");
      expect(s.calls()).toBe(0);
    } finally { s.close(); fixture.close(); }
  });

  it.concurrent("cache-busts each readiness read and stops when the tag follows an ancestor", async () => {
    const fixture = targetFixture();
    const urls: string[] = [];
    const headers: string[] = [];
    const s = await serveApi((n, url, cache) => {
      urls.push(url);
      headers.push(cache);
      return ready(n === 1 ? fixture.older : fixture.sha);
    });
    try {
      const { code, written } = await fixture.target(s.base);
      expect(code).toBe(0);
      expect(written).toBe(`sha=${fixture.sha}\n`);
      expect(s.calls()).toBe(2);
      for (const url of urls) expect(url).toMatch(/^\/api\/health\/ready\?cb=\d+$/);
      expect(urls[0]).not.toBe(urls[1]);
      expect(headers).toEqual(["no-cache", "no-cache"]);
    } finally { s.close(); fixture.close(); }
  }, 15_000);

  it.concurrent.each(["older", "newer"] as const)("selects the newer real ancestor (%s first) despite failed and off-line reads", async first => {
    const f = targetFixture();
    const samples = [f[first], f.ahead, null, f.unrelated, first === "older" ? f.newer : f.older];
    const s = await serveApi(n => {
      const sample = samples[n - 1];
      return sample ? ready(sample) : { status: 503, body: { state: "ready", commitSha: f.sha } };
    });
    try {
      const { code, written } = await f.target(s.base);
      expect(code).toBe(0);
      expect(written).toBe(`sha=${f.newer}\n`);
      expect(s.calls()).toBe(5);
    } finally { s.close(); f.close(); }
  }, 15_000);

  it.concurrent("never deploys a descendant, unrelated commit or unknown object", async () => {
    const fixture = targetFixture();
    const s = await serveApi(n => ready(n === 1 ? fixture.ahead : n === 2 ? fixture.unrelated : T));
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(code).toBe(1);
      expect(out).toContain(`served commit ${fixture.unrelated} diverges from api-runtime ${fixture.sha}`);
      expect(written).toBe("");
      expect(s.calls()).toBe(5);
    } finally { s.close(); fixture.close(); }
  }, 15_000);

  it.concurrent("neither follows a redirect to a ready answer nor logs an untrusted state", async () => {
    const fixture = targetFixture();
    const s = await serveApi((n, url) => {
      if (url === "/redirected") return ready(fixture.sha);
      if (n === 1) return { status: 302, body: {}, location: "/redirected" };
      return { status: 200, body: { state: "private-health-body", commitSha: fixture.sha } };
    });
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(code).toBe(1);
      expect(out).toContain("WEB TARGET REFUSED");
      expect(out).not.toContain("private-health-body");
      expect(written).toBe("");
      expect(s.calls()).toBe(5);
    } finally { s.close(); fixture.close(); }
  }, 15_000);

  it.each([503, 200])("refuses unreadable health (HTTP %s) and writes no target", async status => {
    const fixture = targetFixture();
    const s = await serveApi(() => ({ status, body: status === 503 ? { state: "validating", commitSha: fixture.sha } : "<html>oops</html>" }));
    try {
      const { code, out, written } = await fixture.target(s.base);
      expect(out).toContain("WEB TARGET REFUSED");
      expect(written).toBe("");
      expect(code).toBe(1);
      expect(s.calls()).toBe(5);
    } finally { s.close(); fixture.close(); }
  }, 15_000);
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

  it("keeps the API wait as a backstop against the resolved target, before the deploy", () => {
    const classify = at(/^ {8}run: bash "\$RUNNER_TEMP\/pages-tools\/classify-api-changes\.sh" >> "\$GITHUB_OUTPUT"$/m);
    const wait = at(/^ {8}run: node "\$RUNNER_TEMP\/pages-tools\/rollbackTarget\.mjs" wait-api$/m);
    const deploy = at(/wrangler pages deploy/);
    expect(classify).toBeGreaterThanOrEqual(0);
    expect(steps[classify]).toMatch(/BEFORE_SHA: \$\{\{ github\.event\.before \}\}/);
    // The target is already the API's commit, so the wait converges on the first poll unless the API moved
    // backwards during this run - a rollback. It therefore always runs, never gated on the push's paths.
    expect(steps[wait]).not.toMatch(/^ {8}if:/m);
    expect(steps[wait]).toMatch(/EXPECTED_SHA: \$\{\{ steps\.target\.outputs\.sha \}\}/);
    expect(steps[wait]).toMatch(/RELEASE_API_WAIT_MINUTES: "12"/);
    expect([classify < wait, wait < deploy]).toEqual([true, true]);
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

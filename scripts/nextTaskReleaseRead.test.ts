// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { readLiveRelease } from "./nextTaskReleaseRead.mjs";
import { releaseLandingHold } from "./nextTaskCore.mjs";

const WEB = "a".repeat(40), API = "b".repeat(40), HEAD = "c".repeat(40), OLD = "d".repeat(40);
const DATE = "2026-11-20T06:00:00Z";
const HEALTH = "https://skipwait.me/api/health";
const API_RUNS = "/actions/workflows/deploy-api.yml/runs?branch=main&per_page=100";
const workflow = (head_sha: string, id = 1) => ({ id, head_sha, head_branch: "main", status: "completed", conclusion: "success", created_at: DATE });
const issue = (number: number, title = "Incident") => ({ number, title, state: "open" });
const REQUIRED = ["typecheck", "unit + component + route tests", "production build", "Analyze (javascript-typescript)"];
const checkRun = (name: string, conclusion: string | null = "success", status = "completed") => ({ name, status, conclusion });
const checksPayload = (list: (string | object)[], total = list.length) => ({
  total_count: total, check_runs: list.map(entry => typeof entry === "string" ? checkRun(entry) : entry),
});
const rulesPayload = (names = REQUIRED) => [{ type: "required_status_checks", parameters: { required_status_checks: names.map(context => ({ context })) } }];

afterEach(() => vi.restoreAllMocks());

function fixture(liveApi = API) {
  const calls: string[] = [], warnings: string[] = [];
  const data = new Map<string, object>([
    [API_RUNS, { workflow_runs: [workflow(API)] }],
    ["/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(WEB)] }],
    ["/git/ref/tags/api-runtime", { object: { type: "commit", sha: API } }],
    ["/issues?state=open&labels=incident&per_page=100&page=1", []],
    ["/issues?state=open&per_page=100&page=1", []],
    [`/commits/${WEB}/status?per_page=100`, { sha: WEB, statuses: [{ context: "release/verified", state: "success", created_at: DATE, updated_at: DATE }] }],
    [`/commits/${WEB}/pulls?per_page=100`, [{ number: 3, merge_commit_sha: WEB, merged_at: DATE,
      head: { sha: HEAD, ref: "agent/queue/test" }, base: { ref: "main", repo: { full_name: "o/r" } } }]],
    [`/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`, { workflow_runs: [workflow(HEAD, 4)] }],
    ["/actions/runs/4/jobs?filter=latest&per_page=100", { jobs: [{ name: "typecheck", steps: [{ name: "Review gate (independent Tier 1 pass)", status: "completed", conclusion: "success" }] }] }],
    ["/rules/branches/main", rulesPayload()],
    [`/commits/${HEAD}/check-runs?per_page=100`, checksPayload(REQUIRED)],
  ]);
  const publicData = new Map([
    ["https://skipwait.me/", `<html><head><meta name="git-commit" content="${WEB}"></head></html>`],
    [HEALTH, JSON.stringify({ commitSha: liveApi })],
    ["https://skipwait.me/api/health/jobs", JSON.stringify({ ok: true })],
  ]);
  const github = async (_repo: string, route: string) => {
    calls.push(route);
    if (!data.has(route)) throw new Error(`unexpected fixture route ${route}`);
    return data.get(route);
  };
  const publicReads: { url: string; headers: RequestInit["headers"] }[] = [];
  const fetchImpl: typeof fetch = async (url, options) => {
    expect(options?.redirect).toBe("error");
    expect(options?.cache).toBe("no-store");
    const address = String(url);
    publicReads.push({ url: address, headers: options?.headers });
    const body = publicData.get(address.startsWith(`${HEALTH}?cb=`) ? HEALTH : address);
    return new Response(body ?? "missing", { status: body === undefined ? 404 : 200 });
  };
  const git = new Map([
    [`rev-list --parents -n 1 ${WEB}`, `${WEB} ${HEAD} ${OLD}`],
    [`merge-base --is-ancestor ${WEB} origin/main`, ""],
  ]);
  const tryGit = vi.fn((...args: string[]) => args[0] === "for-each-ref" ? "" : git.get(args.join(" ")) ?? null);
  const read = () => readLiveRelease({ repo: "o/r", github, mainCi: { state: "green", sha: WEB }, tryGit,
    fetchImpl, warn: (message: string) => warnings.push(message) });
  return { calls, warnings, data, publicData, publicReads, read, git, tryGit };
}

describe("the live release adapter reads exact, independently deployed evidence", () => {
  it("D-370 reports successful exact-head CI without requiring a review step", async () => {
    const f = fixture();
    f.data.delete("/actions/runs/4/jobs?filter=latest&per_page=100");
    const result = await f.read();
    expect(result.lights[1]).toMatchObject({ label: "Required CI", state: "green" });
    expect(f.calls).not.toContain("/actions/runs/4/jobs?filter=latest&per_page=100");
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("D-370 cannot turn failed exact-head CI green with a passing review step", async () => {
    const f = fixture();
    f.data.set(`/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`, {
      workflow_runs: [{ ...workflow(HEAD, 4), conclusion: "failure" }],
    });
    f.data.set(`/commits/${HEAD}/check-runs?per_page=100`, checksPayload(REQUIRED.map(n => checkRun(n, n === "typecheck" ? "failure" : "success"))));
    const result = await f.read();
    expect(result.lights[1]).toMatchObject({ label: "Required CI", state: "red" });
    expect(result.lights[1].detail).not.toContain("D-352");
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("REL-light2: green required checks with a failed non-required CI job keep light 2 green and name the failed job", async () => {
    const f = fixture();
    const failed = "queue checks (no two pull requests claim the same decision id)";
    f.data.set(`/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`, {
      workflow_runs: [{ ...workflow(HEAD, 4), conclusion: "failure" }],
    });
    f.data.set(`/commits/${HEAD}/check-runs?per_page=100`, checksPayload([...REQUIRED.map(n => checkRun(n)), checkRun(failed, "failure")]));
    const result = await f.read();
    expect(result.lights[1]).toMatchObject({ label: "Required CI", state: "green" });
    expect(result.lights[1].detail).toContain(`required checks green; non-required failed: ${failed}`);
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("REL-light2: a failed required check on the exact head is red even when the other checks passed", async () => {
    const f = fixture();
    f.data.set(`/commits/${HEAD}/check-runs?per_page=100`,
      checksPayload(REQUIRED.map(n => checkRun(n, n === "unit + component + route tests" ? "failure" : "success"))));
    expect((await f.read()).lights[1]).toMatchObject({ label: "Required CI", state: "red" });
  });

  it.each(["in_progress", "queued"])("REL-light2: a %s required check keeps light 2 unknown", async status => {
    const f = fixture();
    f.data.set(`/commits/${HEAD}/check-runs?per_page=100`,
      checksPayload(REQUIRED.map((n, i) => i === 0 ? checkRun(n, null, status) : checkRun(n))));
    expect((await f.read()).lights[1].state).toBe("unknown");
  });

  it("REL-light2: an absent required check keeps light 2 unknown", async () => {
    const f = fixture();
    f.data.set(`/commits/${HEAD}/check-runs?per_page=100`, checksPayload(REQUIRED.slice(1)));
    expect((await f.read()).lights[1].state).toBe("unknown");
  });

  it("REL-light2: an unreadable check-runs read keeps light 2 unknown, not red or green", async () => {
    const f = fixture();
    f.data.delete(`/commits/${HEAD}/check-runs?per_page=100`);
    const result = await f.read();
    expect(result.lights[1].state).toBe("unknown");
    expect(result.lights[1].detail).not.toContain("required checks red");
  });

  it("REL-light2: an unreadable rules read falls back to the fixed required names", async () => {
    const f = fixture();
    f.data.delete("/rules/branches/main");
    expect((await f.read()).lights[1]).toMatchObject({ label: "Required CI", state: "green" });
  });

  it.each(["in_progress", "queued"])("D-370 keeps %s exact-head CI unknown", async status => {
    const f = fixture();
    f.data.set(`/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`, {
      workflow_runs: [{ ...workflow(HEAD, 4), status, conclusion: null }],
    });
    expect((await f.read()).lights[1].state).toBe("unknown");
  });

  it("D-370 never substitutes a different head or an unreadable run for exact-head CI", async () => {
    const f = fixture();
    const route = `/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`;
    f.data.set(route, { workflow_runs: [workflow(OLD, 5)] });
    expect((await f.read()).lights[1].state).toBe("unknown");
    f.data.delete(route);
    expect((await f.read()).lights[1].state).toBe("unknown");
  });

  it("all seven are green from real provider-shaped fixtures, using only reads", async () => {
    const f = fixture();
    const result = await f.read();
    expect(result.lights.map(l => l.state)).toEqual(Array(7).fill("green"));
    expect(result.sha).toBe(WEB);
    expect(result.apiSha).toBe(API);
    expect(f.warnings).toEqual([]);
    expect(f.calls).toContain(`/commits/${WEB}/status?per_page=100`);
    expect(f.calls).toContain(`/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&per_page=10`);
  });

  it("REL-light3: a single-parent squash commit with retired refs is a clean landing, not red", async () => {
    const f = fixture();
    // A GitHub squash (as PR #8007's d1ae9c4a58): one parent, head/review/heartbeat refs retired.
    f.git.set(`rev-list --parents -n 1 ${WEB}`, `${WEB} ${HEAD}`);
    const result = await f.read();
    expect(result.lights[2]).toMatchObject({ label: "Landed cleanly", state: "green" });
  });

  it("REL-light3: a single-parent squash with a live branch or marker ref is still a dirty landing", async () => {
    const f = fixture();
    f.git.set(`rev-list --parents -n 1 ${WEB}`, `${WEB} ${HEAD}`);
    f.tryGit.mockImplementation((...args: string[]) => args[0] === "for-each-ref" ? "refs/remotes/origin/agent/queue/test" : f.git.get(args.join(" ")) ?? null);
    const result = await f.read();
    expect(result.lights[2]).toMatchObject({ label: "Landed cleanly", state: "red" });
  });

  it("REL-light3: an unreadable parent read stays unknown, never green", async () => {
    const f = fixture();
    f.git.delete(`rev-list --parents -n 1 ${WEB}`);
    const result = await f.read();
    expect(result.lights[2]).toMatchObject({ label: "Landed cleanly", state: "unknown" });
  });

  it("REL-light3: a squash proven outside main is a dirty landing", async () => {
    const f = fixture();
    f.git.set(`rev-list --parents -n 1 ${WEB}`, `${WEB} ${HEAD}`);
    f.git.delete(`merge-base --is-ancestor ${WEB} origin/main`);
    f.git.set(`rev-list -1 origin/main..${WEB}`, WEB);
    const result = await f.read();
    expect(result.lights[2]).toMatchObject({ label: "Landed cleanly", state: "red" });
    expect(f.tryGit).toHaveBeenCalledWith("rev-list", "-1", `origin/main..${WEB}`);
  });

  it("REL-light3: unreadable ancestry and membership keep a squash landing unknown", async () => {
    const f = fixture();
    f.git.set(`rev-list --parents -n 1 ${WEB}`, `${WEB} ${HEAD}`);
    f.git.delete(`merge-base --is-ancestor ${WEB} origin/main`);
    f.git.delete(`rev-list -1 origin/main..${WEB}`);
    const result = await f.read();
    expect(result.lights[2]).toMatchObject({ label: "Landed cleanly", state: "unknown" });
    expect(f.tryGit).toHaveBeenCalledWith("rev-list", "-1", `origin/main..${WEB}`);
  });

  it.each([
    ["root", WEB],
    ["more than two parents", `${WEB} ${HEAD} ${OLD} ${API}`],
  ])("REL-light3: a released commit with %s parentage is a dirty landing", async (_label, parents) => {
    const f = fixture();
    f.git.set(`rev-list --parents -n 1 ${WEB}`, parents);
    expect((await f.read()).lights[2]).toMatchObject({ label: "Landed cleanly", state: "red" });
  });

  it("REL-web-target-verify: expectedWeb is the release/web-target status on the newest successful Deploy Web run's head, not its head_sha", async () => {
    const f = fixture();
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(HEAD)] });
    f.data.set(`/commits/${HEAD}/status?per_page=100`, { sha: HEAD, statuses: [
      { context: "release/web-target", state: "success", description: WEB, created_at: DATE, updated_at: DATE },
    ] });
    const result = await f.read();
    expect(result.sha).toBe(WEB);
    expect(result.lights[4]).toMatchObject({ label: "Verified live", state: "green" });
    expect(f.calls).toContain(`/commits/${HEAD}/status?per_page=100`);
  });

  it("DEPLOY-web-own-target: light 5 is green when the served page matches the web target even though it is newer than the live API commit", async () => {
    // The web deployed its own newest green merge (WEB); the API stays on its older api-runtime commit (API).
    const f = fixture(API);
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(HEAD)] });
    f.data.set(`/commits/${HEAD}/status?per_page=100`, { sha: HEAD, statuses: [
      { context: "release/web-target", state: "success", description: WEB, created_at: DATE, updated_at: DATE },
    ] });
    const result = await f.read();
    expect(result.sha).toBe(WEB);
    expect(result.apiSha).toBe(API);
    expect(result.lights[4]).toMatchObject({ label: "Verified live", state: "green" });
    expect(result.lights[4].detail).toContain("API serves api-runtime");
  });

  it("REL-web-target-verify: falls back to the run head when the release/web-target status is absent", async () => {
    const f = fixture();
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(HEAD)] });
    f.data.set(`/commits/${HEAD}/status?per_page=100`, { sha: HEAD, statuses: [] });
    const result = await f.read();
    expect(result.lights[4].state).toBe("red");
  });

  it("REL-web-target-verify: falls back to the run head when the release/web-target description is malformed", async () => {
    const f = fixture();
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(HEAD)] });
    f.data.set(`/commits/${HEAD}/status?per_page=100`, { sha: HEAD, statuses: [
      { context: "release/web-target", state: "success", description: "not-a-sha", created_at: DATE, updated_at: DATE },
    ] });
    const result = await f.read();
    expect(result.lights[4].state).toBe("red");
  });

  it("REL-web-target-verify: an unreadable release/web-target status falls back to the run head and warns", async () => {
    const f = fixture();
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [workflow(HEAD)] });
    const result = await f.read();
    expect(result.lights[4].state).toBe("red");
    expect(f.warnings.some(w => w.includes("release/web-target unreadable"))).toBe(true);
  });

  it("does not compare the API to web or current main and ignores a newer failed web as an expected identity", async () => {
    const f = fixture();
    f.data.set("/actions/workflows/deploy-pages.yml/runs?branch=main&per_page=100", { workflow_runs: [
      { ...workflow(OLD, 2), conclusion: "failure", created_at: "2026-11-20T07:00:00Z" }, workflow(WEB),
    ] });
    const result = await f.read();
    expect(result.lights[3].state).toBe("red");
    expect(result.lights[4].state).toBe("green");
    expect(releaseLandingHold(result)).toMatchObject({ sha: WEB, lights: [4] });
  });

  it("D-1064 cache-busts only the API identity without sending credentials", async () => {
    const now = Date.parse(DATE);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const f = fixture();
    await f.read();
    expect(f.publicReads).toEqual([
      { url: `${HEALTH}?cb=${now}`, headers: { "cache-control": "no-cache", pragma: "no-cache", accept: "application/json" } },
      { url: "https://skipwait.me/", headers: undefined },
      { url: `${HEALTH}/jobs`, headers: undefined },
    ]);
    clock.mockReturnValue(now + 1);
    await f.read();
    expect(f.publicReads[3].url).toBe(`${HEALTH}?cb=${now + 1}`);
  });

  it("uses the newest main Deploy API creation time, not response order, run ID or last success", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T07:12:00Z"));
    const f = fixture(OLD);
    f.data.set(API_RUNS, { workflow_runs: [
      workflow(HEAD, 5),
      { ...workflow(API, 2), status: "in_progress", conclusion: null, created_at: "2026-11-20T07:00:00Z" },
      { ...workflow(HEAD, 6), head_branch: "other", created_at: "2026-11-20T07:10:00Z" },
    ] });
    f.git.set(`merge-base --is-ancestor ${OLD} ${API}`, "");
    const result = await f.read();
    expect(result.lights[4]).toMatchObject({ state: "unknown", detail: expect.stringContaining("rolling out, 12 min into a 60 min window") });
    expect(releaseLandingHold(result)).toBeNull();
    expect(f.tryGit).not.toHaveBeenCalledWith("rev-list", "-1", `${API}..${OLD}`);
    expect(f.calls).toHaveLength(11); // Same GitHub reads as for a matching API (including rules + check-runs for light 2).
  });

  // PICKER-release-ahead-grace (D-1210, #5368): the 24 Dec rollouts served the new commit ~1 min before the marker moved.
  const NEXT = "e".repeat(40);
  const aheadFixture = (deploy: Record<string, unknown>) => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T07:12:00Z"));
    const f = fixture(OLD);
    f.data.set(API_RUNS, { workflow_runs: [workflow(API, 2), { ...workflow(NEXT, 3), created_at: "2026-11-20T07:00:00Z", ...deploy }] });
    f.git.set(`rev-list -1 ${API}..${OLD}`, OLD);
    f.git.set(`merge-base --is-ancestor ${API} ${OLD}`, "");
    f.git.set(`merge-base --is-ancestor ${OLD} ${NEXT}`, "");
    return f;
  };

  it("a live API ahead of the marker inside the running Deploy API head is rolling out, not red", async () => {
    const f = aheadFixture({ status: "in_progress", conclusion: null });
    const result = await f.read();
    expect(f.tryGit).toHaveBeenCalledWith("merge-base", "--is-ancestor", API, OLD);
    expect(f.tryGit).toHaveBeenCalledWith("merge-base", "--is-ancestor", OLD, NEXT);
    expect(result.lights[4]).toMatchObject({ state: "unknown", detail: expect.stringContaining(`API serves ${OLD}, ahead of api-runtime ${API} while Deploy API is still running`) });
    expect(result.lights[4].detail).toContain("rolling out, 12 min into a 60 min window");
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("the running deploy's own head counts as inside it", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-11-20T07:12:00Z"));
    const f = fixture(OLD);
    f.data.set(API_RUNS, { workflow_runs: [{ ...workflow(OLD, 3), status: "in_progress", conclusion: null, created_at: "2026-11-20T07:00:00Z" }] });
    f.git.set(`rev-list -1 ${API}..${OLD}`, OLD);
    f.git.set(`merge-base --is-ancestor ${API} ${OLD}`, "");
    const result = await f.read();
    expect(result.lights[4].state).toBe("unknown");
    expect(releaseLandingHold(result)).toBeNull();
  });

  it.each([
    ["the deploy has finished", {}, true],
    ["the live commit is outside the running deploy's head", { status: "in_progress", conclusion: null }, false],
  ] as const)("a live API ahead of the marker stays red when %s", async (_why, deploy, inside) => {
    const f = aheadFixture(deploy);
    if (!inside) f.git.delete(`merge-base --is-ancestor ${OLD} ${NEXT}`);
    const result = await f.read();
    expect(result.lights[4]).toMatchObject({ state: "red", detail: expect.stringContaining(`API serves ${OLD}, which api-runtime ${API} does not contain`) });
    expect(releaseLandingHold(result)).toMatchObject({ sha: WEB, lights: [5] });
  });

  it("an unrelated live API stays red even while a deploy runs", async () => {
    const f = aheadFixture({ status: "in_progress", conclusion: null });
    f.git.delete(`merge-base --is-ancestor ${API} ${OLD}`);
    const result = await f.read();
    expect(result.lights[4]).toMatchObject({ state: "red", detail: expect.stringContaining("does not contain") });
    expect(f.tryGit).not.toHaveBeenCalledWith("merge-base", "--is-ancestor", OLD, NEXT);
  });

  it("marks unrelated histories red immediately when both commits resolve but have no merge base", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(DATE) + 60_000);
    const f = fixture(OLD);
    f.git.set(`rev-list -1 ${API}..${OLD}`, OLD);
    const result = await f.read();
    expect(f.tryGit).toHaveBeenCalledWith("merge-base", "--is-ancestor", OLD, API);
    expect(result.lights[4]).toMatchObject({ state: "red", detail: expect.stringContaining(`API serves ${OLD}, which api-runtime ${API} does not contain`) });
    expect(result.lights[4].detail).toContain("rollout age: 1 min");
    expect(releaseLandingHold(result)).toMatchObject({ sha: WEB, lights: [5] });
  });

  it.each([null, "", "not-a-sha"])("keeps unreadable ancestry unknown without a local divergence proof (%s)", async output => {
    const f = fixture(OLD);
    if (output !== null) f.git.set(`rev-list -1 ${API}..${OLD}`, output);
    const result = await f.read();
    expect(result.lights[4]).toMatchObject({ state: "unknown", detail: expect.stringContaining(`ancestry unreadable: ${OLD} vs api-runtime ${API}`) });
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("resolves an annotated api-runtime tag to the commit", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse(DATE) + 12 * 60_000);
    const f = fixture();
    f.data.set("/git/ref/tags/api-runtime", { object: { type: "tag", sha: OLD } });
    f.data.set(`/git/tags/${OLD}`, { object: { type: "commit", sha: API } });
    expect((await f.read()).lights[4]).toMatchObject({ state: "green", detail: expect.stringContaining(`API serves api-runtime ${API}; rollout age: 12 min`) });
    expect(f.tryGit).not.toHaveBeenCalledWith("merge-base", "--is-ancestor", API, API);
  });

  it.each(["/git/ref/tags/api-runtime", API_RUNS])
  ("unreadable %s is unknown, not green or red", async route => {
    const f = fixture();
    f.data.delete(route);
    const result = await f.read();
    expect(result.lights[route.includes("api-runtime") ? 4 : 3].state).toBe("unknown");
    expect(releaseLandingHold(result)).toBeNull();
    expect(f.warnings.length).toBeGreaterThan(0);
  });

  it("rejects malformed health JSON, a SPA fallback and a missing heartbeat endpoint", async () => {
    const f = fixture();
    f.publicData.set("https://skipwait.me/api/health", "<html>SPA</html>");
    f.publicData.delete("https://skipwait.me/api/health/jobs");
    const result = await f.read();
    expect(result.lights[4].state).toBe("unknown");
    expect(result.lights[5].state).toBe("unknown");
    expect(releaseLandingHold(result)).toBeNull();
  });

  it("paginates watchdog and incident issues, excludes PRs and catches a later-page incident", async () => {
    const f = fixture();
    f.data.set("/issues?state=open&labels=incident&per_page=100&page=1", Array.from({ length: 100 }, (_, i) => ({ ...issue(i + 1), pull_request: {} })));
    f.data.set("/issues?state=open&labels=incident&per_page=100&page=2", [issue(101)]);
    f.data.set("/issues?state=open&per_page=100&page=1", Array.from({ length: 100 }, (_, i) => issue(i + 1, "Other")));
    f.data.set("/issues?state=open&per_page=100&page=2", [issue(102, "SkipWait DOWN: synthetic fixture")]);
    const result = await f.read();
    expect(result.lights[5].state).toBe("red");
    expect(result.lights[6].detail).toBe("open incident issues: 1");
    expect(result.incidents).toEqual([102, 101]);
  });

  it("a later unreadable page cannot erase a confirmed incident", async () => {
    const f = fixture();
    f.data.set("/issues?state=open&labels=incident&per_page=100&page=1", Array.from({ length: 100 }, (_, i) => issue(i + 1)));
    const result = await f.read();
    expect(result.lights[6].state).toBe("red");
    expect(result.lights[6].detail).toBe("open incident issues: at least 100");
    expect(f.warnings.some(w => w.includes("incident issues unreadable"))).toBe(true);
  });

  it("an incomplete scan with no matching incidents is unknown, never a false zero", async () => {
    const f = fixture();
    f.data.set("/issues?state=open&labels=incident&per_page=100&page=1", Array.from({ length: 100 }, (_, i) => ({ ...issue(i + 1), pull_request: {} })));
    expect((await f.read()).lights[6].state).toBe("unknown");
  });

  it("a stale combined-status SHA is unknown rather than an authoritative failure", async () => {
    const f = fixture();
    f.data.set(`/commits/${WEB}/status?per_page=100`, { sha: OLD, statuses: [] });
    expect((await f.read()).lights[4].state).toBe("unknown");
  });

  it("a pending exact release verification is not a failed release", async () => {
    const f = fixture();
    f.data.set(`/commits/${WEB}/status?per_page=100`, { sha: WEB, statuses: [{ context: "release/verified", state: "pending", created_at: DATE, updated_at: DATE }] });
    expect((await f.read()).lights[4].state).toBe("unknown");
  });

  it("governance unknown cannot hide known failed heartbeats", async () => {
    const f = fixture();
    f.data.delete(`/commits/${WEB}/pulls?per_page=100`);
    f.publicData.set("https://skipwait.me/api/health/jobs", JSON.stringify({ ok: false }));
    const result = await f.read();
    expect(result.lights[1].state).toBe("unknown");
    expect(result.lights[5].state).toBe("red");
    expect(releaseLandingHold(result)?.lights).toEqual([6]);
  });
});

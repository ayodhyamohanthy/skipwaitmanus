// REL-release-verify-settle (D-551): pins the release-verify catch-up decision and its workflow on
// fixtures. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEPLOY_API_WORKFLOW,
  DEPLOY_WEB_WORKFLOW,
  activeDeployRun,
  expectedApiSha,
  expectedWebSha,
  isReleaseIncidentTitle,
} from "./releaseSmokeCore.mjs";
import {
  RELEASE_VERIFY_WORKFLOW,
  activeVerifyRun,
  decideVerifyCatchUp,
  latestReleaseVerified,
} from "./releaseVerifyCatchUp.mjs";

const WEB = "a".repeat(40);
const API = "b".repeat(40);
const OLD = "c".repeat(40);

const run = (over: Record<string, unknown> = {}) => ({
  id: 1,
  name: DEPLOY_WEB_WORKFLOW,
  head_branch: "main",
  head_sha: WEB,
  status: "completed",
  conclusion: "success",
  run_started_at: "2026-12-17T15:00:00Z",
  ...over,
});

/** The shape GET /repos/{repo}/commits/{sha}/status returns for one commit. */
const statusBody = (sha: string, statuses: Array<{ context?: string; state?: string; created_at?: string; description?: string }>) => ({
  sha,
  state: "pending",
  statuses: statuses.map(s => ({ context: "release/verified", state: "success", created_at: "2026-12-17T16:00:00Z", description: "", ...s })),
});

const base = {
  activeDeploy: null,
  activeVerify: null,
  expectedWebSha: WEB,
  expectedApiSha: API,
  webVerified: { state: "success", sha: WEB },
  apiVerified: { state: "success", sha: API },
};

describe("latestReleaseVerified", () => {
  it("returns the newest release/verified state on the exact commit", () => {
    expect(latestReleaseVerified(statusBody(WEB, [{ state: "failure", created_at: "2026-12-17T15:00:00Z" }, { state: "success", created_at: "2026-12-17T16:00:00Z" }]), WEB)).toEqual({ state: "success", sha: WEB });
    expect(latestReleaseVerified(statusBody(WEB, [{ state: "success", created_at: "2026-12-17T16:00:00Z" }, { state: "failure", created_at: "2026-12-17T17:00:00Z" }]), WEB)).toEqual({ state: "failure", sha: WEB });
    expect(latestReleaseVerified(statusBody(WEB, [{ state: "pending", created_at: "2026-12-17T16:00:00Z" }]), WEB)).toEqual({ state: "pending", sha: WEB });
  });

  it("ignores other status contexts and returns null when the context is absent", () => {
    expect(latestReleaseVerified(statusBody(WEB, [{ context: "ci/other", state: "success" }]), WEB)).toBeNull();
    expect(latestReleaseVerified(statusBody(WEB, []), WEB)).toBeNull();
  });

  it("refuses a body for another commit, junk or nothing", () => {
    expect(latestReleaseVerified(statusBody(OLD, [{ state: "success" }]), WEB)).toBeNull();
    expect(latestReleaseVerified({ statuses: [{ state: "success" }] }, WEB)).toBeNull();
    expect(latestReleaseVerified(null, WEB)).toBeNull();
    expect(latestReleaseVerified("not json", WEB)).toBeNull();
    expect(latestReleaseVerified(statusBody(WEB, [{ state: "success" }]), "")).toBeNull();
  });
});

describe("activeVerifyRun", () => {
  it("is a release-verify run that is queued, pending, waiting, requested or running", () => {
    for (const status of ["queued", "pending", "waiting", "requested", "in_progress"]) {
      expect(activeVerifyRun([run({ id: 7, name: RELEASE_VERIFY_WORKFLOW, status, conclusion: null })])).toMatchObject({ id: 7, status });
    }
  });

  it("ignores completed release-verify runs and other workflows", () => {
    expect(activeVerifyRun([run({ id: 8, name: RELEASE_VERIFY_WORKFLOW, status: "completed", conclusion: "success" })])).toBeNull();
    expect(activeVerifyRun([run({ id: 9, name: DEPLOY_WEB_WORKFLOW, status: "in_progress", conclusion: null })])).toBeNull();
    expect(activeVerifyRun([])).toBeNull();
  });
});

describe("decideVerifyCatchUp", () => {
  it("DEPLOY-web-own-target: checks a web target newer than the live API commit at its own SHAs", () => {
    // WEB is the web's own newest green merge; OLD is the older api-runtime commit. Neither side depends on
    // the other's position: the unverified side is the one verified, each by its own SHA.
    const olderApi = { ...base, expectedWebSha: WEB, expectedApiSha: OLD, apiVerified: { state: "success", sha: OLD } };
    expect(decideVerifyCatchUp({ ...olderApi, webVerified: null })).toMatchObject({ verify: true, notice: false, sha: WEB });
    expect(decideVerifyCatchUp({ ...olderApi, webVerified: { state: "success", sha: WEB } })).toMatchObject({ verify: false, sha: null });
    expect(decideVerifyCatchUp({ ...olderApi, webVerified: { state: "success", sha: WEB }, apiVerified: null })).toMatchObject({ verify: true, sha: OLD });
  });

  it("dispatches a verification when the settled live web SHA has no green release/verified status", () => {
    for (const webVerified of [null, { state: "failure", sha: WEB }, { state: "pending", sha: WEB }]) {
      expect(decideVerifyCatchUp({ ...base, webVerified })).toMatchObject({ verify: true, notice: false, sha: WEB });
    }
  });

  it("never verifies while any deploy run is queued or running", () => {
    for (const status of ["queued", "pending", "waiting", "requested", "in_progress"]) {
      const activeDeploy = { id: 12, name: DEPLOY_WEB_WORKFLOW, status };
      expect(decideVerifyCatchUp({ ...base, webVerified: null, activeDeploy })).toMatchObject({ verify: false, notice: false, sha: null, reason: expect.stringMatching(/waiting for deploys to settle/) });
    }
  });

  it("D-951: verifies while a deploy is queued or running when the live web and API equal the expected heads", () => {
    for (const status of ["queued", "pending", "waiting", "requested", "in_progress"]) {
      const activeDeploy = { id: 12, name: DEPLOY_WEB_WORKFLOW, status };
      expect(decideVerifyCatchUp({ ...base, webVerified: null, activeDeploy, liveWebSha: WEB, liveApiSha: API })).toMatchObject({ verify: true, notice: false, sha: WEB });
    }
    const activeApi = { id: 13, name: DEPLOY_API_WORKFLOW, status: "in_progress" };
    expect(decideVerifyCatchUp({ ...base, apiVerified: null, activeDeploy: activeApi, liveWebSha: WEB, liveApiSha: API })).toMatchObject({ verify: true, sha: API });
  });

  it("D-951: keeps waiting when the live SHAs are ahead of or behind the expected heads", () => {
    const activeDeploy = { id: 12, name: DEPLOY_WEB_WORKFLOW, status: "in_progress" };
    for (const live of [{ liveWebSha: OLD, liveApiSha: API }, { liveWebSha: WEB, liveApiSha: OLD }, { liveWebSha: null, liveApiSha: API }, { liveWebSha: WEB, liveApiSha: null }]) {
      expect(decideVerifyCatchUp({ ...base, webVerified: null, activeDeploy, ...live })).toMatchObject({ verify: false, notice: false, sha: null, reason: expect.stringMatching(/waiting for deploys to settle/) });
    }
  });

  it("D-951: a settled live release still waits for an active verification and skips when already green", () => {
    const activeDeploy = { id: 12, name: DEPLOY_WEB_WORKFLOW, status: "in_progress" };
    expect(decideVerifyCatchUp({ ...base, webVerified: null, activeDeploy, activeVerify: { id: 3, status: "in_progress" }, liveWebSha: WEB, liveApiSha: API })).toMatchObject({ verify: false, reason: expect.stringMatching(/Release verify run 3/) });
    expect(decideVerifyCatchUp({ ...base, activeDeploy, liveWebSha: WEB, liveApiSha: API })).toMatchObject({ verify: false, reason: expect.stringMatching(/already has green release\/verified/) });
  });

  it("skips while a release-verify run is already queued or running (one verification at a time)", () => {
    expect(decideVerifyCatchUp({ ...base, webVerified: null, activeVerify: { id: 3, status: "in_progress" } })).toMatchObject({ verify: false, notice: false, sha: null, reason: expect.stringMatching(/Release verify run 3 is in_progress/) });
  });

  it("skips when the live web and API SHAs already have green release/verified status", () => {
    expect(decideVerifyCatchUp(base)).toMatchObject({ verify: false, notice: false, sha: null, reason: expect.stringMatching(/already has green release\/verified/) });
  });

  it("REL-web-target-verify: verifies at the deployed web target, not the run head", () => {
    const TARGET = "d".repeat(40);
    const webHead = "e".repeat(40);
    expect(decideVerifyCatchUp({ ...base, expectedWebSha: TARGET, webVerified: null })).toMatchObject({ verify: true, sha: TARGET });
    expect(decideVerifyCatchUp({ ...base, expectedWebSha: TARGET, webVerified: { state: "success", sha: TARGET } })).toMatchObject({ verify: false });
    expect(decideVerifyCatchUp({ ...base, expectedWebSha: TARGET, webVerified: { state: "success", sha: webHead } })).toMatchObject({ verify: true, sha: TARGET });
  });

  it("skips when web and API are the same commit with one green status", () => {
    expect(decideVerifyCatchUp({ ...base, expectedApiSha: WEB, apiVerified: null })).toMatchObject({ verify: false, reason: expect.stringMatching(/already has green/) });
  });

  it("re-verifies the API SHA when the web is green but the live API SHA has no green status", () => {
    expect(decideVerifyCatchUp({ ...base, apiVerified: null })).toMatchObject({ verify: true, sha: API, reason: expect.stringMatching(/live API/) });
    expect(decideVerifyCatchUp({ ...base, apiVerified: { state: "failure", sha: API } })).toMatchObject({ verify: true, sha: API });
    expect(decideVerifyCatchUp({ ...base, apiVerified: { state: "pending", sha: API } })).toMatchObject({ verify: true, sha: API });
  });

  it("skips with a notice when an expected live SHA cannot be found", () => {
    expect(decideVerifyCatchUp({ ...base, expectedWebSha: null })).toMatchObject({ verify: false, notice: true, reason: expect.stringMatching(/no successful Deploy Web run/) });
    expect(decideVerifyCatchUp({ ...base, expectedApiSha: null })).toMatchObject({ verify: false, notice: true, reason: expect.stringMatching(/api-runtime/) });
  });

  it("checks in a fixed order: an active deploy beats an active verify, which beats a missing SHA", () => {
    const all = { ...base, webVerified: null, activeDeploy: { id: 5, name: DEPLOY_API_WORKFLOW, status: "in_progress" }, activeVerify: { id: 6, status: "queued" }, expectedWebSha: null };
    expect(decideVerifyCatchUp(all).reason).toMatch(/waiting for deploys to settle/);
    expect(decideVerifyCatchUp({ ...all, activeDeploy: null }).reason).toMatch(/Release verify run 6/);
    expect(decideVerifyCatchUp({ ...all, activeDeploy: null, activeVerify: null }).reason).toMatch(/no successful Deploy Web run/);
  });
});

describe("the existing planner runs the catch-up decision on the same expected SHAs", () => {
  const tag = `${API}\trefs/tags/api-runtime\n`;
  it("reads the live web from the newest successful Deploy Web run and the API from api-runtime", () => {
    const runs = [
      run({ id: 20, head_sha: OLD, run_started_at: "2026-12-17T15:00:00Z" }),
      run({ id: 21, head_sha: WEB, run_started_at: "2026-12-17T16:00:00Z" }),
      run({ id: 22, name: DEPLOY_API_WORKFLOW, head_sha: API, status: "in_progress", conclusion: null, run_started_at: "2026-12-17T17:00:00Z" }),
    ];
    expect(expectedWebSha(runs)).toBe(WEB);
    expect(expectedApiSha(tag)).toBe(API);
    expect(activeDeployRun(runs)).toMatchObject({ id: 22, status: "in_progress" });
    expect(decideVerifyCatchUp({ ...base, webVerified: null, activeDeploy: activeDeployRun(runs) })).toMatchObject({ verify: false });
  });

  it("leaves the incident rules untouched: the catch-up only dispatches and never marks or closes", () => {
    expect(isReleaseIncidentTitle("Release not verified: aaaaaaaa")).toBe(true);
  });
});

const workflowText = (file: string) => readFileSync(`.github/workflows/${file}`, "utf8");
const nameLine = (text: string) => /^name:\s*(.+)$/m.exec(text)?.[1]?.trim();

describe("release-verify-catch-up.yml", () => {
  const wf = workflowText("release-verify-catch-up.yml");
  const verify = workflowText("release-verify.yml");

  it("listens to both deploy workflows and CI completing on main", () => {
    const listed = /workflows:\s*\[([^\]]*)\]/.exec(wf)?.[1] ?? "";
    const names = [...listed.matchAll(/"([^"]+)"/g)].map(match => match[1]);
    expect(names.sort()).toEqual([nameLine(workflowText("deploy-api.yml")), nameLine(workflowText("deploy-pages.yml")), "CI"].sort());
    expect(wf).toMatch(/workflow_run:[\s\S]*types:\s*\[completed\][\s\S]*branches:\s*\[main\]/);
  });

  it("can read runs and statuses and dispatch Release verify, nothing more", () => {
    expect(wf).toMatch(/^permissions:\n {2}contents: read\n {2}actions: write\n {2}statuses: read$/m);
    for (const m of wf.matchAll(/secrets\.([A-Z_]+)/g)) expect(m[1]).toBe("GITHUB_TOKEN");
    expect(wf).not.toMatch(/wrangler|CLOUDFLARE_|require-green-release/);
  });

  it("lets the newest completion decide", () => {
    // DEPLOY-head-keyed-catch-up (28 Dec 2026): the group carries the head, for the same measured reason as the
    // deploy catch-ups - surface-keyed, an arrival for one head cancelled the run deciding another, so the replay
    // that followed re-decided it (28 Dec 2026: eight Release verify catch-up runs for one head, none for that
    // head's own CI). D-865 still stops one head being decided twice, and now the completed decision survives.
    expect(wf).toMatch(/^concurrency:\n {2}group: release-verify-catch-up-\$\{\{ github\.event\.workflow_run\.head_sha \|\| github\.sha \}\}\n {2}cancel-in-progress: true$/m);
  });

  it("decides with the module, then dispatches Release verify on main with the unverified SHA", () => {
    expect(wf).toMatch(/run: node scripts\/releaseVerifyCatchUp\.mjs >> "\$GITHUB_OUTPUT"/);
    expect(wf).toMatch(/if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.verify == 'true'\n {8}env:[\s\S]*?run: gh workflow run release-verify\.yml --ref main -f sha="\$SHA"\s*$/);
    const dispatch = wf.split("\n").filter(l => /gh workflow run/.test(l));
    expect(dispatch).toEqual(['        run: gh workflow run release-verify.yml --ref main -f sha="$SHA"']);
    expect(wf).not.toMatch(/reset_reviewer_passwords|--raw-field|statuses\/|gh api/);
  });
  it("keeps one if key on the dispatch step, combining the once-per-head skip and the owed check (D-900)", () => {
    // Two `if:` keys in one step is invalid YAML: GitHub refused every catch-up run as a workflow file issue.
    const step = wf.slice(wf.indexOf("- name: Dispatch Release verify on main"));
    expect(step.match(/^ {8}if:/gm)).toHaveLength(1);
    expect(step).toMatch(/^ {8}if: steps\.once\.outputs\.skip != 'true' && steps\.owed\.outputs\.verify == 'true'$/m);
  });

  it("never smokes, marks or closes itself: the dispatched release-verify run does", () => {
    expect(wf).not.toMatch(/release-smoke\.mjs|gh issue|gh api .*statuses/);
    expect(verify).toContain("release/verified");
  });

  it("names the workflow it dispatches exactly as release-verify.yml is named", () => {
    expect(RELEASE_VERIFY_WORKFLOW).toBe(nameLine(verify));
  });
});

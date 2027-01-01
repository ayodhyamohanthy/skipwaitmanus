// @vitest-environment node
// QA-deploy-settle (D-240, D-409, issue #3278): live QA must wait for an active Deploy API / Deploy Web run on
// main before capturing, because a Pages rollout replaces the HTML and hashed assets mid-run (404 chunks, no
// Account menu). The wait is bounded and never blocks the QA run on a read failure.
import { readFileSync } from "node:fs";
import path from "node:path";
import { parsers } from "prettier/plugins/yaml";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { activeDeployRuns, PROPAGATION_GRACE_MS, settleDecision, settleOutput, waitForDeploys, WAIT_MAX_MS } from "./liveQaWaitForDeploys.mjs";

const root = path.resolve(__dirname, "..");
type YamlNode = { type: string; value?: string; children?: YamlNode[] };
const workflowStepSchema = z.object({
  name: z.string().optional(), id: z.string().optional(), run: z.string().optional(), if: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
});
const workflowJobSchema = z.object({
  permissions: z.record(z.string(), z.string()), "timeout-minutes": z.string(), steps: z.array(workflowStepSchema),
});
type WorkflowStep = z.infer<typeof workflowStepSchema>;
type WorkflowJob = z.infer<typeof workflowJobSchema>;

/** Read the pinned YAML parser's mapping/sequence nodes; comments never become fields. */
function yamlValue(node?: YamlNode): unknown {
  if (!node) return undefined;
  const children = node.children ?? [];
  if (node.type === "mapping" || node.type === "flowMapping") {
    return Object.fromEntries(children.map(item => {
      const [key, value] = item.children ?? [];
      return [String(yamlValue(key)), yamlValue(value)];
    }));
  }
  if (node.type === "sequence" || node.type === "flowSequence") return children.map(yamlValue);
  if (node.type === "document") return yamlValue(children.find(child => child.type === "documentBody"));
  return node.value ?? yamlValue(children[0]);
}

const parseYaml = parsers.yaml.parse as (text: string) => YamlNode;
const WORKFLOW = z.object({ jobs: z.record(z.string(), z.unknown()) }).parse(yamlValue(
  parseYaml(readFileSync(path.join(root, ".github/workflows/live-qa.yml"), "utf8")),
));
const SETTLED_JOBS = [
  { job: "live-qa", capture: "Sign in and capture", command: "node scripts/live-qa-signed-in.mjs", bugs: "File bugs for failures" },
  { job: "a11y", capture: "Scan accessibility and walk with the keyboard", command: "node scripts/live-qa-a11y.mjs", bugs: "File accessibility bugs" },
  { job: "network", capture: "Measure slow-network and offline journeys", command: "node scripts/live-qa-network.mjs", bugs: "File network bugs" },
  { job: "referrer-journey", capture: "Drive the referrer journey", command: "pnpm exec tsx scripts/live-qa-referrer-journey.mjs", bugs: "File referrer journey bugs" },
] as const;

const run = (overrides: Record<string, unknown> = {}) => ({
  id: 1, name: "Deploy Web (Cloudflare Pages)", status: "in_progress", head_branch: "main", ...overrides,
});

function workflowJob(name: string): WorkflowJob {
  const job = WORKFLOW.jobs[name];
  if (!job) throw new Error(`job ${name} not found in live-qa.yml`);
  return workflowJobSchema.parse(job);
}

function workflowStep(job: string, name: string): WorkflowStep {
  const step = workflowJob(job).steps.find(candidate => candidate.name === name);
  if (!step) throw new Error(`step ${job}/${name} not found in live-qa.yml`);
  return step;
}

describe("live QA deploy settle", () => {
  it("waits only for active deploy runs on main", () => {
    expect(activeDeployRuns([
      run({ id: 1, status: "in_progress" }),
      run({ id: 2, name: "Deploy API (Cloudflare Containers)", status: "queued" }),
      run({ id: 3, status: "completed", conclusion: "success" }),
      run({ id: 4, status: "in_progress", head_branch: "agent/queue/x" }),
      run({ id: 5, name: "CI", status: "in_progress" }),
    ]).map(item => item.id)).toEqual([1, 2]);
    expect(settleDecision([run({ status: "completed" }), run({ name: "CI", status: "in_progress" })])).toEqual({ wait: false, reason: "no active deploy run on main" });
    expect(settleDecision([run({ id: 9, status: "queued" })])).toMatchObject({ wait: true });
  });

  it("waits for a just-finished deploy's hashed assets to propagate before it proceeds (issue #3366)", () => {
    const finishedAt = Date.parse("2026-12-18T18:41:05Z");
    const finished = run({ id: 8, status: "completed", conclusion: "success", updated_at: new Date(finishedAt).toISOString() });
    const ready = settleDecision([finished], finishedAt + 40_000);
    expect(ready).toMatchObject({ wait: true });
    expect(ready.reason).toMatch(/Deploy Web \(Cloudflare Pages\) completed 40s ago.*propagat/i);
    expect(settleDecision([finished], finishedAt + PROPAGATION_GRACE_MS)).toEqual({ wait: false, reason: "no active deploy run on main" });
    // Only Deploy API / Deploy Web on main count; a finished CI run or another branch's deploy never delays capture.
    const now = finishedAt + 40_000;
    expect(settleDecision([run({ id: 9, name: "CI", status: "completed", updated_at: new Date(now).toISOString() })], now)).toEqual({ wait: false, reason: "no active deploy run on main" });
    expect(settleDecision([run({ id: 10, status: "completed", head_branch: "agent/bug/x", updated_at: new Date(now).toISOString() })], now)).toEqual({ wait: false, reason: "no active deploy run on main" });
  });

  it("keeps polling through the propagation grace after a deploy finishes", async () => {
    const finishedAt = Date.parse("2026-12-18T18:41:05Z");
    const finished = run({ id: 11, status: "completed", conclusion: "success", updated_at: new Date(finishedAt).toISOString() });
    const fetchImpl = vi.fn(async (url: string) => {
      const body = url.includes("deploy-api.yml") ? { workflow_runs: [] } : { workflow_runs: [finished] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    let clock = finishedAt;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const logs: string[] = [];
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 300_000,
      log: line => logs.push(String(line)),
    });
    expect(result).toEqual({ waited: true, reason: "no active deploy run on main" });
    expect(sleep).toHaveBeenCalledTimes(PROPAGATION_GRACE_MS / 10_000);
    expect(logs.some(line => line.includes("propagat"))).toBe(true);
  });

  it("skips capture at the bound when the propagation grace never elapses", async () => {
    const finishedAt = Date.parse("2026-12-18T18:41:05Z");
    const finished = run({ id: 12, status: "completed", conclusion: "success", updated_at: new Date(finishedAt).toISOString() });
    const fetchImpl = vi.fn(async (url: string) => {
      const body = url.includes("deploy-api.yml") ? { workflow_runs: [] } : { workflow_runs: [finished] };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    let clock = finishedAt;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const bounded = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 60_000, log: () => undefined,
    });
    expect(bounded).toEqual({ waited: true, reason: "timeout" });
    expect(settleOutput(bounded)).toBe("settled=false\n");
  });

  it("waits until the active deploy finishes, then proceeds", async () => {
    const responses = [
      [run({ id: 7, status: "in_progress" })],
      [run({ id: 7, status: "in_progress" })],
      [run({ id: 7, status: "completed", conclusion: "success" })],
    ];
    const fetchImpl = vi.fn(async (url: string) => {
      // D-848 probes the live release while a deploy is active; this fixture's live API answers not-ready.
      if (!url.includes("deploy-api.yml") && !url.includes("deploy-pages.yml")) {
        return new Response(JSON.stringify({ ok: false, state: "restarting" }), { status: 503 });
      }
      const body = url.includes("deploy-api.yml") ? { workflow_runs: [] } : { workflow_runs: responses.shift() ?? [] };
      return new Response(JSON.stringify(body), { status: 200 });
    });
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const log = vi.fn();
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 60_000, log,
    });
    expect(result).toEqual({ waited: true, reason: "no active deploy run on main" });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.some(([line]) => String(line).includes("waiting"))).toBe(true);
  });

  it("proceeds after the bound when a deploy never settles, and when the API is unreadable", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ workflow_runs: [run({ id: 3, status: "in_progress" })] }), { status: 200 }));
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const bounded = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 30_000, log: () => undefined,
    });
    expect(bounded).toEqual({ waited: true, reason: "timeout" });
    expect(sleep).toHaveBeenCalledTimes(3);

    const failing = vi.fn(async () => new Response("nope", { status: 403 }));
    const unreadable = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: failing as unknown as typeof fetch, sleep: vi.fn(), now: () => 0, log: () => undefined,
    });
    expect(unreadable).toEqual({ waited: false, reason: "unreadable" });
  });

  it("runs before every capture including the referrer journey with actions: read", () => {
    for (const { job, capture, command } of SETTLED_JOBS) {
      const config = workflowJob(job);
      expect(config.permissions, `${job} permissions`).toMatchObject({ contents: "read", issues: "write", actions: "read" });
      const settle = workflowStep(job, "Wait for deploys to settle");
      const drive = workflowStep(job, capture);
      expect(settle.run, `${job} settle command`).toBe("node scripts/liveQaWaitForDeploys.mjs");
      expect(drive.run, `${job} capture command`).toBe(command);
      expect(config.steps.findIndex(step => step.name === settle.name), `${job} waits before capture`).toBeLessThan(config.steps.findIndex(step => step.name === drive.name));
    }
  });

  it("binds every settle step including the referrer journey to its output and GitHub read token", () => {
    for (const { job } of SETTLED_JOBS) {
      expect(workflowStep(job, "Wait for deploys to settle"), `${job} settle contract`).toMatchObject({
        id: "settle",
        env: { GH_TOKEN: "${{ github.token }}" },
        run: "node scripts/liveQaWaitForDeploys.mjs",
      });
    }
  });

  it("emits settled=true only when no deploy is still active at the wait bound", () => {
    expect(settleOutput({ waited: true, reason: "no active deploy run on main" })).toBe("settled=true\n");
    expect(settleOutput({ waited: false, reason: "unreadable" })).toBe("settled=true\n");
    expect(settleOutput({ waited: true, reason: "timeout" })).toBe("settled=false\n");
  });

  it("logs the active run and skips capture cleanly at the bound instead of proceeding mid-deploy", async () => {
    const logs: string[] = [];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ workflow_runs: [run({ id: 42, name: "Deploy API (Cloudflare Containers)", status: "in_progress" })] }), { status: 200 }));
    let clock = 0;
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async (ms: number) => { clock += ms; },
      now: () => clock,
      pollMs: 10_000,
      maxMs: 20_000,
      log: (line: unknown) => logs.push(String(line)),
    });
    expect(result).toEqual({ waited: true, reason: "timeout" });
    expect(logs.some(line => line.includes("skipping capture") && line.includes("run 42") && line.includes("Deploy API (Cloudflare Containers)"))).toBe(true);
  });

  it("sizes every settle-step job for the wait bound plus setup and the worst measured capture", () => {
    // 15 min wait + ~1 min setup + worst measured capture (10 min, including the 9m04s referrer journey).
    for (const { job } of SETTLED_JOBS) {
      expect(Number(workflowJob(job)["timeout-minutes"]), `${job} timeout-minutes`).toBeGreaterThanOrEqual(Math.max(30, WAIT_MAX_MS / 60_000 + 11));
    }
  });

  it("gates every capture including the referrer journey on the settle step's settled output", () => {
    for (const { job, capture } of SETTLED_JOBS) {
      expect(workflowStep(job, capture).if, `${job} capture condition`).toContain("steps.settle.outputs.settled == 'true'");
    }
    expect(workflowStep("referrer-journey", "Drive the referrer journey").if).toBe("${{ steps.settle.outputs.settled == 'true' }}");
  });

  it("never files bug issues from a cancelled QA job including the referrer journey", () => {
    for (const { job, bugs } of SETTLED_JOBS) {
      const step = workflowStep(job, bugs);
      expect(step.if, `${job}/${bugs}`).toContain("always() && job.status != 'cancelled'");
      expect(step.run).toContain("scripts/qa-file-bugs.mjs");
    }
    expect(workflowStep("referrer-journey", "File referrer journey bugs").if).toBe("${{ always() && job.status != 'cancelled' && steps.settle.outputs.settled != 'false' }}");
  });

  it("never files a run:no-summary bug when the settle bound cleanly skipped capture (issue #3372)", () => {
    for (const { job, bugs } of SETTLED_JOBS) {
      const step = workflowStep(job, bugs);
      expect(step.if, `${job}/${bugs} must not file when settled=false`).toContain("steps.settle.outputs.settled != 'false'");
      expect(step.run).toContain("scripts/qa-file-bugs.mjs");
    }
    // A genuine crash or timeout after settle still files, because only an explicit settled=false skips it.
    expect(settleOutput({ waited: true, reason: "timeout" })).toBe("settled=false\n");
  });
});

// BUG-3365: a Pages deployment can report success and serve the new HTML before every lazy chunk answers 200,
// so live QA started right after the deploy and failed /ask and /settings with 404 GoalVerifiedMark chunk, no
// Account menu. The settle wait must also wait for the deployed release's assets.
describe("live QA deploy settle after the deploy finishes (BUG-3365)", () => {
  const ORIGIN = "https://skipwait.me";
  const HTML = '<!doctype html><html><head><meta name="git-commit" content="ee796253"></head><body><script type="module" src="/assets/index-Entry.js"></script></body></html>';
  const ENTRY = 'const chunks = ["assets/Ask-D3XtMAH9.js","assets/GoalVerifiedMark-CcON_A1a.js"];';
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

  const liveFetch = (options: { goalStatus?: () => number; originFails?: boolean; deployStatus?: () => string } = {}) => vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("deploy-api.yml")) return json({ workflow_runs: [] });
    if (url.includes("deploy-pages.yml")) return json({ workflow_runs: [run({ id: 42, status: options.deployStatus?.() ?? "completed", conclusion: "success" })] });
    if (options.originFails) throw new Error("origin unreachable");
    if (url === `${ORIGIN}/`) return new Response(HTML, { status: 200 });
    if (url.endsWith("/assets/index-Entry.js")) return new Response(ENTRY, { status: 200 });
    if (url.endsWith("/assets/Ask-D3XtMAH9.js")) return new Response("", { status: 200 });
    if (url.endsWith("/assets/GoalVerifiedMark-CcON_A1a.js")) return new Response("", { status: options.goalStatus?.() ?? 200 });
    throw new Error(`unexpected fetch ${url}`);
  });

  it("waits after the deploy finishes while a lazy chunk referenced by the entry bundle answers 404", async () => {
    let goalPolls = 0;
    let deployStatus = "in_progress";
    const fetchImpl = liveFetch({
      goalStatus: () => { goalPolls += 1; return goalPolls === 1 ? 404 : 200; },
      deployStatus: () => { const current = deployStatus; deployStatus = "completed"; return current; },
    });
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const log = vi.fn();
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 60_000, log,
    });
    expect(goalPolls).toBe(2);
    expect(result).toEqual({ waited: true, reason: "no active deploy run on main" });
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.some(([line]) => String(line).includes("GoalVerifiedMark") && String(line).includes("404"))).toBe(true);
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).endsWith("/assets/GoalVerifiedMark-CcON_A1a.js")).length).toBe(2);
  });

  it("declares settled=false at the bound while a live chunk keeps answering 404", async () => {
    const fetchImpl = liveFetch({ goalStatus: () => 404 });
    let clock = 0;
    const logs: string[] = [];
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep: async (ms: number) => { clock += ms; }, now: () => clock,
      pollMs: 10_000, maxMs: 20_000, log: (line: unknown) => logs.push(String(line)),
    });
    expect(result).toEqual({ waited: true, reason: "timeout" });
    expect(settleOutput(result)).toBe("settled=false\n");
    expect(logs.some(line => line.includes("GoalVerifiedMark") && line.includes("skipping capture"))).toBe(true);
  });

  it("proceeds when the live origin cannot be read, like a GitHub read failure", async () => {
    const fetchImpl = liveFetch({ originFails: true });
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fetchImpl as unknown as typeof fetch, sleep: vi.fn(), now: () => 0, log: () => undefined,
    });
    expect(result).toEqual({ waited: false, reason: "no active deploy run on main" });
  });
});

// D-848 (QA-scheduled-capture-starvation): with main deploying continuously an active deploy run is always present,
// so the 15-minute bound expired on every scheduled run and every capture was skipped. A ready live release whose
// assets answer 200 settles even while a newer deploy run is active on main.
describe("D-848: a ready live release settles while main is still deploying", () => {
  const ORIGIN = "https://skipwait.me";
  const API_SHA = "a".repeat(40);
  const WEB_SHA = "b".repeat(40);
  const HTML = `<!doctype html><html><head><meta name="git-commit" content="${WEB_SHA}"></head><body><script type="module" src="/assets/index-Entry.js"></script></body></html>`;
  const ENTRY = 'const chunks = ["assets/Ask-D3XtMAH9.js"];';
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const ACTIVE_API = run({ id: 902, name: "Deploy API (Cloudflare Containers)", status: "in_progress" });
  const ACTIVE_WEB = run({ id: 901, status: "queued" });

  const fixture = (options: { health?: () => Response; chunkStatus?: () => number; html?: string } = {}) => vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("deploy-api.yml")) return json({ workflow_runs: [ACTIVE_API] });
    if (url.includes("deploy-pages.yml")) return json({ workflow_runs: [ACTIVE_WEB] });
    if (url === `${ORIGIN}/api/health/ready`) return options.health?.() ?? json({ ok: true, state: "ready", service: "skipwait-api", commitSha: API_SHA });
    if (url === `${ORIGIN}/`) return new Response(options.html ?? HTML, { status: 200 });
    if (url.endsWith("/assets/index-Entry.js")) return new Response(ENTRY, { status: 200 });
    if (url.endsWith("/assets/Ask-D3XtMAH9.js")) return new Response("", { status: options.chunkStatus?.() ?? 200 });
    throw new Error(`unexpected fetch ${url}`);
  });

  it("proceeds on a ready live release whose assets answer 200 even while a deploy run is active on main", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const logs: string[] = [];
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fixture() as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 60_000,
      log: (line: unknown) => logs.push(String(line)),
    });
    expect(result.waited).toBe(false);
    expect(result.reason).toMatch(/live release.*ready/i);
    expect(result.reason).toContain(API_SHA.slice(0, 8));
    expect(result.reason).toContain(WEB_SHA.slice(0, 8));
    expect(settleOutput(result)).toBe("settled=true\n");
    expect(sleep).not.toHaveBeenCalled();
    expect(logs.some(line => /settle:.*live release.*ready/i.test(line))).toBe(true);
  });

  it("keeps waiting while the ready release's assets answer 404, then skips at the bound", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const logs: string[] = [];
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fixture({ chunkStatus: () => 404 }) as unknown as typeof fetch, sleep, now: () => clock, pollMs: 10_000, maxMs: 20_000,
      log: (line: unknown) => logs.push(String(line)),
    });
    expect(result).toEqual({ waited: true, reason: "timeout" });
    expect(settleOutput(result)).toBe("settled=false\n");
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(logs.some(line => line.includes("Ask-D3XtMAH9") && line.includes("404"))).toBe(true);
  });

  it("keeps waiting while /api/health/ready is not ready, then skips at the bound", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fixture({ health: () => json({ ok: false, state: "restarting" }) }) as unknown as typeof fetch,
      sleep, now: () => clock, pollMs: 10_000, maxMs: 20_000, log: () => undefined,
    });
    expect(result).toEqual({ waited: true, reason: "timeout" });
    expect(settleOutput(result)).toBe("settled=false\n");
  });

  it("keeps waiting while the live web release identity is missing, then skips at the bound", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const result = await waitForDeploys({ GITHUB_REPOSITORY: "owner/repo", GH_TOKEN: "t" }, {
      fetchImpl: fixture({ html: "<!doctype html><html><body>no release meta</body></html>" }) as unknown as typeof fetch,
      sleep, now: () => clock, pollMs: 10_000, maxMs: 20_000, log: () => undefined,
    });
    expect(result).toEqual({ waited: true, reason: "timeout" });
  });
});

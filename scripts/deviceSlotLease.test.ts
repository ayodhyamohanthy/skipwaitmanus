// @vitest-environment node
// BUG-8179: the post-deploy journeys (live-qa-devices-live.yml), the device route matrix (device-matrix.yml) and the
// manual real-device lane (live-qa-devices.yml) all open BrowserStack sessions on the account's single parallel
// session. On 2 Jan 2027 both workflows were started by the same Deploy Web completion (04:37:58Z): matrix run
// 53249207161 held the slot from 04:40:59Z, journeys run 53249207081 reached its device phase at 05:03:54Z and failed
// 05:24:01Z with "browserType.connect: Timeout 240000ms exceeded" and no provider build. A manual journeys dispatch
// 53249154902 was live at the same time too. This test pins the one serialisation point (the shared device-slot lease)
// the three workflows must take before any provider contact, and the journey-priority rule the matrix obeys.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEVICE_SLOT_DEFERRED,
  DEVICE_SLOT_LEASE_REF,
  DEVICE_SLOT_LEASE_TAG,
  DEVICE_SLOT_LEASE_TTL_MS,
  DEVICE_SLOT_MATRIX_WAIT_MS,
  DEVICE_SLOT_POLL_MS,
  DEVICE_SLOT_RATE_LIMIT_MAX_SLEEP_MS,
  DEVICE_SLOT_PRIORITY_JOURNEYS,
  DEVICE_SLOT_PRIORITY_MATRIX,
  deviceSlotBlocks,
  journeyRunState,
  matrixSlotBlocker,
  matrixWaitDecision,
  parseDeviceSlotHolder,
  parseDeviceSlotRefSha,
  rateLimitResumeAtMs,
  setSlotSleepForTest,
  slotGitHubRequest,
  slotHolderConcluded,
} from "./deviceSlotLease.mjs";

const root = path.resolve(__dirname, "..");
const readWorkflow = (name: string) => readFileSync(path.join(root, ".github/workflows", name), "utf8");
const LIVE = readWorkflow("live-qa-devices-live.yml");
const MATRIX = readWorkflow("device-matrix.yml");
const MANUAL = readWorkflow("live-qa-devices.yml");

const jobsBody = (yaml: string) => yaml.slice(yaml.indexOf("\njobs:\n"));
function jobSection(yaml: string, name: string): string {
  const body = jobsBody(yaml).slice(1);
  const start = body.indexOf(`  ${name}:\n`);
  if (start < 0) return "";
  const rest = body.slice(start);
  const next = rest.slice(1).search(/\n {2}[a-z0-9-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const ACQUIRE_JOB = "device-slot-lease";
const RELEASE_JOB = "device-slot-lease-release";
const JOURNEYS_ACQUIRE = `node scripts/deviceSlotLease.mjs --device-slot acquire --priority ${DEVICE_SLOT_PRIORITY_JOURNEYS}`;
const MATRIX_ACQUIRE = `node scripts/deviceSlotLease.mjs --device-slot acquire --priority ${DEVICE_SLOT_PRIORITY_MATRIX}`;
const RELEASE = "node scripts/deviceSlotLease.mjs --device-slot release";

const WORKFLOWS = [
  { name: "live-qa-devices-live.yml", yaml: LIVE, priority: DEVICE_SLOT_PRIORITY_JOURNEYS, acquire: JOURNEYS_ACQUIRE, providerJob: "devices", providerStep: "Resolve the devices and refuse the run when the plan cannot take it for free" },
  { name: "device-matrix.yml", yaml: MATRIX, priority: DEVICE_SLOT_PRIORITY_MATRIX, acquire: MATRIX_ACQUIRE, providerJob: "matrix", providerStep: "Every route on the iPhone and iPad devices" },
  { name: "live-qa-devices.yml", yaml: MANUAL, priority: DEVICE_SLOT_PRIORITY_JOURNEYS, acquire: JOURNEYS_ACQUIRE, providerJob: "devices", providerStep: "Run both devices on BrowserStack" },
];

describe("the real-device workflows share one BrowserStack slot (BUG-8179 contract)", () => {
  for (const workflow of WORKFLOWS) {
    it(`${workflow.name} takes the shared device-slot lease before any provider contact and releases it always`, () => {
      const { yaml, acquire, providerJob, providerStep } = workflow;
      const acquireJob = jobSection(yaml, ACQUIRE_JOB);
      const releaseJob = jobSection(yaml, RELEASE_JOB);
      const provider = jobSection(yaml, providerJob);

      // One acquire job with the lease script and the workflow's own priority.
      expect(acquireJob, `${workflow.name} ${ACQUIRE_JOB}`).toContain(acquire);
      expect(acquireJob, `${workflow.name} ${ACQUIRE_JOB}`).toContain(`id: slot`);
      expect(acquireJob, `${workflow.name} ${ACQUIRE_JOB}`).toMatch(/contents: write/);
      expect(acquireJob, `${workflow.name} ${ACQUIRE_JOB}`).toContain("outputs:\n      acquired: ${{ steps.slot.outputs.acquired }}");

      // The job that opens provider sessions waits for that acquire job and is gated on the slot being held.
      expect(provider, `${workflow.name} ${providerJob}`).toContain('needs.device-slot-lease.outputs.acquired == \'true\'');
      expect(provider, `${workflow.name} ${providerJob}`).toMatch(new RegExp(`needs: (\\[[^\\]]*\\b${ACQUIRE_JOB}\\b[^\\]]*\\]|${ACQUIRE_JOB})`));

      // The lease is taken before the first provider-contact step, never after.
      expect(yaml.indexOf(acquire), `${workflow.name} acquire order`).toBeGreaterThan(0);
      expect(yaml.indexOf(providerStep), `${workflow.name} provider step`).toBeGreaterThan(0);
      expect(yaml.indexOf(acquire), `${workflow.name} acquire before provider contact`).toBeLessThan(yaml.indexOf(providerStep));
      expect(yaml.indexOf(acquire), `${workflow.name} acquire before provider secrets`).toBeLessThan(yaml.indexOf("BROWSERSTACK_ACCESS_KEY"));

      // The release job runs even when the device job failed, and only when this run actually acquired the lease.
      expect(releaseJob, `${workflow.name} ${RELEASE_JOB}`).toContain(RELEASE);
      expect(releaseJob, `${workflow.name} ${RELEASE_JOB}`).toContain("if: always()");
      expect(releaseJob, `${workflow.name} ${RELEASE_JOB}`).toContain("needs.device-slot-lease.outputs.acquired == 'true'");
      expect(releaseJob, `${workflow.name} ${RELEASE_JOB}`).toContain(providerJob);
      expect(releaseJob, `${workflow.name} ${RELEASE_JOB}`).toMatch(/contents: write/);
    });
  }

  it("pins the matrix to yield to the journeys through the lease priority", () => {
    // The journeys are the release proof; the matrix asks the script for the matrix priority and waits while a journey
    // run is in flight or holds the lease. It used to defer here - `deferred (slot busy)`, job success - and that is
    // the shape MATRIX-WAITS removed: a skipped matrix job inside a green run.
    expect(MATRIX).toContain(MATRIX_ACQUIRE);
    expect(LIVE).toContain(JOURNEYS_ACQUIRE);
    expect(MANUAL).toContain(JOURNEYS_ACQUIRE);
    expect(MATRIX).not.toContain(JOURNEYS_ACQUIRE);
    expect(DEVICE_SLOT_DEFERRED).toBe("deferred (slot busy)");
    expect(DEVICE_SLOT_LEASE_TAG).toBe("qa-browserstack-slot");
    expect(DEVICE_SLOT_LEASE_REF).toBe("tags/qa-browserstack-slot");
  });

  it("waits for the slot and fails the run rather than reporting a skipped matrix as a success", () => {
    const acquireJob = jobSection(MATRIX, ACQUIRE_JOB);
    const matrix = jobSection(MATRIX, "matrix");
    // The wait is bounded, and the lease job's own bound is above it so the wait is what ends first, with a reason.
    expect(acquireJob).toContain('DEVICE_SLOT_MATRIX_WAIT_MS: "1800000"');
    const leaseJobTimeout = Number(acquireJob.match(/\n {4}timeout-minutes: (\d+)/)?.[1]);
    expect(leaseJobTimeout).toBeGreaterThan(30);
    expect(DEVICE_SLOT_MATRIX_WAIT_MS).toBe(30 * 60_000);
    expect(DEVICE_SLOT_MATRIX_WAIT_MS).toBeLessThan(leaseJobTimeout * 60_000);
    // The gate before the provider steps stays: a matrix that never held the lease still touches no device.
    expect(matrix).toContain("if: needs.device-slot-lease.outputs.acquired == 'true'");
    expect(matrix).toContain('if: ${{ steps.served.outputs.proceed == \'true\' && success() }}');
    expect(jobSection(MATRIX, RELEASE_JOB)).toContain("needs: [device-slot-lease, matrix]");
  });

  it("gives the matrix job 60 minutes, measured against the iOS half and not an estimate", () => {
    const matrix = jobSection(MATRIX, "matrix");
    expect(matrix).toContain("timeout-minutes: 60");
    expect(matrix).not.toContain("timeout-minutes: 25");
    // The lease outlives the matrix job, so a waiter never takes the slot from a matrix that is still working.
    expect(DEVICE_SLOT_LEASE_TTL_MS).toBeGreaterThan(60 * 60_000);
  });

  it("gates the manual lane's device job on the same lease so it cannot overlap the other two", () => {
    const manual = jobSection(MANUAL, "devices");
    expect(manual).toContain("if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'");
    expect(manual).toContain("needs.device-slot-lease.outputs.acquired == 'true'");
  });

  it("runs before pnpm install: the lease script imports only node built-ins", () => {
    const script = readFileSync(path.join(root, "scripts/deviceSlotLease.mjs"), "utf8");
    const imports = [...script.matchAll(/(?:^|\n)\s*import\s+(?:[^"']*?\s+from\s+)?["']([^"']+)["']/g)].map(match => match[1]);
    expect(imports.length).toBeGreaterThan(0);
    expect(imports.filter(specifier => !specifier.startsWith("node:"))).toEqual([]);
    expect(script).toContain("--device-slot");
  });
});

describe("device slot lease holder parsing", () => {
  const NOW = Date.UTC(2027, 0, 2, 5, 0);

  it("reads the holder, priority and expiry", () => {
    const holder = parseDeviceSlotHolder(JSON.stringify({ runId: "100", workflow: "Device matrix", priority: "matrix", expiresAt: NOW + 60_000 }), NOW);
    expect(holder).toEqual({ runId: "100", workflow: "Device matrix", priority: "matrix", expiresAt: NOW + 60_000, expired: false });
    expect(parseDeviceSlotHolder(JSON.stringify({ runId: "100", expiresAt: NOW - 1 }), NOW)?.expired).toBe(true);
  });

  it("treats unreadable messages as no holder", () => {
    for (const bad of [null, undefined, "", "not json", "null", "[]", "{}", JSON.stringify({ runId: "", expiresAt: NOW + 1 }), JSON.stringify({ runId: "1", expiresAt: "soon" }), JSON.stringify({ runId: "1", expiresAt: NOW + 1, priority: 7 })]) {
      expect(parseDeviceSlotHolder(bad, NOW), String(bad)).toBeNull();
    }
  });

  it("blocks another live holder and never blocks the same run or an expired lease", () => {
    const message = JSON.stringify({ runId: "other", priority: "journeys", expiresAt: NOW + 60_000 });
    expect(deviceSlotBlocks(message, "mine", NOW)).toBe(true);
    expect(deviceSlotBlocks(message, "other", NOW)).toBe(false);
    expect(deviceSlotBlocks(JSON.stringify({ runId: "other", expiresAt: NOW }), "mine", NOW)).toBe(false);
    expect(deviceSlotBlocks("broken", "mine", NOW)).toBe(false);
  });

  it("parses this lease's ref sha from git ls-remote output only", () => {
    const sha = "a".repeat(40);
    expect(parseDeviceSlotRefSha(`${sha}\trefs/tags/${DEVICE_SLOT_LEASE_TAG}\n`)).toBe(sha);
    expect(parseDeviceSlotRefSha("")).toBe("");
    expect(parseDeviceSlotRefSha(`${sha}\trefs/tags/qa-demo-account-lease\n`)).toBe("");
    expect(parseDeviceSlotRefSha(null)).toBeNull();
  });

  it("treats a concluded or deleted holder run as gone, and an unreadable one as still live", () => {
    expect(slotHolderConcluded({ status: "completed", conclusion: "cancelled" })).toBe(true);
    expect(slotHolderConcluded({ status: "completed", conclusion: "success" })).toBe(true);
    expect(slotHolderConcluded({ missing: true })).toBe(true);
    expect(slotHolderConcluded({ status: "in_progress", conclusion: "" })).toBe(false);
    expect(slotHolderConcluded({ status: "queued", conclusion: "" })).toBe(false);
    for (const bad of [null, undefined, "completed", [], {}]) expect(slotHolderConcluded(bad)).toBe(false);
  });
});

describe("journey priority: which journey runs are using or about to use the slot", () => {
  const active = { status: "in_progress", conclusion: "" };
  const decideRunning = { name: "decide", status: "in_progress", conclusion: "" };
  const decideDone = { name: "decide", status: "completed", conclusion: "success" };
  const decideFailed = { name: "decide", status: "completed", conclusion: "failure" };

  it("ignores a concluded run", () => {
    expect(journeyRunState({ status: "completed", conclusion: "failure" }, [{ name: "devices", status: "completed", conclusion: "failure" }])).toBe("none");
  });

  it("treats an active run whose decide job has not finished as undecided", () => {
    expect(journeyRunState(active, [decideRunning, { name: "demo-accounts-lease", status: "queued", conclusion: "" }])).toBe("undecided");
    expect(journeyRunState({ status: "queued", conclusion: "" }, [decideRunning])).toBe("undecided");
  });

  it("treats a failed or skipped decide as a run that will not use the slot", () => {
    expect(journeyRunState(active, [decideFailed, { name: "demo-accounts-lease", status: "completed", conclusion: "skipped" }])).toBe("skip");
    expect(journeyRunState(active, [decideDone, { name: "demo-accounts-lease", status: "completed", conclusion: "skipped" }])).toBe("skip");
  });

  it("treats a decided journey run as proceeding once its account lease is not skipped", () => {
    expect(journeyRunState(active, [decideDone, { name: "demo-accounts-lease", status: "in_progress", conclusion: "" }])).toBe("proceeding");
    expect(journeyRunState(active, [decideDone, { name: "demo-accounts-lease", status: "queued", conclusion: "" }])).toBe("proceeding");
    expect(journeyRunState(active, [decideDone, { name: "demo-accounts-lease", status: "completed", conclusion: "success" }, { name: "devices", status: "in_progress", conclusion: "" }])).toBe("proceeding");
  });

  it("treats the manual real-device lane (no decide job) as proceeding while it is active", () => {
    expect(journeyRunState(active, [{ name: "devices", status: "in_progress", conclusion: "" }])).toBe("proceeding");
  });

  it("fails closed when the jobs cannot be read", () => {
    expect(journeyRunState(active, null)).toBe("undecided");
    expect(journeyRunState(active, undefined)).toBe("undecided");
    expect(journeyRunState(null, [])).toBe("undecided");
  });
});

describe("matrix slot decision", () => {
  const NOW = Date.UTC(2027, 0, 2, 5, 0);
  const holder = (runId: string, expiresAt = NOW + 60_000) => JSON.stringify({ runId, workflow: "x", priority: "journeys", expiresAt });

  it("defers when a live other run holds the slot", () => {
    expect(matrixSlotBlocker({ holderMessage: holder("123"), runId: "456", nowMs: NOW, journeyStates: [] })).toContain("run 123");
  });

  it("does not defer for its own lease or an expired one", () => {
    expect(matrixSlotBlocker({ holderMessage: holder("456"), runId: "456", nowMs: NOW, journeyStates: [] })).toBeNull();
    expect(matrixSlotBlocker({ holderMessage: holder("123", NOW), runId: "456", nowMs: NOW, journeyStates: [] })).toBeNull();
  });

  it("defers to a journey run that is proceeding or undecided", () => {
    expect(matrixSlotBlocker({ holderMessage: null, runId: "456", nowMs: NOW, journeyStates: ["proceeding"] })).toContain("journeys");
    expect(matrixSlotBlocker({ holderMessage: null, runId: "456", nowMs: NOW, journeyStates: ["undecided"] })).toContain("journeys");
  });

  it("proceeds when journey runs are skipping or gone", () => {
    expect(matrixSlotBlocker({ holderMessage: null, runId: "456", nowMs: NOW, journeyStates: ["skip", "none"] })).toBeNull();
    expect(matrixSlotBlocker({ holderMessage: null, runId: "456", nowMs: NOW, journeyStates: [] })).toBeNull();
  });

  it("takes the slot, keeps waiting, or fails at the end of the bounded wait", () => {
    const waitMs = DEVICE_SLOT_MATRIX_WAIT_MS;
    expect(matrixWaitDecision({ blocker: null, waitedMs: 0, waitMs })).toEqual({ action: "acquire", reason: null });
    const waiting = matrixWaitDecision({ blocker: "slot held by run 123", waitedMs: 60_000, waitMs });
    expect(waiting.action).toBe("wait");
    expect(waiting.reason).toContain("run 123");
    const expired = matrixWaitDecision({ blocker: "slot held by run 123", waitedMs: waitMs, waitMs });
    expect(expired.action).toBe("fail");
    expect(expired.reason).toContain("run 123");
  });

  it("fails the matrix job with an error when the wait expires, never the deferred notice", () => {
    const script = readFileSync(path.join(root, "scripts/deviceSlotLease.mjs"), "utf8");
    const from = script.indexOf("function matrixGaveUp");
    expect(from).toBeGreaterThan(-1);
    const gaveUp = script.slice(from, from + 900);
    expect(gaveUp).toContain("::error::");
    expect(gaveUp).not.toContain("DEVICE_SLOT_DEFERRED");
    expect(gaveUp).toContain("return 1");
    // The matrix path ends on that failure, not on the deferred success the journeys lane may still use.
    const matrixPath = script.slice(script.indexOf("async function acquireMatrixSlot"), script.indexOf("async function acquireJourneysSlot"));
    expect(matrixPath).toContain("matrixGaveUp(");
    expect(matrixPath).not.toContain("deferred(");
  });
});

// PICKER-device-slot-quota (3 Jan 2027): the installation's 5,000 reads an hour were being spent by the waiters. A
// journeys job waiting its full 70 minutes read about 2,100 times at a 1,500ms poll; the poll is now 15s, and a
// response that says the pool is spent is slept to instead of polled through.
describe("the device-slot waiter does not spend the read pool it is waiting on", () => {
  it("polls every fifteen seconds, not every second and a half", () => {
    // Asserted from the constant: the waits are minutes, so a handover inside fifteen seconds is still instant, and a
    // 70-minute waiter makes about 210 reads instead of about 2,100.
    expect(DEVICE_SLOT_POLL_MS).toBe(15_000);
    expect(DEVICE_SLOT_POLL_MS).toBeLessThanOrEqual(30_000);
  });

  it("reads the reset from the pool headers, and nothing at all from a healthy response", () => {
    const now = 1_700_000_000_000;
    const reset = Math.floor((now + 120_000) / 1000);
    expect(rateLimitResumeAtMs(new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }), now)).toBe(reset * 1000);
    expect(rateLimitResumeAtMs(new Headers({ "retry-after": "30" }), now)).toBe(now + 30_000);
    expect(rateLimitResumeAtMs(new Headers({ "x-ratelimit-remaining": "4200", "x-ratelimit-reset": String(reset) }), now)).toBe(0);
    expect(rateLimitResumeAtMs(new Headers(), now)).toBe(0);
  });

  it("sleeps to the reset on a refused read: one read and one sleep, never a poll through it", async () => {
    const sleeps: number[] = [];
    const restore = setSlotSleepForTest(ms => { sleeps.push(ms); return Promise.resolve(); });
    const reset = Math.floor((Date.now() + 120_000) / 1000);
    const previousRepo = process.env.GITHUB_REPOSITORY;
    process.env.GITHUB_REPOSITORY = "o/r";
    let reads = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      reads += 1;
      return { status: 403, text: async () => "", headers: new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(reset) }) };
    }) as unknown as typeof fetch;
    try {
      const result = await slotGitHubRequest("https://api.github.com", "t", "GET", "/git/ref/x");
      expect(reads).toBe(1);
      expect(sleeps).toHaveLength(1);
      expect(sleeps[0]).toBeGreaterThan(60_000);
      expect(sleeps[0]).toBeLessThanOrEqual(DEVICE_SLOT_RATE_LIMIT_MAX_SLEEP_MS);
      expect(result.status).toBe(403);
    } finally {
      globalThis.fetch = realFetch;
      restore();
      if (previousRepo === undefined) delete process.env.GITHUB_REPOSITORY; else process.env.GITHUB_REPOSITORY = previousRepo;
    }
  });
});

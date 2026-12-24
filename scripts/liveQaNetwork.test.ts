import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { SEARCH as keyboardSearch } from "./live-qa-a11y.mjs";
import { evaluateBudget, offlineProblems, runOfflineJourney, throttleSlow4G } from "./liveQaNetwork.mjs";
import { NETWORK_RELEASE_ATTEMPTS, NETWORK_RETRY_WAIT_MS, PAGES as networkPages, installNetworkGuard, networkAttemptClean, runNetwork, shouldRetryNetwork } from "./live-qa-network.mjs";
import { bugsFromSummary } from "./qa-file-bugs.mjs";

const row = (refund = false) => ({ id: refund ? 2 : 1, kind: refund ? "withdrawal_refund" : "credit_spend", credits: refund ? 1 : -1, bucket: "cycle", reference: { type: "referral_request", id: `91#${refund ? "refund#1" : "1"}` }, createdAt: "2026-12-02T10:00:00.000Z" });
const workflowText = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
const proof = () => ({ noteBefore: "A synthetic demo note", noteOffline: "A synthetic demo note", offlineNotice: true, beforeIds: [10], offlineIds: [10], afterIds: [10, 91], offlineCreates: 0, requestId: 91, replayId: 91, entries: [row()], restored: true });

describe("offline /ask job-link locator", () => {
  it("targets the job link by its label, not the ambiguous input[type=url] that now also matches the LinkedIn contact field", () => {
    const source = readFileSync(new URL("./live-qa-network.mjs", import.meta.url), "utf8");
    expect(source).toContain("page.getByLabel(/^Job link/)");
    expect(source).not.toContain("page.locator('input[type=\"url\"]')");
  });
});

describe("/explore search readiness", () => {
  const networkSearch = networkPages.find(([route]: readonly string[]) => route === "/explore")?.[1];
  if (!networkSearch) throw new Error("Network QA is missing the /explore selector");

  it.each([
    { attributes: 'type="text" role="combobox"', keyboardIds: ["query"] },
    { attributes: 'type="search"', keyboardIds: [] },
  ])("times only the editable D-506 query and requires a combobox for keyboard search ($attributes)", ({ attributes, keyboardIds }) => {
    const page = JSDOM.fragment(`<button id="sign-in" data-g-primary="true">Sign in</button>
      <input id="other-search" ${attributes} aria-label="Job title, company or job link">
      <div data-testid="search-dual-bar">
        <div data-testid="goal-search-input"><input id="query" ${attributes} aria-label="Job title, company or job link"></div>
        <input id="location" role="combobox" aria-label="Your location">
        <button id="submit" data-g-primary="true" aria-disabled="true">Find your company</button>
      </div>`);
    const query = page.getElementById("query");
    if (!query) throw new Error("Missing query input");
    const ids = (selector: string) => Array.from(page.querySelectorAll(selector), field => field.id);
    expect(ids(networkSearch)).toEqual(["query"]);
    expect(ids(keyboardSearch)).toEqual(keyboardIds);
    for (const attr of ["disabled", "readonly", "aria-disabled", "aria-busy"]) {
      query.setAttribute(attr, "true");
      expect(ids(networkSearch), attr).toEqual([]);
      expect(ids(keyboardSearch), attr).toEqual([]);
      query.removeAttribute(attr);
    }
    for (const label of ["Search companies", "Job title, company or job link (optional)"]) {
      query.setAttribute("aria-label", label);
      expect(ids(networkSearch), label).toEqual([]);
      expect(ids(keyboardSearch), label).toEqual([]);
    }
  });

  it("rejects a plain text field even when the container and label match", () => {
    const page = JSDOM.fragment('<div data-testid="goal-search-input"><input type="text" aria-label="Job title, company or job link"></div>');
    expect(page.querySelector(networkSearch)).toBeNull();
    expect(page.querySelector(keyboardSearch)).toBeNull();
  });
});

describe("slow-network budgets", () => {
  it("accepts the exact inclusive limits", () => {
    expect(evaluateBudget({ lcpMs: 4000, commitMs: 5000 })).toEqual([]);
  });
  it("reports each exceeded budget with its actual value", () => {
    expect(evaluateBudget({ lcpMs: 4001, commitMs: 5001 })).toEqual(["LCP 4001 ms exceeds 4000 ms", "Commit usable 5001 ms exceeds 5000 ms"]);
  });
  it.each([null, undefined, -1, 0, NaN, Infinity, "2000"])("fails closed on missing or invalid LCP %s", value => {
    expect(evaluateBudget({ lcpMs: value, commitMs: 1000 }).length).toBeGreaterThan(0);
  });
  it.each([null, undefined, -1, NaN, Infinity, "2000"])("fails closed on invalid commit time %s", value => {
    expect(evaluateBudget({ lcpMs: 1000, commitMs: value }).length).toBeGreaterThan(0);
  });
  it("applies the packet's exact throttling before navigation", async () => {
    const send = vi.fn().mockResolvedValue({});
    await throttleSlow4G({ send });
    expect(send.mock.calls).toEqual([
      ["Network.enable"], ["Network.setCacheDisabled", { cacheDisabled: true }],
      ["Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 200000, uploadThroughput: 93750, connectionType: "cellular4g" }],
      ["Emulation.setCPUThrottlingRate", { rate: 4 }],
    ]);
  });
});

describe("offline step evidence", () => {
  it("accepts preserved text, no offline creation and one keyed spend after retry", () => {
    expect(offlineProblems(proof())).toEqual([]);
  });
  it.each([
    { noteOffline: "lost" }, { offlineNotice: false }, { offlineCreates: 1 }, { offlineIds: [10, 91] },
    { afterIds: [10, 91, 92] }, { afterIds: [91] }, { afterIds: [10, 91, 91] },
    { replayId: 92 }, { requestId: null }, { entries: [] }, { entries: [row(), row()] }, { restored: false },
  ])("refuses incomplete or contradictory proof %j", change => {
    expect(offlineProblems({ ...proof(), ...change }).length).toBeGreaterThan(0);
  });
  it("does not accept another request's ledger entry", () => {
    expect(offlineProblems({ ...proof(), entries: [{ ...row(), reference: { type: "referral_request", id: "92#1" } }] })).not.toEqual([]);
  });
  it("fails closed on malformed evidence", () => {
    for (const value of [null, {}, { ...proof(), beforeIds: "10" }, { ...proof(), offlineCreates: NaN }]) expect(offlineProblems(value).length).toBeGreaterThan(0);
  });
});

describe("offline journey recovery", () => {
  function fixture(failAt = "") {
    const calls: string[] = [];
    const io = {
      prepare: async () => { calls.push("prepare"); return {}; },
      disconnect: async () => { calls.push("disconnect"); },
      attemptOffline: async () => { calls.push("offline"); if (failAt === "offline") throw Error("private failure"); return {}; },
      reconnect: async () => { calls.push("reconnect"); },
      retry: async () => { calls.push("retry"); if (failAt === "retry") throw Error("response lost"); return proof(); },
      cleanup: async () => { calls.push("cleanup"); return failAt !== "cleanup"; },
    };
    return { io, calls };
  }
  it("runs in order and confirms cleanup before returning", async () => {
    const f = fixture();
    expect(await runOfflineJourney(f.io)).toEqual({ fails: [], cleanedUp: true, requestId: 91 });
    expect(f.calls).toEqual(["prepare", "disconnect", "offline", "reconnect", "retry", "reconnect", "cleanup"]);
  });
  it("restores connectivity and cleans up when an offline assertion fails", async () => {
    const f = fixture("offline");
    const result = await runOfflineJourney(f.io);
    expect(result.fails).toEqual(["Offline journey could not complete"]);
    expect(f.calls).toEqual(["prepare", "disconnect", "offline", "reconnect", "cleanup"]);
    expect(JSON.stringify(result)).not.toContain("private failure");
  });
  it("does not blindly retry a lost creation response", async () => {
    const f = fixture("retry");
    expect((await runOfflineJourney(f.io)).fails).toContain("Offline journey could not complete");
    expect(f.calls.filter(call => call === "retry")).toHaveLength(1);
    expect(f.calls.at(-1)).toBe("cleanup");
  });
  it("reports incomplete cleanup as a failure", async () => {
    const result = await runOfflineJourney(fixture("cleanup").io);
    expect(result.cleanedUp).toBe(false);
    expect(result.fails).toContain("Demo request cleanup was not confirmed");
  });
});

describe("network workflow boundary", () => {
  it("has a separate scheduled and dispatchable job with evidence and bug filing", () => {
    const options = workflowText.match(/      mode:\n[\s\S]*?options: \[([^\]\n]+)\]/)?.[1].split(",").map(value => value.trim());
    expect(options).toContain("network");
    const start = workflowText.indexOf("\n  network:");
    const nextJob = start < 0 ? -1 : workflowText.slice(start + 1).search(/\n  [A-Za-z0-9_-]+:\n/);
    const job = start < 0 ? "" : workflowText.slice(start, nextJob < 0 ? undefined : start + 1 + nextJob);
    expect(job).toContain("github.event_name == 'schedule'");
    expect(job).toContain("inputs.mode == 'network'");
    expect(job).toContain("node scripts/live-qa-network.mjs");
    expect(job).toContain("node scripts/qa-file-bugs.mjs live-qa/network/summary.json");
    expect(job).toContain("actions/upload-artifact@v4");
    expect(job).not.toContain("REVIEWER_REFERRER_PASSWORD");
    expect(job).not.toContain("REVIEWER_EMPLOYER_PASSWORD");
  });

  // BUG-3629 (Refs #3629): the 12:17 UTC scheduled network run measured while Deploy API/Web runs were rolling,
  // /api/health/ready was not ready, and it filed /run, /release and every "did not run" bug. The network job
  // now waits for active deploys like the navigation and a11y jobs.
  it("waits for active deploys to settle before measuring, gates capture and bug filing, and sizes the timeout (BUG-3629)", () => {
    const start = workflowText.indexOf("\n  network:");
    const nextJob = start < 0 ? -1 : workflowText.slice(start + 1).search(/\n  [A-Za-z0-9_-]+:\n/);
    const job = start < 0 ? "" : workflowText.slice(start, nextJob < 0 ? undefined : start + 1 + nextJob);
    expect(job).toMatch(/    permissions:\n      contents: read\n      issues: write\n      actions: read\n    timeout-minutes: 30\n/);
    const settle = job.indexOf("node scripts/liveQaWaitForDeploys.mjs");
    const measure = job.indexOf("node scripts/live-qa-network.mjs");
    expect(settle).toBeGreaterThan(0);
    expect(measure).toBeGreaterThan(settle);
    expect(job).toContain("      - name: Wait for deploys to settle\n        id: settle\n        env:\n          GH_TOKEN: ${{ github.token }}\n        run: node scripts/liveQaWaitForDeploys.mjs\n");
    expect(job).toContain("      - name: Measure slow-network and offline journeys\n        id: network\n        if: ${{ steps.settle.outputs.settled == 'true' }}\n");
    expect(job).toContain("      - name: File network bugs\n        if: ${{ always() && job.status != 'cancelled' && steps.settle.outputs.settled != 'false' }}\n");
  });
});


describe("network runner safety and evidence", () => {
  it("writes a complete redacted failure report when browser launch fails", async () => {
    const persist = vi.fn().mockResolvedValue(undefined), launch = vi.fn().mockRejectedValue(Error("private-password-value"));
    const result = await runNetwork({ password: "private-password-value", launch,
      fetchText: async (url: string) => url.endsWith("/ready") ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) }) : `<meta name="git-commit" content="${"b".repeat(40)}">`,
      persist, makeDir: async () => {},
    });
    expect(result.code).toBe(1);
    expect(persist).toHaveBeenCalledOnce();
    const [file, text] = persist.mock.calls[0];
    expect(file).toBe("live-qa/network/summary.json");
    expect(text).not.toContain("private-password-value");
    const summary = JSON.parse(text);
    expect(summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/offline")).toBe(true);
    expect(summary.roles[1].routes.map((entry: { route: string }) => entry.route)).toEqual(["/requests", "/ask"]);
    expect(summary.roles.every((role: { routes: { fails: string[] }[] }) => role.routes.some(entry => entry.fails.length))).toBe(true);
  });

  it("does not launch a browser when release identity is unavailable", async () => {
    const launch = vi.fn();
    const result = await runNetwork({ launch, fetchText: async () => "not-json", persist: async () => {}, makeDir: async () => {}, wait: async () => {} });
    expect(result.code).toBe(1);
    expect(launch).not.toHaveBeenCalled();
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(true);
  });

  // BUG-3629 (Refs #3629): a deploy can leave the ready release unreadable or move it mid-run (issue #2882,
  // run 50062405100: API 1f69e189 / web 2c84dc36 at the start, a deploy landed, /release failed at the end).
  // Retry the whole run on one stable release, mirroring a11y #3139 and seeker-journey #2888.
  const shaOf = (letter: string) => letter.repeat(40);
  const releaseFetch = ({ api = [], web = [] }: { api?: string[]; web?: string[] }) => {
    let apiReads = 0, webReads = 0;
    const fetchText = async (url: string) => url.endsWith("/api/health/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: api[Math.min(apiReads++, api.length - 1)] ?? shaOf("a") })
      : `<meta name="git-commit" content="${web[Math.min(webReads++, web.length - 1)] ?? shaOf("b")}">`;
    return { fetchText, reads: () => ({ api: apiReads, web: webReads }) };
  };
  const run = (fetchText: (url: string) => Promise<string>, wait = async (_ms: number) => {}) => {
    const launch = vi.fn().mockRejectedValue(Error("fixture launch"));
    return runNetwork({ launch, fetchText, wait, persist: async () => {}, makeDir: async () => {} }).then(result => ({ result, launch }));
  };

  it("retries the whole run when the web release moved mid-run and passes on the stable second attempt", async () => {
    const release = releaseFetch({ web: [shaOf("b"), shaOf("c"), shaOf("c"), shaOf("c")] });
    const { result, launch } = await run(release.fetchText);
    expect(release.reads()).toEqual({ api: 4, web: 4 });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.summary.release).toEqual({ api: shaOf("a"), web: shaOf("c") });
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(false);
  });

  it("retries when the API release moved mid-run and passes on the stable second attempt", async () => {
    const release = releaseFetch({ api: [shaOf("a"), shaOf("d"), shaOf("d"), shaOf("d")] });
    const { result, launch } = await run(release.fetchText);
    expect(release.reads()).toEqual({ api: 4, web: 4 });
    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.summary.release).toEqual({ api: shaOf("d"), web: shaOf("b") });
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(false);
  });

  it("retries at most three times and records the /release failure when the release keeps moving", async () => {
    const release = releaseFetch({ web: ["b", "c", "d", "e", "f", "g"].map(shaOf) });
    const { result, launch } = await run(release.fetchText);
    expect(result.code).toBe(1);
    expect(release.reads()).toEqual({ api: 6, web: 6 });
    expect(launch).toHaveBeenCalledTimes(3);
    expect(result.summary.release.web).toBe(shaOf("f"));
    expect(result.summary.roles[0].routes).toContainEqual(expect.objectContaining({ route: "/release", fails: ["Exact ready releases were missing or changed during QA"] }));
  });

  it("waits between attempts when the release was missing or moved", async () => {
    const waits: number[] = [];
    const release = releaseFetch({ web: [shaOf("b"), shaOf("c"), shaOf("c"), shaOf("c")] });
    await run(release.fetchText, async ms => { waits.push(ms); });
    expect(waits).toEqual([NETWORK_RETRY_WAIT_MS]);
  });

  it("never stacks a retry when the attempt's own offline request cleanup was not confirmed", async () => {
    const release = releaseFetch({ web: [shaOf("b"), shaOf("c"), shaOf("c"), shaOf("c")] });
    expect(shouldRetryNetwork({ start: { api: shaOf("a"), web: shaOf("b") }, after: { api: shaOf("a"), web: shaOf("c") }, cleanedUp: false, attempt: 1 })).toBe(false);
    expect(networkAttemptClean({ roles: [{ routes: [{ route: "/offline", cleanedUp: false }] }] })).toBe(false);
    expect(networkAttemptClean({ roles: [{ routes: [{ route: "/offline", cleanedUp: true }] }] })).toBe(true);
    expect(networkAttemptClean({ roles: [{ routes: [{ route: "/run", fails: ["failed"] }] }] })).toBe(true);
    const { result, launch } = await run(release.fetchText);
    expect(launch).toHaveBeenCalledTimes(2);
    expect(result.summary.release.web).toBe(shaOf("c"));
  });

  it("decides retries only for a missing or moved release with a clean attempt and attempts left", () => {
    expect(shouldRetryNetwork({ start: { api: null, web: null }, after: { api: null, web: null }, cleanedUp: true, attempt: 1 })).toBe(true);
    expect(shouldRetryNetwork({ start: { api: shaOf("a"), web: shaOf("b") }, after: { api: shaOf("a"), web: shaOf("c") }, cleanedUp: true, attempt: 1 })).toBe(true);
    expect(shouldRetryNetwork({ start: { api: shaOf("a"), web: shaOf("b") }, after: { api: shaOf("a"), web: shaOf("b") }, cleanedUp: true, attempt: 1 })).toBe(false);
    expect(shouldRetryNetwork({ start: { api: shaOf("a"), web: shaOf("b") }, after: { api: shaOf("a"), web: shaOf("c") }, cleanedUp: true, attempt: NETWORK_RELEASE_ATTEMPTS })).toBe(false);
    expect(shouldRetryNetwork({ start: { api: null, web: null }, after: { api: shaOf("a"), web: shaOf("b") }, cleanedUp: true, attempt: 1 })).toBe(true);
  });

  // BUG-3632 (Refs #3632): an unreadable release aborts before measuring; the summary must not fabricate a
  // per-route "Required network check did not run" cascade (one bug per route) and must mark the role incomplete
  // so the filer never closes its open route issues as passed.
  it("records an unreadable release as /run and /release only, never a per-route cascade", async () => {
    const result = await runNetwork({ launch: vi.fn(), fetchText: async () => "not-json", persist: async () => {}, makeDir: async () => {}, wait: async () => {} });
    expect(result.code).toBe(1);
    expect(result.summary.roles[0].routes.map((entry: { route: string }) => entry.route)).toEqual(["/run", "/release"]);
    expect(result.summary.roles[0].complete).toBe(false);
    expect(result.summary.roles[0].routes.some((entry: { fails: string[] }) => entry.fails.includes("Required network check did not run"))).toBe(false);
    expect(result.summary.roles[1].routes).toEqual([]);
    // BUG-3636 (Refs #3636): the unattempted seeker sign-in must not be filed as a sign-in bug when the run aborted.
    const bugs = bugsFromSummary(result.summary);
    expect(bugs.map(bug => bug.key)).toEqual(["network-public:/run", "network-public:/release"]);
    expect(bugs.some(bug => bug.key === "network-seeker:sign-in")).toBe(false);
  });

  it("allows only read traffic, preview and the armed synthetic sandbox request", async () => {
    let handler: (route: object) => Promise<void> = async () => {};
    const state = { armed: false, note: "synthetic-note", postSeen: 0, body: null, key: null };
    await installNetworkGuard({ route: async (_pattern: string, callback: typeof handler) => { handler = callback; } }, state);
    async function send(method: string, url: string, body = {}, navigation = false) {
      const accepted = vi.fn(), aborted = vi.fn();
      await handler({ request: () => ({ url: () => url, method: () => method, isNavigationRequest: () => navigation, postDataJSON: () => body, headers: () => ({ "idempotency-key": "synthetic-key-0001" }) }), continue: accepted, abort: aborted });
      return accepted.mock.calls.length === 1 && aborted.mock.calls.length === 0;
    }
    expect(await send("GET", "https://skipwait.me/explore", {}, true)).toBe(true);
    expect(await send("GET", "https://skipwait.me/admin")).toBe(false);
    expect(await send("GET", "https://example.test/", {}, true)).toBe(false);
    expect(await send("POST", "https://skipwait.me/api/chargebee/banded/plan-checkout")).toBe(false);
    expect(await send("POST", "https://skipwait.me/api/company-referrals")).toBe(false);
    state.armed = true;
    const body = { companySlug: "wipro", targetRoleUrl: "https://careers.wipro.com/job/Software-Engineer/213488-en_US", candidateMessage: state.note, attachmentIds: [50] };
    expect(await send("POST", "https://skipwait.me/api/company-referrals", body)).toBe(true);
    expect(state.postSeen).toBe(1);
    expect(await send("POST", "https://skipwait.me/api/company-referrals", { ...body, candidateMessage: "other-person-note" })).toBe(false);
    expect(await send("POST", "https://skipwait.me/api/company-referrals", { ...body, fastTrackCode: "someone" })).toBe(false);
    expect(await send("POST", "https://skipwait.me/api/company-referrals/91/withdraw")).toBe(false);
  });
});

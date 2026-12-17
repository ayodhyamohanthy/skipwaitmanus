import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { evaluateBudget, offlineProblems, runOfflineJourney, throttleSlow4G } from "./liveQaNetwork.mjs";
import { installNetworkGuard, runNetwork } from "./live-qa-network.mjs";
import { ORIGIN } from "./live-qa-signed-in.mjs";

const row = (refund = false) => ({ id: refund ? 2 : 1, kind: refund ? "withdrawal_refund" : "credit_spend", credits: refund ? 1 : -1, bucket: "cycle", reference: { type: "referral_request", id: `91#${refund ? "refund#1" : "1"}` }, createdAt: "2026-12-02T10:00:00.000Z" });
const workflowText = readFileSync(new URL("../.github/workflows/live-qa.yml", import.meta.url), "utf8");
const proof = () => ({ noteBefore: "A synthetic demo note", noteOffline: "A synthetic demo note", offlineNotice: true, beforeIds: [10], offlineIds: [10], afterIds: [10, 91], offlineCreates: 0, requestId: 91, replayId: 91, entries: [row()], restored: true });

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
    const result = await runNetwork({ launch, fetchText: async () => "not-json", persist: async () => {}, makeDir: async () => {} });
    expect(result.code).toBe(1);
    expect(launch).not.toHaveBeenCalled();
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(true);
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

  // A deploy can land while the scheduled network run is in flight. The runner must retry those measurements on one
  // stable release instead of filing a per-run "/release" bug when web/API identity changed between start and end.
  function fakeReleaseBrowser() {
    let launches = 0;
    const browser = {
      close: async () => {},
      newContext: async () => {
        let url = ORIGIN;
        return {
          route: async () => {}, close: async () => {}, setOffline: async () => {},
          newCDPSession: async () => ({ send: async () => {} }),
          newPage: async () => ({
            addInitScript: async () => {},
            goto: async (next: string) => { url = next; return { status: () => 200 }; },
            reload: async () => ({ status: () => 200 }),
            url: () => url,
            locator: () => ({ first() { return this; }, or() { return this; }, waitFor: async () => {}, isVisible: async () => false, fill: async () => {} }),
            getByRole: () => ({ first() { return this; }, or() { return this; }, waitFor: async () => {}, isVisible: async () => false }),
            waitForFunction: async () => {},
            waitForTimeout: async () => {},
            evaluate: async () => ({ lcpMs: 1000, commitMs: 2000 }),
            screenshot: async () => {},
          }),
        };
      },
    };
    return { launch: async () => { launches += 1; return browser; }, launches: () => launches };
  }
  function releases(list: { api: string; web: string }[]) {
    let index = 0;
    return async (url: string) => {
      const release = list[Math.min(index, list.length - 1)];
      if (url.endsWith("/ready")) return JSON.stringify({ ok: true, state: "ready", commitSha: release.api });
      index += 1;
      return `<meta name="git-commit" content="${release.web}">`;
    };
  }
  const r = (api: string, web: string) => ({ api: api.repeat(40), web: web.repeat(40) });

  it("retries the network run when the live web release changes mid-run", async () => {
    const oldRelease = r("a", "b"), newRelease = r("a", "c");
    const fake = fakeReleaseBrowser();
    const result = await runNetwork({ launch: fake.launch, fetchText: releases([oldRelease, newRelease, newRelease]), persist: async () => {}, makeDir: async () => {} });
    expect(fake.launches()).toBe(2);
    expect(result.summary.release).toEqual(newRelease);
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(false);
    expect(result.summary.roles[0].routes.every((entry: { fails: string[] }) => entry.fails.length === 0)).toBe(true);
  });

  it("retries the network run when the live API release changes mid-run", async () => {
    const oldRelease = r("a", "b"), newRelease = r("c", "b");
    const fake = fakeReleaseBrowser();
    const result = await runNetwork({ launch: fake.launch, fetchText: releases([oldRelease, newRelease, newRelease]), persist: async () => {}, makeDir: async () => {} });
    expect(fake.launches()).toBe(2);
    expect(result.summary.release).toEqual(newRelease);
    expect(result.summary.roles[0].routes.some((entry: { route: string }) => entry.route === "/release")).toBe(false);
    expect(result.summary.roles[0].routes.every((entry: { fails: string[] }) => entry.fails.length === 0)).toBe(true);
  });

  it("keeps the /release failure after bounded retries when every attempt sees a release change", async () => {
    const list = [r("a", "1"), r("b", "2"), r("c", "3"), r("d", "4"), r("e", "5"), r("f", "6")];
    const fake = fakeReleaseBrowser();
    const result = await runNetwork({ launch: fake.launch, fetchText: releases(list), persist: async () => {}, makeDir: async () => {} });
    expect(fake.launches()).toBe(3);
    expect(result.summary.roles[0].routes.some((entry: { route: string; fails: string[] }) => entry.route === "/release" && entry.fails.includes("Exact ready releases were missing or changed during QA"))).toBe(true);
  });
});

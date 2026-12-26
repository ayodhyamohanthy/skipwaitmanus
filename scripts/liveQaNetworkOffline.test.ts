import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runOfflineJourney } from "./liveQaNetwork.mjs";
import { networkAttemptClean, runNetwork, shouldRetryNetwork } from "./live-qa-network.mjs";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

const PRIVATE_ERROR = "private fixture error person@example.invalid https://private.invalid/?token=fixture";
const stages = ["prepare", "disconnect", "offline", "reconnect", "retry"] as const;
type Stage = typeof stages[number];
const ledgerRow = (refund = false) => ({ id: refund ? 2 : 1, kind: refund ? "withdrawal_refund" : "credit_spend", credits: refund ? 1 : -1, bucket: "cycle", reference: { type: "referral_request", id: `91#${refund ? "refund#1" : "1"}` }, createdAt: "2026-12-02T10:00:00.000Z" });
const proof = () => ({ noteBefore: "Synthetic note", noteOffline: "Synthetic note", offlineNotice: true, beforeIds: [], offlineIds: [], afterIds: [91], offlineCreates: 0, requestId: 91, replayId: 91, entries: [ledgerRow()], restored: true });

function journeyFixture(failAt?: Stage, restoreFails = false, cleanupThrows = false) {
  const calls: string[] = [];
  let reconnects = 0;
  const step = (stage: Stage) => { calls.push(stage); if (stage === failAt) throw Error(PRIVATE_ERROR); };
  const io = {
    prepare: async () => { step("prepare"); return {}; },
    disconnect: async () => { step("disconnect"); },
    attemptOffline: async () => { step("offline"); return {}; },
    reconnect: async () => { reconnects += 1; step("reconnect"); if (restoreFails && reconnects > (failAt ? 0 : 1)) throw Error(PRIVATE_ERROR); },
    retry: async () => { step("retry"); return proof(); },
    cleanup: async () => { calls.push("cleanup"); if (cleanupThrows) throw Error(PRIVATE_ERROR); return true; },
  };
  return { io, calls };
}

describe("BUG-4721 fixed offline failure stages", () => {
  it.each(stages)("retains only the fixed %s stage, then restores and cleans up", async stage => {
    const f = journeyFixture(stage);
    const result = await runOfflineJourney(f.io);
    expect(result.failureStage).toBe(stage);
    expect(result.fails).toContain("Offline journey could not complete");
    expect(result.cleanedUp).toBe(true);
    expect(f.calls.slice(-2)).toEqual(["reconnect", "cleanup"]);
    expect(f.calls.filter(call => call === "retry").length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(result)).not.toContain(PRIVATE_ERROR);
    expect(JSON.stringify(result)).not.toMatch(/person@|private\.invalid|token=fixture/);
  });

  it("keeps successful result fields unchanged", async () => {
    const f = journeyFixture();
    expect(await runOfflineJourney(f.io)).toEqual({ fails: [], cleanedUp: true, requestId: 91 });
    expect(f.calls).toEqual(["prepare", "disconnect", "offline", "reconnect", "retry", "reconnect", "cleanup"]);
  });

  it("reports a finally-only reconnect failure and still calls cleanup", async () => {
    const f = journeyFixture(undefined, true);
    const result = await runOfflineJourney(f.io);
    expect(result).toEqual({ fails: ["Connectivity could not be restored"], failureStage: "reconnect", cleanedUp: true, requestId: 91 });
    expect(f.calls.at(-1)).toBe("cleanup");
    expect(JSON.stringify(result)).not.toContain(PRIVATE_ERROR);
  });

  it("does not replace the original stage when final reconnect and cleanup also throw", async () => {
    const f = journeyFixture("offline", true, true);
    const result = await runOfflineJourney(f.io);
    expect(result.failureStage).toBe("offline");
    expect(result.fails).toEqual(["Offline journey could not complete", "Connectivity could not be restored", "Demo request cleanup was not confirmed"]);
    expect(result.cleanedUp).toBe(false);
    expect(f.calls.at(-1)).toBe("cleanup");
    expect(JSON.stringify(result)).not.toContain(PRIVATE_ERROR);
  });

  it("keeps a cleanup exception visible without inventing a journey stage", async () => {
    const result = await runOfflineJourney(journeyFixture(undefined, false, true).io);
    expect(result).toEqual({ fails: ["Demo request cleanup was not confirmed"], cleanedUp: false, requestId: 91 });
    expect(JSON.stringify(result)).not.toContain(PRIVATE_ERROR);
  });
});

type GuardRequest = { url: () => string; method: () => string; isNavigationRequest: () => boolean; postDataJSON: () => object; headers: () => Record<string, string> };
type GuardRoute = { request: () => GuardRequest; continue: () => Promise<void>; abort: () => Promise<void> };
type Scenario = "success" | "prepare" | "retry" | "cleanup" | "lost-response" | "offline-requests-read" | "send" | "replay" | "after-requests-read" | "connectivity-check";

// All I/O is local and controlled. The real runner, guard, adapter, proof checks,
// cleanup gate and release retry loop execute; this is not browser or live proof.
function runnerFixture(scenario: Scenario, movingRelease = false) {
  const captures: string[] = [], writes: string[] = [], connectivity: boolean[] = [];
  let releaseReads = 0;
  const response = (body: object, status = 200) => ({ status: () => status, json: async () => body });
  const launch = vi.fn(async () => ({
    close: async () => {},
    newContext: async ({ serviceWorkers }: { serviceWorkers: string }) => {
      let authenticated = false, disconnected = false, created = false, withdrawn = false, ledgerReads = 0, mineReads = 0;
      const reasons: string[] = [];
      let guard: ((route: GuardRoute) => Promise<void>) | undefined;
      const createdReply = { ...response({ requestId: 91 }, 201), url: () => `${ORIGIN}/api/company-referrals`, request: () => ({ method: () => "POST" }) };
      const locator = { first: () => locator, or: () => locator, isVisible: async () => false, fill: async () => {}, blur: async () => {}, waitFor: async () => {}, setInputFiles: async () => {} };
      const request = {
        get: async (url: string) => {
          if (url.endsWith("/api/trpc/auth.me")) return response({ result: { data: { json: { email: ACCOUNTS.seeker.email } } } });
          if (url.endsWith("/api/credits/summary")) return response({ summary: { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 3, purchasedCreditsRemaining: 0, promoCreditsRemaining: 0, totalAvailable: 3, ledger: { balance: 3 } } });
          if (url.endsWith("/api/companies/wipro")) return response({ company: { slug: "wipro", name: "Wipro", domains: ["wipro.com"] } });
          if (url.endsWith("/api/company-referrals/mine")) {
            mineReads += 1;
            if (scenario === "offline-requests-read" && mineReads === 2 || scenario === "after-requests-read" && mineReads === 3) throw Error(PRIVATE_ERROR);
            return response({ requests: created ? [{ id: 91, status: withdrawn ? "withdrawn" : "pending", companyDomain: SANDBOX_COMPANY.domain, pitch: reasons.join("\n"), targetRoleUrl: SANDBOX_COMPANY.jobUrl }] : [] });
          }
          if (url.endsWith("/api/credits/ledger")) {
            ledgerReads += 1;
            if (scenario === "retry" && ledgerReads === 1) throw Error(PRIVATE_ERROR);
            return response({ entries: withdrawn ? [ledgerRow(), ledgerRow(true)] : [ledgerRow()] });
          }
          throw Error("Unexpected fixture read");
        },
        post: async (url: string) => {
          writes.push(new URL(url).pathname);
          if (url.endsWith("/api/auth/reviewer/sign-in")) { authenticated = true; return response({}); }
          if (url.endsWith("/withdraw")) { withdrawn = scenario !== "cleanup"; return response({ withdrawn }); }
          if (url.endsWith("/api/company-referrals")) { if (scenario === "replay") throw Error(PRIVATE_ERROR); return createdReply; }
          throw Error("Unexpected fixture write");
        },
      };
      return {
        route: async (_pattern: string, handler: (route: GuardRoute) => Promise<void>) => { guard = handler; },
        close: async () => {}, storageState: async () => ({}), request,
        setOffline: async (offline: boolean) => { disconnected = offline; connectivity.push(offline); },
        newCDPSession: async () => ({ send: async () => {} }),
        newPage: async () => {
          let current = `${ORIGIN}/`;
          return {
            close: async () => {}, addInitScript: async () => {}, waitForTimeout: async () => {}, waitForFunction: async () => {},
            goto: async (url: string) => { current = url; return response({}, authenticated && scenario === "prepare" ? 503 : 200); },
            reload: async () => response({}), url: () => current,
            evaluate: async () => {
              if (authenticated && scenario === "connectivity-check") throw Error(PRIVATE_ERROR);
              return authenticated || serviceWorkers === "allow" ? true : { lcpMs: 1200, commitMs: 1500 };
            },
            locator: () => locator,
            getByLabel: () => ({ ...locator, fill: async () => { if (scenario === "prepare") throw Error(PRIVATE_ERROR); } }),
            getByText: () => locator,
            getByRole: (_role: string, options: { name: string | RegExp }) => ({
              ...locator,
              fill: async (value: string) => { if (typeof options.name === "string") reasons[Number(options.name.slice(-1)) - 1] = value; },
              evaluateAll: async () => reasons.join("\n"),
              click: async () => {
                if (!authenticated || disconnected) return;
                if (scenario === "send") throw Error(PRIVATE_ERROR);
                if (!guard) throw Error("Missing fixture guard");
                await guard({
                  request: () => ({ url: () => `${ORIGIN}/api/company-referrals`, method: () => "POST", isNavigationRequest: () => false, postDataJSON: () => ({ companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, candidateMessage: reasons.join("\n"), attachmentIds: [1] }), headers: () => ({ "idempotency-key": "fixture-key-0000001" }) }),
                  continue: async () => { created = true; writes.push("create"); }, abort: async () => { throw Error("Fixture create was refused"); },
                });
              },
            }),
            waitForResponse: async (predicate: (reply: typeof createdReply) => boolean) => {
              expect(predicate(createdReply)).toBe(true);
              if (scenario === "lost-response") throw Error(PRIVATE_ERROR);
              return createdReply;
            },
            screenshot: async ({ path: file }: { path: string }) => { captures.push(path.basename(file)); },
          };
        },
      };
    },
  }));
  const persist = vi.fn().mockResolvedValue(undefined), wait = vi.fn().mockResolvedValue(undefined);
  const run = () => runNetwork({ password: "synthetic-fixture-password", launch, persist, makeDir: async () => {}, wait,
    fetchText: async (url: string) => {
      if (url.endsWith("/ready")) return JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) });
      releaseReads += 1;
      return `<meta name="git-commit" content="${(movingRelease && releaseReads > 1 ? "c" : "b").repeat(40)}">`;
    },
  });
  return { run, captures, writes, connectivity, launch, persist, wait };
}

describe("BUG-4721 network /ask adapter and retry safety", () => {
  it.each([
    ["offline-requests-read", "offline-requests-read"], ["send", "send"], ["lost-response", "create-response"],
    ["replay", "replay"], ["after-requests-read", "after-requests-read"], ["retry", "ledger-read"], ["connectivity-check", "connectivity-check"],
  ] as const)("reports only the fixed retry checkpoint for %s", async (scenario, failureStep) => {
    const f = runnerFixture(scenario);
    const result = await f.run();
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", failureStage: "retry", failureStep, cleanedUp: true }));
    expect(f.persist.mock.calls[0][1]).not.toMatch(/private fixture error|person@|private\.invalid|token=fixture/);
  });

  it("refuses the real unclean /ask summary even after a cold /offline result", () => {
    const summary = { roles: [
      { role: "network-public", routes: [{ route: "/offline", fails: ["Cold start unavailable"] }] },
      { role: "network-seeker", routes: [{ route: "/ask", cleanedUp: false }] },
    ] };
    expect(networkAttemptClean(summary)).toBe(false);
    expect(shouldRetryNetwork({ start: { api: "a", web: "b" }, after: { api: "a", web: "c" }, cleanedUp: networkAttemptClean(summary), attempt: 1 })).toBe(false);
    expect(networkAttemptClean({ roles: [{ role: "network-public", routes: [{ route: "/offline", fails: ["No confirmed request"] }] }] })).toBe(true);
    expect(networkAttemptClean({ roles: [{ role: "network-seeker", routes: [{ route: "/ask", cleanedUp: true }] }] })).toBe(true);
  });

  it("records real goto status, sanitized prepare stage and a failure-only capture", async () => {
    const f = runnerFixture("prepare");
    const result = await f.run();
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", status: 503, failureStage: "prepare", capture: null, failureCapture: "offline-journey-failed-390.png", cleanedUp: true, fails: ["Offline journey could not complete"] }));
    expect(f.captures).toContain("offline-journey-failed-390.png");
    expect(f.persist.mock.calls[0][1]).not.toContain(PRIVATE_ERROR);
    expect(f.writes).not.toContain("create");
  });

  it("keeps the sent capture when later retry proof fails and emits no private exception", async () => {
    const f = runnerFixture("retry");
    const result = await f.run();
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", status: 200, failureStage: "retry", capture: "online-retry-sent-390.png", failureCapture: "offline-journey-failed-390.png", cleanedUp: true }));
    expect(f.captures.slice(-3)).toEqual(["offline-note-kept-390.png", "online-retry-sent-390.png", "offline-journey-failed-390.png"]);
    expect(f.persist.mock.calls[0][1]).not.toMatch(/private fixture error|person@|private\.invalid|token=fixture/);
    expect(f.connectivity.slice(-3)).toEqual([true, false, false]);
  });

  it("never repeats a lost create response, but still withdraws its owned request", async () => {
    const f = runnerFixture("lost-response");
    const result = await f.run();
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", failureStage: "retry", cleanedUp: true }));
    expect(f.writes.filter(write => write === "create")).toHaveLength(1);
    expect(f.writes.filter(write => write === "/api/company-referrals")).toHaveLength(0);
    expect(f.writes).toContain("/api/company-referrals/91/withdraw");
    expect(f.persist.mock.calls[0][1]).not.toContain(PRIVATE_ERROR);
  });

  it("does not repeat the whole run on a moved release after /ask cleanup fails", async () => {
    const f = runnerFixture("cleanup", true);
    const result = await f.run();
    expect(result.code).toBe(1);
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", cleanedUp: false, fails: ["Demo request cleanup was not confirmed"] }));
    expect(f.launch).toHaveBeenCalledOnce();
    expect(f.wait).not.toHaveBeenCalled();
    expect(f.captures.at(-1)).toBe("offline-journey-failed-390.png");
  });

  it("keeps the real successful summary shape and permits a clean moved-release retry", async () => {
    const f = runnerFixture("success", true);
    const result = await f.run();
    expect(result.code).toBe(0);
    expect(result.summary.roles[1].routes).toContainEqual({ route: "/ask", width: 390, status: 200, capture: "online-retry-sent-390.png", fails: [], requestId: 91, cleanedUp: true });
    expect(f.launch).toHaveBeenCalledTimes(2);
    expect(f.wait).toHaveBeenCalledOnce();
    expect(f.captures).not.toContain("offline-journey-failed-390.png");
  });
});

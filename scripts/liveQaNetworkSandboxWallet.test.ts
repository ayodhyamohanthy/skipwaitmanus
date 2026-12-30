import { describe, expect, it, vi } from "vitest";
import { runNetwork } from "./live-qa-network.mjs";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

const SHA = (letter: string) => letter.repeat(40);
const ledgerRow = (kind: "spend" | "refund" | "topup") => {
  if (kind === "topup") return { id: 100, kind: "admin_adjustment", credits: 1, bucket: "cycle", reference: { type: "sandbox_topup", id: "91" }, createdAt: "2026-12-24T06:00:00.000Z" };
  return kind === "refund"
    ? { id: 120, kind: "withdrawal_refund", credits: 1, bucket: "cycle", reference: { type: "referral_request", id: "91#refund#1" }, createdAt: "2026-12-24T06:00:03.000Z" }
    : { id: 110, kind: "credit_spend", credits: -1, bucket: "cycle", reference: { type: "referral_request", id: "91#1" }, createdAt: "2026-12-24T06:00:02.000Z" };
};

type GuardRoute = {
  request: () => { url: () => string; method: () => string; isNavigationRequest: () => boolean; postDataJSON: () => object; headers: () => Record<string, string> };
  continue: () => Promise<void>;
  abort: () => Promise<void>;
};

// The real runner, guard, proof checks, cleanup and release retry loop execute against controlled local I/O.
// `free` is the demo seeker's monthly allowance; the sandbox create tops up the bucket under D-393/D-458.
function runnerFixture({ free = 0, purchased = 0, plan = "free" } = {}) {
  const writes: string[] = [];
  const response = (body: object, status = 200) => ({ status: () => status, json: async () => body });
  const launch = vi.fn(async () => ({
    close: async () => {},
    newContext: async ({ serviceWorkers }: { serviceWorkers: string }) => {
      let authenticated = false, disconnected = false, created = false, withdrawn = false;
      const reasons = ["", "", ""];
      let guard: ((route: GuardRoute) => Promise<void>) | undefined;
      const createdReply = { ...response({ requestId: 91 }, 201), url: () => `${ORIGIN}/api/company-referrals`, request: () => ({ method: () => "POST" }) };
      const locator = { first: () => locator, or: () => locator, isVisible: async () => false, fill: async () => {}, blur: async () => {}, waitFor: async () => {}, setInputFiles: async () => {} };
      const request = {
        get: async (url: string) => {
          if (url.endsWith("/api/trpc/auth.me")) return response({ result: { data: { json: { email: ACCOUNTS.seeker.email } } } });
          if (url.endsWith("/api/credits/summary")) return response({ summary: { plan, monthlyAllowance: 3, monthlyCreditsRemaining: free, purchasedCreditsRemaining: purchased, promoCreditsRemaining: 0, totalAvailable: free, ledger: { balance: free } } });
          if (url.endsWith("/api/companies/wipro")) return response({ company: { slug: "wipro", name: "Wipro", domains: ["wipro.com"] } });
          if (url.endsWith("/api/company-referrals/mine")) return response({ requests: created ? [{ id: 91, status: withdrawn ? "withdrawn" : "pending", companyDomain: SANDBOX_COMPANY.domain, pitch: reasons.join("\n"), targetRoleUrl: SANDBOX_COMPANY.jobUrl }] : [] });
          if (url.endsWith("/api/credits/ledger")) return response({ entries: created ? [ledgerRow("topup"), ledgerRow("spend"), ...(withdrawn ? [ledgerRow("refund")] : [])] : [] });
          throw Error("Unexpected fixture read");
        },
        post: async (url: string) => {
          writes.push(new URL(url).pathname);
          if (url.endsWith("/api/auth/reviewer/sign-in")) { authenticated = true; return response({}); }
          if (url.endsWith("/withdraw")) { withdrawn = true; return response({ withdrawn: true }); }
          if (url.endsWith("/api/company-referrals")) return createdReply;
          throw Error("Unexpected fixture write");
        },
      };
      return {
        route: async (_pattern: string, handler: (route: GuardRoute) => Promise<void>) => { guard = handler; },
        close: async () => {}, storageState: async () => ({}), request,
        setOffline: async (offline: boolean) => { disconnected = offline; },
        newCDPSession: async () => ({ send: async () => {} }),
        newPage: async () => {
          let current = `${ORIGIN}/`;
          return {
            close: async () => {}, addInitScript: async () => {}, waitForTimeout: async () => {}, waitForFunction: async () => {},
            goto: async (url: string) => { current = url; return response({}); },
            reload: async () => response({}), url: () => current,
            evaluate: async () => authenticated || serviceWorkers === "allow" ? true : { lcpMs: 1200, commitMs: 1500 },
            locator: () => locator,
            getByLabel: () => locator,
            getByText: () => locator,
            getByRole: (_role: string, options: { name: string | RegExp }) => ({
              ...locator,
              fill: async (value: string) => { if (typeof options.name === "string") reasons[Number(options.name.slice(-1)) - 1] = value; },
              evaluateAll: async () => reasons.join("\n"),
              click: async () => {
                if (!authenticated || disconnected) return;
                if (!guard) throw Error("Missing fixture guard");
                await guard({
                  request: () => ({ url: () => `${ORIGIN}/api/company-referrals`, method: () => "POST", isNavigationRequest: () => false, postDataJSON: () => ({ companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, candidateMessage: reasons.join("\n"), attachmentIds: [1] }), headers: () => ({ "idempotency-key": "fixture-key-0000001" }) }),
                  continue: async () => { created = true; writes.push("create"); },
                  abort: async () => { throw Error("Fixture create was refused"); },
                });
              },
            }),
            waitForResponse: async () => createdReply,
            screenshot: async () => {},
          };
        },
      };
    },
  }));
  const persist = vi.fn().mockResolvedValue(undefined);
  const run = () => runNetwork({ password: "synthetic-fixture-password", launch, persist, makeDir: async () => {}, wait: async () => {},
    fetchText: async (url: string) => url.endsWith("/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: SHA("a") })
      : `<meta name="git-commit" content="${SHA("b")}">`,
  });
  return { run, writes, persist };
}

describe("offline journey with an empty sandbox free bucket (D-393)", () => {
  it("runs the offline send and cleanup when the demo seeker's free bucket is zero because a sandbox create tops it up", async () => {
    const f = runnerFixture({ free: 0 });
    const result = await f.run();
    expect(result.code).toBe(0);
    expect(result.summary.roles[1].routes).toContainEqual({ route: "/ask", width: 390, status: null, capture: "online-retry-sent-390.png", fails: [], requestId: 91, cleanedUp: true });
    expect(f.writes.filter(write => write === "create")).toHaveLength(1);
    expect(f.writes).toContain("/api/company-referrals/91/withdraw");
  });

  it("still refuses a wallet that is not the free-only sandbox wallet", async () => {
    const f = runnerFixture({ free: 0, purchased: 1 });
    const result = await f.run();
    expect(result.code).toBe(1);
    expect(result.summary.roles[1].routes).toContainEqual(expect.objectContaining({ route: "/ask", fails: ["Offline journey could not complete"], cleanedUp: true }));
    expect(f.writes).not.toContain("create");
  });

  // BUG-6790 (Refs #6790): the fixed demo seeker holds a D-393 Chargebee TEST-site banded plan (early_to_mid). The
  // old free-only wallet contract refused the preflight (plan !== "free"), so prepare threw and the /ask offline
  // journey reported only "Offline journey could not complete". The same consistent free cycle wallet under a
  // demo-test plan now runs the offline send and cleanup; purchased credits still refuse.
  it("runs the offline send when the demo seeker holds a D-393 TEST-site banded plan (BUG-6790)", async () => {
    const f = runnerFixture({ plan: "early_to_mid", free: 2 });
    const result = await f.run();
    expect(result.code).toBe(0);
    expect(result.summary.roles[1].routes).toContainEqual({ route: "/ask", width: 390, status: null, capture: "online-retry-sent-390.png", fails: [], requestId: 91, cleanedUp: true });
    expect(f.writes.filter(write => write === "create")).toHaveLength(1);
    expect(f.writes).toContain("/api/company-referrals/91/withdraw");
  });
});

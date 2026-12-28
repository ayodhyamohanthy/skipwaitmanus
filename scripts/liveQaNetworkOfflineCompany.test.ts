import { describe, expect, it, vi } from "vitest";
import { runNetwork } from "./live-qa-network.mjs";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { SANDBOX_COMPANY } from "./liveQaJourneyContracts.mjs";

const SHA = (letter: string) => letter.repeat(40);
const fixturePassword = ["synthetic", "fixture", "password"].join("-");
const ledgerRow = (kind: "spend" | "refund" | "topup") => {
  if (kind === "topup") return { id: 100, kind: "admin_adjustment", credits: 1, bucket: "cycle", reference: { type: "sandbox_topup", id: "91" }, createdAt: "2026-12-25T18:00:00.000Z" };
  return kind === "refund"
    ? { id: 120, kind: "withdrawal_refund", credits: 1, bucket: "cycle", reference: { type: "referral_request", id: "91#refund#1" }, createdAt: "2026-12-25T18:00:03.000Z" }
    : { id: 110, kind: "credit_spend", credits: -1, bucket: "cycle", reference: { type: "referral_request", id: "91#1" }, createdAt: "2026-12-25T18:00:02.000Z" };
};

type GuardRoute = {
  request: () => { url: () => string; method: () => string; isNavigationRequest: () => boolean; postDataJSON: () => object; headers: () => Record<string, string> };
  continue: () => Promise<void>;
  abort: () => Promise<void>;
};

// BUG-5672 (Refs #5672): run 51831562892 failed the offline /ask journey with `requestId: null`,
// `cleanedUp: true`, no `online-retry-sent` capture. Send enables before the directory read
// (`/api/companies`, ~2 s live) answers, so right after reconnect the composer can still have no
// company: buildAskBody sends `companySlug: null`, the real guard allows only `companySlug: "wipro"`
// and silently aborts the POST, and waitForResponse times out into `Offline journey could not
// complete`. This fixture mirrors the live timing: the page's company stays unresolved until the
// journey waits for the resolved `Get referred at Wipro` heading before going offline; until then
// the armed create carries companySlug null, which the real guard refuses exactly as it did live.
function runnerFixture() {
  const writes: string[] = [];
  const response = (body: object, status = 200) => ({ status: () => status, json: async () => body });
  const launch = vi.fn(async () => ({
    close: async () => {},
    newContext: async ({ serviceWorkers }: { serviceWorkers: string }) => {
      let authenticated = false, disconnected = false, created = false, withdrawn = false;
      let companyResolved = false;
      const reasons = ["", "", ""];
      let guard: ((route: GuardRoute) => Promise<void>) | undefined;
      const createdReply = { ...response({ requestId: 91 }, 201), url: () => `${ORIGIN}/api/company-referrals`, request: () => ({ method: () => "POST" }) };
      const locator = { first: () => locator, or: () => locator, isVisible: async () => false, fill: async () => {}, blur: async () => {}, waitFor: async () => {}, setInputFiles: async () => {} };
      const request = {
        get: async (url: string) => {
          if (url.endsWith("/api/trpc/auth.me")) return response({ result: { data: { json: { email: ACCOUNTS.seeker.email } } } });
          if (url.endsWith("/api/credits/summary")) return response({ summary: { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: 2, purchasedCreditsRemaining: 0, promoCreditsRemaining: 0, totalAvailable: 2, ledger: { balance: 2 } } });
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
            getByRole: (role: string, options: { name: string | RegExp }) => {
              if (role === "heading") {
                const name = options.name;
                const matches = typeof name === "string" ? name.includes("Wipro") : name.test("Get referred at Wipro.");
                return { ...locator, waitFor: async () => { if (!matches) throw Error("Heading not found"); companyResolved = true; } };
              }
              return {
                ...locator,
                fill: async (value: string) => { if (role === "textbox" && typeof options.name === "string") reasons[Number(options.name.slice(-1)) - 1] = value; },
                evaluateAll: async () => reasons.join("\n"),
                click: async () => {
                  if (!authenticated || disconnected) return;
                  if (!guard) throw Error("Missing fixture guard");
                  await guard({
                    request: () => ({ url: () => `${ORIGIN}/api/company-referrals`, method: () => "POST", isNavigationRequest: () => false, postDataJSON: () => ({ companySlug: companyResolved ? SANDBOX_COMPANY.slug : null, targetRoleUrl: SANDBOX_COMPANY.jobUrl, candidateMessage: reasons.join("\n"), attachmentIds: [1] }), headers: () => ({ "idempotency-key": "fixture-key-0000001" }) }),
                    continue: async () => { created = true; writes.push("create"); },
                    abort: async () => { throw Error("Fixture create was refused"); },
                  });
                },
              };
            },
            waitForResponse: async () => createdReply,
            screenshot: async () => {},
          };
        },
      };
    },
  }));
  const persist = vi.fn().mockResolvedValue(undefined);
  const runNetworkWithFixture = () => runNetwork({ password: fixturePassword, launch, persist, makeDir: async () => {}, wait: async () => {},
    fetchText: async (url: string) => url.endsWith("/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: SHA("a") })
      : `<meta name="git-commit" content="${SHA("b")}">`,
  });
  return { run: runNetworkWithFixture, writes, persist };
}

describe("offline /ask journey waits for the pasted link's company before going offline", () => {
  it("resolves the sandbox company before disconnect so the armed POST can carry companySlug wipro", async () => {
    const f = runnerFixture();
    const result = await f.run();
    expect(result.code).toBe(0);
    expect(result.summary.roles[1].routes).toContainEqual({ route: "/ask", width: 390, status: null, capture: "online-retry-sent-390.png", fails: [], requestId: 91, cleanedUp: true });
    expect(f.writes.filter(write => write === "create")).toHaveLength(1);
    expect(f.writes).toContain("/api/company-referrals/91/withdraw");
  });
});

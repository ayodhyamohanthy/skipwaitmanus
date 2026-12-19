// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { SANDBOX_DOMAIN } from "../shared/sandboxRequests";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { UI_STEPS, VIEWPORTS } from "./liveQaSeekerJourney.mjs";
import { runSeekerJourney } from "./live-qa-seeker-journey.mjs";
import { bugsFromSummary, keyOf, planIssueActions } from "./qa-file-bugs.mjs";

type Audience = "seeker" | "referrer";
type FixtureOptions = {
  access?: object | null;
  accessFailure?: "http" | "network";
  shared?: object | null;
  shareFailure?: "http" | "network";
  wallet?: "empty" | "http" | "network";
  company?: "missing" | "http";
  uncoveredPresent?: boolean;
  ownerListFailure?: boolean;
  identity?: { audience: Audience; email: string };
  rejected?: Audience;
  signInRequestFailure?: Audience;
  identityReadFailure?: Audience;
};
const passwords = { seeker: "synthetic-seeker-secret-canary", referrer: "synthetic-referrer-secret-canary" };
const unexpectedIdentity = "unexpected-identity-canary@example.test";
const rawFailure = `synthetic failure ${passwords.seeker} ${passwords.referrer} ${unexpectedIdentity}`;
const access = { verifiedCompanyAccess: true, workEmailDomain: SANDBOX_DOMAIN, codeRequired: false };
const shared = { companyDomain: SANDBOX_DOMAIN, isActive: true, vanityAlias: "synthetic-alias-canary", linkCode: "synthetic-link-code-canary", vanityUrl: `${ORIGIN}/refer/reviewer/synthetic-alias-canary` };
const attempts = ["seeker", "referrer"].map(audience => ({ audience, status: 200, identityVerified: true, failureCode: null }));
afterEach(() => vi.unstubAllEnvs());

async function fixture(config: FixtureOptions = {}) {
  vi.stubEnv("GITHUB_ACTIONS", "true");
  vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
  const output: string[] = [], reads: string[] = [], unexpected: string[] = [];
  const mutations = vi.fn(() => { throw Error(rawFailure); });
  // Stop explicitly at page creation, after real-shaped access and shared-link preflight.
  const stopBeforeUi = vi.fn(() => { throw Error(rawFailure); });
  const reply = (body: object | null, status = 200) => ({ status: () => status, json: async () => body });
  const contexts = (["seeker", "referrer"] as const).map(audience => ({
    request: {
      post: vi.fn(async (target: string) => {
        if (new URL(target).pathname !== "/api/auth/reviewer/sign-in") return mutations();
        if (config.signInRequestFailure === audience) throw Error(rawFailure);
        return reply({ error: rawFailure }, config.rejected === audience ? 401 : 200);
      }),
      get: vi.fn(async (target: string) => {
        const pathname = new URL(target).pathname;
        reads.push(`${audience}:${pathname}`);
        switch (pathname) {
          case "/api/trpc/auth.me":
            if (config.identityReadFailure === audience) throw Error(rawFailure);
            return reply({ result: { data: { json: { email: config.identity?.audience === audience ? config.identity.email : ACCOUNTS[audience].email } } } });
          case "/api/companies/wipro":
            return reply(config.company ? { error: rawFailure } : { company: { slug: "wipro", name: "Wipro", domains: ["wipro.com"] } }, config.company === "http" ? 503 : 200);
          case "/api/company-referrals/access":
            if (config.accessFailure === "network") throw Error(rawFailure);
            return reply(config.accessFailure ? { error: rawFailure } : config.access === undefined ? access : config.access, config.accessFailure ? 503 : 200);
          case "/api/credits/summary": {
            if (config.wallet === "network") throw Error(rawFailure);
            const free = config.wallet === "empty" ? 0 : 3;
            return reply({ summary: { plan: "free", monthlyAllowance: 3, monthlyCreditsRemaining: free, purchasedCreditsRemaining: 0, promoCreditsRemaining: 0, totalAvailable: free, ledger: { balance: free } } }, config.wallet === "http" ? 503 : 200);
          }
          case "/api/company-referrals/mine":
            if (config.ownerListFailure) throw Error(rawFailure);
            return reply({ requests: [{ id: 41, status: "pending", companyDomain: "wipro.com", pitch: "pre-existing synthetic request" }] });
          case "/api/credits/ledger": return reply({ entries: [] });
          case "/api/companies": return reply({ companies: [{ slug: "synthetic-uncovered", name: "Synthetic Uncovered" }] });
          case "/api/companies/synthetic-uncovered":
            return reply({ company: { slug: "synthetic-uncovered", name: "Synthetic Uncovered", referrerPresence: config.uncoveredPresent ? "present" : "none" } });
          case "/api/referrer-fast-track/me":
            if (config.shareFailure === "network") throw Error(rawFailure);
            return reply({ link: config.shared === undefined ? shared : config.shared }, config.shareFailure === "http" ? 503 : 200);
          default: unexpected.push(pathname); throw Error(rawFailure);
        }
      }),
    },
    on: vi.fn(), newPage: stopBeforeUi, route: vi.fn(), setOffline: vi.fn(async () => {}), close: vi.fn(async () => {}),
  }));
  let contextIndex = 0;
  const browser = { newContext: async () => contexts[contextIndex++], close: vi.fn(async () => {}) };
  const result = await runSeekerJourney({
    passwords, launch: async () => browser,
    fetchText: async (url: string) => url.endsWith("/api/health/ready")
      ? JSON.stringify({ ok: true, state: "ready", commitSha: "a".repeat(40) })
      : `<meta name="git-commit" content="${"b".repeat(40)}">`,
    makeDir: async () => {}, persist: async (_path: string, text: string) => { output.push(text); },
    appendSummary: async (text: string) => { output.push(text); }, setOutput: async (text: string) => { output.push(text); },
  });
  expect(unexpected).toEqual([]);
  expect(mutations).not.toHaveBeenCalled();
  expect(result.code).toBe(1);
  expect(result.summary.roles[0].complete).toBe(false);
  expect(result.summary.certification).toContain("Attempted UI proof only");
  expect(result.summary.network).toEqual([]);
  expect(result.summary.failures).toContain("Slow-4G budgets were not proved");
  for (const { width } of VIEWPORTS) for (const step of UI_STEPS) expect(result.summary.failures).toContain(`Missing complete ${step} evidence at ${width}px`);
  for (const secret of [...Object.values(passwords), unexpectedIdentity, shared.vanityAlias, shared.linkCode]) {
    expect(JSON.stringify(result.summary) + output.join("")).not.toContain(secret);
  }
  return { ...result, signIn: result.summary.roles[0].signIn, reads, stopBeforeUi, contexts };
}

function expectSetupFailure(summary: Awaited<ReturnType<typeof fixture>>["summary"], failureCode: string) {
  expect(summary.failureCode).toBe(failureCode);
  const bugs = bugsFromSummary(summary);
  expect(bugs.some(bug => bug.key === keyOf("seeker-journey", "sign-in"))).toBe(false);
  expect(bugs.find(bug => bug.key === keyOf("seeker-journey", "/setup#seeker-journey"))?.body).toContain(failureCode);
  expect(planIssueActions({ summary, openIssues: [{ number: 2184, body: "<!-- live-qa-key: seeker-journey:sign-in -->" }], runUrl: "https://example.test/run" }).some(action => action.kind === "close")).toBe(false);
}

describe("seeker journey sandbox setup and auth reporting", () => {
  it.each([access, { verifiedCompanyAccess: true, workEmailDomain: SANDBOX_DOMAIN }])("admits the exact verified demo profile and deliberately stops before UI (%j)", async validAccess => {
    const result = await fixture({ access: validAccess });
    expect(result.stopBeforeUi).toHaveBeenCalledOnce();
    expect(result.reads).toContain("seeker:/api/companies/synthetic-uncovered");
    expect(result.reads).toContain("referrer:/api/referrer-fast-track/me");
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.reads.filter(read => read.endsWith("/mine"))).toHaveLength(3);
    expect(result.summary.cleanup).toMatchObject({ ok: true, ids: [] });
    expectSetupFailure(result.summary, "journey_step_failed");
  });

  it("never trusts a covered company as uncovered from the list alone (BUG-2671)", async () => {
    const result = await fixture({ uncoveredPresent: true });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.reads).toContain("seeker:/api/companies/synthetic-uncovered");
    expectSetupFailure(result.summary, "journey_step_failed");
  });

  it.each([
    { shared: null }, { shared: { ...shared, vanityUrl: rawFailure } },
    { shared: { ...shared, companyDomain: "wipro.com" } },
    { shareFailure: "http" as const }, { shareFailure: "network" as const },
  ])("refuses unavailable shared-entry proof before UI (%j)", async config => {
    const result = await fixture(config);
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toMatchObject({ ok: true, ids: [] });
    expectSetupFailure(result.summary, "sandbox_share_link_unavailable");
  });

  it.each([
    null, {}, { ...access, verifiedCompanyAccess: false }, { ...access, codeRequired: true },
    { ...access, workEmailDomain: "wipro.com" }, { ...access, workEmailDomain: "other.example.test" },
    { ...access, workEmailDomain: null }, { verifiedCompanyAccess: true },
    { ...access, verifiedCompanyAccess: "true" }, { ...access, workEmailDomain: 42 },
    { ...access, codeRequired: "false" }, { access },
  ])("refuses unverified or malformed access before UI or cleanup (%j)", async invalidAccess => {
    const result = await fixture({ access: invalidAccess });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.some(read => /summary|mine|ledger/.test(read))).toBe(false);
    expectSetupFailure(result.summary, "sandbox_referrer_unverified");
  });

  it.each(["http", "network"] as const)("refuses a failed access read (%s) with the setup stage", async accessFailure => {
    const result = await fixture({ accessFailure });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.some(read => /summary|mine|ledger/.test(read))).toBe(false);
    expectSetupFailure(result.summary, "sandbox_referrer_unverified");
  });

  it.each(["empty", "http", "network"] as const)("keeps auth successful after a wallet failure (%s), without cleanup", async wallet => {
    const result = await fixture({ wallet });
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.some(read => /mine|ledger/.test(read))).toBe(false);
    expectSetupFailure(result.summary, "free_only_wallet_unavailable");
  });

  it.each(["missing", "http"] as const)("keeps auth successful after a company readiness failure (%s)", async company => {
    const result = await fixture({ company });
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
    expectSetupFailure(result.summary, "sandbox_company_unavailable");
  });

  it("never cleans up from an uninitialized owner snapshot", async () => {
    const result = await fixture({ ownerListFailure: true });
    expect(result.signIn).toMatchObject({ ok: true, status: 200, attempts });
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.filter(read => read.endsWith("/mine"))).toHaveLength(1);
    expect(result.reads.some(read => read.endsWith("/ledger"))).toBe(false);
    expectSetupFailure(result.summary, "owner_list_unavailable");
  });

  it.each(["seeker", "referrer"] as const)("rejects a wrong %s identity without exposing it", async audience => {
    const result = await fixture({ identity: { audience, email: unexpectedIdentity } });
    expect(result.signIn.ok).toBe(false);
    expect(result.signIn.attempts).toEqual(audience === "seeker"
      ? [{ ...attempts[0], identityVerified: false, failureCode: "identity_unverified" }]
      : [attempts[0], { ...attempts[1], identityVerified: false, failureCode: "identity_unverified" }]);
    expect(result.summary.failureCode).toBe("identity_unverified");
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.some(read => read.endsWith("/access"))).toBe(false);
  });

  it.each(["seeker", "referrer"] as const)("keeps an actual %s auth rejection false/401 with a safe explanation", async rejected => {
    const result = await fixture({ rejected });
    expect(result.signIn).toMatchObject({ ok: false, status: 401, message: expect.stringContaining("rejected") });
    expect(result.signIn.attempts).toEqual(rejected === "seeker"
      ? [{ ...attempts[0], status: 401, identityVerified: false, failureCode: "sign_in_rejected" }]
      : [attempts[0], { ...attempts[1], status: 401, identityVerified: false, failureCode: "sign_in_rejected" }]);
    const [bug] = bugsFromSummary(result.summary);
    expect(bug.title).toBe("Live QA: seeker-journey sign-in fails (401)");
    expect(bug.body).not.toContain("no answer");
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
  });

  it("resets aggregate status when the second sign-in request throws", async () => {
    const result = await fixture({ signInRequestFailure: "referrer" });
    expect(result.signIn).toEqual({
      ok: false, status: null, message: "Demo sign-in request failed",
      attempts: [attempts[0], { ...attempts[1], status: null, identityVerified: false, failureCode: "sign_in_request_failed" }],
    });
    expect(result.summary.failureCode).toBe("sign_in_request_failed");
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
    expect(result.reads.some(read => read.endsWith("/access"))).toBe(false);
  });

  it.each(["signInRequestFailure", "identityReadFailure"] as const)("keeps %s closed and safe", async failure => {
    const result = await fixture({ [failure]: "seeker" });
    expect(result.signIn.ok).toBe(false);
    expect(result.signIn).toHaveProperty("message", expect.any(String));
    expect(result.signIn.attempts[0]).toMatchObject({ status: failure === "signInRequestFailure" ? null : 200, identityVerified: false });
    expect(result.summary.failureCode).toBe(failure === "signInRequestFailure" ? "sign_in_request_failed" : "identity_unverified");
    expect(result.stopBeforeUi).not.toHaveBeenCalled();
    expect(result.summary.cleanup).toBeNull();
  });
});


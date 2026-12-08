// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runMeanwhileQa } from "./live-qa-meanwhile.mjs";
import { ACCOUNTS, ORIGIN } from "./live-qa-signed-in.mjs";
import { matchesMeanwhileFilters } from "./liveQaMeanwhileBrowser.mjs";

const NOW = Date.parse("2026-12-07T00:00:00.000Z");
const API = "a".repeat(40), WEB = "b".repeat(40), NEXT = "c".repeat(40);
const SECRET = "never-persist-this-seeker-password";
const company = (slug: string, presence: "none" | "present") => ({
  slug, name: slug === "waiting" ? "Waiting Company" : "Matching Company", initials: "CO",
  industry: "Technology", location: "Worldwide", functions: ["Engineering"], blurb: "Official directory company",
  domains: [`${slug}.example`], referrerPresence: presence,
});
const target = company("waiting", "none"), alternative = company("matching", "present");
const suggestions = () => ({ companies: [{ slug: alternative.slug, name: alternative.name,
  syncedAt: new Date(NOW - 60_000).toISOString(), jobs: [{ id: 1, title: "Software Engineer", locations: ["München"], applyUrl: "https://matching.example/careers/engineer" }],
}] });
type ReadReply = { status: number; body: object | string | null; cacheControl: string };
type FixtureOptions = {
  healthStatus?: number; api?: string; web?: string; routeStatus?: number; empty?: boolean; stale?: boolean;
  malformed?: boolean; readError?: boolean; drift?: "api" | "web"; auth?: "reject" | "throw" | "wrong-identity" | "identity-error";
};
function fixture(options: FixtureOptions = {}) {
  const artifacts = new Map<string, string>();
  let healthReads = 0, webReads = 0;
  const read = vi.fn(async (route: string): Promise<ReadReply> => {
    if (options.readError) throw Error(`${SECRET} private@example.test token=secret`);
    if (route === "/api/health/ready") {
      healthReads++;
      return { status: options.healthStatus ?? 200, body: { ok: true, state: "ready", commitSha: options.drift === "api" && healthReads > 1 ? NEXT : options.api ?? API }, cacheControl: "no-store" };
    }
    if (route === "/") {
      webReads++;
      const sha = options.drift === "web" && webReads > 1 ? NEXT : options.web ?? WEB;
      return { status: 200, body: `<meta name="git-commit" content="${sha}">`, cacheControl: "no-cache" };
    }
    if (route === "/api/companies") return { status: 200, body: { companies: [target, alternative].map(({ referrerPresence: _presence, ...row }) => row) }, cacheControl: "no-store" };
    if (route === "/api/companies/waiting") return { status: 200, body: { company: target }, cacheControl: "no-store" };
    if (route === "/api/companies/matching") return { status: 200, body: { company: alternative }, cacheControl: "no-store" };
    if (route.startsWith("/api/companies/waiting/similar?")) {
      const body = suggestions();
      if (options.stale) body.companies[0].syncedAt = new Date(NOW - 3_600_001).toISOString();
      return { status: options.routeStatus ?? 200, body: options.malformed ? { companies: [{ privateEmail: `private@example.test ${SECRET}` }] } : options.empty ? { companies: [] } : body, cacheControl: "no-store" };
    }
    throw Error("Unexpected fixture read");
  });
  const post = vi.fn(async () => {
    if (options.auth === "throw") throw Error(`${SECRET} private@example.test`);
    return { status: () => options.auth === "reject" ? 401 : 200 };
  });
  const get = vi.fn(async () => ({ status: () => options.auth === "identity-error" ? 503 : 200,
    json: async () => ({ result: { data: { email: options.auth === "wrong-identity" ? "other-private@example.test" : ACCOUNTS.seeker.email } } }),
  }));
  const context = () => ({ request: { post, get }, route: vi.fn(async () => {}),
    newPage: vi.fn(async () => { throw Error(`${SECRET} browser failure private@example.test`); }),
    setOffline: vi.fn(async () => {}), close: vi.fn(async () => {}),
  });
  const contexts = [context(), context()];
  const browser = { newContext: vi.fn().mockResolvedValueOnce(contexts[0]).mockResolvedValueOnce(contexts[1]), close: vi.fn(async () => {}) };
  const launch = vi.fn().mockResolvedValue(browser);
  const appendSummary = vi.fn(async (text: string) => { artifacts.set("step-summary", text); });
  const setOutput = vi.fn(async (text: string) => { artifacts.set("output", text); });
  const run = (password = SECRET) => runMeanwhileQa({ password, launch, read, outDir: "fixture-evidence", makeDir: vi.fn(async () => {}),
    persist: vi.fn(async (file: string, text: string) => { artifacts.set(file, text); }), appendSummary, setOutput,
  });
  return { run, read, launch, browser, contexts, post, get, artifacts };
}

beforeEach(() => {
  vi.stubEnv("GITHUB_ACTIONS", "true");
  vi.stubEnv("GITHUB_EVENT_NAME", "workflow_dispatch");
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

interface CapturedArtifacts { artifacts: ReadonlyMap<string, string> }
const assertSanitizedFailure = (h: CapturedArtifacts) => {
  const summary = h.artifacts.get("fixture-evidence/summary.json");
  expect(summary).toBeDefined();
  for (const text of h.artifacts.values()) {
    expect(text).not.toContain(SECRET);
    expect(text).not.toMatch(/private@example\.test|other-private@example\.test|token=secret/);
    expect(text).not.toContain(ACCOUNTS.seeker.email);
  }
  expect(JSON.parse(summary ?? "{}").failures.length).toBeGreaterThan(0);
};

describe("canonical Meanwhile runner failure boundaries", () => {
  it.each(["schedule", "workflow_run", "push"])("refuses %s before reads, browser or authentication", async event => {
    vi.stubEnv("GITHUB_EVENT_NAME", event);
    const h = fixture(), result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
    assertSanitizedFailure(h);
  });

  it("requires the existing seeker secret before any canonical read", async () => {
    const h = fixture(), result = await h.run("");
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("demo_credentials_missing");
    expect(h.read).not.toHaveBeenCalled();
    expect(h.launch).not.toHaveBeenCalled();
    assertSanitizedFailure(h);
  });

  it.each([{ healthStatus: 503 }, { api: "bad" }, { web: "bad" }, { readError: true }])("requires both ready full release identities before browser launch (%j)", async fault => {
    const h = fixture(fault), result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("release_unavailable");
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
    assertSanitizedFailure(h);
  });

  it.each([
    { options: { routeStatus: 404 }, code: "feature_off" },
    { options: { routeStatus: 503 }, code: "invalid_live_evidence" },
    { options: { empty: true }, code: "no_live_eligible_alternative" },
    { options: { stale: true }, code: "invalid_live_evidence" },
    { options: { malformed: true }, code: "invalid_live_evidence" },
  ])("refuses absent or invalid real alternatives before browser/auth ($code)", async ({ options, code }) => {
    const h = fixture(options), result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe(code);
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.post).not.toHaveBeenCalled();
    expect(result.summary.steps).toEqual([]);
    assertSanitizedFailure(h);
  });

  it.each([
    { auth: "reject", code: "sign_in_rejected" }, { auth: "throw", code: "sign_in_request_failed" },
    { auth: "wrong-identity", code: "identity_unverified" }, { auth: "identity-error", code: "identity_unverified" },
  ] as const)("never retries $auth or opens a page before exact seeker identity", async ({ auth, code }) => {
    const h = fixture({ auth }), result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe(code);
    expect(result.summary.signIn.identityVerified).toBe(false);
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.post).toHaveBeenCalledWith(`${ORIGIN}/api/auth/reviewer/sign-in`, expect.objectContaining({ data: { email: ACCOUNTS.seeker.email, password: SECRET }, maxRedirects: 0 }));
    for (const context of h.contexts) {
      expect(context.newPage).not.toHaveBeenCalled();
      expect(context.close).toHaveBeenCalledTimes(1);
    }
    expect(h.browser.close).toHaveBeenCalledTimes(1);
    assertSanitizedFailure(h);
  });

  it.each(["api", "web"] as const)("rejects %s release drift even after exact sign-in", async drift => {
    const h = fixture({ drift }), result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.signIn).toMatchObject({ ok: true, identityVerified: true, attempts: 1 });
    expect(result.summary.stableRelease).toBe(false);
    expect(result.summary.failures.length).toBeGreaterThan(0);
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.browser.newContext).toHaveBeenCalledTimes(2);
    expect(h.browser.newContext).toHaveBeenNthCalledWith(1, expect.objectContaining({ serviceWorkers: "block" }));
    for (const context of h.contexts) expect(context.close).toHaveBeenCalledTimes(1);
    expect(h.browser.close).toHaveBeenCalledTimes(1);
    assertSanitizedFailure(h);
  });

  it("does not mistake successful authentication and stable releases for complete UI evidence", async () => {
    const h = fixture(), result = await h.run();
    expect(result.summary.signIn.identityVerified).toBe(true);
    expect(result.summary.stableRelease).toBe(true);
    expect(result.code).toBe(1);
    expect(result.summary.failures.length).toBeGreaterThan(0);
    expect(result.summary.certification).toContain("24-hour Sentry watch");
    assertSanitizedFailure(h);
  });
});

describe("canonical filter evidence uses the product's matching semantics", () => {
  it("accepts real accent-folded titles, Unicode terms and Bengaluru/Bangalore aliases", () => {
    const companies = suggestions().companies;
    companies[0].jobs[0] = { ...companies[0].jobs[0], title: "Ingénieur données – 東京", locations: ["Bangalore, India"] };
    expect(matchesMeanwhileFilters(companies, { q: "ingenieur données 東京", loc: "Bengaluru" })).toBe(true);
  });

  it("does not treat substrings inside a place name as a matching country", () => {
    const companies = suggestions().companies;
    companies[0].jobs[0].locations = ["Austin"];
    expect(matchesMeanwhileFilters(companies, { loc: "US" })).toBe(false);
  });

  it("rejects even one wrong title or location in the displayed result", () => {
    const companies = suggestions().companies;
    companies[0].jobs.push({ ...companies[0].jobs[0], id: 18, title: "Product designer", locations: ["Hyderabad, India"] });
    expect(matchesMeanwhileFilters(companies, { q: "software engineer" })).toBe(false);
    expect(matchesMeanwhileFilters(companies, { loc: "München" })).toBe(false);
  });
});

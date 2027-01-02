// AGENT-PUBLIC-mcp (D-448): the public, read-only MCP any AI assistant can call without an account.
import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import type { PublicCompany } from "../shared/companies";
import type { SearchResponse } from "../shared/search";
import { createPublicCompanyJobsReader, type StoredCatalogJob } from "./jobCatalogRoutes";
import { PUBLIC_MCP_PATH, PUBLIC_MCP_RATE_LIMIT, PUBLIC_MCP_TOOLS, registerPublicMcpRoutes, type PublicMcpDeps } from "./publicMcp";
import { FREE_ALLOWANCE_LINE } from "../shared/moneyCopy";

vi.mock("./sentry", () => ({ captureServerError: vi.fn() }));

const company: PublicCompany = { slug: "openai", name: "OpenAI", initials: "O", industry: "AI research", location: "Global", functions: ["Research"], blurb: "Find a warmer path into OpenAI.", domains: ["openai.com"], referrerPresence: "none" };
const answer: SearchResponse = {
  kind: "company-name", query: "openai",
  companies: [{ ...company, referrerPresence: "none" }],
  discovered: [{ name: "OpenAIRE", domain: "openaire.eu", source: "wikidata" }],
  jobLink: null,
  jobs: [{ id: 1, companySlug: "openai", companyName: "OpenAI", title: "Engineer", locations: ["Remote"], applyUrl: "https://jobs.ashbyhq.com/openai/1", publishedAt: null, level: 5, referrerPresence: "present" }],
  catalogState: "ok",
};

function appWith(over: Partial<PublicMcpDeps> = {}) {
  const deps: PublicMcpDeps = {
    search: vi.fn(async () => answer),
    getCompany: vi.fn(async (slug: string) => (slug === "openai" ? company : undefined)),
    companyJobs: vi.fn(async () => ({ state: "listed" as const, jobs: [{ title: "Engineer", locations: ["Remote"], applyUrl: "https://jobs.ashbyhq.com/openai/1", publishedAt: "2026-12-01T00:00:00.000Z" }] })),
    ...over,
  };
  const app = express();
  registerPublicMcpRoutes(app, deps);
  return { app, deps };
}
const rpc = (app: express.Express, method: string, params?: unknown) =>
  request(app).post(PUBLIC_MCP_PATH).send({ jsonrpc: "2.0", id: 1, method, ...(params === undefined ? {} : { params }) });
const call = async (app: express.Express, name: string, args?: unknown) => {
  const response = await rpc(app, "tools/call", { name, ...(args === undefined ? {} : { arguments: args }) });
  const result = response.body.result as { content: Array<{ text: string }>; isError?: boolean };
  return { response, result, text: result.content[0].text };
};

describe("search_referrals company-name typos (SEARCH-company-typos, D-498)", () => {
  it("says which company the results are for, or offers the names it may mean, each with its request page", async () => {
    const corrected = appWith({ search: vi.fn(async () => ({ ...answer, query: "opnai", correctedQuery: "OpenAI" })) });
    const one = JSON.parse((await call(corrected.app, "search_referrals", { query: "opnai" })).text);
    expect(one.showingResultsFor).toBe("OpenAI");
    expect(one.searchedFor).toBe("opnai");
    expect(one.didYouMean).toBeUndefined();
    const unclear = appWith({ search: vi.fn(async () => ({ ...answer, companies: [], query: "acmz", suggestions: [{ slug: "acmd", name: "Acmd" }, { slug: "acmf", name: "Acmf" }] })) });
    const two = JSON.parse((await call(unclear.app, "search_referrals", { query: "acmz" })).text);
    expect(two.showingResultsFor).toBeUndefined();
    expect(two.didYouMean).toEqual([{ name: "Acmd", slug: "acmd", requestPage: "https://skipwait.me/explore/acmd" }, { name: "Acmf", slug: "acmf", requestPage: "https://skipwait.me/explore/acmf" }]);
    const plain = JSON.parse((await call(appWith().app, "search_referrals", { query: "openai" })).text);
    expect("showingResultsFor" in plain || "didYouMean" in plain).toBe(false);
  });
});

describe("search_referrals job filters (JOBS-filters-more, D-501)", () => {
  const explorerPage = {
    jobs: [{
      id: 9, companySlug: "openai", companyName: "OpenAI", title: "Staff Engineer", locations: ["Remote"], workMode: "remote",
      department: null, jobFunction: null, level: 8, applyUrl: "https://jobs.ashbyhq.com/openai/9", snippet: "",
      publishedAt: "2026-12-01T00:00:00.000Z", referrerPresence: "present",
      employmentType: "full_time", postedSalary: { min: 150000, max: 200000, currency: "USD", period: "year" },
    }],
    total: 42, nextOffset: null,
    facets: { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} },
  };

  it("accepts the same filters as /jobs, runs the same catalog query and returns honest filtered jobs", async () => {
    const searchJobs = vi.fn(async () => explorerPage);
    const { app, deps } = appWith({ searchJobs });
    const { result, text } = await call(app, "search_referrals", {
      query: "engineer", location: "Bengaluru", company: ["openai"], employmentType: "full_time",
      postedSalary: "posted", referrer: "verified", industry: "AI research", sort: "relevant",
    });
    expect(result.isError).toBeUndefined();
    expect(deps.search).toHaveBeenCalledWith("engineer", expect.any(String), "Bengaluru", false, true);
    expect(searchJobs).toHaveBeenCalledExactlyOnceWith({
      q: "engineer", location: "Bengaluru", company: ["openai"], employmentType: "full_time",
      postedSalary: "posted", referrer: "verified", industry: "AI research", sort: "relevant", offset: 0,
    });
    const body = JSON.parse(text);
    expect(body.total).toBe(42);
    expect(body.jobs).toEqual([{
      title: "Staff Engineer", company: "OpenAI", locations: ["Remote"],
      applyOnCareersSite: "https://jobs.ashbyhq.com/openai/9", insiders: "Referrers here",
      requestPage: "https://skipwait.me/explore/openai", posted: "2026-12-01T00:00:00.000Z",
      employmentType: "full_time", postedSalary: { min: 150000, max: 200000, currency: "USD", period: "year" },
    }]);
    expect(body.companies[0].slug).toBe("openai");
    expect(text).not.toMatch(/"id"|"level"|"initials"|"domains"/);
    const tool = PUBLIC_MCP_TOOLS.find(item => item.name === "search_referrals");
    const properties = (tool?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    for (const filter of ["company", "workMode", "level", "function", "posted", "employmentType", "postedSalary", "referrer", "industry", "sort"]) {
      expect(properties[filter]).toBeDefined();
    }
  });

  it("does not run the catalog query when no filter is sent", async () => {
    const searchJobs = vi.fn(async () => explorerPage);
    const { app } = appWith({ searchJobs });
    const body = JSON.parse((await call(app, "search_referrals", { query: "openai" })).text);
    expect(searchJobs).not.toHaveBeenCalled();
    expect(body.total).toBeUndefined();
    expect(body.jobs[0].title).toBe("Engineer");
  });

  it("refuses invalid filter arguments without reading any data source", async () => {
    const searchJobs = vi.fn(async () => explorerPage);
    const { app, deps } = appWith({ searchJobs });
    for (const args of [
      { query: "engineer", employmentType: "unknown" }, { query: "engineer", employmentType: "freelance" },
      { query: "engineer", postedSalary: "yes" }, { query: "engineer", referrer: "present" },
      { query: "engineer", company: ["BAD_SLUG"] }, { query: "engineer", industry: "x".repeat(81) },
      { query: "engineer", sort: "oldest" }, { query: "engineer", level: 11 },
    ]) {
      expect((await call(app, "search_referrals", args)).result.isError).toBe(true);
    }
    expect(deps.search).not.toHaveBeenCalled();
    expect(searchJobs).not.toHaveBeenCalled();
  });

  it("turns an unavailable catalog read into a plain tool error", async () => {
    const { app } = appWith({ searchJobs: vi.fn(async () => { throw new Error("db password=secret"); }) });
    const { result, text } = await call(app, "search_referrals", { query: "engineer", referrer: "verified" });
    expect(result.isError).toBe(true);
    expect(text).toBe("Job listings are unavailable right now. Try again in a moment.");
    expect(text).not.toContain("secret");
  });
});

describe("search_referrals paging (SEARCH-api-paging)", () => {
  const jobs = Array.from({ length: 45 }, (_, index) => ({
    id: index + 1, companySlug: "openai", companyName: "OpenAI", title: `Engineer ${index + 1}`, locations: ["Remote"],
    applyUrl: `https://jobs.ashbyhq.com/openai/${index + 1}`, publishedAt: null, level: 5, referrerPresence: "present" as const,
  }));
  const explorerJob = {
    id: 9, companySlug: "openai", companyName: "OpenAI", title: "Staff Engineer", locations: ["Remote"], workMode: "remote",
    department: null, jobFunction: null, level: 8, applyUrl: "https://jobs.ashbyhq.com/openai/9", snippet: "",
    publishedAt: "2026-12-01T00:00:00.000Z", referrerPresence: "present",
    employmentType: "full_time", postedSalary: { min: 150000, max: 200000, currency: "USD", period: "year" },
  };
  const facets = { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} };

  it("pages the unfiltered answer in 10-job steps with total and nextOffset", async () => {
    const search = vi.fn(async (_q: string, _key?: string, _loc?: string, _details?: boolean, _typos?: boolean, _locationDefault?: boolean, offset?: number) => {
      const at = offset ?? 0;
      return { ...answer, jobs: jobs.slice(at, at + 20), total: 45, nextOffset: at + 20 < 45 ? at + 20 : null };
    });
    const { app } = appWith({ search });
    const first = await call(app, "search_referrals", { query: "openai", offset: 0 });
    expect(search).toHaveBeenLastCalledWith("openai", expect.any(String), undefined, false, true, false, 0);
    const body = JSON.parse(first.text);
    expect(body.jobs).toHaveLength(10);
    expect(body.jobs[0].title).toBe("Engineer 1");
    expect(body.total).toBe(45);
    expect(body.nextOffset).toBe(10);
    const second = await call(app, "search_referrals", { query: "openai", offset: 10 });
    expect(search).toHaveBeenLastCalledWith("openai", expect.any(String), undefined, false, true, false, 10);
    const secondBody = JSON.parse(second.text);
    expect(secondBody.jobs[0].title).toBe("Engineer 11");
    expect(secondBody.nextOffset).toBe(20);
    const last = await call(app, "search_referrals", { query: "openai", offset: 40 });
    const lastBody = JSON.parse(last.text);
    expect(lastBody.jobs).toHaveLength(5);
    expect(lastBody.total).toBe(45);
    expect(lastBody.nextOffset).toBeNull();
  });

  it("keeps the plain unfiltered answer without total or nextOffset", async () => {
    const { app, deps } = appWith();
    const body = JSON.parse((await call(app, "search_referrals", { query: "openai" })).text);
    expect(deps.search).toHaveBeenCalledWith("openai", expect.any(String), undefined, false, true);
    expect("total" in body || "nextOffset" in body).toBe(false);
  });

  it("pages the filtered answer in 10-job steps with total and nextOffset", async () => {
    const page = (offset: number) => ({
      jobs: Array.from({ length: Math.max(0, Math.min(50, 42 - offset)) }, (_, index) => ({ ...explorerJob, id: offset + index + 1, title: `Role ${offset + index + 1}` })),
      total: 42, nextOffset: offset + 50 < 42 ? offset + 50 : null, facets,
    });
    const searchJobs = vi.fn(async (query: { offset?: number }) => page(query.offset ?? 0));
    const { app } = appWith({ searchJobs });
    const first = await call(app, "search_referrals", { query: "engineer", referrer: "verified", offset: 0 });
    expect(searchJobs).toHaveBeenLastCalledWith({ q: "engineer", referrer: "verified", offset: 0 });
    const body = JSON.parse(first.text);
    expect(body.jobs).toHaveLength(10);
    expect(body.jobs[0].title).toBe("Role 1");
    expect(body.total).toBe(42);
    expect(body.nextOffset).toBe(10);
    const second = await call(app, "search_referrals", { query: "engineer", referrer: "verified", offset: 10 });
    expect(searchJobs).toHaveBeenLastCalledWith({ q: "engineer", referrer: "verified", offset: 10 });
    const secondBody = JSON.parse(second.text);
    expect(secondBody.jobs[0].title).toBe("Role 11");
    expect(secondBody.nextOffset).toBe(20);
    const last = await call(app, "search_referrals", { query: "engineer", referrer: "verified", offset: 40 });
    const lastBody = JSON.parse(last.text);
    expect(lastBody.jobs).toHaveLength(2);
    expect(lastBody.total).toBe(42);
    expect(lastBody.nextOffset).toBeNull();
  });

  it("refuses invalid offsets without reading any data source", async () => {
    const searchJobs = vi.fn(async () => ({ jobs: [], total: 0, nextOffset: null, facets }));
    const { app, deps } = appWith({ searchJobs });
    for (const offset of [-1, 1.5, 1_000_001, "abc", null]) {
      expect((await call(app, "search_referrals", { query: "engineer", offset })).result.isError).toBe(true);
      expect((await call(app, "search_referrals", { query: "engineer", referrer: "verified", offset })).result.isError).toBe(true);
    }
    expect(deps.search).not.toHaveBeenCalled();
    expect(searchJobs).not.toHaveBeenCalled();
  });

  it("advertises offset on the search_referrals tool", () => {
    const tool = PUBLIC_MCP_TOOLS.find(item => item.name === "search_referrals");
    const properties = (tool?.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
    expect(properties.offset).toBeDefined();
    expect(tool?.description).toContain("offset");
  });
});

describe("public MCP protocol", () => {
  it("initializes without any token and lists exactly three read-only tools", async () => {
    const { app } = appWith();
    const init = await rpc(app, "initialize", { protocolVersion: "2025-03-26" });
    expect(init.status).toBe(200);
    expect(init.headers["cache-control"]).toBe("no-store");
    expect(init.body.result).toMatchObject({ serverInfo: { name: "skipwait-public" }, capabilities: { tools: {} } });
    expect(init.body.result.instructions).toContain("Nothing here sends, spends or signs anyone in");
    // D-780: the read-only promise stays, and acting points at the person's own live grant.
    expect(init.body.result.instructions).toContain("only under that person's own live grant");
    expect(init.body.result.instructions).toContain("https://skipwait.me/llms.txt");
    expect(init.body.result.instructions).not.toContain("not open yet");
    expect(init.body.result.instructions).not.toContain("only inside that person's own signed-in account");
    const list = await rpc(app, "tools/list");
    const tools = list.body.result.tools as Array<{ name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }>;
    expect(tools.map(tool => tool.name)).toEqual(["search_referrals", "get_company", "how_it_works"]);
    for (const tool of tools) expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(PUBLIC_MCP_TOOLS).toHaveLength(3);
  });

  it("answers notifications with 202, refuses batches, unknown methods and non-POST", async () => {
    const { app } = appWith();
    expect((await request(app).post(PUBLIC_MCP_PATH).send({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await request(app).post(PUBLIC_MCP_PATH).send([{ jsonrpc: "2.0", id: 1, method: "ping" }])).status).toBe(400);
    expect((await rpc(app, "resources/list")).body.error.code).toBe(-32601);
    expect((await rpc(app, "ping")).body.result).toEqual({});
    const get = await request(app).get(PUBLIC_MCP_PATH);
    expect(get.status).toBe(405);
    expect(get.headers.allow).toBe("POST");
  });

  it("rate-limits per client and says when to retry", async () => {
    let at = 1_000_000;
    const { app } = appWith({ now: () => at });
    for (let i = 0; i < PUBLIC_MCP_RATE_LIMIT; i += 1) expect((await rpc(app, "ping")).status).toBe(200);
    const refused = await rpc(app, "ping");
    expect(refused.status).toBe(429);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    at += 60_000;
    expect((await rpc(app, "ping")).status).toBe(200);
  });
});

describe("public MCP tools", () => {
  it("search_referrals returns companies, worldwide companies and jobs with honest insider lines and request pages only", async () => {
    const { app, deps } = appWith();
    const { result, text } = await call(app, "search_referrals", { query: "openai", location: "Bengaluru" });
    expect(result.isError).toBeUndefined();
    // SEARCH-company-typos (D-498): agents get the same typo help as the search box.
    // SEARCH-mcp-location-mode (D-1158): a ranked place asks universal search for location details.
    expect(deps.search).toHaveBeenCalledWith("openai", expect.any(String), "Bengaluru", true, true);
    const body = JSON.parse(text);
    expect(body.locationMode).toBe("rank");
    expect(body.companies[0]).toEqual({ name: "OpenAI", slug: "openai", industry: "AI research", insiders: "Request now · goes to OpenAI employees as they join", requestPage: "https://skipwait.me/explore/openai" });
    expect(body.worldwideCompanies[0]).toEqual({ name: "OpenAIRE", domain: "openaire.eu", requestPage: "https://skipwait.me/explore?q=OpenAIRE" });
    expect(body.jobs[0]).toMatchObject({ title: "Engineer", insiders: "Referrers here", applyOnCareersSite: "https://jobs.ashbyhq.com/openai/1", requestPage: "https://skipwait.me/explore/openai" });
    expect(text).not.toMatch(/"id"|"level"|"initials"|"domains"/);
  });

  it("get_company returns facts, jobs, the request page and the independence line", async () => {
    const { app } = appWith();
    const body = JSON.parse((await call(app, "get_company", { slug: "openai" })).text);
    expect(body).toMatchObject({ name: "OpenAI", website: "https://openai.com", insiders: "Request now · goes to OpenAI employees as they join", requestPage: "https://skipwait.me/explore/openai", independence: "skipwait.me is independent and not affiliated with OpenAI." });
    expect(body.openJobs).toEqual([{ title: "Engineer", locations: ["Remote"], applyOnCareersSite: "https://jobs.ashbyhq.com/openai/1", posted: "2026-12-01T00:00:00.000Z" }]);
  });

  it("get_company says plainly when jobs are not listed, and errors for an unknown slug", async () => {
    const { app } = appWith({ companyJobs: vi.fn(async () => ({ state: "unavailable" as const })) });
    const body = JSON.parse((await call(app, "get_company", { slug: "openai" })).text);
    expect(body.openJobs).toEqual([]);
    expect(body.jobsNote).toContain("can still request a referral with a job link");
    const unknown = await call(app, "get_company", { slug: "no-such" });
    expect(unknown.result.isError).toBe(true);
  });

  it("refuses bad arguments and unknown tools without calling any data source", async () => {
    const { app, deps } = appWith();
    for (const [name, args] of [["search_referrals", {}], ["search_referrals", { query: "x".repeat(201) }], ["search_referrals", { query: "a", extra: 1 }], ["get_company", { slug: "../etc" }], ["how_it_works", { a: 1 }], ["send_request", {}]] as const) {
      expect((await call(app, name, args)).result.isError).toBe(true);
    }
    expect(deps.search).not.toHaveBeenCalled();
    expect(deps.getCompany).not.toHaveBeenCalled();
  });

  it("how_it_works states privacy, cost location and the live grant acting surface, with no price (D-780)", async () => {
    const { app } = appWith();
    const text = (await call(app, "how_it_works")).text;
    const body = JSON.parse(text);
    expect(text).toContain("stay hidden until an employee accepts");
    expect(text).toContain("https://skipwait.me/pricing");
    expect(text).toContain("No referral or interview is guaranteed.");
    expect(text).not.toMatch(/₹|Rs\.?\s?\d|\$\s?\d/);
    // D-780: the public MCP must not say acting is closed; it points at the live grant surface.
    expect(text).not.toContain("not open yet");
    expect(text).not.toContain("only inside that person's own signed-in account");
    expect(body.assistants).toContain("only under that person's own live grant");
    expect(body.assistants).toContain("OAuth 2.0 authorization code + PKCE");
    expect(body.assistants).toContain("/connect-assistant");
    expect(body.assistants).toContain("POST https://skipwait.me/api/mcp");
    expect(body.assistants).toContain("/api/agent/v1/*");
    expect(body.assistants).toContain("approval by default");
    expect(body.assistants).toContain("auto-send inside the grant's limits");
    expect(body.assistants).toContain("never as a referrer");
    expect(body.assistants).toContain("https://skipwait.me/llms.txt");
    // D-780: the seeker sign-in step names the real ways in.
    expect(body.steps[1]).toContain("email");
    expect(body.steps[1]).toContain("one-click link and code");
    expect(body.steps[1]).toContain("password");
    expect(body.steps[1]).toContain("social");
  });

  it("how_it_works states the verified-card free allowance from the shared money line (D-400000)", async () => {
    const { app } = appWith();
    const body = JSON.parse((await call(app, "how_it_works")).text);
    expect(body.cost).toBe(`Seekers get ${FREE_ALLOWANCE_LINE} Current prices are only on https://skipwait.me/pricing. Employees are never paid.`);
    expect(body.cost).toContain("First referral request free, no card. After that, 3 referral requests a month with a verified card, and no carry-forward.");
    expect(body.cost).toContain("no card");
    expect(body.cost).toContain("no carry-forward");
    expect(body.cost).not.toContain("free monthly allowance");
    expect(body.cost).toContain("https://skipwait.me/pricing");
    expect(body.cost).toContain("Employees are never paid.");
    expect(body.cost).not.toMatch(/₹|Rs\.?\s?\d|\$\s?\d/);
  });

  it("how_it_works drops the card condition when the card mirror is off, keeping the same allowance facts (D-300001)", async () => {
    vi.resetModules();
    vi.doMock("../shared/planFamily", async importOriginal => ({
      ...await importOriginal<typeof import("../shared/planFamily")>(),
      FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD: false,
    }));
    try {
      const freshCopy = await import("../shared/moneyCopy");
      const freshMcp = await import("./publicMcp");
      const app = express();
      freshMcp.registerPublicMcpRoutes(app, {
        search: vi.fn(async () => answer),
        getCompany: vi.fn(async () => company),
        companyJobs: vi.fn(async () => ({ state: "listed" as const, jobs: [] })),
      });
      const response = await request(app).post(freshMcp.PUBLIC_MCP_PATH).send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "how_it_works" } });
      const body = JSON.parse((response.body.result as { content: Array<{ text: string }> }).content[0].text);
      expect(freshCopy.FREE_ALLOWANCE_LINE).toBe("First referral request free, no card.");
      expect(body.cost).toBe(`Seekers get ${freshCopy.FREE_ALLOWANCE_LINE} Current prices are only on https://skipwait.me/pricing. Employees are never paid.`);
      expect(body.cost).not.toContain("verified card");
      expect(body.cost).toContain("https://skipwait.me/pricing");
      expect(body.cost).toContain("Employees are never paid.");
    } finally {
      vi.doUnmock("../shared/planFamily");
      vi.resetModules();
    }
  });

  it("a failing data source becomes a plain tool error, never a stack trace", async () => {
    const { app } = appWith({ search: vi.fn(async () => { throw new Error("db password=secret"); }) });
    const { result, text } = await call(app, "search_referrals", { query: "openai" });
    expect(result.isError).toBe(true);
    expect(text).toBe("We could not complete that. Try again in a moment.");
  });
});

describe("createPublicCompanyJobsReader", () => {
  const row = (over: Partial<StoredCatalogJob>): StoredCatalogJob => ({ id: 1, companyId: 10, sourceId: 5, externalId: "1", title: "Role", rawLocation: null, locations: ["Remote"], workMode: "remote", department: null, jobFunction: null, level: 5, applyUrl: "https://jobs.example.com/1", snippet: "", publishedAt: "2026-11-01T00:00:00.000Z", closedAt: null, ...over });
  const store = (status: "verified" | "unverified" | null, rows: StoredCatalogJob[] = []) => ({
    findCompanyBySlug: vi.fn(async (slug: string) => (slug === "acme" ? { id: 10, slug } : null)),
    getSourceForCompany: vi.fn(async () => (status ? { id: 5, companyId: 10, provider: "greenhouse", boardToken: "acme", evidenceUrl: "https://acme.com/careers", status, lastFetchedAt: null } : null)),
    listCatalogJobs: vi.fn(async () => rows),
  });

  it("lists open jobs newest first with public fields only, capped", async () => {
    const read = createPublicCompanyJobsReader({ enabled: true, store: store("verified", [row({ id: 1, title: "Old" }), row({ id: 2, title: "New", publishedAt: "2026-12-01T00:00:00.000Z" }), row({ id: 3, title: "Closed", closedAt: "2026-11-20T00:00:00.000Z" })]) as never });
    const result = await read("acme", 1);
    expect(result).toEqual({ state: "listed", jobs: [{ title: "New", locations: ["Remote"], applyUrl: "https://jobs.example.com/1", publishedAt: "2026-12-01T00:00:00.000Z" }] });
  });

  // JOBS-refused-beats-allowlist (owner, 27 Dec 2026): the agent read must not see postings a person cannot. The
  // catalog route and this reader share a store, so a refusal applied in only one of them leaks through the other.
  it("answers unavailable for a source whose host is refused on its own terms", async () => {
    const refused = {
      findCompanyBySlug: vi.fn(async (slug: string) => (slug === "acme" ? { id: 10, slug } : null)),
      getSourceForCompany: vi.fn(async () => ({ id: 5, companyId: 10, provider: "sitemap", boardToken: "careers.hcltech.com", evidenceUrl: "https://careers.hcltech.com/sitemap.xml", status: "verified" as const, lastFetchedAt: null })),
      listCatalogJobs: vi.fn(async () => [row({ id: 1 })]),
    };
    expect(await createPublicCompanyJobsReader({ enabled: true, store: refused as never })("acme", 5)).toEqual({ state: "unavailable" });
    expect(refused.listCatalogJobs).not.toHaveBeenCalled();
  });

  it("answers unknown_company, and unavailable when switched off, unverified or without a source", async () => {
    expect(await createPublicCompanyJobsReader({ enabled: true, store: store("verified") as never })("nope", 5)).toEqual({ state: "unknown_company" });
    expect(await createPublicCompanyJobsReader({ enabled: false, store: store("verified") as never })("acme", 5)).toEqual({ state: "unavailable" });
    expect(await createPublicCompanyJobsReader({ enabled: true, store: store("unverified") as never })("acme", 5)).toEqual({ state: "unavailable" });
    expect(await createPublicCompanyJobsReader({ enabled: true, store: store(null) as never })("acme", 5)).toEqual({ state: "unavailable" });
  });
});

describe("search_referrals location mode (SEARCH-mcp-location-mode, D-1158)", () => {
  const facets = { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} };
  const catalogJob = (over: Record<string, unknown> = {}) => ({
    id: 9, companySlug: "openai", companyName: "OpenAI", title: "Staff Engineer", locations: ["Bengaluru"], workMode: "hybrid",
    department: null, jobFunction: null, level: 8, applyUrl: "https://jobs.ashbyhq.com/openai/9", snippet: "",
    publishedAt: "2026-12-01T00:00:00.000Z", referrerPresence: "present",
    employmentType: "full_time", postedSalary: null, ...over,
  });
  const catalogPage = (over: Record<string, unknown> = {}) => ({ jobs: [catalogJob()], total: 42, nextOffset: null, facets, ...over });
  const rankedAnswer = (over: Partial<SearchResponse> = {}) => ({
    ...answer,
    jobs: [
      { ...answer.jobs[0], locationMatch: true },
      { ...answer.jobs[0], id: 2, title: "Elsewhere", locations: ["Remote"], locationMatch: false },
    ],
    ...over,
  });
  const searchMock = (result: SearchResponse | (() => Promise<SearchResponse>)) => vi.fn(typeof result === "function" ? result : async () => result);

  it("keeps universal search for a place with no sort or narrowing filter, for omitted and explicit rank", async () => {
    const search = searchMock(rankedAnswer({ locationResult: { location: "Bengaluru", state: "matched" } }));
    const searchJobs = vi.fn(async () => catalogPage());
    const { app } = appWith({ search, searchJobs });
    for (const args of [{ query: "engineer", location: "Bengaluru" }, { query: "engineer", location: "Bengaluru", locationMode: "rank" }]) {
      const body = JSON.parse((await call(app, "search_referrals", args)).text);
      expect(search).toHaveBeenLastCalledWith("engineer", expect.any(String), "Bengaluru", true, true);
      expect(searchJobs).not.toHaveBeenCalled();
      expect(body.locationMode).toBe("rank");
      expect(body.jobs.map((job: { locationMatch?: boolean }) => job.locationMatch)).toEqual([true, false]);
      expect("total" in body || "nextOffset" in body || "locationTotal" in body).toBe(false);
    }
  });

  it("ranks a place in the catalog when only a sort is sent, for newest and relevant, omitted or explicit rank", async () => {
    for (const sort of ["newest", "relevant"] as const) {
      for (const mode of [undefined, "rank"] as const) {
        const search = searchMock(answer);
        const searchJobs = vi.fn(async () => catalogPage({
          locationTotal: 12,
          jobs: [catalogJob({ locationMatch: true }), catalogJob({ id: 10, title: "Elsewhere", locationMatch: false })],
        }));
        const { app } = appWith({ search, searchJobs });
        const body = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", sort, ...(mode ? { locationMode: mode } : {}) })).text);
        expect(searchJobs).toHaveBeenCalledExactlyOnceWith({ q: "engineer", loc: "Bengaluru", sort, offset: 0 });
        expect(search).toHaveBeenCalledWith("engineer", expect.any(String), "Bengaluru", false, true);
        expect(body.locationMode).toBe("rank");
        expect(body.total).toBe(42);
        expect(body.locationTotal).toBe(12);
        expect(body.jobs.map((job: { locationMatch?: boolean }) => job.locationMatch)).toEqual([true, false]);
        expect("nextOffset" in body).toBe(false);
      }
    }
  });

  it("keeps a narrowing filter strict when locationMode is omitted, with or without a sort", async () => {
    const filters = [
      { company: ["openai"] }, { workMode: "hybrid" }, { level: 8 }, { function: "Engineering" }, { posted: "week" },
      { employmentType: "full_time" }, { postedSalary: "posted" }, { referrer: "verified" }, { industry: "Technology" },
    ] as const;
    for (const filter of filters) {
      for (const sort of [undefined, "newest"] as const) {
        const search = searchMock(answer);
        const searchJobs = vi.fn(async () => catalogPage({ total: 7 }));
        const { app } = appWith({ search, searchJobs });
        const body = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", ...filter, ...(sort ? { sort } : {}) })).text);
        expect(searchJobs).toHaveBeenCalledExactlyOnceWith({ q: "engineer", location: "Bengaluru", ...filter, ...(sort ? { sort } : {}), offset: 0 });
        expect(body.locationMode).toBe("filter");
        expect(body.total).toBe(7);
        expect("locationTotal" in body).toBe(false);
        expect("locationMatch" in body.jobs[0]).toBe(false);
      }
    }
  });

  it("ranks a narrowing filter in the catalog when locationMode is rank, preserving every other filter", async () => {
    const search = searchMock(answer);
    const searchJobs = vi.fn(async () => catalogPage({ locationTotal: 3, jobs: [catalogJob({ locationMatch: true })] }));
    const { app } = appWith({ search, searchJobs });
    const body = JSON.parse((await call(app, "search_referrals", {
      query: "engineer", location: "Bengaluru", company: ["openai"], workMode: "hybrid", sort: "relevant", locationMode: "rank",
    })).text);
    expect(searchJobs).toHaveBeenCalledExactlyOnceWith({ q: "engineer", loc: "Bengaluru", company: ["openai"], workMode: "hybrid", sort: "relevant", offset: 0 });
    expect(body.locationMode).toBe("rank");
    expect(body.total).toBe(42);
    expect(body.locationTotal).toBe(3);
    expect(body.jobs[0].locationMatch).toBe(true);
  });

  it("always reads the catalog strictly for locationMode filter, with or without a sort or narrowing filter", async () => {
    for (const args of [
      { query: "engineer", location: "Bengaluru", locationMode: "filter" },
      { query: "engineer", location: "Bengaluru", sort: "newest", locationMode: "filter" },
      { query: "engineer", location: "Bengaluru", company: ["openai"], locationMode: "filter" },
    ]) {
      const search = searchMock(answer);
      const searchJobs = vi.fn(async () => catalogPage({ total: 5 }));
      const { app } = appWith({ search, searchJobs });
      const body = JSON.parse((await call(app, "search_referrals", args)).text);
      const { query: _q, location, locationMode: _m, ...rest } = args as { query: string; location: string; locationMode: string } & Record<string, unknown>;
      expect(searchJobs).toHaveBeenCalledExactlyOnceWith({ q: "engineer", location, ...rest, offset: 0 });
      expect(body.locationMode).toBe("filter");
      expect(body.total).toBe(5);
    }
  });

  it("treats empty normalized filters as no narrowing filter", async () => {
    const search = searchMock(rankedAnswer());
    const searchJobs = vi.fn(async () => catalogPage());
    const { app } = appWith({ search, searchJobs });
    const plain = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", company: [], industry: "" })).text);
    expect(searchJobs).not.toHaveBeenCalled();
    expect(plain.locationMode).toBe("rank");
    const sorted = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", company: [], sort: "newest" })).text);
    expect(searchJobs).toHaveBeenCalledExactlyOnceWith({ q: "engineer", loc: "Bengaluru", sort: "newest", offset: 0 });
    expect(sorted.locationMode).toBe("rank");
  });

  it("keeps the no-place response and routing unchanged", async () => {
    const search = searchMock(answer);
    const searchJobs = vi.fn(async () => catalogPage());
    const { app } = appWith({ search, searchJobs });
    const plain = JSON.parse((await call(app, "search_referrals", { query: "engineer" })).text);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.any(String), undefined, false, true);
    expect("locationMode" in plain || "total" in plain).toBe(false);
    const sorted = JSON.parse((await call(app, "search_referrals", { query: "engineer", sort: "newest" })).text);
    expect(searchJobs).toHaveBeenLastCalledWith({ q: "engineer", sort: "newest", offset: 0 });
    expect("locationMode" in sorted).toBe(false);
    expect(sorted.total).toBe(42);
    const filtered = JSON.parse((await call(app, "search_referrals", { query: "engineer", company: ["openai"] })).text);
    expect(searchJobs).toHaveBeenLastCalledWith({ q: "engineer", company: ["openai"], offset: 0 });
    expect("locationMode" in filtered).toBe(false);
    const paged = JSON.parse((await call(app, "search_referrals", { query: "engineer", offset: 0 })).text);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.any(String), undefined, false, true, false, 0);
    expect("locationMode" in paged).toBe(false);
  });

  it("rejects an invalid mode or a mode without a valid location before any read", async () => {
    const search = searchMock(answer);
    const searchJobs = vi.fn(async () => catalogPage());
    const { app } = appWith({ search, searchJobs });
    for (const args of [
      { query: "engineer", locationMode: "rank" },
      { query: "engineer", locationMode: "filter" },
      { query: "engineer", location: "Bengaluru", locationMode: "bogus" },
      { query: "engineer", location: "", locationMode: "rank" },
      { query: "engineer", location: "   ", locationMode: "rank" },
      { query: "engineer", location: null, locationMode: "rank" },
      { query: "engineer", location: "Bengaluru", locationMode: 1 },
      { query: "engineer", location: "x".repeat(201), locationMode: "rank" },
      { query: "engineer", location: "Bengaluru", locationMode: "rank", extra: 1 },
    ]) {
      expect((await call(app, "search_referrals", args)).result.isError).toBe(true);
    }
    expect(search).not.toHaveBeenCalled();
    expect(searchJobs).not.toHaveBeenCalled();
  });

  it("pages ranked universal results with total, nextOffset and locationTotal, and never manufactures a missing total", async () => {
    const jobs = Array.from({ length: 45 }, (_, index) => ({ ...answer.jobs[0], id: index + 1, title: `Engineer ${index + 1}`, locationMatch: index < 12 }));
    const search = vi.fn(async (_q: string, _key?: string, _loc?: string, _details?: boolean, _typos?: boolean, _default?: boolean, offset?: number) => {
      const at = offset ?? 0;
      return { ...answer, jobs: jobs.slice(at, at + 20), total: 45, locationTotal: 12, nextOffset: at + 20 < 45 ? at + 20 : null };
    });
    const { app } = appWith({ search });
    const first = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", offset: 0 })).text);
    expect(search).toHaveBeenLastCalledWith("engineer", expect.any(String), "Bengaluru", true, true, false, 0);
    expect(first.locationMode).toBe("rank");
    expect(first.jobs).toHaveLength(10);
    expect(first.total).toBe(45);
    expect(first.locationTotal).toBe(12);
    expect(first.nextOffset).toBe(10);
    expect(first.jobs[0].locationMatch).toBe(true);
    const second = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", offset: 10 })).text);
    expect(second.jobs[0].title).toBe("Engineer 11");
    expect(second.nextOffset).toBe(20);
    const last = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", offset: 40 })).text);
    expect(last.jobs).toHaveLength(5);
    expect(last.nextOffset).toBeNull();
    const missing = appWith({ search: vi.fn(async () => ({ ...answer, jobs: jobs.slice(0, 10), total: undefined })) });
    const unknown = JSON.parse((await call(missing.app, "search_referrals", { query: "engineer", location: "Bengaluru", offset: 0 })).text);
    expect(unknown.locationMode).toBe("rank");
    expect("total" in unknown || "nextOffset" in unknown).toBe(false);
  });

  it("pages ranked and strict catalog results with total, nextOffset and known location facts", async () => {
    const page = (offset: number, total: number, locationTotal?: number) => ({
      jobs: Array.from({ length: Math.max(0, total - offset) }, (_, index) => catalogJob({ id: offset + index + 1, title: `Role ${offset + index + 1}`, ...(locationTotal !== undefined ? { locationMatch: index === 0 } : {}) })),
      total,
      ...(locationTotal !== undefined ? { locationTotal } : {}),
      nextOffset: null,
      facets,
    });
    const ranked = vi.fn(async (query: { offset?: number }) => page(query.offset ?? 0, 42, 12));
    const { app } = appWith({ searchJobs: ranked });
    const first = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", sort: "newest", offset: 0 })).text);
    expect(ranked).toHaveBeenLastCalledWith({ q: "engineer", loc: "Bengaluru", sort: "newest", offset: 0 });
    expect(first.locationMode).toBe("rank");
    expect(first.total).toBe(42);
    expect(first.locationTotal).toBe(12);
    expect(first.nextOffset).toBe(10);
    expect(first.jobs[0].locationMatch).toBe(true);
    expect(first.jobs[1].locationMatch).toBe(false);
    const last = JSON.parse((await call(app, "search_referrals", { query: "engineer", location: "Bengaluru", sort: "newest", offset: 40 })).text);
    expect(last.jobs).toHaveLength(2);
    expect(last.nextOffset).toBeNull();
    const strict = vi.fn(async (query: { offset?: number }) => page(query.offset ?? 0, 12));
    const strictApp = appWith({ searchJobs: strict });
    const strictFirst = JSON.parse((await call(strictApp.app, "search_referrals", { query: "engineer", location: "Bengaluru", locationMode: "filter", offset: 0 })).text);
    expect(strict).toHaveBeenLastCalledWith({ q: "engineer", location: "Bengaluru", offset: 0 });
    expect(strictFirst.locationMode).toBe("filter");
    expect(strictFirst.total).toBe(12);
    expect(strictFirst.nextOffset).toBe(10);
    expect("locationTotal" in strictFirst).toBe(false);
    expect("locationMatch" in strictFirst.jobs[0]).toBe(false);
    const strictLast = JSON.parse((await call(strictApp.app, "search_referrals", { query: "engineer", location: "Bengaluru", locationMode: "filter", offset: 10 })).text);
    expect(strictLast.jobs).toHaveLength(2);
    expect(strictLast.nextOffset).toBeNull();
  });

  it("projects known zero and false location facts and omits unknown ones", async () => {
    const zero = appWith({ searchJobs: vi.fn(async () => catalogPage({ total: 0, locationTotal: 0, jobs: [] })) });
    const zeroBody = JSON.parse((await call(zero.app, "search_referrals", { query: "engineer", location: "Bengaluru", sort: "newest" })).text);
    expect(zeroBody.locationTotal).toBe(0);
    expect(zeroBody.total).toBe(0);
    const unknown = appWith({ searchJobs: vi.fn(async () => catalogPage({ total: 1, jobs: [catalogJob()] })) });
    const unknownBody = JSON.parse((await call(unknown.app, "search_referrals", { query: "engineer", location: "Bengaluru", sort: "newest" })).text);
    expect("locationTotal" in unknownBody).toBe(false);
    expect("locationMatch" in unknownBody.jobs[0]).toBe(false);
    const universalZero = appWith({ search: searchMock(rankedAnswer({ jobs: [], total: 0, locationTotal: 0 })) });
    const universalBody = JSON.parse((await call(universalZero.app, "search_referrals", { query: "engineer", location: "Bengaluru", offset: 0 })).text);
    expect(universalBody.locationTotal).toBe(0);
    expect(universalBody.total).toBe(0);
    expect(universalBody.nextOffset).toBeNull();
  });

  it("keeps typo help and company facts alongside ranked catalog jobs, and reports an unavailable catalog honestly", async () => {
    const search = searchMock({ ...answer, query: "opnai", correctedQuery: "OpenAI" });
    const searchJobs = vi.fn(async () => catalogPage({ locationTotal: 2 }));
    const { app } = appWith({ search, searchJobs });
    const body = JSON.parse((await call(app, "search_referrals", { query: "opnai", location: "Bengaluru", sort: "newest" })).text);
    expect(body.showingResultsFor).toBe("OpenAI");
    expect(body.searchedFor).toBe("opnai");
    expect(body.companies[0].slug).toBe("openai");
    expect(body.locationMode).toBe("rank");
    expect(body.total).toBe(42);
    expect(body.locationTotal).toBe(2);
    expect(body.jobs[0].title).toBe("Staff Engineer");
    expect(JSON.stringify(body)).not.toMatch(/"id"|"level"|"initials"|"domains"|"snippet"|"description"|"companySlug"|"workMode"|"jobFunction"|"department"/);
    const unavailable = appWith({ searchJobs: vi.fn(async () => { throw new Error("db password=secret"); }) });
    const failed = await call(unavailable.app, "search_referrals", { query: "engineer", location: "Bengaluru", sort: "newest" });
    expect(failed.result.isError).toBe(true);
    expect(failed.text).toBe("Job listings are unavailable right now. Try again in a moment.");
    expect(failed.text).not.toContain("secret");
    const universalDown = appWith({ search: searchMock({ ...answer, catalogState: "unavailable", jobs: [] }) });
    const down = JSON.parse((await call(universalDown.app, "search_referrals", { query: "engineer", location: "Bengaluru" })).text);
    expect(down.locationMode).toBe("rank");
    expect(down.note).toBe("Job listings are unavailable right now; companies are still searchable.");
  });

  it("advertises locationMode, its defaults and the counts on tools/list", async () => {
    const { app } = appWith();
    const list = await rpc(app, "tools/list");
    const tool = (list.body.result.tools as Array<{ name: string; description: string; inputSchema: { properties?: Record<string, { enum?: string[]; description?: string }> } }>)
      .find(item => item.name === "search_referrals");
    expect(tool).toBeDefined();
    expect(tool!.inputSchema.properties?.locationMode?.enum).toEqual(["rank", "filter"]);
    expect(tool!.description).toContain("locationMode");
    expect(tool!.description).toContain("locationTotal");
    expect(tool!.description).toContain("locationMatch");
    expect(tool!.description).toMatch(/rank/i);
    expect(tool!.description).toMatch(/filter/i);
    expect(tool!.inputSchema.properties?.locationMode?.description).toMatch(/rank/i);
    expect(tool!.inputSchema.properties?.locationMode?.description).toMatch(/filter/i);
  });
});

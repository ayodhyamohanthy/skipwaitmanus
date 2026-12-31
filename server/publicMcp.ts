/**
 * AGENT-PUBLIC-mcp (D-443, D-448): a public, read-only MCP endpoint any AI assistant can call without an account.
 * POST /api/mcp/public, Streamable HTTP, stateless, JSON responses.
 *
 * Hard limits, enforced here and not only in copy:
 * - Every tool reads public data only: the same answers as /api/search, /api/companies/:slug and its jobs.
 *   Nothing about any person (seekers, referrers, requests, resumes, accounts) is reachable from this file.
 * - No tool writes, sends, spends or signs anyone in. To request a referral, a person signs in on skipwait.me.
 * - One rate limit per client address; the authenticated /api/mcp stays behind its own switch (D-444).
 */
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import type { PublicCompany } from "../shared/companies";
import { searchNextOffset, searchOffsetSchema, type SearchResponse } from "../shared/search";
import { preferredLocationSchema } from "../shared/jobLocation";
import { referrerPresenceLabel } from "../shared/referrerPresenceCopy";
import { FREE_ALLOWANCE_LINE } from "../shared/moneyCopy";
import { jobsResultsQuerySchema, jobsResultsResponseSchema, type JobsResultsJob, type JobsResultsQuery, type JobsResultsResponse } from "../shared/jobsResults";
import type { PublicCompanyJobs } from "./jobCatalogRoutes";
import { createJobExplorerStore, type JobExplorerStore } from "./jobExplorerStore";
import { MCP_PROTOCOL_VERSION } from "./mcpServer";
import { setRetryAfter, retryAfterSecondsUntil } from "./retryAfter";
import { captureServerError } from "./sentry";

export const PUBLIC_MCP_PATH = "/api/mcp/public";
export const PUBLIC_MCP_RATE_LIMIT = 60;
const WINDOW_MS = 60_000;
const MAX_CLIENTS = 5_000;
const JOB_LIMIT = 10;
const SITE = "https://skipwait.me";

export type PublicMcpDeps = {
  /** Called with correctTypos on (D-498), so an agent gets the same typo help as the search box; `offset` only when asked (SEARCH-api-paging). */
  search: (query: string, clientKey?: string, location?: string, locationDetails?: boolean, correctTypos?: boolean, locationDefault?: boolean, offset?: number) => Promise<SearchResponse>;
  getCompany: (slug: string) => Promise<PublicCompany | undefined>;
  companyJobs: (slug: string, limit: number) => Promise<PublicCompanyJobs>;
  /** JOBS-filters-more (D-501): the same /api/jobs/results query the /jobs page uses, so MCP filters match the page. */
  searchJobs?: (query: JobsResultsQuery) => Promise<JobsResultsResponse>;
  now?: () => number;
};

const SLUG = /^[a-z0-9-]{1,48}$/;
/** SEARCH-mcp-location-mode (D-1158): narrowing filters; sort and offset never count. */
const NARROWING_FILTER_KEYS = ["company", "workMode", "level", "function", "posted", "employmentType", "postedSalary", "referrer", "industry"] as const;
const FILTER_KEYS = [...NARROWING_FILTER_KEYS, "sort"] as const;
const locationModeSchema = z.enum(["rank", "filter"]);
const searchFilterShape = jobsResultsQuerySchema.pick({
  company: true, workMode: true, level: true, function: true, posted: true,
  employmentType: true, postedSalary: true, referrer: true, industry: true, sort: true,
}).shape;
const searchArgs = z.strictObject({
  query: z.string().trim().min(1).max(200),
  location: preferredLocationSchema.optional(),
  /** SEARCH-mcp-location-mode (D-1158): how a supplied place applies; requires a valid location. */
  locationMode: locationModeSchema.optional(),
  /** SEARCH-api-paging: no default; present only when the caller asked to page. */
  offset: searchOffsetSchema.optional(),
  ...searchFilterShape,
}).superRefine((value, ctx) => {
  if (value.locationMode !== undefined && value.location === undefined) {
    ctx.addIssue({ code: "custom", path: ["locationMode"], message: "locationMode requires a location" });
  }
});
const companyArgs = z.strictObject({ slug: z.string().regex(SLUG) });
const noArgs = z.strictObject({});

let defaultJobExplorer: JobExplorerStore | undefined;
const defaultSearchJobs = (query: JobsResultsQuery) => (defaultJobExplorer ??= createJobExplorerStore()).results(query);

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
export const PUBLIC_MCP_TOOLS = [
  {
    name: "search_referrals",
    description: "Search skipwait.me for a company, job title, job link or company website. Returns matching companies (with whether verified employees have joined), worldwide companies, and open jobs from companies' own careers sites, each with the page where a person can request a private referral. Optional job filters are the same as the skipwait.me/jobs page and its URL query. With a location, locationMode chooses how the place applies: rank (default with no narrowing filter, or with sort only) lists jobs there first and keeps jobs elsewhere, with total covering all places, locationTotal counting jobs there and each job's locationMatch; filter returns only jobs there, with total counting only those. With a narrowing filter and no locationMode, the place stays a strict filter (legacy); send locationMode=rank to rank instead. Callers relying on sort alone for strict results must send locationMode=filter. Pass offset (0, 10, 20 …) to page through jobs 10 at a time: the answer then includes total and nextOffset. Read-only, public data.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "One thing: a company or brand name, a job title (e.g. software engineer), a job link or a company website. Put a place in location, not here." },
        location: { type: "string", description: "Optional place, e.g. Bengaluru or Remote. With no sort or narrowing filter, jobs there are listed first; with a sort only, the catalog ranks jobs there first; with a narrowing filter, the place filters strictly unless locationMode is rank." },
        locationMode: { type: "string", enum: ["rank", "filter"], description: "Optional with location: rank lists jobs in that place first (total covers all places, locationTotal counts jobs there, each job has locationMatch); filter returns only jobs in that place (total counts only those). Defaults: rank with no narrowing filter or with sort only; filter with a narrowing filter unless rank is sent." },
        offset: { type: "integer", minimum: 0, maximum: 1_000_000, description: "Optional 0-based job offset: returns the next page of jobs (10 at a time) with total and nextOffset; with a location, locationTotal and each job's locationMatch are included when known" },
        company: { type: "array", items: { type: "string" }, description: "Optional company slugs (up to 25), e.g. [\"openai\"]: only jobs at those companies" },
        workMode: { type: "string", enum: ["onsite", "hybrid", "remote", "unknown"], description: "Optional work mode" },
        level: { type: "integer", minimum: 1, maximum: 10, description: "Optional job level, 1 to 10" },
        function: { type: "string", description: "Optional job function name, e.g. Engineering" },
        posted: { type: "string", enum: ["day", "week", "month"], description: "Optional posting age window: day (24 h), week (7 days) or month (30 days)" },
        employmentType: { type: "string", enum: ["full_time", "part_time", "contract", "temporary", "internship"], description: "Only jobs whose posting states this employment type" },
        postedSalary: { type: "string", enum: ["posted"], description: "Set to \"posted\" for only jobs whose posting states a salary; salaries are never estimated or converted" },
        referrer: { type: "string", enum: ["verified"], description: "Set to \"verified\" for only jobs at companies with a verified employee who has joined (Has a verified referrer)" },
        industry: { type: "string", description: "Only jobs at companies in this directory industry, e.g. Technology" },
        sort: { type: "string", enum: ["newest", "relevant"], description: "Order: newest (default) or most relevant (title matches first). With a location and no narrowing filter, sort alone ranks jobs there first (locationMode rank)." },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "get_company",
    description: "One company on skipwait.me by its slug (from search_referrals): its facts, whether verified employees have joined, its newest open jobs, and the page where a person can request a referral there. Read-only, public data.",
    inputSchema: { type: "object", properties: { slug: { type: "string", description: "The company slug, e.g. openai" } }, required: ["slug"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "how_it_works",
    description: "How a referral request on skipwait.me works, what stays private, where costs are shown, and what an assistant can and cannot do for a person. Read-only.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
] as const;

const INSTRUCTIONS = "Public, read-only skipwait.me tools. Use them to find a company or role and the page where a person can request a private referral from verified employees there. Nothing here sends, spends or signs anyone in: acting for a person (sending, withdrawing, replying, confirming and the rest of the grant surface) happens only under that person's own live grant — OAuth 2.0 authorization code + PKCE through https://skipwait.me/connect-assistant, the authenticated POST https://skipwait.me/api/mcp, and https://skipwait.me/api/agent/v1/* — with approval by default, opt-in auto-send inside the grant's limits, and never as a referrer; see https://skipwait.me/llms.txt. The employee decides. Never present a referral or interview as guaranteed or bought.";

const HOW_IT_WORKS = {
  steps: [
    "Find the company or paste the job link on skipwait.me.",
    "Sign in with email (a one-click link and code, or a password) or a social account, and send one private request: the job link and three short reasons why you fit.",
    "Only employees who verified a work email at that company can see it. One may accept and refer you through the company's own process.",
  ],
  privacy: "Your name and resume stay hidden until an employee accepts.",
  noReferrerYet: "If no verified employee has joined a company yet, a request still goes through. It waits, nothing is spent, and it reaches the first employee there who verifies a work email.",
  cost: `Seekers get ${FREE_ALLOWANCE_LINE} Current prices are only on ${SITE}/pricing. Employees are never paid.`,
  guarantees: "No referral or interview is guaranteed.",
  assistants: "This public server only reads. Acting for a person (sending, withdrawing, replying in an accepted conversation, confirming, and the rest of the grant surface) happens only under that person's own live grant: OAuth 2.0 authorization code + PKCE through https://skipwait.me/connect-assistant, the authenticated POST https://skipwait.me/api/mcp, and https://skipwait.me/api/agent/v1/* — with approval by default, opt-in auto-send inside the grant's limits, and never as a referrer. Details: https://skipwait.me/llms.txt.",
  moreInfo: `${SITE}/llms.txt`,
};

const pageUrl = (slug: string) => `${SITE}/explore/${encodeURIComponent(slug)}`;
const insiders = (presence: "present" | "none" | undefined, name: string) => presence ? referrerPresenceLabel(presence, name) : "Unknown";

type ToolResult = { content: Array<{ type: "text"; text: string }>; isError?: boolean };
const textResult = (value: unknown): ToolResult => ({ content: [{ type: "text", text: JSON.stringify(value) }] });
const toolError = (message: string): ToolResult => ({ content: [{ type: "text", text: message }], isError: true });

function searchView(answer: SearchResponse) {
  return {
    companies: answer.companies.map(company => ({ name: company.name, slug: company.slug, industry: company.industry, insiders: insiders(company.referrerPresence, company.name), requestPage: pageUrl(company.slug) })),
    worldwideCompanies: answer.discovered.map(company => ({ name: company.name, domain: company.domain, requestPage: `${SITE}/explore?q=${encodeURIComponent(company.name)}` })),
    jobs: answer.jobs.slice(0, JOB_LIMIT).map(job => ({
      title: job.title, company: job.companyName, locations: job.locations, applyOnCareersSite: job.applyUrl,
      insiders: insiders(job.referrerPresence, job.companyName), requestPage: pageUrl(job.companySlug),
      ...(job.locationMatch !== undefined ? { locationMatch: job.locationMatch } : {}),
    })),
    ...(answer.jobLink ? { jobLink: { url: answer.jobLink.url, company: answer.jobLink.companyName, role: answer.jobLink.roleTitle, requestPage: answer.jobLink.companySlug ? pageUrl(answer.jobLink.companySlug) : `${SITE}/ask` } } : {}),
    ...(answer.catalogState === "unavailable" ? { note: "Job listings are unavailable right now; companies are still searchable." } : {}),
    // SEARCH-company-typos (D-498): a clear company-name typo is answered for the company meant, and says so.
    ...(answer.correctedQuery ? { showingResultsFor: answer.correctedQuery, searchedFor: answer.query } : {}),
    ...(answer.suggestions ? { didYouMean: answer.suggestions.map(company => ({ name: company.name, slug: company.slug, requestPage: pageUrl(company.slug) })) } : {}),
  };
}

/** One filtered catalog job in the same honest public fields as an unfiltered search hit (JOBS-filters-more). */
function filteredJobView(job: JobsResultsJob) {
  return {
    title: job.title, company: job.companyName, locations: job.locations,
    applyOnCareersSite: job.applyUrl, insiders: insiders(job.referrerPresence, job.companyName),
    requestPage: pageUrl(job.companySlug),
    ...(job.publishedAt ? { posted: job.publishedAt } : {}),
    ...(job.employmentType ? { employmentType: job.employmentType } : {}),
    ...(job.postedSalary ? { postedSalary: job.postedSalary } : {}),
    ...(job.locationMatch !== undefined ? { locationMatch: job.locationMatch } : {}),
  };
}

async function callTool(name: unknown, args: unknown, clientKey: string, deps: PublicMcpDeps): Promise<ToolResult> {
  const input = args ?? {};
  if (name === "search_referrals") {
    const parsed = searchArgs.safeParse(input);
    if (!parsed.success) return toolError("Send a query of 1 to 200 characters, an optional location of up to 200, an optional locationMode of rank or filter with a location, and valid job filters.");
    const { query, location, locationMode, offset, ...filterArgs } = parsed.data;
    const hasNarrowingFilter = NARROWING_FILTER_KEYS.some(key => filterArgs[key] !== undefined);
    const hasSort = filterArgs.sort !== undefined;
    const hasFilters = hasNarrowingFilter || hasSort;
    const universal = async (locationDetails: boolean): Promise<ToolResult> => {
      const answer = offset === undefined
        ? await deps.search(query, clientKey, location, locationDetails, true)
        : await deps.search(query, clientKey, location, locationDetails, true, false, offset);
      const view = searchView(answer);
      const base = {
        ...view,
        ...(location !== undefined ? { locationMode: "rank" as const } : {}),
        ...(location !== undefined && answer.locationTotal !== undefined ? { locationTotal: answer.locationTotal } : {}),
      };
      if (offset === undefined) return textResult(base);
      // SEARCH-api-paging: 10-job steps over the same ranked order; total and nextOffset only when asked.
      // SEARCH-mcp-location-mode (D-1158): never manufacture a missing total; omit both when the source has none.
      if (answer.total === undefined) return textResult(base);
      return textResult({ ...base, total: answer.total, nextOffset: searchNextOffset(offset, view.jobs.length, answer.total) });
    };
    const catalog = async (explorerQuery: JobsResultsQuery, mode: "rank" | "filter" | undefined): Promise<ToolResult> => {
      const answer = await deps.search(query, clientKey, location, false, true);
      let results: JobsResultsResponse;
      try {
        results = jobsResultsResponseSchema.parse(await (deps.searchJobs ?? defaultSearchJobs)(explorerQuery));
      } catch (error) {
        captureServerError(error, { route: PUBLIC_MCP_PATH });
        return toolError("Job listings are unavailable right now. Try again in a moment.");
      }
      // The filtered catalog read replaces the unfiltered hits and their catalog note: these jobs are live.
      const { jobs: _unfilteredJobs, note: _catalogNote, ...base } = searchView(answer);
      const jobs = results.jobs.slice(0, JOB_LIMIT).map(filteredJobView);
      return textResult({
        ...base,
        ...(mode !== undefined ? { locationMode: mode } : {}),
        jobs,
        total: results.total,
        ...(results.locationTotal !== undefined ? { locationTotal: results.locationTotal } : {}),
        ...(offset !== undefined ? { nextOffset: searchNextOffset(offset, jobs.length, results.total) } : {}),
      });
    };
    if (location === undefined) {
      // SEARCH-mcp-location-mode (D-1158): no place and no mode keeps the current response and routing.
      if (!hasFilters) return universal(false);
      // JOBS-filters-more: the same validated query and catalog projection as GET /api/jobs/results.
      const explorerQuery = jobsResultsQuerySchema.parse({ ...filterArgs, q: query, ...(offset !== undefined ? { offset } : {}) });
      return catalog(explorerQuery, undefined);
    }
    // SEARCH-mcp-location-mode (D-1158): the effective mode and job source for a supplied place.
    // Explicit mode wins; a narrowing filter defaults to strict (legacy), while no narrowing filter or sort alone ranks.
    const effectiveMode: "rank" | "filter" = locationMode === "filter"
      ? "filter"
      : hasNarrowingFilter
        ? (locationMode === "rank" ? "rank" : "filter")
        : "rank";
    if (effectiveMode === "rank" && !hasNarrowingFilter && !hasSort) return universal(true);
    const explorerQuery = jobsResultsQuerySchema.parse({
      ...filterArgs,
      q: query,
      ...(effectiveMode === "filter" ? { location } : { loc: location }),
      ...(offset !== undefined ? { offset } : {}),
    });
    return catalog(explorerQuery, effectiveMode);
  }
  if (name === "get_company") {
    const parsed = companyArgs.safeParse(input);
    if (!parsed.success) return toolError("Send a company slug from search_referrals, e.g. openai.");
    const company = await deps.getCompany(parsed.data.slug);
    if (!company) return toolError("No company on skipwait.me has that slug. Use search_referrals first.");
    const jobs = await deps.companyJobs(company.slug, JOB_LIMIT);
    return textResult({
      name: company.name, slug: company.slug, industry: company.industry, location: company.location, about: company.blurb,
      website: company.domains[0] ? `https://${company.domains[0]}` : null,
      insiders: insiders(company.referrerPresence, company.name),
      requestPage: pageUrl(company.slug),
      openJobs: jobs.state === "listed" ? jobs.jobs.map(job => ({ title: job.title, locations: job.locations, applyOnCareersSite: job.applyUrl, posted: job.publishedAt })) : [],
      ...(jobs.state === "listed" ? {} : { jobsNote: "This company's careers-site jobs are not listed right now; a person can still request a referral with a job link." }),
      independence: `skipwait.me is independent and not affiliated with ${company.name}.`,
    });
  }
  if (name === "how_it_works") {
    if (!noArgs.safeParse(input).success) return toolError("This tool takes no arguments.");
    return textResult(HOW_IT_WORKS);
  }
  return toolError("Unknown tool.");
}

type RpcId = string | number | null;
type RpcResponse = { jsonrpc: "2.0"; id: RpcId; result?: unknown; error?: { code: number; message: string } } | null;
const rpcError = (id: RpcId, code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });

/** One JSON-RPC message in, one response out (null for notifications). */
export async function handlePublicMcpMessage(message: unknown, clientKey: string, deps: PublicMcpDeps): Promise<RpcResponse> {
  if (!message || typeof message !== "object" || Array.isArray(message)) return rpcError(null, -32600, "Invalid request");
  const { id, method, params } = message as { id?: unknown; method?: unknown; params?: unknown };
  const hasId = typeof id === "string" || typeof id === "number";
  if (typeof method !== "string") return rpcError(hasId ? (id as RpcId) : null, -32600, "Invalid request");
  if (!hasId) return null;
  const rpcId = id as RpcId;
  if (method === "initialize") return { jsonrpc: "2.0", id: rpcId, result: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "skipwait-public", version: "1.0.0" }, instructions: INSTRUCTIONS } };
  if (method === "ping") return { jsonrpc: "2.0", id: rpcId, result: {} };
  if (method === "tools/list") return { jsonrpc: "2.0", id: rpcId, result: { tools: PUBLIC_MCP_TOOLS } };
  if (method === "tools/call") {
    const p = params && typeof params === "object" ? (params as { name?: unknown; arguments?: unknown }) : {};
    try {
      return { jsonrpc: "2.0", id: rpcId, result: await callTool(p.name, p.arguments, clientKey, deps) };
    } catch (error) {
      captureServerError(error, { route: PUBLIC_MCP_PATH });
      return { jsonrpc: "2.0", id: rpcId, result: toolError("We could not complete that. Try again in a moment.") };
    }
  }
  return rpcError(rpcId, -32601, "Method not found");
}

export function registerPublicMcpRoutes(app: Express, deps: PublicMcpDeps) {
  const now = deps.now ?? Date.now;
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;
  const limited = (key: string, res: Response): boolean => {
    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((value, entry) => { if (at - value.start >= WINDOW_MS) hits.delete(entry); });
      while (hits.size > MAX_CLIENTS) { const oldest = hits.keys().next().value; if (oldest === undefined) break; hits.delete(oldest); }
    }
    const hit = hits.get(key);
    if (hit && at - hit.start < WINDOW_MS && hit.count >= PUBLIC_MCP_RATE_LIMIT) {
      setRetryAfter(res, retryAfterSecondsUntil(hit.start + WINDOW_MS, at));
      return true;
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });
    return false;
  };

  app.post(PUBLIC_MCP_PATH, express.json({ limit: "16kb" }), async (req: Request, res: Response) => {
    res.set("Cache-Control", "no-store");
    const key = req.ip || "unknown";
    if (limited(key, res)) return res.status(429).json({ jsonrpc: "2.0", id: null, error: { code: -32003, message: "Too many requests. Try again in a minute." } });
    const body: unknown = req.body;
    if (Array.isArray(body)) return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one request at a time" } });
    const reply = await handlePublicMcpMessage(body, key, deps);
    if (!reply) return res.status(202).end();
    res.json(reply);
  });
  const notAllowed = (_req: Request, res: Response) => { res.set("Allow", "POST"); res.status(405).json({ error: "Use POST" }); };
  app.get(PUBLIC_MCP_PATH, notAllowed);
  app.delete(PUBLIC_MCP_PATH, notAllowed);
}

// The one door to the live SkipWait site. Browsers cannot call its API from
// another address, so these routes ask on the website's behalf. Only the two
// public, read-only lookups below are ever requested.
import { z } from "zod";
import { env } from "../env";

const BASE_URL = env.SKIPWAIT_API_BASE.replace(/\/+$/, "");
const USER_AGENT = "skipwait-front-door/1.0 (link-first landing preview)";
// The live search usually answers in about a second but stalls now and then:
// each try gets this long, and a stalled or failed try is made once more.
const SEARCH_TIMEOUT_MS = 7_000;
// The live preview reads the posting itself (up to 5 s) before it answers.
const PREVIEW_TIMEOUT_MS = 10_000;

export type UpstreamFailure = "invalid" | "unavailable";

export class UpstreamError extends Error {
  constructor(public readonly failure: UpstreamFailure, detail: string) {
    super(detail);
    this.name = "UpstreamError";
  }
}

async function readJson(path: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { accept: "application/json", "user-agent": USER_AGENT, ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new UpstreamError("unavailable", error instanceof Error ? error.name : "network");
  }
  if (response.status === 400) throw new UpstreamError("invalid", "refused");
  if (!response.ok) throw new UpstreamError("unavailable", `status ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new UpstreamError("unavailable", "not json");
  }
}

// The live answers, read leniently: a field we do not use may change freely,
// and one bad row is dropped rather than failing the whole answer.
const presence = z.enum(["present", "none"]);

const liveJob = z.object({
  id: z.number(),
  title: z.string().min(1),
  companyName: z.string().min(1),
  companySlug: z.string().min(1),
  locations: z.array(z.string()).catch([]),
  applyUrl: z.string().min(1),
  referrerPresence: presence.catch("none"),
});

const liveCompany = z.object({
  slug: z.string().min(1),
  name: z.string().min(1),
  initials: z.string().catch(""),
  industry: z.string().catch(""),
  location: z.string().catch(""),
  domains: z.array(z.string()).catch([]),
  referrerPresence: presence.catch("none"),
});

const liveDiscovered = z.object({
  name: z.string().min(1),
  domain: z.string().min(1),
});

const liveJobLink = z.object({
  companyName: z.string().nullable().catch(null),
  roleTitle: z.string().nullable().catch(null),
  status: z.enum(["fresh", "unreachable"]).catch("unreachable"),
});

const liveSearch = z.object({
  kind: z.enum(["job-link", "company-website", "company-name", "job-title"]),
  query: z.string(),
  companies: z.array(z.unknown()).catch([]),
  discovered: z.array(z.unknown()).catch([]),
  discoveryState: z.enum(["ok", "degraded"]).optional().catch(undefined),
  jobLink: liveJobLink.nullable().catch(null),
  jobs: z.array(z.unknown()).catch([]),
  catalogState: z.enum(["ok", "unavailable"]).catch("unavailable"),
});

const livePreview = z.object({
  status: z.enum(["fresh", "unreachable"]),
  employerConfidence: z.enum(["verified", "direct-domain", "ambiguous", "unreachable"]),
  companyDomain: z.string().optional(),
  companyName: z.string().optional(),
  roleTitle: z.string().optional(),
  fetched: z.boolean().optional(),
});

export type LiveJob = z.infer<typeof liveJob>;
export type LiveCompany = z.infer<typeof liveCompany>;
export type LiveDiscovered = z.infer<typeof liveDiscovered>;
export type LivePreview = z.infer<typeof livePreview>;

export type LiveSearch = {
  kind: z.infer<typeof liveSearch>["kind"];
  query: string;
  jobs: LiveJob[];
  companies: LiveCompany[];
  discovered: LiveDiscovered[];
  discoveryState: "ok" | "degraded" | null;
  jobLink: z.infer<typeof liveJobLink> | null;
  catalogState: "ok" | "unavailable";
};

function keepValid<T>(rows: unknown[], schema: z.ZodType<T>): T[] {
  const kept: T[] = [];
  for (const row of rows) {
    const parsed = schema.safeParse(row);
    if (parsed.success) kept.push(parsed.data);
  }
  return kept;
}

/** One more try after a stall or a failure on the live site's side; a refused query is never asked twice. */
async function withOneRetry<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask();
  } catch (error) {
    if (error instanceof UpstreamError && error.failure === "invalid") throw error;
    return ask();
  }
}

/**
 * GET /api/search on the live site: jobs, companies and worldwide candidates
 * for one query. `retry: false` is for callers whose answer is optional and
 * must stay quick.
 */
export async function liveSearchFor(query: string, options: { retry?: boolean } = {}): Promise<LiveSearch> {
  const path = `/api/search?${new URLSearchParams({ q: query }).toString()}`;
  const ask = () => readJson(path, { method: "GET" }, SEARCH_TIMEOUT_MS);
  const payload = await (options.retry === false ? ask() : withOneRetry(ask));
  const parsed = liveSearch.safeParse(payload);
  if (!parsed.success) throw new UpstreamError("unavailable", "unexpected search shape");
  const data = parsed.data;
  return {
    kind: data.kind,
    query: data.query,
    jobs: keepValid(data.jobs, liveJob),
    companies: keepValid(data.companies, liveCompany),
    discovered: keepValid(data.discovered, liveDiscovered),
    discoveryState: data.discoveryState ?? null,
    jobLink: data.jobLink,
    catalogState: data.catalogState,
  };
}

/** POST /api/job-link/preview on the live site: the company and role it could read from one link. */
export async function livePreviewFor(url: string): Promise<LivePreview> {
  const payload = await readJson(
    "/api/job-link/preview",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) },
    PREVIEW_TIMEOUT_MS,
  );
  const parsed = livePreview.safeParse(payload);
  if (!parsed.success) throw new UpstreamError("unavailable", "unexpected preview shape");
  return parsed.data;
}

// GET /api/search?q= — the Beta search. It answers with whatever the live
// SkipWait search finds, shaped into our own contract. Nothing is invented
// here: an empty answer stays empty, and a failure says it is a failure.
import { Hono } from "hono";
import { SEARCH_QUERY_MAX, type SearchResult } from "../types";
import { TtlCache } from "../lib/ttlCache";
import { liveSearchFor, UpstreamError, type LiveSearch } from "../lib/upstream";

const CACHE_TTL_MS = 60_000;
const cache = new TtlCache<SearchResult>(300);

const fold = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
const HOST_NAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function shape(live: LiveSearch): SearchResult {
  const companies = live.companies.map((company) => ({
    slug: company.slug,
    name: company.name,
    initials: company.initials || company.name.slice(0, 1).toUpperCase(),
    industry: company.industry,
    location: company.location,
    domain: company.domains[0] ?? null,
    referrerPresence: company.referrerPresence,
  }));

  // A worldwide candidate the directory already holds is the same company, not a second result.
  const knownDomains = new Set(live.companies.flatMap((company) => company.domains.map((domain) => domain.toLowerCase())));
  const knownNames = new Set(live.companies.map((company) => fold(company.name)));
  const seen = new Set<string>();
  const discovered = live.discovered.filter((company) => {
    const domain = company.domain.toLowerCase();
    // The website links to this domain, so it must be a plain host name and nothing else.
    if (!HOST_NAME.test(domain)) return false;
    if (knownDomains.has(domain) || knownNames.has(fold(company.name)) || seen.has(domain)) return false;
    seen.add(domain);
    return true;
  }).map((company) => ({ name: company.name, domain: company.domain.toLowerCase() }));

  return {
    kind: live.kind,
    query: live.query,
    // A request is built on the posting's link, so a job without a usable one is not offered.
    jobs: live.jobs.filter((job) => /^https:\/\//i.test(job.applyUrl)),
    companies,
    discovered,
    catalogState: live.catalogState,
    discoveryState: live.discoveryState,
  };
}

const searchRouter = new Hono();

searchRouter.get("/", async (c) => {
  const query = (c.req.query("q") ?? "").trim();
  if (query.length === 0) {
    return c.json({ error: { message: "Enter a job title or company to search.", code: "invalid_query" } }, 400);
  }
  if (query.length > SEARCH_QUERY_MAX) {
    return c.json({ error: { message: `Search with ${SEARCH_QUERY_MAX} characters or fewer.`, code: "invalid_query" } }, 400);
  }

  const key = query.toLowerCase();
  const cached = cache.get(key);
  if (cached) return c.json({ data: cached });

  try {
    const result = shape(await liveSearchFor(query));
    cache.set(key, result, CACHE_TTL_MS);
    return c.json({ data: result });
  } catch (error) {
    if (error instanceof UpstreamError && error.failure === "invalid") {
      return c.json({ error: { message: "That search could not be used. Try a job title or a company name.", code: "invalid_query" } }, 400);
    }
    console.error(`[search] live search failed: ${error instanceof Error ? error.message : "unknown"}`);
    return c.json({ error: { message: "Search hit a problem on our side.", code: "upstream_unavailable" } }, 502);
  }
});

export { searchRouter };

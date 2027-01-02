// Company directory REST surface.
//   GET  /api/companies            public, cacheable: listed companies, no availability (D-176)
//   GET  /api/landing/wordmarks    public, cacheable: hero wordmark presence (LANDING-hero-referrer-presence, D-592)
//   GET  /api/companies/search?q=  public, cacheable: at most 10 companies by name or alias (D-174)
//   GET  /api/companies/:slug      public, cacheable: one listed company, 404 otherwise
//   GET  /api/companies/:slug/opportunities  public, cacheable: a company's live
//                                  employee-posted roles (D-022), newest first
//   GET  /api/admin/companies?q=   admin: every company with status and domains
//   GET  /api/admin/companies/unmatched-domains  admin, flagged: verified work domains no company owns
//   GET  /api/admin/companies/discovered admin, flagged: newest 100 admitted discoveries
//   POST /api/admin/companies      admin: create (strict Zod body)
//   PATCH /api/admin/companies/:id admin: edit, hide/list, add/remove alias domains
// Contracts live in shared/companies.ts; services are injectable for tests.
import express, { type Express, type Request, type Response } from "express";
import { isPoolQueueFull, notePoolBusyRefusal } from "./db";
import { POOL_BUSY_MESSAGE } from "../shared/poolBusy";
import { companyImportRequestSchema } from "../shared/companyImport";
import { applyCompanyImportPlan, buildCompanyImportPlan, drizzleCompanyImportDeps, type CompanyImportDeps } from "./companyDirectoryImport";
import { adminCompanyCreateSchema, adminCompanyListResponseSchema, adminCompanyUpdateSchema, COMPANY_NOT_FOUND_ERROR, COMPANY_SLUG_PATTERN, companyDetailResponseSchema, DISCOVERED_REQUEST_ENABLED, type AdminCompany, type AdminCompanyCreate, type AdminCompanyUpdate, companySearchQuerySchema, companySearchResponseSchema, unmatchedWorkDomainsResponseSchema, type CompanyDirectoryResponse, type PublicCompany, type ReferrerPresence, type UnmatchedWorkDomain, type UnmatchedWorkDomainsResponse } from "../shared/companies";
import { LANDING_PRESENCE_COMPANIES, LANDING_WORDMARKS_PATH, landingWordmarksResponseSchema } from "../shared/landingContent";
import { aliasResolution, namesDiscoveredCompany, searchCompaniesForgiving } from "./companySearch";
import { COMPANY_DISCOVERY_ENABLED, COMPANY_DISCOVERY_LIMIT, discoverCompanies, type DiscoveryOutcome } from "./companyDiscovery";
import type { DiscoveredCompany } from "../shared/companies";
import { companyOpportunitiesResponseSchema } from "../shared/companyOpportunities";
import { normalizePublicOpportunityPost } from "./companyReferralRequestRules";
import { listOpportunityAskRules as storeListOpportunityAskRules } from "./opportunityAskRulesStore";
import type { OpportunityAskRules } from "../shared/opportunityAskRules";
import { filterUnlistedOpeningPosts, getCompanyDirectoryEntry, getCompanySlugReferrerPresence as directoryPresenceForSlugs, getDomainReferrerPresence as directoryDomainPresence, listAdminCompanies, listCompanyDirectory, listCompanyDirectoryWithTag, openingOnlyPublicCompany } from "./companyDirectory";
import { CompanyConflictError, CompanyInputError, CompanyNotFoundError, createCompany, loadUnmatchedWorkDomainReport, updateCompany } from "./companyDirectoryAdmin";
import { CompanyDirectoryUnavailableError } from "./companyDirectorySource";
import { listDiscoveredCompanies } from "./discoveredCompanyAdd";
import { companyResponseSignalEnabled, loadCompanyResponseSignal } from "./companyResponseSignal";
import { companyReplySignalEnabled, loadCompanyReplySignal } from "./companyReplySignal";
import { registerCompanyDemandRoutes } from "./companyDemandRoutes";
import { listCompanyOpportunityPosts, listCompanyOpportunityPostsForSlug } from "./db";
import { retiredCompanySlugTarget } from "./companySlugAliases";
import type { CompanyResponseSignal } from "../shared/companyResponseSignal";
import type { CompanyReplySignal } from "../shared/companyReplySignal";
import { withReachWitnesses, type ReachWitnessIssuer } from "./reachTelemetry";

type Identity = { account: { id: number; role?: "user" | "admin" } };
type ActivityInput = { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; resourceId?: string | number };

export type CompanyDirectoryRouteDeps = {
  resolveIdentity: (req: Request) => Promise<Identity | undefined>;
  recordActivity?: (input: ActivityInput) => void | Promise<void>;
  listCompanyDirectory?: () => Promise<CompanyDirectoryResponse>;
  /** PERF-companies-etag: the public list with its version tag. Defaults to the directory service. */
  listCompanyDirectoryWithTag?: () => Promise<{ directory: CompanyDirectoryResponse; etag: string }>;
  getCompanyDirectoryEntry?: (slug: string) => Promise<PublicCompany | undefined>;
  /** Worldwide discovery (D-174-worldwide-discovery); defaults to the Wikidata adapter. The client key feeds its per-client upstream budget. */
  discoverCompanies?: (query: string, clientKey?: string) => Promise<DiscoveryOutcome>;
  /** EXPLORE-clean-slugs: the current slug a retired company address now answers to (defaults to the alias table). */
  retiredSlugTarget?: (slug: string) => Promise<string | undefined>;
  /** A company's live posts for the given domains (defaults to server/db.ts). */
  listCompanyOpportunities?: (domains: readonly string[], nowMs?: number) => Promise<unknown[]>;
  /** D-536: live posts at unlisted domains whose derived slug matches (defaults to server/db.ts). */
  listUnlistedOpeningPosts?: (slug: string, excludedDomains: readonly string[], nowMs?: number) => Promise<unknown[]>;
  /** D-536: verified-employee presence on one unlisted posting domain (defaults to server/companyDirectory.ts). */
  getDomainReferrerPresence?: (domain: string) => Promise<ReferrerPresence>;
  /** PERF-wordmarks-batch: presence for several listed slugs from one set of reads (defaults to server/companyDirectory.ts). */
  getCompanySlugReferrerPresence?: (slugs: readonly string[]) => Promise<Map<string, ReferrerPresence>>;
  /** RULES-ask (D-517): a post's stored rules and version by id, the same lookup the /wall route uses. */
  listOpportunityAskRules?: (opportunityIds: readonly number[]) => Promise<Record<number, { rules: OpportunityAskRules; rulesVersion: string }>>;
  listAdminCompanies?: (query?: string) => Promise<AdminCompany[]>;
  createCompany?: (input: AdminCompanyCreate) => Promise<AdminCompany>;
  updateCompany?: (id: number, patch: AdminCompanyUpdate) => Promise<AdminCompany>;
  /** Flag company_response_signal (D-097): COMPANY_RESPONSE_SIGNAL_ENABLED is "true" in wrangler.jsonc; false is the rollback. */
  responseSignalEnabled?: () => boolean;
  loadResponseSignal?: (domains: readonly string[]) => Promise<CompanyResponseSignal>;
  /** COMPANY-reply-signal (D-556): banded, dated reply signal; false answers 404. */
  replySignalEnabled?: () => boolean;
  loadReplySignal?: (domains: readonly string[]) => Promise<CompanyReplySignal>;
  /** Existing admin report switch: enabled only by UNMATCHED_DOMAINS_ENABLED=true. */
  unmatchedDomainsEnabled?: () => boolean;
  /** Legacy aggregate-only adapter; absent count remains unknown. */
  listUnmatchedWorkDomains?: () => Promise<UnmatchedWorkDomain[]>;
  loadUnmatchedWorkDomainReport?: () => Promise<UnmatchedWorkDomainsResponse>;
  discoveredRequestEnabled?: () => boolean;
  listDiscoveredCompanies?: () => Promise<AdminCompany[]>;
  /** REACH-backend (D-429): signs each server-returned discovered candidate while collection is on; absent or off, the answer is unchanged. */
  reachWitness?: ReachWitnessIssuer;
};

const PUBLIC_CACHE = "public, max-age=60";
/** The company list: a longer shared-cache life is safe now that a revalidation costs two reads and an ETag compare. */
const PUBLIC_LIST_CACHE = "public, max-age=60, s-maxage=600, stale-while-revalidate=60";

function failure(res: Response, error: unknown, fallback: string) {
  res.set("Cache-Control", "no-store");
  // POOL-queue-bound (1 Jan 2027): the pool refused this read, so the query never ran and nothing was left half-done.
  // It answers the retryable 503 carrying the sentence the browser retries on, instead of a 500 nothing retries.
  if (isPoolQueueFull(error)) {
    notePoolBusyRefusal();
    return res.status(503).set("Retry-After", "1").json({ error: POOL_BUSY_MESSAGE });
  }
  if (error instanceof CompanyDirectoryUnavailableError) return res.status(503).json({ error: error.message });
  if (error instanceof CompanyNotFoundError) return res.status(404).json({ error: error.message });
  if (error instanceof CompanyConflictError) return res.status(409).json({ error: error.message });
  if (error instanceof CompanyInputError) return res.status(400).json({ error: error.message });
  return res.status(500).json({ error: fallback });
}

/** The query parameters the company search reads. Anything else a caller sends is ignored. */
export const COMPANY_SEARCH_PARAMS = ["q", "exact"] as const;

/** Only the known search parameters, values untouched, so the schema still decides what a malformed value is. */
export function pickSearchParams(query: Record<string, unknown>): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const name of COMPANY_SEARCH_PARAMS) {
    if (query[name] !== undefined) picked[name] = query[name];
  }
  return picked;
}

/**
 * PERF-companies-etag: does the caller already hold this version? Handles the list form and a weak validator prefix;
 * `*` matches any current representation, as the HTTP spec says.
 */
export function matchesIfNoneMatch(header: string | string[] | undefined, etag: string): boolean {
  if (header === undefined) return false;
  const raw = Array.isArray(header) ? header.join(",") : header;
  return raw.split(",").some(part => {
    const value = part.trim();
    if (value === "*") return true;
    return value.replace(/^W\//, "") === etag;
  });
}

export function registerCompanyDirectoryRoutes(app: Express, deps: CompanyDirectoryRouteDeps) {
  const list = deps.listCompanyDirectory ?? listCompanyDirectory;
  const listWithTag = deps.listCompanyDirectoryWithTag ?? listCompanyDirectoryWithTag;
  const discover = deps.discoverCompanies ?? ((query: string, clientKey?: string) => discoverCompanies(query, { clientKey }));
  const getOne = deps.getCompanyDirectoryEntry ?? getCompanyDirectoryEntry;
  const retiredTarget = deps.retiredSlugTarget ?? retiredCompanySlugTarget;
  const listOpportunities = deps.listCompanyOpportunities ?? listCompanyOpportunityPosts;
  const listUnlistedOpeningPosts = deps.listUnlistedOpeningPosts ?? listCompanyOpportunityPostsForSlug;
  const domainPresence = deps.getDomainReferrerPresence ?? directoryDomainPresence;
  const presenceForSlugs = deps.getCompanySlugReferrerPresence ?? directoryPresenceForSlugs;
  const adminList = deps.listAdminCompanies ?? listAdminCompanies;
  const create = deps.createCompany ?? createCompany;
  const update = deps.updateCompany ?? updateCompany;
  const record = (input: ActivityInput) => { try { void Promise.resolve(deps.recordActivity?.(input)).catch(() => undefined); } catch { /* logging never breaks the request */ } };

  // D-536: an unlisted verified domain's live openings get a factual company page at /explore/:slug.
  // A listed company slug always wins (that path returns before this), and a domain owned by a
  // listed company is never duplicated under a second unlisted page.
  const loadUnlistedOpeningCompany = async (slug: string, nowMs: number = Date.now()): Promise<{ company: PublicCompany; opportunities: readonly unknown[] } | undefined> => {
    const directory = await list();
    if (directory.companies.some(company => company.slug === slug)) return undefined;
    const listedDomains = directory.companies.flatMap(company => company.domains);
    const rows = (await listUnlistedOpeningPosts(slug, listedDomains, nowMs)) as ReadonlyArray<{ companyDomain?: unknown }>;
    const opportunities = filterUnlistedOpeningPosts(slug, rows, listedDomains);
    if (opportunities.length === 0) return undefined;
    const rawDomain = opportunities[0].companyDomain;
    if (typeof rawDomain !== "string") return undefined;
    const domain = rawDomain.trim().toLowerCase();
    const company = openingOnlyPublicCompany(slug, domain, await domainPresence(domain));
    return { company, opportunities };
  };

  /** 401 for anonymous, 403 for signed-in non-admins; the admin identity otherwise. */
  const requireAdmin = async (req: Request, res: Response) => {
    const identity = await deps.resolveIdentity(req);
    if (!identity) { res.status(401).json({ error: "Sign in to continue" }); return undefined; }
    if (identity.account.role !== "admin") {
      record({ actorUserId: identity.account.id, action: "admin.companies_denied", outcome: "denied", resourceType: "company" });
      res.status(403).json({ error: "Administrator access is required" });
      return undefined;
    }
    res.set("Cache-Control", "private, no-store");
    return identity;
  };

  // LANDING-hero-referrer-presence (D-592): for each hero wordmark, whether that company has a
  // verified referrer today (the directory's own referrerPresence). Public, cached booleans only:
  // no person, count or availability. A directory outage answers the existing sanitised 503.
  app.get(LANDING_WORDMARKS_PATH, async (_req, res) => {
    try {
      // PERF-wordmarks-batch: one pass for every hero wordmark instead of get() once per wordmark, which was four
      // source reads per wordmark. A slug the batch does not answer is not a listed company, so it keeps the
      // existing per-slug path - D-536's opening-only company page is where an unlisted wordmark's presence comes
      // from, and dropping that would quietly turn a present wordmark into a false one.
      const listed = await presenceForSlugs(LANDING_PRESENCE_COMPANIES);
      const wordmarks = await Promise.all(LANDING_PRESENCE_COMPANIES.map(async slug => {
        const presence = listed.get(slug);
        return { slug, present: presence ? presence === "present" : (await getOne(slug))?.referrerPresence === "present" };
      }));
      res.set("Cache-Control", PUBLIC_CACHE).json(landingWordmarksResponseSchema.parse({ wordmarks }));
    } catch (error) { failure(res, error, "We could not load the landing wordmarks"); }
  });

  /**
   * PERF-companies-etag (owner, 22 Dec 2026): the directory list is 138KB for 875 companies, and it was re-sent in full
   * to every visitor and every revalidation. It now carries an ETag over the exact rows it is built from, answers 304
   * when the caller already holds that version, and may be held by a shared cache for longer because revalidation is
   * now two small reads rather than a rebuild and 138KB.
   */
  app.get("/api/companies", async (req, res) => {
    try {
      const { directory, etag } = await listWithTag();
      res.set("ETag", etag);
      res.set("Cache-Control", PUBLIC_LIST_CACHE);
      if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) return res.status(304).end();
      res.json(directory);
    } catch (error) { failure(res, error, "We could not load companies"); }
  });

  // D-174 company search: name and alias only, at most 10, no availability
  // field (D-176). Registered before /:slug or "search" would read as a slug.
  app.get("/api/companies/search", async (req, res) => {
    // SEARCH-ignore-unknown-params (owner, 22 Dec 2026): a stray tracking parameter must not break company search. Only
    // the parameters this route reads are parsed, so an unknown one is ignored; a malformed value of a known one still
    // fails, which is what keeps `exact=0` and an over-long `q` a 400 rather than a silent guess.
    const parsed = companySearchQuerySchema.safeParse(pickSearchParams(req.query));
    if (!parsed.success) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid search" });
    try {
      const { companies } = await list();
      // SEARCH-company-typos (D-498): only an empty answer is forgiven, unless exact=1 asks for the typed words.
      let forgiven = searchCompaniesForgiving(companies, parsed.data.q, { exact: parsed.data.exact === "1" });
      // #3328: before a correction stands, ask discovery about the name as typed; a real company of exactly that
      // name keeps the search uncorrected, and that answer is reused below rather than read twice.
      let typedOutcome: Awaited<ReturnType<typeof discover>> | undefined;
      if (forgiven.correctedQuery && COMPANY_DISCOVERY_ENABLED) {
        try {
          const typed = await discover(parsed.data.q, req.ip);
          if (namesDiscoveredCompany(parsed.data.q, typed.companies)) { forgiven = { companies: [] }; typedOutcome = typed; }
        } catch { /* discovery failed: the correction stands, as before */ }
      }
      const results = forgiven.companies.map(({ openToReferrals: _open, ...rest }) => rest);
      // SEARCH-company-alias-abbreviations: when a shorthand ("JPMC") resolved to a company, the answer says which
      // one and why, rather than presenting a company the person did not type as if they had.
      const aliasFor = forgiven.correctedQuery ? null : aliasResolution(forgiven.companies, parsed.data.q);
      const typo = forgiven.correctedQuery ? { correctedQuery: forgiven.correctedQuery } : forgiven.suggestions ? { suggestions: forgiven.suggestions } : {};
      const worldwideQuery = forgiven.correctedQuery ?? parsed.data.q;
      // Worldwide discovery (D-174-worldwide-discovery): candidates the directory does not hold,
      // deduped by official domain. A discovery failure costs the directory answer nothing - but a
      // degraded discovery portion (rate limit, budget, saturation, upstream failure) is said out loud
      // and never publicly cached, so it can never masquerade as "no such company" for every visitor.
      let discovered: DiscoveredCompany[] | undefined;
      let discoveryState: "ok" | "degraded" | undefined;
      let discoveryDegradedReason: "rate_limited" | "busy" | "unavailable" | undefined;
      if (COMPANY_DISCOVERY_ENABLED) {
        try {
          const held = companies.flatMap(company => company.domains);
          const outcome = typedOutcome ?? await discover(worldwideQuery, req.ip);
          // Domain identity, subdomain-aware in both directions: careers.acme.com held means acme.com is not a discovery.
          discovered = withReachWitnesses(outcome.companies.filter(candidate => !held.some(heldDomain => heldDomain === candidate.domain || candidate.domain.endsWith(`.${heldDomain}`) || heldDomain.endsWith(`.${candidate.domain}`))).slice(0, COMPANY_DISCOVERY_LIMIT), deps.reachWitness);
          discoveryState = outcome.degraded ? "degraded" : "ok";
          discoveryDegradedReason = outcome.reason === "rate_limited" ? "rate_limited" : outcome.reason === "budget" || outcome.reason === "saturated" ? "busy" : outcome.reason === "upstream" ? "unavailable" : undefined;
        } catch { discovered = []; discoveryState = "degraded"; discoveryDegradedReason = "unavailable"; }
      }
      res.set("Cache-Control", discoveryState === "degraded" ? "private, no-store" : PUBLIC_CACHE).json(companySearchResponseSchema.parse({ companies: results, ...(aliasFor ? { aliasFor } : {}), ...(discovered === undefined ? {} : { discovered, discoveryState, ...(discoveryDegradedReason ? { discoveryDegradedReason } : {}) }), ...typo }));
    } catch (error) { failure(res, error, "We could not search companies"); }
  });

  app.get("/api/companies/:slug", async (req, res) => {
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company link" });
    try {
      const company = await getOne(slug);
      // EXPLORE-clean-slugs: an address that was renamed still answers its company, so an old link keeps
      // reading as a real page until the edge redirects it.
      if (!company) {
        const current = await retiredTarget(slug);
        const renamed = current && current !== slug ? await getOne(current) : undefined;
        if (renamed) return res.set("Cache-Control", PUBLIC_CACHE).json({ company: renamed });
        const unlisted = await loadUnlistedOpeningCompany(slug);
        if (unlisted) return res.set("Cache-Control", PUBLIC_CACHE).json(companyDetailResponseSchema.parse({ company: unlisted.company }));
        return res.status(404).set("Cache-Control", "public, max-age=30").json({ error: COMPANY_NOT_FOUND_ERROR });
      }
      res.set("Cache-Control", PUBLIC_CACHE).json({ company });
    } catch (error) { failure(res, error, "We could not load this company"); }
  });

  // EXPLORE-clean-slugs: the address a retired company slug now answers to. The edge renderer reads this to
  // answer a 301 instead of the home-page fallback, so a link shared or indexed before the rename still lands.
  app.get("/api/companies/:slug/alias", async (req, res) => {
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company link" });
    try {
      const current = await retiredTarget(slug);
      if (!current || current === slug) return res.status(404).set("Cache-Control", "public, max-age=30").json({ error: COMPANY_NOT_FOUND_ERROR });
      res.set("Cache-Control", PUBLIC_CACHE).json({ slug: current });
    } catch (error) { failure(res, error, "We could not load this company"); }
  });

  // A company's live openings from its verified employees (D-022, plan 3c):
  // public and cached like the directory read. The service omits lapsed and
  // closed posts and never returns poster ids, emails or names unless the
  // poster chose a first name; a row that fails the shared contract is an
  // error, never a partially rendered card.
  app.get("/api/companies/:slug/opportunities", async (req, res) => {
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company link" });
    try {
      const company = await getOne(slug);
      let rows: readonly unknown[];
      if (company) {
        rows = await listOpportunities(company.domains, Date.now());
      } else {
        const unlisted = await loadUnlistedOpeningCompany(slug);
        if (!unlisted) return res.status(404).set("Cache-Control", "public, max-age=30").json({ error: COMPANY_NOT_FOUND_ERROR });
        rows = unlisted.opportunities;
      }
      // RULES-ask (D-517): a post's stored rules and version ride in the public JSON,
      // the same lookup the /wall route uses; a rules read failure never hides the list.
      const listRules = deps.listOpportunityAskRules ?? storeListOpportunityAskRules;
      const ids = rows.flatMap(row => {
        const id = row && typeof row === "object" && !Array.isArray(row) ? (row as { id?: unknown }).id : null;
        return typeof id === "number" ? [id] : [];
      });
      const rulesById: Record<number, { rules: OpportunityAskRules; rulesVersion: string }> = ids.length
        ? await listRules(ids).catch((): Record<number, { rules: OpportunityAskRules; rulesVersion: string }> => ({}))
        : {};
      const opportunities = rows.map(row => {
        const id = row && typeof row === "object" && !Array.isArray(row) ? (row as { id?: unknown }).id : null;
        const stored = typeof id === "number" ? rulesById[id] : undefined;
        return normalizePublicOpportunityPost(stored ? { ...(row as Record<string, unknown>), rules: stored.rules, rulesVersion: stored.rulesVersion } : row);
      });
      res.set("Cache-Control", PUBLIC_CACHE).json(companyOpportunitiesResponseSchema.parse({ opportunities }));
    } catch (error) { failure(res, error, "We could not load this company's openings"); }
  });

  // Aggregate responsiveness for one listed company. 404 while the flag is off, so the surface does not exist.
  app.get("/api/companies/:slug/response-signal", async (req, res) => {
    if (!(deps.responseSignalEnabled ?? companyResponseSignalEnabled)()) return res.status(404).set("Cache-Control", "no-store").json({ error: "Not found" });
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company link" });
    try {
      const company = await getOne(slug);
      if (!company) return res.status(404).set("Cache-Control", "public, max-age=30").json({ error: COMPANY_NOT_FOUND_ERROR });
      res.set("Cache-Control", PUBLIC_CACHE).json({ signal: await (deps.loadResponseSignal ?? loadCompanyResponseSignal)(company.domains) });
    } catch (error) { failure(res, error, "We could not load this company's signal"); }
  });

  // COMPANY-reply-signal (D-556): the company's banded, dated reply signal. 404 while the signal is off.
  app.get("/api/companies/:slug/reply-signal", async (req, res) => {
    if (!(deps.replySignalEnabled ?? companyReplySignalEnabled)()) return res.status(404).set("Cache-Control", "no-store").json({ error: "Not found" });
    const slug = req.params.slug ?? "";
    if (!COMPANY_SLUG_PATTERN.test(slug)) return res.status(400).set("Cache-Control", "no-store").json({ error: "Invalid company link" });
    try {
      const company = await getOne(slug);
      if (!company) return res.status(404).set("Cache-Control", "public, max-age=30").json({ error: COMPANY_NOT_FOUND_ERROR });
      res.set("Cache-Control", PUBLIC_CACHE).json({ signal: await (deps.loadReplySignal ?? loadCompanyReplySignal)(company.domains) });
    } catch (error) { failure(res, error, "We could not load this company's reply signal"); }
  });

  app.get("/api/admin/companies", async (req, res) => {
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const query = typeof req.query.q === "string" ? req.query.q.slice(0, 100) : undefined;
      res.json({ companies: await adminList(query) });
    } catch (error) { failure(res, error, "We could not load companies"); }
  });

  app.get("/api/admin/companies/discovered", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    if (!(deps.discoveredRequestEnabled ?? (() => DISCOVERED_REQUEST_ENABLED))()) return res.status(404).json({ error: "Not found" });
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const companies = await (deps.listDiscoveredCompanies ?? listDiscoveredCompanies)();
      res.json(adminCompanyListResponseSchema.parse({ companies }));
    } catch (error) { failure(res, error, "We could not load discovered companies"); }
  });

  app.get("/api/admin/companies/unmatched-domains", async (req, res) => {
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const enabled = deps.unmatchedDomainsEnabled ?? (() => process.env.UNMATCHED_DOMAINS_ENABLED === "true");
      if (!enabled()) return res.status(404).json({ error: "Not found" });
      const report = deps.loadUnmatchedWorkDomainReport ? await deps.loadUnmatchedWorkDomainReport()
        : deps.listUnmatchedWorkDomains ? { domains: await deps.listUnmatchedWorkDomains() }
          : await loadUnmatchedWorkDomainReport();
      res.json(unmatchedWorkDomainsResponseSchema.parse(report));
    } catch (error) {
      record({ action: "admin.unmatched_domains_failed", outcome: "failure", resourceType: "company" });
      failure(res, error, "We could not load unmatched domains");
    }
  });

  app.post("/api/admin/companies", express.json({ limit: "16kb" }), async (req, res) => {
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const parsed = adminCompanyCreateSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the company details" });
      const company = await create(parsed.data);
      record({ actorUserId: identity.account.id, action: "admin.company_created", outcome: "success", resourceType: "company", resourceId: company.id });
      res.status(201).json({ company });
    } catch (error) { failure(res, error, "We could not create this company"); }
  });

  // COMPANY-directory-create-path (D-573, owner, Dec 21 2026): the guarded way to add companies that
  // have no readable board. A preview names every row with its domain and source; the apply must carry
  // the plan hash the admin saw, so what is written is exactly what was reviewed. Existing companies
  // are skipped, never updated, and a domain that does not resolve is rejected in the preview.
  app.post("/api/admin/companies/import", express.json({ limit: "256kb" }), async (req, res) => {
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const parsed = companyImportRequestSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the import" });
      const importDeps: CompanyImportDeps = { ...drizzleCompanyImportDeps(), create };
      const plan = await buildCompanyImportPlan(parsed.data.rows, importDeps);
      if (!parsed.data.apply) return res.json({ plan });
      if (!parsed.data.planHash) return res.status(400).json({ error: "Preview the list before applying it", plan });
      if (parsed.data.planHash !== plan.planHash) return res.status(409).json({ error: "The list changed since it was previewed. Preview it again.", plan });
      // COMPANY-import-chunked: one bounded slice per request, and the answer says where to continue.
      const result = await applyCompanyImportPlan(plan, parsed.data.rows, importDeps, { offset: parsed.data.offset });
      record({ actorUserId: identity.account.id, action: "admin.companies_imported", outcome: "success", resourceType: "company", resourceId: String(result.created.length) });
      res.status(result.done ? 201 : 200).json({ plan, result });
    } catch (error) { failure(res, error, "We could not import these companies"); }
  });

  app.patch("/api/admin/companies/:id", express.json({ limit: "16kb" }), async (req, res) => {
    try {
      const identity = await requireAdmin(req, res); if (!identity) return;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid company reference" });
      const parsed = adminCompanyUpdateSchema.safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Check the company details" });
      const company = await update(id, parsed.data);
      record({ actorUserId: identity.account.id, action: "admin.company_updated", outcome: "success", resourceType: "company", resourceId: id });
      res.json({ company });
    } catch (error) { failure(res, error, "We could not update this company"); }
  });

  // D-086 demand list (switch only): its own /api/company-demand prefix, so no
  // slug can shadow it. Both switches are on (shared/companyDemand.ts:17,19).
  registerCompanyDemandRoutes(app, {
    resolveIdentity: deps.resolveIdentity,
    recordActivity: deps.recordActivity,
    listCompanyDirectory: deps.listCompanyDirectory,
    getCompanyDirectoryEntry: deps.getCompanyDirectoryEntry,
    listAdminCompanies: deps.listAdminCompanies,
  });
}

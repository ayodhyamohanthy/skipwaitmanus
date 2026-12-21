// SEO-company-backend (D-430/D-537): the public company SEO reads the edge, the web page and the Pages sitemap use.
//   GET /api/company-seo/directory/:slug     -> 200 ready/empty, 404 not_found, 503 unavailable, or 308 to a slug
//   GET /api/company-seo/worldwide/:domain   -> the same; a domain the directory owns redirects to its /explore page
//   GET /api/company-seo/publications?cursor= -> one strict page of current, indexable publications
// Off (COMPANY_SEO_ENABLED false): every route answers 404 before any directory, store or source read.
// Public and signed-out; no cookie, account or administrative field is read or returned.
import type { Express, Response } from "express";
import {
  COMPANY_SEO_ENABLED, companySeoLookupSchema, normalizeCompanySeoDomain, type CompanySeoDocument, type CompanySeoLookup,
} from "../shared/companySeo";
import { loadCompanyDemand } from "./companyDemand";
import { discoverCompanies } from "./companyDiscovery";
import { resolveCompanySource } from "./companyDirectorySource";
import { createCompanySeoDemand, createCompanySeoPresence, loadCompanySeoDirectory } from "./companySeoDirectory";
import { createCompanySeoService, notFoundDocument, type CompanySeoAnswer, type CompanySeoService } from "./companySeoService";
import { createCompanySeoSources } from "./companySeoSources";
import { createMysqlCompanySeoStore } from "./companySeoStore";
import { getDb } from "./db";
import { lookupDiscoveredCompanyJobs } from "./discoveredCompanyJobs";
import { createDrizzleJobCatalogStore, type JobCatalogStore } from "./jobCatalogRoutes";
import { readOneSource } from "./jobSources/sync";
import { setRetryAfter } from "./retryAfter";
import { captureServerError } from "./sentry";

export type CompanySeoRouteDeps = {
  /** Built lazily so a switched-off server never constructs the store or the source readers. */
  service: () => CompanySeoService;
  enabled?: boolean;
  now?: () => number;
};

const NO_STORE = "no-store";
const RETRY_SECONDS = 60;

function sendDocument(res: Response, status: 200 | 404 | 503, document: CompanySeoDocument, nowMs: number): void {
  if (status === 200) {
    const remaining = Math.floor((Date.parse(document.validUntil) - nowMs) / 1000);
    // Cache the positive, never the negative (owner, 21 Dec 2026). A stale list of real jobs is still useful;
    // an empty list is not a slower right answer, it is the wrong one, and it is the one that makes a seeker
    // leave. Measured that evening on /explore/wiz: the first load right after the 19:30 sweep said "No listed
    // jobs were found in the latest careers-source check" and a reload showed 18 jobs, because an empty
    // document is a 200 and was cached like any other for up to a minute. An empty document is now never
    // stored; it is rebuilt on every request against the source's own sync stamp.
    const hasJobs = "jobs" in document && Array.isArray(document.jobs) && document.jobs.length > 0;
    res.set("Cache-Control", hasJobs && remaining > 0 ? `public, max-age=${Math.min(60, remaining)}` : NO_STORE);
  } else {
    res.set("Cache-Control", NO_STORE);
    if (status === 503) setRetryAfter(res, RETRY_SECONDS);
  }
  res.status(status).json(document);
}

function sendAnswer(res: Response, answer: CompanySeoAnswer, nowMs: number): void {
  if (answer.kind === "redirect") {
    res.status(308).set("Cache-Control", NO_STORE).set("Location", answer.location).end();
    return;
  }
  if (answer.kind === "unreadable") {
    setRetryAfter(res, RETRY_SECONDS);
    res.status(503).set("Cache-Control", NO_STORE).json({ error: "Company pages are unavailable right now. Try again in a minute." });
    return;
  }
  sendDocument(res, answer.status, answer.document, nowMs);
}

export function registerCompanySeoRoutes(app: Express, deps: CompanySeoRouteDeps): void {
  const enabled = deps.enabled ?? COMPANY_SEO_ENABLED;
  const now = deps.now ?? (() => Date.now());
  const off = (res: Response) => res.status(404).set("Cache-Control", NO_STORE).json({ error: "Not found" });

  async function lookup(res: Response, candidate: unknown, route: string): Promise<void> {
    const parsed = companySeoLookupSchema.safeParse(candidate);
    if (!parsed.success) {
      sendDocument(res, 404, notFoundDocument(now()), now());
      return;
    }
    try {
      const answer = await deps.service().lookup(parsed.data satisfies CompanySeoLookup);
      sendAnswer(res, answer, now());
    } catch (error) {
      captureServerError(error, { route });
      sendAnswer(res, { kind: "unreadable" }, now());
    }
  }

  app.get("/api/company-seo/directory/:slug", async (req, res) => {
    if (!enabled) return off(res);
    await lookup(res, { version: 1, kind: "directory", slug: String(req.params.slug ?? "") }, "/api/company-seo/directory/:slug");
  });

  app.get("/api/company-seo/worldwide/:domain", async (req, res) => {
    if (!enabled) return off(res);
    await lookup(res, { version: 1, kind: "worldwide", domain: String(req.params.domain ?? "") }, "/api/company-seo/worldwide/:domain");
  });

  app.get("/api/company-seo/publications", async (req, res) => {
    if (!enabled) return off(res);
    // A repeated or nested `cursor` is an array or object, never a cursor: only a string reaches the domain check.
    const raw = req.query.cursor;
    let cursor: string | null = null;
    if (typeof raw === "string") {
      if (raw !== "" && normalizeCompanySeoDomain(raw) !== raw) return res.status(400).set("Cache-Control", NO_STORE).json({ error: "Invalid cursor" });
      cursor = raw === "" ? null : raw;
    } else if (raw !== undefined) {
      return res.status(400).set("Cache-Control", NO_STORE).json({ error: "Invalid cursor" });
    }
    try {
      const page = await deps.service().publications(cursor);
      res.set("Cache-Control", NO_STORE).json(page);
    } catch (error) {
      captureServerError(error, { route: "/api/company-seo/publications" });
      setRetryAfter(res, RETRY_SECONDS);
      res.status(503).set("Cache-Control", NO_STORE).json({ error: "Company pages are unavailable right now. Try again in a minute." });
    }
  });
}

let defaultService: CompanySeoService | null = null;

/** The production service, built on first use: the 0133 store, the live directory, catalogue, discovery and boards. */
export function defaultCompanySeoService(): CompanySeoService {
  if (defaultService) return defaultService;
  let catalogPromise: Promise<JobCatalogStore> | null = null;
  const catalog = () => (catalogPromise ??= createDrizzleJobCatalogStore().catch((error: unknown) => { catalogPromise = null; throw error; }));
  const sources = createCompanySeoSources({
    catalog: {
      getSource: async companyId => (await catalog()).getSourceForCompany(companyId),
      listJobs: async companyId => (await catalog()).listCatalogJobs(companyId),
      // A complete read with no conditional validator, so a 304 can never stand in for current Ashby jobs.
      readFresh: async source => {
        const { result } = await readOneSource({ ...source, etag: null });
        return result.ok && !result.notModified ? result.jobs : null;
      },
    },
    discover: (query, clientKey) => discoverCompanies(query, clientKey ? { clientKey } : {}),
    lookupBoard: (company, maxAgeMs) => lookupDiscoveredCompanyJobs(company, { maxAgeMs }),
  });
  defaultService = createCompanySeoService({
    store: createMysqlCompanySeoStore(getDb),
    loadDirectory: async () => loadCompanySeoDirectory(await resolveCompanySource()),
    sources,
    presence: createCompanySeoPresence(async domains => (await resolveCompanySource()).loadReferrerCandidates(domains)),
    demand: createCompanySeoDemand((companies, nowMs) => loadCompanyDemand(companies, nowMs)),
    // Closed codes only: no domain, query, person or provider body reaches the error tracker.
    record: event => {
      if (event.outcome === "error") captureServerError(new Error("Company SEO refresh failed"), { lane: "company-seo", kind: event.kind });
    },
  });
  return defaultService;
}

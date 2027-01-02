// SEO-company-backend (D-430/D-537): the public company SEO reads the edge, the web page and the Pages sitemap use.
//   GET /api/company-seo/directory/:slug     -> 200 ready/empty, 404 not_found, 503 unavailable, or 308 to a slug
//   GET /api/company-seo/worldwide/:domain   -> the same; a domain the directory owns redirects to its /explore page
//   GET /api/company-seo/publications?cursor= -> one strict page of current, indexable publications
// On (COMPANY_SEO_ENABLED true, shared/companySeo.ts:10); while it is false every route answers 404 before any directory, store or source read.
// Public and signed-out; no cookie, account or administrative field is read or returned.
import type { Express, Response } from "express";
import {
  COMPANY_SEO_ENABLED, companySeoLookupSchema, normalizeCompanySeoDomain, type CompanySeoDocument, type CompanySeoLookup,
} from "../shared/companySeo";
import { loadCompanyDemand } from "./companyDemand";
import { discoverCompanies } from "./companyDiscovery";
import { resolveCompanySource } from "./companyDirectorySource";
import { createCompanySeoDemand, createCompanySeoPresence, loadCompanySeoDirectory, loadCompanySeoSlugCompany } from "./companySeoDirectory";
import { createCompanySeoService, notFoundDocument, type CompanySeoAnswer, type CompanySeoService } from "./companySeoService";
import { createCompanySeoSources } from "./companySeoSources";
import { createMysqlCompanySeoStore } from "./companySeoStore";
import { getDb } from "./db";
import { lookupDiscoveredCompanyJobs } from "./discoveredCompanyJobs";
import { createDrizzleJobCatalogStore, type JobCatalogStore } from "./jobCatalogRoutes";
import { readOneSource } from "./jobSources/sync";
import { setRetryAfter } from "./retryAfter";
import { retiredCompanySlugTarget } from "./companySlugAliases";
import { captureServerError } from "./sentry";

export type CompanySeoRouteDeps = {
  /** Built lazily so a switched-off server never constructs the store or the source readers. */
  service: () => CompanySeoService;
  enabled?: boolean;
  now?: () => number;
};

const NO_STORE = "no-store";
const RETRY_SECONDS = 60;
/**
 * SEO-503-shared-cache (owner, 26 Dec 2026): Retry-After 60 and no-store are a self-defeating pair - the answer tells
 * the client to come back in a minute and then guarantees every one of those comebacks reaches the origin. Measured
 * on the directory route: 2,118 503s in a week for one slug, about 300 a day, which is what obeying that instruction
 * looks like. A transient "no document right now" answer is cached for exactly the retry window, so a crawler's
 * retries collapse into one origin request; anything that is about this request rather than this page - a store
 * error, a bad slug, a not-found - stays no-store and is never cached.
 */
const RETRYABLE = `public, max-age=${RETRY_SECONDS}, s-maxage=${RETRY_SECONDS}`;
/** A public lookup answers inside this or falls back: measured 2.3 to 7.1 seconds on 22 Dec 2026. */
export const COMPANY_SEO_LOOKUP_DEADLINE_MS = 2_500;
/** How long a document we already served may stand in for a lookup that ran past the deadline. */
export const COMPANY_SEO_FALLBACK_MAX_AGE_MS = 5 * 60_000;

/**
 * D-1104: how much longer a lookup may run when this process has never served the page.
 *
 * The 2.5s deadline exists so a request answers inside the edge's patience, and it is right for a warm process:
 * there is a page to fall back on. A cold process has nothing to fall back on, and its first lookup for a slug is
 * the slow one - it reads the company's live board before it can write the document. On 22 Dec 2026 that read
 * took longer than 2.5s on a container that had started 4m45s earlier, so `/api/company-seo/directory/biorender`
 * answered 503 "Company pages are unavailable right now" for a company whose page was ready a second later
 * (SKIPWAIT-BACKEND-3M, 603 events in 5 days, regressed after the morning's fix covered only the warm path).
 * A 503 is an answer about us, not about the company, so a cold lookup gets this much longer to finish before
 * anyone is told the pages are down. Sized from measurement, not rounded: live lookups for pages this process had
 * not served answered in 0.49s, 0.71s, 0.84s, 0.86s and 0.90s, with one outlier at 3.76s, so 2s covers the
 * observed slow case (4.5s total) and no more. Concurrent callers for one page share one lookup, so a burst does
 * not stack these waits.
 */
export const COMPANY_SEO_COLD_LOOKUP_GRACE_MS = 2_000;
/** The directory is a slow-moving public index; reading all of it on every lookup was the slowness. */
export const COMPANY_SEO_DIRECTORY_TTL_MS = 60_000;

/**
 * The cache lifetime actually used: the constant above, unless COMPANY_SEO_DIRECTORY_TTL_MS says otherwise.
 *
 * Why the override exists (22 Dec 2026): the e2e journeys seed a company, a source and a catalogue job and then load
 * that company's page in the same server process. With a 60-second cache the seeded slug was not in the cached
 * directory view, so the page took the empty-source branch and `e2e/referral-title.e2e.ts` failed on a heading that
 * could not exist yet - intermittently, depending on whether an earlier journey had already warmed the cache. The
 * journeys run with the TTL at 0, which is the only value that makes a seeded row visible immediately. Production
 * keeps the 60 seconds; an unreadable or negative value falls back to it rather than disabling the cache by accident.
 */
export function companySeoDirectoryTtlMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.COMPANY_SEO_DIRECTORY_TTL_MS;
  if (raw === undefined || raw.trim() === "") return COMPANY_SEO_DIRECTORY_TTL_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : COMPANY_SEO_DIRECTORY_TTL_MS;
}

/**
 * One cached, single-flight read of the directory. Every public lookup used to re-read every company and every
 * domain before it could even resolve a slug, so a burst of crawler traffic multiplied that read by the number of
 * requests and some of them took seconds. A failed refresh serves the last good copy rather than nothing.
 */
export function createCompanySeoDirectoryCache<T>(load: () => Promise<T>, options: { ttlMs?: number; now?: () => number } = {}) {
  const ttlMs = options.ttlMs ?? companySeoDirectoryTtlMs();
  const now = options.now ?? (() => Date.now());
  let cached: { at: number; view: T } | null = null;
  let inflight: Promise<T> | null = null;
  const refresh = (): Promise<T> => {
    if (!inflight) {
      inflight = (async () => {
        try {
          const view = await load();
          cached = { at: now(), view };
          return view;
        } catch (error) {
          if (cached) return cached.view;
          throw error;
        } finally {
          inflight = null;
        }
      })();
    }
    return inflight;
  };
  return {
    /**
     * The cached view when it is fresh, otherwise one shared read.
     *
     * COMPANY-seo-directory-swr (2 Jan 2027): past the TTL this used to return the pending read, so a slow directory
     * refresh was not a background problem - it was every lookup's problem, and a read that hung (rather than threw)
     * held them all until the route's 2.5s deadline and 2s cold grace expired and answered 503. The catch below only
     * helped a load that *rejected*; a hang was never a rejection. Three of six live 503s in one night arrived far
     * from any deploy, which a cold container cannot explain.
     *
     * A process that has a view now serves it while the refresh runs. Only a process that has never loaded one waits,
     * and that is the one case where there is genuinely nothing to serve.
     */
    async read(): Promise<T> {
      // A zero lifetime is not "very short", it is "no cache": the e2e journeys set it so a row they just seeded is
      // visible to the very next request in the same process. Serving a stale view there would break that contract,
      // so the journey path keeps waiting for the read exactly as it did before.
      if (ttlMs <= 0) return refresh();
      if (cached && now() - cached.at < ttlMs) return cached.view;
      const running = refresh();
      if (cached) {
        void running.catch(() => undefined);
        return cached.view;
      }
      return running;
    },
  };
}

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
    // A 503 here is the page being temporarily unavailable, not this request being wrong: it is the answer the
    // retry window is for, so it is cached for exactly that long. Everything else stays no-store.
    res.set("Cache-Control", status === 503 ? RETRYABLE : NO_STORE);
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
    res.status(503).set("Cache-Control", RETRYABLE).json({ error: "Company pages are unavailable right now. Try again in a minute." });
    return;
  }
  sendDocument(res, answer.status, answer.document, nowMs);
}

export function registerCompanySeoRoutes(app: Express, deps: CompanySeoRouteDeps): void {
  const enabled = deps.enabled ?? COMPANY_SEO_ENABLED;
  const now = deps.now ?? (() => Date.now());
  const off = (res: Response) => res.status(404).set("Cache-Control", NO_STORE).json({ error: "Not found" });

  // The last document this process served for a slug or domain. A lookup that runs past the deadline answers with
  // it rather than with a 503, because a slightly older company page is still the right page and a 503 is not.
  const lastServed = new Map<string, { status: 200 | 404; document: CompanySeoDocument; at: number }>();

  // D-1104 (2): one lookup per page at a time. Without this, a burst of cold requests for the same slug each
  // started its own board read and each held its own wait, so a fresh container after a deploy could stack
  // several long waits against the same page and multiply the outbound reads with them. A second caller for a
  // page already being looked up waits on that same lookup instead.
  const inFlight = new Map<string, Promise<CompanySeoAnswer>>();
  function lookupOnce(key: string, lookup: CompanySeoLookup): Promise<CompanySeoAnswer> {
    const running = inFlight.get(key);
    if (running) return running;
    const started = deps.service().lookup(lookup);
    inFlight.set(key, started);
    void started.catch(() => {}).finally(() => { if (inFlight.get(key) === started) inFlight.delete(key); });
    return started;
  }

  async function lookup(res: Response, candidate: unknown, route: string): Promise<void> {
    const parsed = companySeoLookupSchema.safeParse(candidate);
    if (!parsed.success) {
      sendDocument(res, 404, notFoundDocument(now()), now());
      return;
    }
    const lookup = parsed.data satisfies CompanySeoLookup;
    // ALERT-names-the-page (1 Jan 2027): three 503s on this route arrived as `GET /api/company-seo/directory/:slug`
    // with a duration and nothing else, so they could be counted and not diagnosed. The page is known here, before any
    // await, so it is recorded here: set at the top of the handler means it survives a lookup that never finishes.
    res.locals.alertDetail = lookup.kind === "directory" ? { label: "slug", value: lookup.slug } : { label: "domain", value: lookup.domain };
    const key = lookup.kind === "directory" ? `directory:${lookup.slug}` : `worldwide:${lookup.domain}`;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // ALERT-names-the-path (2 Jan 2027): the 503 has three ways to happen - the lookup rejected, the deadline
    // expired, or the cold grace expired - and the capture named none of them, so six failures in one night could
    // only be sorted by their durations. `stage` is what the capture below reports.
    let stage: "deadline" | "cold_grace" = "deadline";
    const deadline = new Promise<"deadline">(resolve => { timer = setTimeout(() => resolve("deadline"), COMPANY_SEO_LOOKUP_DEADLINE_MS); });
    let answer: CompanySeoAnswer | "deadline";
    const running = lookupOnce(key, lookup);
    try {
      answer = await Promise.race([running, deadline]);
      // Nothing served for this page yet: a cold first lookup is still reading a live board, and the only honest
      // alternative to waiting is telling a person our pages are down. Give it the cold grace before that.
      if (answer === "deadline" && !lastServed.has(key)) {
        stage = "cold_grace";
        const grace = new Promise<"deadline">(resolve => { timer = setTimeout(() => resolve("deadline"), COMPANY_SEO_COLD_LOOKUP_GRACE_MS); });
        answer = await Promise.race([running, grace]);
      }
    } catch (error) {
      // ALERT-names-the-path: a rejected lookup is the second way to a 503, and the error is the only thing that
      // says which read failed - the directory view, the snapshot or the aggregates. It is captured unchanged, with
      // the reason that tells it apart from the deadline branch below.
      captureServerError(error, { route, reason: "lookup_rejected" });
      answer = { kind: "unreadable" };
    } finally {
      clearTimeout(timer);
    }
    if (answer !== "deadline") {
      if (answer.kind === "document" && (answer.status === 200 || answer.status === 404)) {
        lastServed.set(key, { status: answer.status, document: answer.document, at: now() });
        if (lastServed.size > 500) lastServed.delete(lastServed.keys().next().value as string);
      }
      sendAnswer(res, answer, now());
      return;
    }
    // Past the deadline: serve what we last had for this exact page, marked so it is never cached as current.
    const previous = lastServed.get(key);
    if (previous && now() - previous.at <= COMPANY_SEO_FALLBACK_MAX_AGE_MS) {
      res.set("Cache-Control", `public, max-age=${Math.min(30, Math.floor((COMPANY_SEO_FALLBACK_MAX_AGE_MS - (now() - previous.at)) / 1000))}`);
      res.status(previous.status).json(previous.document);
      return;
    }
    // SEO-directory-503-capture (28 Dec 2026): this branch and the catch above answer an identical 503 - same
    // Retry-After, same sentence - and differed only in whether Sentry saw anything, which is why four samples had
    // to be reasoned out from their durations instead of read off a capture. Capture here, with the page and the
    // wait, so the next occurrence identifies itself. Nothing is captured when a snapshot was served above: a slow
    // answer is not a failure, and capturing it would bury the lookups that really had nothing to serve.
    captureServerError(new Error("company-seo lookup deadline expired with no snapshot to serve"), {
      route, key, reason: "deadline_expired", stage,
      deadlineMs: COMPANY_SEO_LOOKUP_DEADLINE_MS, coldGraceMs: COMPANY_SEO_COLD_LOOKUP_GRACE_MS,
      hadLastServed: previous !== undefined,
    });
    sendAnswer(res, { kind: "unreadable" }, now());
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
  const directoryCache = createCompanySeoDirectoryCache(async () => loadCompanySeoDirectory(await resolveCompanySource()));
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
    loadDirectory: directoryCache.read,
    loadDirectoryFresh: async () => loadCompanySeoDirectory(await resolveCompanySource()),
    // COLD-company-seo-slug: one indexed read per table instead of the whole directory, for a process that has not
    // read the directory yet. Same rows, same builder, same answerFor as a warm lookup.
    loadSlugCompany: async slug => loadCompanySeoSlugCompany(await resolveCompanySource(), slug),
    loadRetiredSlug: retiredCompanySlugTarget,
    sources,
    presence: createCompanySeoPresence(async domains => (await resolveCompanySource()).loadReferrerCandidates(domains)),
    demand: createCompanySeoDemand((companies, nowMs) => loadCompanyDemand(companies, nowMs)),
    // Closed codes only: no domain, query, person or provider body reaches the error tracker. The reason is the
    // closed code the refresh already returned, so the message says why without naming what it was about.
    record: event => {
      if (event.outcome !== "error") return;
      const message = event.reason ? `Company SEO refresh failed: ${event.reason}` : "Company SEO refresh failed";
      // The provider is a closed enum value, never a board token or a domain: it names the class that failed without
      // naming the company (owner, 27 Dec 2026). Without it a log said only "unsupported_source" for four companies
      // whose provider was the one thing that explained them.
      captureServerError(new Error(message), { lane: "company-seo", kind: event.kind, ...(event.provider ? { provider: event.provider } : {}) });
    },
  });
  return defaultService;
}

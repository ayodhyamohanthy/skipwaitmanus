// SEO-company-backend (D-430/D-537): one company SEO document per lookup, built from durable evidence.
// - Identity is re-resolved against the complete current directory on every lookup, refresh completion and
//   publication; a stored row is never identity authority (packet §4.3).
// - A healthy snapshot is published only under the latest refresh reservation, so an older refresh that
//   finishes last is "stale" and changes nothing. A failed read never overwrites earlier successful evidence.
// - Presence and demand are joined fresh on every read and never stored; a failure there is unknown/omitted.
// - A page open waits a bounded time for a missing snapshot, refreshes in the background after 15 minutes,
//   and answers "unavailable" (503) rather than an invented empty page when nothing current exists.
import { createHash } from "node:crypto";
import {
  COMPANY_SEO_MAX_AGE_MS, COMPANY_SEO_PUBLICATION_LIMIT, COMPANY_SEO_STALE_MAX_AGE_MS, createCompanySeoDocumentSchema, createCompanySeoPublicationPageSchema,
  companySeoRedirectPath, createCompanySeoResolverCache,
  type CompanySeoDocument, type CompanySeoIdentity, type CompanySeoLookup, type CompanySeoPublication, type CompanySeoPublicationPage, type CompanySeoResolution,
} from "../shared/companySeo";
import type { PublicDemand } from "../shared/companyDemand";
import type { JobCatalogProvider } from "../shared/jobCatalog";
import type { CompanySeoDemandReader, CompanySeoDirectoryCompany, CompanySeoDirectoryView, CompanySeoPresence, CompanySeoPresenceReader } from "./companySeoDirectory";
import { COMPANY_SEO_OPEN_FRESH_MS, COMPANY_SEO_SOURCE_FAILURES, officialWebsiteOf, refusedSnapshotSource, type CompanySeoEvidence, type CompanySeoSourceFailure, type CompanySeoSources } from "./companySeoSources";
import type { CompanySeoStore, CompanySeoStoredSnapshot } from "./companySeoStore";
import type { CompanySeoSnapshotInput } from "./companySeoSnapshot";
import { companySeoPublicationFromSnapshot } from "./sitemapRoutes";

/** How long a page open waits for a missing snapshot before answering "unavailable" (the edge gives up at 8 s). */
// COMPANY-seo-fast-fallback (owner, 21 Dec 2026): the first visitor to a company page nobody had looked at used
// to block for six seconds on a cold refresh and then get a 503. The wait is now short, and a cold miss answers with
// a real page instead of an error, so the refresh continues in the background and the next request picks it up.
export const COMPANY_SEO_ANSWER_WAIT_MS = 1_500;
/** Lifetime of a not-found or unavailable answer: short, never indexable, never a cached success. */
export const COMPANY_SEO_FAILURE_TTL_MS = 60_000;
/**
 * Page opens of worldwide companies with no stored copy start at most this many identity checks a minute across
 * the process (the edge's reads share one client address, so a per-client limit would throttle every visitor).
 * Past it the answer is a plain "unavailable" with no source read, and the visitor's retry finds a later minute.
 */
export const COMPANY_SEO_COLD_WORLDWIDE_PER_MINUTE = 30;
// A build that never converges must alert rather than sit behind a page that says "gathering" forever, so a domain
// that fails this many refreshes in a row reports itself to the error tracker, then again on every further multiple.
export const COMPANY_SEO_STUCK_AFTER = 3;
// SEO-company-stuck-backoff (D-1329, #5733): a domain that keeps failing is backed off per process so page opens do
// not re-ask a refusing board on every open. In-memory like refreshFailures: a restart or deploy starts at the base wait.
export const COMPANY_SEO_RETRY_BASE_MS = 60_000;
export const COMPANY_SEO_RETRY_MAX_MS = 30 * 60_000;

export type CompanySeoTarget =
  | { kind: "directory"; identity: Extract<CompanySeoIdentity, { kind: "directory" }>; company: CompanySeoDirectoryCompany }
  | { kind: "worldwide"; identity: Extract<CompanySeoIdentity, { kind: "worldwide" }> };

export type CompanySeoRefreshResult =
  | "published" | "replay" | "stale" | "conflict" | "unproven" | "superseded" | "deferred" | `unavailable:${CompanySeoSourceFailure}`;

export type CompanySeoAnswer =
  | { kind: "redirect"; location: string }
  | { kind: "document"; status: 200 | 404 | 503; document: CompanySeoDocument }
  /** Neither the directory nor the store could be read, so no identity can be described. */
  | { kind: "unreadable" };

/**
 * Sanitized telemetry: closed codes only, never a query, a person or a provider body.
 *
 * `reason` is the closed failure code the outcome already carried ("read_failed", "source_failing",
 * "stale_source", "unsupported_source", "invalid_name", "identity_degraded", and since 30 Dec 2026 "source_dead" and
 * "source_refused"), kept on the event instead of being
 * replaced by "error" (owner, 26 Dec 2026). A stuck domain reported 25 captured errors with the one field that says
 * why every one of them failed computed and then dropped.
 */
export type CompanySeoEvent = {
  event: "lookup" | "refresh"; outcome: string; kind?: "directory" | "worldwide"; reason?: string;
  /** The provider class that failed, as a closed enum value: never a board token, a domain or a query (owner, 27 Dec 2026). */
  provider?: JobCatalogProvider;
};

export type CompanySeoServiceDeps = {
  store: CompanySeoStore;
  loadDirectory: () => Promise<CompanySeoDirectoryView>;
  /** P0-company-seo-directory-cache: uncached read used only when the cached view misses a lookup, so a newly listed company is not answered 404 for the cache TTL. */
  loadDirectoryFresh?: () => Promise<CompanySeoDirectoryView>;
  sources: Pick<CompanySeoSources, "nameOf" | "readDirectory" | "readWorldwide">;
  presence: CompanySeoPresenceReader;
  demand: CompanySeoDemandReader;
  now?: () => number;
  answerWaitMs?: number;
  coldWorldwidePerMinute?: number;
  /**
   * COLD-company-seo-slug (owner, 2 Jan 2027): one company by slug, for a process that has no directory view yet.
   * Optional: without it an unreadable directory stays unreadable.
   */
  loadSlugCompany?: (slug: string) => Promise<CompanySeoDirectoryCompany | null>;
  /** The company a retired slug now belongs to (companySlugAliases), so a renamed company's old address redirects. */
  loadRetiredSlug?: (slug: string) => Promise<string | undefined>;
  record?: (event: CompanySeoEvent) => void;
};

const iso = (ms: number) => new Date(ms).toISOString();
const digestOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value), "utf8").digest("hex");
const sameIdentity = (a: CompanySeoIdentity, b: CompanySeoIdentity) =>
  a.kind === b.kind && a.domain === b.domain && (a.kind !== "directory" || (b.kind === "directory" && a.slug === b.slug));
const canonicalOf = (identity: CompanySeoIdentity) => companySeoRedirectPath(identity);

export function notFoundDocument(nowMs: number): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => nowMs).parse({
    version: 1, state: "not_found", generatedAt: iso(nowMs), validUntil: iso(nowMs + COMPANY_SEO_FAILURE_TTL_MS),
    digest: digestOf({ state: "not_found" }), indexable: false,
  });
}

function unavailableDocument(identity: CompanySeoIdentity, name: string, presence: CompanySeoPresence, demand: PublicDemand | undefined, nowMs: number, reason?: CompanySeoSourceFailure): CompanySeoDocument {
  return createCompanySeoDocumentSchema(() => nowMs).parse({
    version: 1, state: "unavailable", identity, canonicalPath: canonicalOf(identity), name, officialWebsite: officialWebsiteOf(identity.domain),
    jobs: [], sources: [], checkedAt: null, total: null, truncated: false,
    generatedAt: iso(nowMs), validUntil: iso(nowMs + COMPANY_SEO_FAILURE_TTL_MS),
    digest: digestOf({ state: "unavailable", identity, name, ...(reason ? { reason } : {}) }), indexable: false, presence,
    ...(demand !== undefined && identity.kind === "directory" ? { demand } : {}),
    ...(reason ? { reason } : {}),
  });
}

/** The strict public document for a stored snapshot plus fresh presence/demand, or null when it is no longer valid. */
export function documentFromSnapshot(snapshot: CompanySeoStoredSnapshot, presence: CompanySeoPresence, demand: PublicDemand | undefined, nowMs: number, stale = false): CompanySeoDocument | null {
  const parsed = createCompanySeoDocumentSchema(() => nowMs).safeParse({
    ...snapshot.payload, presence,
    // COMPANY-seo-stale-copy: a copy served past its validity says so on the document and is never indexable, so a
    // crawler is never told that old listings are current and the page can say when they were last checked.
    indexable: !stale && snapshot.payload.state === "ready",
    ...(stale ? { listingsStale: true as const } : {}),
    ...(demand !== undefined && snapshot.payload.identity.kind === "directory" ? { demand } : {}),
  });
  return parsed.success ? parsed.data : null;
}

export function snapshotInputOf(identity: CompanySeoIdentity, evidence: CompanySeoEvidence, nowMs: number, staleEvidence = false): CompanySeoSnapshotInput {
  // COMPANY-seo-stale-listings (owner, 2 Jan 2027): a copy built from stored jobs that could not be re-checked is
  // generated as of its own source check, not as of now. That is what ends its validity when the six hours from that
  // check ran out, so the read path serves it as a marked stale copy instead of as current listings. `Math.max(nowMs,
  // checkedAtMs)` would put the validity before the generation and the document schema rejects that
  // (shared/companySeo.ts:303: "expires <= generated").
  const generated = staleEvidence ? Math.min(nowMs, evidence.checkedAtMs) : Math.max(nowMs, evidence.checkedAtMs);
  return {
    version: 1, state: evidence.state, identity, canonicalPath: canonicalOf(identity), name: evidence.name, officialWebsite: evidence.officialWebsite,
    jobs: evidence.jobs, sources: evidence.sources, checkedAt: iso(evidence.checkedAtMs), total: evidence.total, truncated: evidence.truncated,
    generatedAt: iso(generated), validUntil: iso(Math.min(generated, evidence.checkedAtMs) + COMPANY_SEO_MAX_AGE_MS),
  };
}

/** The target a resolution names, or null when it is not one this service may describe. */
export function targetOf(resolution: CompanySeoResolution, view: CompanySeoDirectoryView): CompanySeoTarget | null {
  if (resolution.status === "candidate") return { kind: "worldwide", identity: { kind: "worldwide", domain: resolution.domain } };
  if (resolution.status !== "resolved" || resolution.identity.kind !== "directory") return null;
  const company = view.bySlug.get(resolution.identity.slug);
  if (!company || company.status !== "listed" || company.primaryDomain !== resolution.identity.domain) return null;
  return { kind: "directory", identity: resolution.identity, company };
}

const lookupOf = (identity: CompanySeoIdentity): CompanySeoLookup => identity.kind === "directory"
  ? { version: 1, kind: "directory", slug: identity.slug } : { version: 1, kind: "worldwide", domain: identity.domain };

export function createCompanySeoService(deps: CompanySeoServiceDeps) {
  const now = deps.now ?? (() => Date.now());
  // The directory cache gives readers the same immutable records until its next successful refresh.
  const resolverFor = createCompanySeoResolverCache();
  const record = (event: CompanySeoEvent) => { try { deps.record?.(event); } catch { /* telemetry never fails a read */ } };
  const inflight = new Map<string, Promise<{ result: CompanySeoRefreshResult; provider?: JobCatalogProvider }>>();
  const refreshFailures = new Map<string, number>();
  // SEO-company-stuck-backoff (D-1329): per-domain next attempt after consecutive failures; state is per process like
  // refreshFailures (no persistence, resets on a restart or deploy).
  const retryAfter = new Map<string, { until: number; strikes: number }>();
  // COMPANY-seo-unavailable-reason: the closed code of the last failure for this domain, so the document a visitor
  // gets while it is failing says why. Not persisted: it is the reason of the last attempt this process saw.
  const lastFailureReason = new Map<string, CompanySeoSourceFailure>();
  // Names discovery proved for a domain, so a failed board read still says whose page it is (bounded, oldest out).
  const provenNames = new Map<string, string>();
  const rememberName = (domain: string, name: string) => {
    provenNames.delete(domain);
    provenNames.set(domain, name);
    while (provenNames.size > 500) {
      const oldest = provenNames.keys().next().value;
      if (oldest === undefined) break;
      provenNames.delete(oldest);
    }
  };
  let coldWindow = { start: 0, count: 0 };
  const spendCold = (nowMs: number): boolean => {
    if (nowMs - coldWindow.start >= 60_000) coldWindow = { start: nowMs, count: 0 };
    if (coldWindow.count >= (deps.coldWorldwidePerMinute ?? COMPANY_SEO_COLD_WORLDWIDE_PER_MINUTE)) return false;
    coldWindow.count += 1;
    return true;
  };

  async function stillCurrent(target: CompanySeoTarget): Promise<boolean> {
    const isCurrent = (view: CompanySeoDirectoryView): boolean => {
      const current = targetOf(resolverFor(view.records)(lookupOf(target.identity)), view);
      return current !== null && sameIdentity(current.identity, target.identity)
        && (target.kind !== "directory" || (current.kind === "directory" && current.company.id === target.company.id));
    };
    try { if (isCurrent(await deps.loadDirectory())) return true; } catch { /* a process with no view yet still has rows */ }
    // P0-company-seo-still-current: a refresh started from a fresh directory read must not be marked superseded by
    // the cached view that missed the newly listed company in the first place.
    if (deps.loadDirectoryFresh) {
      try { if (isCurrent(await deps.loadDirectoryFresh())) return true; } catch { /* same: fall through to the row */ }
    }
    // COLD-company-seo-slug (owner, 2 Jan 2027): on a process that has not read the directory, both reads above throw
    // and every refresh was therefore "superseded" - a renamed company could never republish while cold. Identity is
    // the row, not the view built from it, so the same by-slug read that answered the lookup proves it here too.
    if (target.kind === "directory" && deps.loadSlugCompany) {
      try {
        const current = await deps.loadSlugCompany(target.identity.slug);
        return current !== null && current.status === "listed"
          && current.id === target.company.id && current.primaryDomain === target.identity.domain;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * One refresh of one identity. `reserveFirst` (the scheduler, known domains) rotates the row before any I/O;
   * a page open proves a worldwide name first so an unknown domain never gets an inventory row.
   */
  async function refreshOnce(target: CompanySeoTarget, options: { reserveFirst: boolean; clientKey?: string; maxAgeMs: number }): Promise<{ result: CompanySeoRefreshResult; provider?: JobCatalogProvider }> {
    const domain = target.identity.domain;
    let token = options.reserveFirst ? await deps.store.reserveRefresh(domain, now()) : null;
    let outcome;
    if (target.kind === "directory") {
      token ??= await deps.store.reserveRefresh(domain, now());
      outcome = await deps.sources.readDirectory({ id: target.company.id, name: target.company.name, primaryDomain: domain }, now());
    } else {
      const named = await deps.sources.nameOf(domain, options.clientKey);
      if (named.status === "absent") return { result: "unproven" };
      if (named.status === "degraded") return { result: "unavailable:identity_degraded" };
      rememberName(domain, named.name);
      token ??= await deps.store.reserveRefresh(domain, now());
      outcome = await deps.sources.readWorldwide(domain, named.name, options.maxAgeMs);
    }
    if (outcome.status === "unproven") return { result: "unproven" };
    if (outcome.status === "unavailable") {
      return { result: `unavailable:${outcome.reason}`, ...(outcome.provider ? { provider: outcome.provider } : {}) };
    }
    // Visibility and aliases can change while a board is read: re-resolve before publishing.
    if (!(await stillCurrent(target))) return { result: "superseded" };
    return { result: await deps.store.upsertSuccessful({
      domain, generation: token, companyId: target.kind === "directory" ? target.company.id : null,
      payload: snapshotInputOf(target.identity, outcome.evidence, now(), outcome.staleEvidence === true), nowMs: now(),
    }) };
  }

  /** Concurrent refreshes of one domain share one run. */
  function refresh(target: CompanySeoTarget, options: { reserveFirst: boolean; clientKey?: string; maxAgeMs: number }): Promise<CompanySeoRefreshResult> {
    const key = target.identity.domain;
    const pending = inflight.get(key);
    if (pending) return pending.then(({ result }) => result);
    // SEO-company-stuck-backoff (D-1329, #5733): inside the backoff window answer "deferred" at once - no reservation,
    // no source read and no change to the failure streak, reason or telemetry. A page open keeps its stored copy or
    // unavailable page without paying the answer wait.
    if (now() < (retryAfter.get(key)?.until ?? 0)) return Promise.resolve("deferred");
    const run = refreshOnce(target, options).finally(() => inflight.delete(key));
    inflight.set(key, run);
    const failed = (outcome: string, provider?: JobCatalogProvider) => {
      const streak = (refreshFailures.get(key) ?? 0) + 1;
      refreshFailures.set(key, streak);
      // Exponential backoff per domain: 60 s, 120 s, 240 s ... capped at 30 minutes.
      const wait = Math.min(COMPANY_SEO_RETRY_BASE_MS * 2 ** (streak - 1), COMPANY_SEO_RETRY_MAX_MS);
      retryAfter.set(key, { until: now() + wait, strikes: streak });
      const code = outcome.startsWith("unavailable:") ? outcome.slice("unavailable:".length) : undefined;
      if (code && (COMPANY_SEO_SOURCE_FAILURES as readonly string[]).includes(code)) lastFailureReason.set(key, code as CompanySeoSourceFailure);
      // Closed codes only: the wiring turns an "error" outcome into one captured error, with no domain in it.
      const reportable = streak % COMPANY_SEO_STUCK_AFTER === 0;
      // The outcome already names the closed code ("unavailable:read_failed"); keep it on the event so a captured
      // error says which one it was. A run that threw carries no code, so the field stays absent.
      const reason = outcome.startsWith("unavailable:") ? outcome.slice("unavailable:".length) : undefined;
      record({ event: "refresh", outcome: reportable ? "error" : outcome, kind: target.kind, ...(reason ? { reason } : {}), ...(provider ? { provider } : {}) });
    };
    void run.then(
      ({ result, provider }) => {
        if (typeof result === "string" && result.startsWith("unavailable")) { failed(result, provider); return; }
        refreshFailures.delete(key);
        retryAfter.delete(key);
        lastFailureReason.delete(key);
        record({ event: "refresh", outcome: result, kind: target.kind, ...(provider ? { provider } : {}) });
      },
      () => failed("error"),
    );
    return run.then(({ result }) => result);
  }

  async function currentSnapshot(target: CompanySeoTarget, nowMs: number, allowStaleMs = 0): Promise<{ snapshot: CompanySeoStoredSnapshot; stale: boolean } | null> {
    const read = await deps.store.readByDomain(target.identity.domain, nowMs);
    // COMPANY-seo-stale-copy (owner, 27 Dec 2026): an expired copy is still a copy. The store hands it back with
    // `status: "expired"` and this used to return null, so a company we had described an hour ago was answered as
    // unknown and the request went on to the source until the route's ceiling and then 503'd. Inside the stale bound
    // it is served, marked and not indexable; past it, null, and the request is answered the old way.
    const usable = read.status === "current" ? read.snapshot
      : read.status === "expired" && allowStaleMs > 0 && nowMs - Date.parse(read.snapshot.payload.generatedAt) <= allowStaleMs ? read.snapshot
        : null;
    if (!usable) return null;
    const snapshot = usable;
    if (!sameIdentity(snapshot.payload.identity, target.identity)) return null;
    if (target.kind === "directory" ? snapshot.companyId !== target.company.id : snapshot.companyId !== null) return null;
    return { snapshot, stale: read.status === "expired" };
  }

  async function aggregates(target: CompanySeoTarget, nowMs: number): Promise<{ presence: CompanySeoPresence; demand: PublicDemand | undefined }> {
    if (target.kind === "worldwide") return { presence: await deps.presence([target.identity.domain]), demand: undefined };
    const [presence, demand] = await Promise.all([
      deps.presence(target.company.domains),
      deps.demand({ slug: target.company.slug, name: target.company.name, domains: target.company.domains }, nowMs),
    ]);
    return { presence, demand };
  }

  async function answerFor(target: CompanySeoTarget, clientKey: string | undefined): Promise<CompanySeoAnswer> {
    let snapshot: CompanySeoStoredSnapshot | null = null;
    let stale = false;
    try {
      const read = await currentSnapshot(target, now(), COMPANY_SEO_STALE_MAX_AGE_MS);
      snapshot = read?.snapshot ?? null;
      stale = read?.stale ?? false;
    } catch {
      snapshot = null;
    }
    // JOBS-refused-snapshot (owner, 28 Dec 2026): a stored copy that names a refused host is not served, even while
    // it is still inside its fresh window. The writer guard stops the next copy; this stops the one already written,
    // which is the copy a person and a crawler actually read. Dropping it also sends the request through the refresh
    // below, which republishes the empty shape over the stored row instead of leaving the old rows in place.
    if (snapshot && refusedSnapshotSource(snapshot.payload)) {
      snapshot = null;
      stale = false;
    }
    const fresh = snapshot !== null && now() - Date.parse(snapshot.payload.generatedAt) <= COMPANY_SEO_OPEN_FRESH_MS;
    let refreshed: CompanySeoRefreshResult | "pending" | "error" | null = null;
    const cold = !fresh && !snapshot && target.kind === "worldwide" && !inflight.has(target.identity.domain);
    if (cold && !spendCold(now())) refreshed = "error";
    else if (!fresh) {
      const run = refresh(target, { reserveFirst: false, clientKey, maxAgeMs: COMPANY_SEO_OPEN_FRESH_MS });
      if (snapshot) {
        // Serve the still-valid evidence now; the background run publishes the newer copy.
        void run.catch(() => undefined);
      } else {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const wait = new Promise<"pending">(resolve => { timer = setTimeout(() => resolve("pending"), deps.answerWaitMs ?? COMPANY_SEO_ANSWER_WAIT_MS); });
        refreshed = await Promise.race([run.catch(() => "error" as const), wait]);
        clearTimeout(timer);
        if (refreshed === "published" || refreshed === "replay" || refreshed === "stale" || refreshed === "conflict") {
          try {
            const reread = await currentSnapshot(target, now());
            snapshot = reread?.snapshot ?? null;
            stale = reread?.stale ?? false;
          } catch { snapshot = null; }
        }
      }
    }
    const nowMs = now();
    const { presence, demand } = await aggregates(target, nowMs);
    const document = snapshot ? documentFromSnapshot(snapshot, presence, demand, nowMs, stale) : null;
    if (document) {
      record({ event: "lookup", outcome: document.state, kind: target.kind });
      return { kind: "document", status: 200, document };
    }
    if (target.kind === "worldwide" && refreshed === "unproven") {
      record({ event: "lookup", outcome: "not_found", kind: target.kind });
      return { kind: "document", status: 404, document: notFoundDocument(nowMs) };
    }
    record({ event: "lookup", outcome: "unavailable", kind: target.kind });
    const name = target.kind === "directory" ? target.company.name
      : snapshot?.payload.name ?? provenNames.get(target.identity.domain)?.trim().slice(0, 160) ?? target.identity.domain.slice(0, 160);
    // COMPANY-seo-fast-fallback: a company we know exists but have not gathered yet answers with its own page - name,
    // what we know, and the action to ask for a referral - rather than a 503. An error page told the visitor the
    // product was broken when the truth was "still gathering". 503 is reserved for a directory read failure, which
    // the route still raises as `unreadable`, the one case where we genuinely know nothing.
    // COMPANY-seo-fast-fallback: a company that exists but has not been gathered answers with its own page rather
    // than a 503 - for the worldwide door, which is where the alerts came from. A directory door keeps its 503: its
    // page already has honest states for a failing, stale or expired source, and its contract is pinned by e2e.
    // COMPANY-seo-thin-page (owner, 22 Dec 2026): a directory page for a company we know exists answered 503 with
    // "Company pages are unavailable right now. Try again in a minute." 83 times between 17 and 22 Dec, which told a
    // visitor the product was broken when the truth was "not gathered yet". It answers its own page now, the same
    // way the worldwide door has since 21 Dec, and that door's 503 stream stopped the same day it changed. The
    // document still says state "unavailable", indexable false and no-store, and the lookup event still records
    // outcome "unavailable" with its door, so a thin page is countable in our logs and can never pass for a real one.
    const status = 200;
    return { kind: "document", status, document: unavailableDocument(target.identity, name, presence, demand, nowMs, lastFailureReason.get(target.identity.domain)) };
  }

  /**
   * COLD-company-seo-slug (owner, 2 Jan 2027): a process that has just started has no directory view, and reading
   * the whole directory to answer one slug is the slow read behind the directory 503s - the same two full reads
   * that took 2.3 s for a 117-byte answer on /api/company-referrals/access before loadIdentities existed. This
   * answers from the same rows through one indexed read per table and hands the result to the same answerFor every
   * warm lookup uses, so the document is not built a second way. It never invents identity: no row, or a hidden
   * one, and the caller keeps the answer it had. A retired slug answers the 308 the warm path answers, not a 404,
   * because a rename must not leave an address Google indexes pointing at nothing.
   */
  async function coldLookup(lookup: CompanySeoLookup, clientKey: string | undefined): Promise<CompanySeoAnswer | null> {
    if (lookup.kind !== "directory" || !deps.loadSlugCompany) return null;
    const read = (slug: string) => deps.loadSlugCompany!(slug).catch(() => null);
    const direct = await read(lookup.slug);
    if (direct) {
      if (direct.status !== "listed") {
        record({ event: "lookup", outcome: "not_found", kind: "directory" });
        return { kind: "document", status: 404, document: notFoundDocument(now()) };
      }
      return answerFor({ kind: "directory", identity: { kind: "directory", slug: direct.slug, domain: direct.primaryDomain }, company: direct }, clientKey);
    }
    return retiredRedirect(lookup.slug);
  }

  /**
   * RENAME-company-slug (owner, 2 Jan 2027): a slug is an address Google indexes, and a rename that leaves the old
   * address answering 404 costs a page. `companySlugAliases` is written by the rename migrations (0149 renamed 102,
   * 0151 another 20); until now only /explore's own 301 read it, so the API answered 404 for an address the site
   * still redirected. Both doors answer the 308 here, warm and cold, and a company that is no longer listed is not
   * redirected to: the alias is a trail to a page, never a claim that the page exists.
   */
  async function retiredRedirect(slug: string, view?: CompanySeoDirectoryView): Promise<CompanySeoAnswer | null> {
    if (!deps.loadRetiredSlug) return null;
    const current = await deps.loadRetiredSlug(slug).catch(() => undefined);
    if (!current || current === slug) return null;
    const known = view?.bySlug.get(current) ?? (deps.loadSlugCompany ? await deps.loadSlugCompany(current).catch(() => null) : null);
    if (!known || known.status !== "listed") return null;
    record({ event: "lookup", outcome: "redirect", kind: "directory" });
    return { kind: "redirect", location: companySeoRedirectPath({ kind: "directory", slug: known.slug, domain: known.primaryDomain }) };
  }

  return {
    refresh,

    async lookup(lookup: CompanySeoLookup, clientKey?: string): Promise<CompanySeoAnswer> {
      let view: CompanySeoDirectoryView;
      try { view = await deps.loadDirectory(); } catch {
        // The directory could not be read at all. One slug is still answerable from its own rows.
        const cold = await coldLookup(lookup, clientKey).catch(() => null);
        if (cold) return cold;
        record({ event: "lookup", outcome: "unreadable" });
        return { kind: "unreadable" };
      }
      let resolution = resolverFor(view.records)(lookup);
      let target = targetOf(resolution, view);
      if (!target && deps.loadDirectoryFresh) {
        // P0-company-seo-directory-cache: the cached directory view can lag a newly listed company by its TTL;
        // a miss re-reads the directory once before answering not_found.
        try {
          const fresh = await deps.loadDirectoryFresh();
          const freshResolution = resolverFor(fresh.records)(lookup);
          const freshTarget = targetOf(freshResolution, fresh);
          if (freshTarget) { view = fresh; resolution = freshResolution; target = freshTarget; }
        } catch { /* keep the cached miss */ }
      }
      if (resolution.status === "resolved" && resolution.redirect) {
        record({ event: "lookup", outcome: "redirect", kind: "worldwide" });
        return { kind: "redirect", location: companySeoRedirectPath(resolution.identity) };
      }
      if (!target) {
        const retired = lookup.kind === "directory" ? await retiredRedirect(lookup.slug, view) : null;
        if (retired) return retired;
        record({ event: "lookup", outcome: "not_found", kind: lookup.kind });
        return { kind: "document", status: 404, document: notFoundDocument(now()) };
      }
      return answerFor(target, clientKey);
    },

    /** One page of current, indexable publications; identity is re-resolved for every entry. */
    async publications(cursor: string | null): Promise<CompanySeoPublicationPage> {
      const view = await deps.loadDirectory();
      const resolve = resolverFor(view.records);
      const nowMs = now();
      const page = await deps.store.listCurrent(cursor, COMPANY_SEO_PUBLICATION_LIMIT, nowMs);
      const publications: CompanySeoPublication[] = [];
      for (const snapshot of page.snapshots) {
        const publication = companySeoPublicationFromSnapshot(snapshot, resolve, nowMs);
        if (publication) publications.push(publication);
      }
      return createCompanySeoPublicationPageSchema(() => nowMs).parse({ version: 1, publications, nextCursor: page.nextCursor });
    },
  };
}
export type CompanySeoService = ReturnType<typeof createCompanySeoService>;

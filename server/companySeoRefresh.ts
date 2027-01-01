// SEO-company-backend (D-430/D-537, D-452 (8)): the hourly company SEO refresh through the existing scheduler.
// Each run takes at most COMPANY_SEO_REFRESH_BATCH identities: inventory rows not refreshed for 50 minutes (oldest
// attempt first), then listed directory companies with no row yet. At most four read at once, each given 12 seconds. A failed or
// skipped identity keeps its earlier successful evidence and moves behind older work (its reservation is the
// attempt record); there is no cursor, no endless crawl and no claim that every company in the world is covered.
// On (COMPANY_SEO_ENABLED true, shared/companySeo.ts:10); while it is false nothing is read or written.
import { COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_AGE_MS, createCompanySeoResolver, type CompanySeoLookup } from "../shared/companySeo";
import { resolveCompanySource } from "./companyDirectorySource";
import { createMysqlUninventoriedDirectoryDomains, loadCompanySeoDirectory, type CompanySeoDirectoryView } from "./companySeoDirectory";
import { defaultCompanySeoService } from "./companySeoRoutes";
import { runWithRefreshSignal } from "./companySeoAbort";
import { createMysqlCompanySeoStore } from "./companySeoStore";
import { getDb } from "./db";
import { targetOf, type CompanySeoRefreshResult, type CompanySeoService } from "./companySeoService";
import type { CompanySeoStore } from "./companySeoStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

/**
 * SEO-company-capacity (owner, 1 Jan 2027): 180, not 25. A copy's validity is bounded by its own source check -
 * validUntil = min(generatedAt, checkedAt) + COMPANY_SEO_MAX_AGE_MS - so every identity has to be re-derived inside
 * that six-hour window or it lapses and drops out of the sitemap until the queue reaches it. At 25 an hour the cycle
 * was 899/25 = 36 hours against a six-hour validity, so about five sixths of the directory was stale at any moment and
 * the pages expired in waves: the sitemap served 766 companies at 19:00 on 1 Jan 2027, 735 at 19:44 and 582 at 20:44 on
 * an unmoved build. 180 an hour holds the whole directory inside the window (180 x 6 = 1,080 against 899 companies
 * today) with headroom for the directory to grow. Each identity is a database read of the catalog's stored jobs, not a
 * board fetch, so the run costs query time rather than upstream requests.
 */
export const COMPANY_SEO_REFRESH_BATCH = 180;
/**
 * JOBS-seo-refresh-demand (owner, 29 Dec 2026): 2, not 4. Each item is capped at 12 s, so a 25-item run is at most four
 * rounds at 4 and about thirteen at 2 - both fit the hourly window, so halving peak concurrent load on the shared
 * process costs nothing in cycle time. The refresher runs in the same process that serves the API, and scheduled work
 * competing with requests is the leading suspicion behind the job-detail stalls measured on 29 Dec 2026.
 */
export const COMPANY_SEO_REFRESH_CONCURRENCY = 2;
/**
 * JOBS-seo-refresh-demand (owner, 29 Dec 2026): how wide a window the queue is read at before it is ranked. Kept well
 * above the batch so the demand ranking still has a choice to make (SEO-company-capacity, 1 Jan 2027).
 */
export const COMPANY_SEO_REFRESH_CANDIDATES = 200;
export const COMPANY_SEO_REFRESH_ITEM_MS = 12_000;
// How long an abandoned read is given to stop once its signal is aborted before its slot is freed anyway.
export const COMPANY_SEO_ABANDON_GRACE_MS = 2_000;

export type CompanySeoRefreshDeps = {
  enabled?: () => boolean;
  store: () => Pick<CompanySeoStore, "listRefreshDue" | "listRefreshCandidates" | "reserveRefresh">;
  /**
   * JOBS-seo-refresh-demand (owner, 29 Dec 2026): how many people have a live referral request at each domain, for the
   * domains given. That is the only demand signal the product records - people asking for a referral, not page views or
   * searches, and neither of those is measured anywhere. Optional: a run without it keeps the oldest-first order.
   */
  demandOf?: (domains: readonly string[], nowMs: number) => Promise<Map<string, number>>;
  service: () => Pick<CompanySeoService, "refresh">;
  loadDirectory: () => Promise<CompanySeoDirectoryView>;
  /** Listed primary directory domains with no inventory row, binary order. */
  listUninventoried: (limit: number) => Promise<string[]>;
  itemMs?: number;
};

const SUCCESS = new Set<string>(["published", "replay"]);

function withDeadline<T>(start: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T | "timeout"> {
  const controller = new AbortController();
  const run = runWithRefreshSignal(controller.signal, () => start(controller.signal));
  const settled = run.then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
  return new Promise<T | "timeout">((resolve, reject) => {
    const timer = setTimeout(() => {
      // The deadline is a cancellation, not an abandonment: the read stops, and its slot is freed
      // only once it has actually stopped (or the grace runs out, for a client that ignores the
      // signal), so four at once stays true while an upstream is stalled.
      controller.abort();
      void Promise.race([settled, new Promise(done => setTimeout(done, COMPANY_SEO_ABANDON_GRACE_MS))]).then(() => resolve("timeout"));
    }, ms);
    void settled.then(outcome => {
      clearTimeout(timer);
      if (outcome.ok) resolve(outcome.value); else reject(outcome.error);
    });
  });
}

/**
 * JOBS-seo-refresh-demand (owner, 29 Dec 2026): the queue, demanded first. `candidates` arrives oldest-first from the
 * store, so the sort is stable on equal demand and the oldest page still wins a tie - the previous rule survives as the
 * tiebreak rather than as the rule. A domain with no demand entry sorts with the zeros, in its original order.
 */
export function orderRefreshQueue(
  candidates: readonly string[],
  demand: ReadonlyMap<string, number>,
  limit: number,
): string[] {
  const ranked = candidates.map((domain, index) => ({ domain, index, people: demand.get(domain) ?? 0 }));
  ranked.sort((a, b) => (b.people - a.people) || (a.index - b.index));
  return ranked.slice(0, Math.max(0, limit)).map(entry => entry.domain);
}

export function createCompanySeoRefresh(deps: CompanySeoRefreshDeps): (context: JobRunContext) => Promise<JobRunOutput> {
  const enabled = deps.enabled ?? (() => COMPANY_SEO_ENABLED);
  return async ({ nowMs }) => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "company SEO off" };
    const store = deps.store();
    // JOBS-seo-refresh-demand (owner, 29 Dec 2026): read a window wide enough to rank, then spend the batch on the pages
    // people actually ask about. A store without the wider scan ranks what it does have the same way - the demanded
    // pages still lead, with the oldest-first order it returned as the tiebreak (SEO-company-capacity, 1 Jan 2027:
    // the earlier comment here claimed the fallback kept the old order exactly, and a test passed only because the
    // demanded page fell outside the 25-item batch, so neither the comment nor the test described the code).
    const candidates = store.listRefreshCandidates
      ? await store.listRefreshCandidates(COMPANY_SEO_REFRESH_CANDIDATES, nowMs)
      : await store.listRefreshDue(COMPANY_SEO_REFRESH_BATCH, nowMs);
    // The queue-depth line, in the shape that makes the mismatch visible without sampling: how deep the queue is, what
    // the batch is, what the document claims, and the cycle that implies. `atLeast` because the window is capped.
    if (candidates.length >= COMPANY_SEO_REFRESH_BATCH) {
      console.warn("[company-seo-refresh] queue behind", {
        dueAtLeast: candidates.length, windowCapped: candidates.length >= COMPANY_SEO_REFRESH_CANDIDATES,
        batch: COMPANY_SEO_REFRESH_BATCH, concurrency: COMPANY_SEO_REFRESH_CONCURRENCY,
        validityHours: COMPANY_SEO_MAX_AGE_MS / 3_600_000,
        cycleHoursAtThisDepth: Number((candidates.length / COMPANY_SEO_REFRESH_BATCH).toFixed(1)),
      });
    }
    let due: string[];
    if (deps.demandOf && candidates.length > 0) {
      try {
        due = orderRefreshQueue(candidates, await deps.demandOf(candidates, nowMs), COMPANY_SEO_REFRESH_BATCH);
      } catch {
        // A demand read that fails must not stop the refresh: the queue falls back to the order it arrived in.
        due = candidates.slice(0, COMPANY_SEO_REFRESH_BATCH);
      }
    } else {
      due = candidates.slice(0, COMPANY_SEO_REFRESH_BATCH);
    }
    const missing = due.length < COMPANY_SEO_REFRESH_BATCH ? await deps.listUninventoried(COMPANY_SEO_REFRESH_BATCH - due.length) : [];
    const domains = Array.from(new Set([...due, ...missing])).slice(0, COMPANY_SEO_REFRESH_BATCH);
    if (domains.length === 0) return { processed: 0, failed: 0 };
    const view = await deps.loadDirectory();
    const resolve = createCompanySeoResolver(view.records);
    const service = deps.service();
    let processed = 0;
    let itemFailures = 0;
    let firstError: unknown;
    const queue = [...domains];
    const one = async (domain: string): Promise<void> => {
      const lookup: CompanySeoLookup = { version: 1, kind: "worldwide", domain };
      const resolution = resolve(lookup);
      const target = targetOf(resolution, view);
      // A hidden, ambiguous or alias-only row is never refreshed or published; its reservation moves it back.
      if (!target || target.identity.domain !== domain) {
        await store.reserveRefresh(domain, Date.now());
        processed += 1;
        return;
      }
      const result: CompanySeoRefreshResult | "timeout" = await withDeadline(
        () => service.refresh(target, { reserveFirst: true, maxAgeMs: 0 }), deps.itemMs ?? COMPANY_SEO_REFRESH_ITEM_MS);
      if (SUCCESS.has(result) || result === "stale" || result === "superseded" || result === "unproven" || result === "deferred") processed += 1;
      else itemFailures += 1;
    };
    const worker = async () => {
      for (let domain = queue.shift(); domain !== undefined; domain = queue.shift()) {
        try { await one(domain); } catch (error) { itemFailures += 1; firstError ??= error; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(COMPANY_SEO_REFRESH_CONCURRENCY, domains.length) }, worker));
    return { processed, failed: 0, itemFailures, ...(firstError === undefined ? {} : { firstError }) };
  };
}

/** Production job: the same service and store the public routes use. */
export function createDefaultCompanySeoRefresh(): (context: JobRunContext) => Promise<JobRunOutput> {
  return createCompanySeoRefresh({
    store: () => createMysqlCompanySeoStore(getDb),
    service: defaultCompanySeoService,
    // JOBS-seo-refresh-demand (owner, 29 Dec 2026): the D-086 demand list is the only demand the product records. It is
    // read for the candidate window only, and a failure falls back to oldest-first rather than stopping the run.
    demandOf: async (domains, nowMs) => {
      const { loadCompanyDemand } = await import("./companyDemand");
      const view = await loadCompanySeoDirectory(await resolveCompanySource());
      // A directory record names its primary domain; that is the key the queue is ordered by.
      const byDomain = new Map<string, { slug: string; name: string }>();
      for (const record of view.records) {
        const domain = record.primaryDomain.toLowerCase();
        if (domain && !byDomain.has(domain)) byDomain.set(domain, { slug: record.slug, name: record.slug });
      }
      const wanted = domains.filter(domain => byDomain.has(domain));
      if (wanted.length === 0) return new Map();
      const companies = wanted.map(domain => ({ ...byDomain.get(domain)!, domains: [domain] as readonly string[] }));
      const rows = await loadCompanyDemand(companies, nowMs);
      const domainOfSlug = new Map(wanted.map(domain => [byDomain.get(domain)!.slug, domain]));
      const demand = new Map<string, number>();
      for (const row of rows) {
        const domain = domainOfSlug.get(row.slug);
        if (domain) demand.set(domain, row.people);
      }
      return demand;
    },
    loadDirectory: async () => loadCompanySeoDirectory(await resolveCompanySource()),
    listUninventoried: createMysqlUninventoriedDirectoryDomains(getDb),
  });
}

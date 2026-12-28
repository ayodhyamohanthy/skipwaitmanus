// SEO-company-backend (D-430/D-537, D-452 (8)): the hourly company SEO refresh through the existing scheduler.
// Each run takes at most 25 identities: inventory rows not refreshed for 50 minutes (oldest attempt first), then
// listed directory companies with no row yet. At most four read at once, each given 12 seconds. A failed or
// skipped identity keeps its earlier successful evidence and moves behind older work (its reservation is the
// attempt record); there is no cursor, no endless crawl and no claim that every company in the world is covered.
// Off (COMPANY_SEO_ENABLED false): nothing is read or written.
import { COMPANY_SEO_ENABLED, createCompanySeoResolver, type CompanySeoLookup } from "../shared/companySeo";
import { resolveCompanySource } from "./companyDirectorySource";
import { createMysqlUninventoriedDirectoryDomains, loadCompanySeoDirectory, type CompanySeoDirectoryView } from "./companySeoDirectory";
import { defaultCompanySeoService } from "./companySeoRoutes";
import { runWithRefreshSignal } from "./companySeoAbort";
import { createMysqlCompanySeoStore } from "./companySeoStore";
import { getDb } from "./db";
import { targetOf, type CompanySeoRefreshResult, type CompanySeoService } from "./companySeoService";
import type { CompanySeoStore } from "./companySeoStore";
import type { JobRunContext, JobRunOutput } from "./scheduledJobRunner";

export const COMPANY_SEO_REFRESH_BATCH = 25;
export const COMPANY_SEO_REFRESH_CONCURRENCY = 4;
export const COMPANY_SEO_REFRESH_ITEM_MS = 12_000;
// How long an abandoned read is given to stop once its signal is aborted before its slot is freed anyway.
export const COMPANY_SEO_ABANDON_GRACE_MS = 2_000;

export type CompanySeoRefreshDeps = {
  enabled?: () => boolean;
  store: () => Pick<CompanySeoStore, "listRefreshDue" | "reserveRefresh">;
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

export function createCompanySeoRefresh(deps: CompanySeoRefreshDeps): (context: JobRunContext) => Promise<JobRunOutput> {
  const enabled = deps.enabled ?? (() => COMPANY_SEO_ENABLED);
  return async ({ nowMs }) => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "company SEO off" };
    const store = deps.store();
    const due = await store.listRefreshDue(COMPANY_SEO_REFRESH_BATCH, nowMs);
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
    loadDirectory: async () => loadCompanySeoDirectory(await resolveCompanySource()),
    listUninventoried: createMysqlUninventoriedDirectoryDomains(getDb),
  });
}

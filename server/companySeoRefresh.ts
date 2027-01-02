// SEO-company-backend (D-430/D-537, D-452 (8)): the hourly company SEO refresh through the existing scheduler.
// Each run takes at most COMPANY_SEO_REFRESH_BATCH identities: inventory rows not refreshed for 50 minutes (oldest
// attempt first), then listed directory companies with no row yet, two at a time, each given 12 seconds, inside a
// five-minute wall-clock budget (BUG-8241). A failed or
// skipped identity keeps its earlier successful evidence and moves behind older work (its reservation is the
// attempt record); there is no cursor, no endless crawl and no claim that every company in the world is covered.
// On (COMPANY_SEO_ENABLED true, shared/companySeo.ts:10); while it is false nothing is read or written.
import { COMPANY_SEO_ENABLED, COMPANY_SEO_MAX_AGE_MS, createCompanySeoResolver, type CompanySeoLookup } from "../shared/companySeo";
import { resolveCompanySource } from "./companyDirectorySource";
import { createMysqlUninventoriedDirectoryDomains, loadCompanySeoDirectory, type CompanySeoDirectoryView } from "./companySeoDirectory";
import { defaultCompanySeoService } from "./companySeoRoutes";
import { runWithRefreshSignal } from "./companySeoAbort";
import { COMPANY_SEO_REFRESH_EXPIRED_MAX, COMPANY_SEO_REFRESH_EXPIRING_MAX, createMysqlCompanySeoStore, type CompanySeoRefreshExpiring } from "./companySeoStore";
import { getJobDb } from "./db";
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
 *
 * SEO-refresh-capacity-guard (2 Jan 2027): 1,200, not 200. The guard below compares this window over the batch against
 * the copy validity, and at 200 the widest cycle the run could observe was 200 / 180 = 1.1 h against a 6-hour validity -
 * an alarm that could never sound however far behind the queue was. 1,200 / 180 = 6.7 h is wider than the validity it
 * has to cover, so a full window is itself the alarm. The wider read costs one index scan a run and no upstream request.
 */
export const COMPANY_SEO_REFRESH_CANDIDATES = 1_200;
/**
 * SEO-refresh-capacity-guard: capacity that is too small does not fail, it lapses quietly - a copy drops out of the
 * sitemap between two runs and nothing says why. A cycle longer than a copy's own validity is a configuration that
 * cannot keep the directory current, so the run reports it as a job-level failure instead of letting the sitemap
 * shrink again.
 */
export const COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS = COMPANY_SEO_MAX_AGE_MS / 3_600_000;
/**
 * COMPANY-seo-expiring-soon: a copy is renewed while it is still current, not after it lapses. Measured 2 Jan 2027: 58 of
 * 899 copies lapsed together at 06:00:39Z and the sitemap fell 766 -> 708; every one had been derived from a source check
 * at 00:00:39Z and crossed its expiry between two runs, and the queue had no expiry signal to see them coming. #7913
 * retried a copy only after it had already gone.
 *
 * The lead is 70 minutes, not 90 (2 Jan 2027, measured rather than assumed). Two limits set it. It must exceed the hourly
 * interval plus a run's own worst case - 60 + 5.2 minutes for BUG-8241's pot, one item in flight and its abandon grace -
 * or a copy that enters the horizon just after a run lapses before the next one starts. And it must stay near what one
 * run can renew: at the old 90 minutes a run could not clear the horizon it read. 70 sits inside both.
 *
 * What the horizon actually holds is set by cohorts, not by the average: over all 749 published copies the largest
 * expiry cohort was 189 inside ten minutes, and 46 copies sat inside a 70-minute horizon at the moment of reading. So
 * the horizon's population swings with the cohorts, which is why the read's cap is COMPANY_SEO_REFRESH_EXPIRING_MAX
 * (200) rather than the lapsed read's 25.
 */
export const COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS = 70 * 60_000;
export const COMPANY_SEO_REFRESH_ITEM_MS = 12_000;
// How long an abandoned read is given to stop once its signal is aborted before its slot is freed anyway.
export const COMPANY_SEO_ABANDON_GRACE_MS = 2_000;
/**
 * JOBS-tick-budget (2 Jan 2027): where the run got to. BUG-8241's pot stops the run starting new identities and the
 * identities it did not reach stay due for the next run - but nothing recorded that, so a partial run was
 * indistinguishable from one that finished. The position is written on the run's jobRuns row and read back by the next
 * run, which continues the cycle it started instead of spending a fresh batch.
 */
export type CompanySeoPosition = { cycle: string; done: number };
/** `n=<done>|<cycle windowKey>`; strict, so a malformed position starts a fresh cycle rather than guessing. */
export function parseCompanySeoPosition(position: string | undefined): CompanySeoPosition | undefined {
  if (position === undefined) return undefined;
  const match = /^n=(\d{1,6})\|(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z)$/.exec(position);
  if (!match) return undefined;
  const done = Number(match[1]);
  return Number.isSafeInteger(done) ? { done, cycle: match[2] } : undefined;
}
export function formatCompanySeoPosition(position: CompanySeoPosition): string {
  return `n=${position.done}|${position.cycle}`;
}
/** A cycle key is a job window key, `YYYY-MM-DDTHH:MMZ`. */
export function cycleStartMs(cycle: string): number {
  return Date.parse(`${cycle.slice(0, 16)}:00Z`);
}
/** A position older than this cannot describe live work: it is a copy's own validity (six hours). */
export const COMPANY_SEO_CYCLE_MAX_MS = 6 * 60 * 60_000;
/**
 * BUG-8241 (2 Jan 2027): a run is bounded by wall clock as well as by count. At 180 identities, 2 at a time and 12 s
 * each plus the abandon grace, a worst-case run is 180 / 2 x 14 s = 21 minutes - longer than the Worker cron's
 * 15-minute wall-clock limit, so a stalled run was cut off with its later jobs starved (prod 06:04 UTC, 2 Jan).
 * A run stops starting new identities once this pot is spent; in-flight ones finish at their own 12 s deadline, so
 * the run ends in about 5 m 15 s and the identities it did not reach stay due for the next hour. The job runs on the
 * :30 sweeps tick, where the two search sweeps take seconds, so 5 minutes leaves the tick well inside 15 minutes.
 */
export const COMPANY_SEO_REFRESH_BUDGET_MS = 5 * 60_000;

export type CompanySeoRefreshDeps = {
  enabled?: () => boolean;
  store: () => Pick<CompanySeoStore, "listRefreshDue" | "listRefreshCandidates" | "listRefreshExpired" | "listRefreshExpiring" | "reserveRefresh">;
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
  /** BUG-8241: wall-clock pot for starting new identities; defaults to COMPANY_SEO_REFRESH_BUDGET_MS. */
  budgetMs?: number;
  clock?: () => number;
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
  const clock = deps.clock ?? Date.now;
  const budgetMs = deps.budgetMs ?? COMPANY_SEO_REFRESH_BUDGET_MS;
  return async ({ nowMs, windowKey, resumeFrom }) => {
    if (!enabled()) return { processed: 0, failed: 0, skipped: "company SEO off" };
    // BUG-8241: the wall-clock pot starts before the queue reads, so a slow setup eats the budget too.
    const startedAt = clock();
    const deadlineAt = startedAt + budgetMs;
    const store = deps.store();
    // JOBS-tick-budget (2 Jan 2027): a cycle, not a run. The recorded position names the cycle it belongs to and how
    // many copies that cycle has already taken, so a resumed run finishes the cycle it started rather than spending
    // another full batch; a cycle that is finished, missing or stale starts again from the top.
    const prior = parseCompanySeoPosition(resumeFrom);
    const priorStartMs = prior === undefined ? Number.NaN : cycleStartMs(prior.cycle);
    const continuing = prior !== undefined && Number.isFinite(priorStartMs) && nowMs >= priorStartMs && nowMs - priorStartMs < COMPANY_SEO_CYCLE_MAX_MS;
    const cycle = continuing ? prior.cycle : windowKey;
    const alreadyDone = continuing ? prior.done : 0;
    const cap = Math.max(0, COMPANY_SEO_REFRESH_BATCH - alreadyDone);
    if (cap === 0) return { processed: 0, failed: 0, notes: [`cycle ${cycle} already took its ${COMPANY_SEO_REFRESH_BATCH} copies; this run starts a new one`] };
    // COMPANY-seo-expiring-soon: expiry first, demand second. A copy inside the horizon is the only
    // thing that matters at that moment - the sitemap drops an expired row the moment it expires - so those rows lead
    // the batch in expiry order and demand ranks what is left. The horizon read includes the already-lapsed rows, so
    // #7913's guarantee is kept; a store without it falls back to the lapsed-only read, and then to nothing.
    const expiring: CompanySeoRefreshExpiring[] = store.listRefreshExpiring
      ? await store.listRefreshExpiring(COMPANY_SEO_REFRESH_EXPIRING_MAX, nowMs, COMPANY_SEO_REFRESH_EXPIRING_HORIZON_MS)
      : store.listRefreshExpired
        ? (await store.listRefreshExpired(COMPANY_SEO_REFRESH_EXPIRED_MAX, nowMs)).map(domain => ({ domain, expiresAtMs: nowMs }))
        : [];
    // JOBS-seo-refresh-demand (owner, 29 Dec 2026): read a window wide enough to rank, then spend the batch on the pages
    // people actually ask about. A store without the wider scan ranks what it does have the same way - the demanded
    // pages still lead, with the oldest-first order it returned as the tiebreak (SEO-company-capacity, 1 Jan 2027:
    // the earlier comment here claimed the fallback kept the old order exactly, and a test passed only because the
    // demanded page fell outside the 25-item batch, so neither the comment nor the test described the code).
    const candidates = store.listRefreshCandidates
      ? await store.listRefreshCandidates(COMPANY_SEO_REFRESH_CANDIDATES, nowMs)
      : await store.listRefreshDue(cap, nowMs);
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
    // SEO-refresh-capacity-guard: a cycle longer than the validity is not a slow run, it is a configuration that cannot
    // keep the directory current - every copy made before the queue's tail lapses first. The run still does its work; it
    // reports a job-level failure so the alarm fires instead of the sitemap quietly shrinking again.
    const cycleHours = candidates.length / COMPANY_SEO_REFRESH_BATCH;
    const overCapacity = cycleHours > COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS;
    const capacityError = overCapacity
      ? new Error(`company SEO refresh queue implies a ${cycleHours.toFixed(1)}h cycle against a ${COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS}h validity: ${candidates.length} due in a ${COMPANY_SEO_REFRESH_CANDIDATES}-row window, batch ${COMPANY_SEO_REFRESH_BATCH}`)
      : undefined;
    let due: string[];
    if (deps.demandOf && candidates.length > 0) {
      try {
        due = orderRefreshQueue(candidates, await deps.demandOf(candidates, nowMs), cap);
      } catch {
        // A demand read that fails must not stop the refresh: the queue falls back to the order it arrived in.
        due = candidates.slice(0, cap);
      }
    } else {
      due = candidates.slice(0, cap);
    }
    // COMPANY-seo-expiring-soon: the rows inside the horizon lead the batch in expiry order, soonest
    // first, deduplicated against the demand-ranked candidates, which fill the remaining slots; uninventoried listed
    // companies fill any last slots. Expiry is not a tiebreak here: a copy about to lapse outranks a high-demand copy
    // refreshed ten minutes ago, because only the first one is about to disappear from the sitemap.
    const expiringFirst = Array.from(new Set(expiring.map(row => row.domain))).slice(0, cap);
    const expiringSet = new Set(expiringFirst);
    const picked = [...expiringFirst];
    for (const domain of due) {
      if (picked.length >= cap) break;
      if (!expiringSet.has(domain)) picked.push(domain);
    }
    const missing = picked.length < cap ? await deps.listUninventoried(cap - picked.length) : [];
    const domains = Array.from(new Set([...picked, ...missing])).slice(0, cap);
    if (domains.length === 0) return { processed: 0, failed: 0 };
    const view = await deps.loadDirectory();
    const resolve = createCompanySeoResolver(view.records);
    const service = deps.service();
    let processed = 0;
    let itemFailures = 0;
    let firstError: unknown;
    const queue = [...domains];
    // COMPANY-seo-expired-named (#7913): record each domain's result so the run notes can name identity, not a count.
    const results = new Map<string, string>();
    const failedDomains: Array<{ domain: string; result: string }> = [];
    const errorClass = (error: unknown): string => error instanceof Error ? (error.name || "Error") : typeof error;
    const one = async (domain: string): Promise<void> => {
      const lookup: CompanySeoLookup = { version: 1, kind: "worldwide", domain };
      const resolution = resolve(lookup);
      const target = targetOf(resolution, view);
      // A hidden, ambiguous or alias-only row is never refreshed or published; its reservation moves it back.
      if (!target || target.identity.domain !== domain) {
        await store.reserveRefresh(domain, Date.now());
        processed += 1;
        results.set(domain, "skipped");
        return;
      }
      const result: CompanySeoRefreshResult | "timeout" = await withDeadline(
        () => service.refresh(target, { reserveFirst: true, maxAgeMs: 0 }), deps.itemMs ?? COMPANY_SEO_REFRESH_ITEM_MS);
      results.set(domain, result);
      if (SUCCESS.has(result) || result === "stale" || result === "superseded" || result === "unproven" || result === "deferred") processed += 1;
      else { itemFailures += 1; failedDomains.push({ domain, result }); }
    };
    // BUG-8241: stop starting new identities once the pot is spent and leave the rest queued and still due; an item
    // already in flight finishes within its own 12 s deadline plus the abandon grace.
    let attempted = 0;
    let stoppedOnBudget = false;
    const nextDomain = (): string | undefined => {
      if (queue.length === 0) return undefined;
      if (clock() >= deadlineAt) { stoppedOnBudget = true; return undefined; }
      attempted += 1;
      return queue.shift();
    };
    const worker = async () => {
      for (let domain = nextDomain(); domain !== undefined; domain = nextDomain()) {
        try { await one(domain); } catch (error) {
          itemFailures += 1;
          firstError ??= error;
          const result = errorClass(error);
          results.set(domain, result);
          failedDomains.push({ domain, result });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(COMPANY_SEO_REFRESH_CONCURRENCY, domains.length) }, worker));
    // D-707: informational notes naming the identities behind a bare count - a lapsed publication still expired at the
    // end of the run and any domain that failed this run - bounded to 20 lines of 300 characters. A clean run says nothing.
    const notes: string[] = [];
    if (stoppedOnBudget) notes.push(`budget: stopped starting new identities after ${Math.round((clock() - startedAt) / 1_000)} s with ${queue.length} identities left for the next run`);
    if (overCapacity) notes.push(`capacity: ${candidates.length} due in the window implies a ${cycleHours.toFixed(1)}h cycle against a ${COMPANY_SEO_REFRESH_MAX_CYCLE_HOURS}h validity - copies will lapse before the queue reaches them`);
    // A row that was already lapsed when the run read it is named as expired; one that was still current is named as
    // expiring, so the line says which failure happened rather than leaving it to the reader.
    const lapsedAtRead = new Set(expiring.filter(row => row.expiresAtMs <= nowMs).map(row => row.domain));
    for (const domain of expiringFirst) {
      const result = results.get(domain);
      if (result !== undefined && SUCCESS.has(result)) continue;
      const state = lapsedAtRead.has(domain)
        ? "publication still expired at the end of the run"
        : "publication expired before this run renewed it";
      notes.push(`${lapsedAtRead.has(domain) ? "expired" : "expiring"}: ${domain} ${state}${result ? ` (last result: ${result})` : ""}`);
    }
    for (const { domain, result } of failedDomains) notes.push(`failed: ${domain} (${result})`);
    const boundedNotes = notes.slice(0, 20).map(line => line.slice(0, 300));
    // JOBS-tick-budget: what is left in the queue is work for a later run, and this is the record of it. A run that
    // emptied the queue records no position, which clears the cycle for the next one. The capacity verdict and the
    // cursor travel together: a run that stopped on capacity still says where it got to.
    const more = queue.length > 0;
    const cursor = more ? formatCompanySeoPosition({ done: alreadyDone + attempted, cycle }) : undefined;
    return {
      processed, failed: overCapacity ? 1 : 0, itemFailures,
      ...(capacityError !== undefined ? { firstError: capacityError } : firstError === undefined ? {} : { firstError }),
      ...(cursor === undefined ? {} : { cursor, hasMore: true }),
      ...(boundedNotes.length ? { notes: boundedNotes } : {}),
    };
  };
}

/** Production job: the same service and store the public routes use, on the jobs' own database pool (POOL-split). */
export function createDefaultCompanySeoRefresh(): (context: JobRunContext) => Promise<JobRunOutput> {
  return createCompanySeoRefresh({
    store: () => createMysqlCompanySeoStore(getJobDb),
    service: defaultCompanySeoService,
    // JOBS-seo-refresh-demand (owner, 29 Dec 2026): the D-086 demand list is the only demand the product records. It is
    // read for the candidate window only, and a failure falls back to oldest-first rather than stopping the run.
    demandOf: async (domains, nowMs) => {
      const { loadCompanyDemand } = await import("./companyDemand");
      const view = await loadCompanySeoDirectory(await resolveCompanySource(getJobDb));
      // A directory record names its primary domain; that is the key the queue is ordered by.
      const byDomain = new Map<string, { slug: string; name: string }>();
      for (const record of view.records) {
        const domain = record.primaryDomain.toLowerCase();
        if (domain && !byDomain.has(domain)) byDomain.set(domain, { slug: record.slug, name: record.slug });
      }
      const wanted = domains.filter(domain => byDomain.has(domain));
      if (wanted.length === 0) return new Map();
      const companies = wanted.map(domain => ({ ...byDomain.get(domain)!, domains: [domain] as readonly string[] }));
      const rows = await loadCompanyDemand(companies, nowMs, await getJobDb());
      const domainOfSlug = new Map(wanted.map(domain => [byDomain.get(domain)!.slug, domain]));
      const demand = new Map<string, number>();
      for (const row of rows) {
        const domain = domainOfSlug.get(row.slug);
        if (domain) demand.set(domain, row.people);
      }
      return demand;
    },
    loadDirectory: async () => loadCompanySeoDirectory(await resolveCompanySource(getJobDb)),
    listUninventoried: createMysqlUninventoriedDirectoryDomains(getJobDb),
  });
}

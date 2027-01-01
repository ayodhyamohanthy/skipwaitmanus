// POOL-sizing (2 Jan 2027). The row this answers: "Search loads the entire companies directory per request, so a bounded
// pool refuses under concurrency" - and the measurements that reframed it.
//
// Measured on production, 1 Jan:
//   - one page load of the home page makes 17 API calls across 12 paths, with about five of them in flight at once;
//   - the job pool held three connections and a queue of six, so nine acquisitions - ONE page load took five of the nine
//     and TWO simultaneous visitors could overflow it;
//   - the server's own ceiling is 683 connections (@@max_connections, MySQL 8.4.9-azure, read 2 Jan 2027).
//
// So the ceiling was never the constraint - 54 acquisitions against 683 is a factor of twelve - and the pool was simply
// sized below what a page asks for. This module sizes it from the measured load instead, and keeps the ceiling as a
// CHECK rather than as the source of the number:
//
//   connections = page loads an instance should serve at once x the concurrent calls one page load makes
//   queue       = twice the connections, which is what sheds a burst
//   ceiling     = the server's own limit, used only to refuse a plan that would over-subscribe it
//
// A pool sized up to the ceiling would turn a slow database into a saturated database with no queue left to refuse
// anything, which is the failure this work exists to leave behind. The reserve and the headroom are printed so a reader
// can see how much of the ceiling the plan actually uses.

/**
 * The server's own ceiling, read from production on 2 Jan 2027: `SELECT @@max_connections` on MySQL 8.4.9-azure returned
 * 683, with Threads_connected 28 and Max_used_connections 83 since that server started.
 *
 * Two caveats, because both numbers are easy to read for more than they say:
 *   - Max_used_connections resets when the server restarts, so 83 is a floor on the peak, not the high-water mark of
 *     anything;
 *   - it counts every client on the server, not this API's own connections, so it is not our ceiling to read as ours.
 * Override with POOL_DB_CEILING if the server is resized.
 */
export const MEASURED_DB_CEILING = 683;
/** Measured: one production page load makes 17 API calls, about five of them in flight at once. */
export const CONCURRENT_CALLS_PER_PAGE_LOAD = 5;
/** The burst one container should serve before the queue starts shedding: four page loads at once. Stated, not measured,
 * because it is a product decision - with six containers it is 24 simultaneous page loads across the fleet. */
export const PAGE_LOADS_PER_INSTANCE = 4;
/** Background jobs are not what a visitor waits for, so their pool stays small and separate. */
export const JOB_CONNECTIONS_PER_INSTANCE = 8;
/** Connections kept back for the operator, the console and any other client that is not this application. */
export const POOL_RESERVE_CONNECTIONS = 10;
/** Containers the platform may run at once. wrangler.jsonc `max_instances`; a rollout holds two releases at once. */
export const CONTAINER_MAX_INSTANCES = 6;

export type PoolPlan = {
  /** The ceiling the plan was checked against, and where it came from. */
  dbCeiling: number;
  source: "configured" | "measured";
  instances: number;
  reserve: number;
  pageLoadsPerInstance: number;
  concurrentCallsPerPageLoad: number;
  requestConnections: number;
  requestQueue: number;
  jobConnections: number;
  jobQueue: number;
  /** Connections this instance may open across both pools. */
  perInstanceConnections: number;
  /** Worst case across every container the platform may run. */
  totalConnections: number;
  /** Connections left on the server beyond this plan and its reserve. */
  headroom: number;
  /** True when the plan plus its reserve fits inside the ceiling it was checked against. */
  fits: boolean;
  /** True when the ceiling is what limits the plan, so a bigger database tier is the only way to raise it. */
  ceilingBound: boolean;
};

const positive = (value: number | undefined, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;

/**
 * The plan for one process. Pure: every input has a default and none is read from the world here, so the arithmetic is
 * testable and the caller decides what the deployment looks like.
 */
export function planPoolBudget(input: { dbCeiling?: number; instances?: number; reserve?: number; pageLoadsPerInstance?: number; concurrentCallsPerPageLoad?: number; jobConnections?: number } = {}): PoolPlan {
  const configured = typeof input.dbCeiling === "number" && Number.isFinite(input.dbCeiling) && input.dbCeiling > 0;
  const dbCeiling = positive(input.dbCeiling, MEASURED_DB_CEILING);
  const instances = positive(input.instances, CONTAINER_MAX_INSTANCES);
  const reserve = positive(input.reserve, POOL_RESERVE_CONNECTIONS);
  const pageLoadsPerInstance = positive(input.pageLoadsPerInstance, PAGE_LOADS_PER_INSTANCE);
  const concurrentCallsPerPageLoad = positive(input.concurrentCallsPerPageLoad, CONCURRENT_CALLS_PER_PAGE_LOAD);
  const jobConnections = positive(input.jobConnections, JOB_CONNECTIONS_PER_INSTANCE);
  // Sized from the load, not from the ceiling: the burst an instance should serve, times what one page load asks for.
  const requestConnections = Math.max(2, pageLoadsPerInstance * concurrentCallsPerPageLoad);
  const perInstanceConnections = requestConnections + jobConnections;
  const totalConnections = perInstanceConnections * instances;
  const headroom = dbCeiling - reserve - totalConnections;
  return {
    dbCeiling,
    source: configured ? "configured" : "measured",
    instances,
    reserve,
    pageLoadsPerInstance,
    concurrentCallsPerPageLoad,
    requestConnections,
    // Twice the connections: a refusal is a visible failure, and a queue shorter than a page load's own fan-out is what
    // turned two visitors into a burst of 503s. The queue is the part that sheds.
    requestQueue: requestConnections * 2,
    jobConnections,
    jobQueue: jobConnections * 2,
    perInstanceConnections,
    totalConnections,
    headroom,
    fits: headroom >= 0,
    // The ceiling bound the plan only if it could not hold it, or if holding it left less than one more instance's worth.
    ceilingBound: headroom < 0 || headroom < perInstanceConnections,
  };
}

/** The plan for this process, from its environment. */
export function poolPlanFromEnv(env: Record<string, string | undefined> = process.env): PoolPlan {
  const read = (key: string) => {
    const raw = Number(env[key] ?? "");
    return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : undefined;
  };
  return planPoolBudget({
    dbCeiling: read("POOL_DB_CEILING"),
    instances: read("CONTAINER_MAX_INSTANCES"),
    reserve: read("POOL_RESERVE_CONNECTIONS"),
    pageLoadsPerInstance: read("POOL_PAGE_LOADS_PER_INSTANCE"),
  });
}

/** One line a reader can check the plan against, including where the ceiling came from and what is left of it. */
export function poolPlanLogLine(plan: PoolPlan): string {
  const ceiling = plan.source === "configured" ? `${plan.dbCeiling}(configured)` : `${plan.dbCeiling}(measured)`;
  const verdict = plan.fits ? "fits" : "OVER";
  const bound = plan.ceilingBound ? " ceiling_bound=true" : "";
  return `[pool-sizing] ceiling=${ceiling} instances=${plan.instances} reserve=${plan.reserve} page_loads=${plan.pageLoadsPerInstance} calls_per_page=${plan.concurrentCallsPerPageLoad} request=${plan.requestConnections} request_queue=${plan.requestQueue} job=${plan.jobConnections} job_queue=${plan.jobQueue} per_instance=${plan.perInstanceConnections} total=${plan.totalConnections} headroom=${plan.headroom} ${verdict}${bound}`;
}

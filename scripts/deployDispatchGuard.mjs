/**
 * One question, asked by every path that dispatches a Deploy API run: is a deploy already queued or running?
 *
 * GitHub keeps one pending run per concurrency group and a newly queued run replaces the pending one, so a second
 * dispatch does not queue behind the first, it kills it. On 20 Dec 2026 that turned three dispatch sources - the
 * CI-completion trigger, the catch-up and the reconciliation - into a livelock: 34 Deploy API runs on main, 22
 * cancelled with zero jobs, and production stuck for over two hours. Each source already asked the question, but
 * each asked its own copy of it, so none saw the others' runs.
 *
 * This module is that question, asked once. Callers pass the Deploy API runs they already read; nothing here
 * talks to the network.
 *
 * The staleness escape: a run that stays pending must not block shipping forever, so a run older than
 * DEPLOY_PENDING_BLOCK_MS stops blocking and the caller may dispatch once, logging why. The window comes from
 * tonight rather than from a round number: the longest wait before a deploy actually started was 4m21s (run
 * 50652447473, created 16:47:31Z, its resolve-target job started 16:51:39Z), and pending runs were cancelled
 * after 2 to 5 minutes. Twenty minutes is a little under five times the worst observed wait, which is enough
 * that an ordinary queue never trips it and short enough that a stuck run costs minutes, not the evening.
 */
export const DEPLOY_PENDING_BLOCK_MS = 20 * 60_000;

const ACTIVE = new Set(["queued", "pending", "in_progress", "waiting"]);

/**
 * @param {Array<{id?:number|string,status?:string,created_at?:string}>} runs Deploy API runs, newest first or any order
 * @param {number} now epoch milliseconds
 * @param {number} windowMs how long a pending run may block before it is treated as stuck
 * @returns {{blocked:boolean, stale?:boolean, reason:string}}
 */
export function deployQueueBlocked(runs, now = Date.now(), windowMs = DEPLOY_PENDING_BLOCK_MS) {
  const active = (runs ?? []).filter(run => ACTIVE.has(String(run?.status ?? "")));
  if (!active.length) return { blocked: false, reason: "no Deploy API run is queued or running" };
  const oldest = active
    .map(run => ({ run, since: Date.parse(run.created_at ?? "") }))
    .sort((a, b) => (Number.isFinite(a.since) ? a.since : 0) - (Number.isFinite(b.since) ? b.since : 0))[0];
  const age = Number.isFinite(oldest.since) ? now - oldest.since : 0;
  const minutes = Math.round(windowMs / 60_000);
  if (age >= windowMs) {
    return {
      blocked: false,
      stale: true,
      reason: `run ${oldest.run.id ?? "?"} has been ${oldest.run.status} since ${oldest.run.created_at ?? "unknown"}, past the ${minutes}-minute window; allowing one dispatch`,
    };
  }
  return {
    blocked: true,
    reason: `run ${oldest.run.id ?? "?"} is ${oldest.run.status} since ${oldest.run.created_at ?? "unknown"}; its outcome decides and the next check looks again`,
  };
}

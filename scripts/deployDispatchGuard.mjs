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
 * DEPLOY_PENDING_BLOCK_MS stops blocking and the caller may dispatch once, logging why. It may not fire while a
 * run for a qualified head (one whose own main CI passed, so a dispatch would build it) is itself waiting in the
 * pending slot: a dispatch replaces that run instead of queueing behind it, so the escape would kill the very
 * deploy it exists to protect. See deployQueueBlocked for the day that happened. The window comes from
 * tonight rather than from a round number: the longest wait before a deploy actually started was 4m21s (run
 * 50652447473, created 16:47:31Z, its resolve-target job started 16:51:39Z), and pending runs were cancelled
 * after 2 to 5 minutes. Twenty minutes is a little under five times the worst observed wait, which is enough
 * that an ordinary queue never trips it and short enough that a stuck run costs minutes, not the evening.
 */
export const DEPLOY_PENDING_BLOCK_MS = 20 * 60_000;

const ACTIVE = new Set(["queued", "pending", "in_progress", "waiting"]);
// The states GitHub holds in the pending slot. A dispatch replaces the run in one of these; it never queues behind it.
const PENDING_SLOT = new Set(["pending", "queued", "waiting"]);

/**
 * @param {Array<{id?:number|string,status?:string,created_at?:string,head_sha?:string}>} runs Deploy API runs, newest first or any order
 * @param {number} now epoch milliseconds
 * @param {number} windowMs how long a pending run may block before it is treated as stuck
 * @param {{qualifiedHeads?: string[]}} [options] qualifiedHeads: commits whose own main CI concluded green, so a
 *   dispatch would build one of them. A run for one of these heads waiting in the pending slot is a deploy waiting
 *   its turn, not a run to replace. A caller that cannot tell passes none and gets the plain window.
 * @returns {{blocked:boolean, stale?:boolean, reason:string}}
 */
export function deployQueueBlocked(runs, now = Date.now(), windowMs = DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads = [] } = {}) {
  const active = (runs ?? []).filter(run => ACTIVE.has(String(run?.status ?? "")));
  if (!active.length) return { blocked: false, reason: "no Deploy API run is queued or running" };
  const oldest = active
    .map(run => ({ run, since: Date.parse(run.created_at ?? "") }))
    .sort((a, b) => (Number.isFinite(a.since) ? a.since : 0) - (Number.isFinite(b.since) ? b.since : 0))[0];
  const age = Number.isFinite(oldest.since) ? now - oldest.since : 0;
  const minutes = Math.round(windowMs / 60_000);
  if (age >= windowMs) {
    // DEPLOY-stale-escape-keeps-the-queue (2 Jan 2027): on 2 Jan 2027 run 53268800212 was in progress since
    // 07:54:01Z, so at 08:15:10Z the oldest active run was 21 minutes old and this window opened. The dispatch it
    // allowed (53270929761) took the pending slot from run 53269067322, queued since 07:56:48Z for c1b0b9db, whose
    // own push CI had concluded green at 07:42:54Z; that run was cancelled at 08:15:13Z with 0 jobs. The escape
    // protects a stuck run, and the dispatch it allows must not cost a queued deploy its slot, so it stays shut
    // while a run for a qualified head is waiting. A waiting run that is itself past the window is the stuck one
    // and stays replaceable, which is what keeps this from wedging deploys instead.
    const qualified = new Set(
      (qualifiedHeads ?? []).map(sha => String(sha ?? "").trim().toLowerCase()).filter(Boolean),
    );
    const waiting = active.find(run => {
      if (!PENDING_SLOT.has(String(run?.status ?? ""))) return false;
      if (!qualified.has(String(run?.head_sha ?? "").trim().toLowerCase())) return false;
      const since = Date.parse(run.created_at ?? "");
      return !Number.isFinite(since) || now - since < windowMs;
    });
    if (waiting) {
      return {
        blocked: true,
        stale: false,
        reason: `run ${oldest.run.id ?? "?"} has been ${oldest.run.status} since ${oldest.run.created_at ?? "unknown"}, past the ${minutes}-minute window, but run ${waiting.id ?? "?"} for ${String(waiting.head_sha ?? "").slice(0, 9)} is waiting in the pending slot and that head's CI passed; a dispatch replaces it rather than queueing behind it, so the window does not open`,
      };
    }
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

/**
 * The second question every dispatch path must ask: would this deploy move production at all?
 *
 * DEPLOY-noop-is-not-a-deploy (21 Dec 2026). `resolve-target` in deploy-api.yml deploys the newest main commit
 * whose own CI passed, and it decides separately whether production is behind that commit. On 21 Dec 2026 five
 * Deploy API runs concluded success while production stayed on 514c647d4: each was a `workflow_dispatch`, the
 * deploy job had no `if:`, and the target it built was the commit production already served. The queue guard above
 * answered "nothing is queued"; nothing asked "and would dispatching change anything". A dispatch that ships
 * nothing costs a runner, restarts a container and reports a success a person reads as a deploy.
 *
 * @param {{live?:string|null, target?:string|null}} input live = the commit production serves, target = the commit
 *   this deploy would build (the newest green main commit, which is what resolve-target picks)
 * @returns {{dispatch:boolean, reason:string}} dispatch false means: do not start a run, and say why in words
 */
export function deployWouldShipNothing({ live, target } = {}) {
  if (!live || !target) {
    return { dispatch: true, reason: "could not read both the live commit and the newest green main commit; dispatching rather than guessing" };
  }
  if (live === target) {
    return { dispatch: false, reason: `production already serves ${live}, the newest green main commit; nothing to deploy` };
  }
  return { dispatch: true, reason: `production serves ${live} and ${target} is the newest green main commit` };
}

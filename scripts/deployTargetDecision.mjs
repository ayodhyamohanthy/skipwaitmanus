#!/usr/bin/env node
/**
 * DEPLOY-head-move-is-loud (23 Dec 2026): the one decision `resolve-target` makes, as a function, so it can
 * be tested instead of only read.
 *
 * The deploy already re-resolves at execution: it builds the newest main commit whose own CI concluded green,
 * read at the moment the job runs, not the commit the run was queued for. So a head that moves while a deploy
 * waits is carried, not lost. What was missing was the other half: when the resolved commit is NOT something
 * this run may ship, `resolve-target` set `is_tip=false`, every later job skipped, and the run concluded
 * success with nothing deployed. That is the shape that hid a stale API for hours on 20 Dec 2026 and again
 * tonight: a green run a person reads as "deployed" while production does not move.
 *
 * Three answers, and only one of them is allowed to end a run quietly:
 *   ship            production is behind the resolved target; carry it forward.
 *   nothing-owed    production already serves the newest green main commit; a real no-op, not a failure.
 *   blocked         production cannot be moved by this run at all (diverged histories, or no readable green
 *                   commit while production is behind). This must fail the run with the reason.
 *
 * Production being AHEAD of the newest green commit is not blocked: production is newer than anything this run
 * could build, so nothing is stuck, and a newer commit's CI simply has not concluded yet. It stays a notice.
 *
 * D-1241 (25 Dec 2026): an unreadable production sha is blocked as well. It used to ship on the guess that
 * production was behind, so a run could report a deploy it could never prove moved production forward.
 */

const FULL_SHA = /^[0-9a-f]{40}$/;
const yes = value => value === true || value === "true";

/**
 * @param {{live?:string|null, target?:string|null, tip?:string|null, headSha?:string|null,
 *   liveIsAncestorOfTarget?:boolean|string, targetIsAncestorOfLive?:boolean|string}} input
 *   live = the commit production serves, target = the newest green main commit, tip = origin/main now,
 *   headSha = the commit this run was queued for; the two ancestor flags are the workflow's own git answers.
 * @returns {{ship:boolean, blocked:boolean, reason:string}}
 */
export function decideDeployTarget({ live, target, tip, headSha, liveIsAncestorOfTarget = false, targetIsAncestorOfLive = false } = {}) {
  const blocked = reason => ({ ship: false, blocked: true, reason });
  const notice = reason => ({ ship: false, blocked: false, reason });
  const moved = tip && headSha && tip !== headSha ? ` (main moved to ${tip} after this run was queued, and the target is re-resolved here)` : "";

  if (!live || live === "unknown" || !FULL_SHA.test(live)) {
    return blocked("production sha is unreadable, so this run cannot prove production is behind the resolved green commit; failing loudly instead of shipping blind");
  }
  if (!target || !FULL_SHA.test(target)) {
    return blocked(`no readable green main commit to deploy while production serves ${live}; production stays where it is until one exists`);
  }
  if (live === target) return notice(`production already runs ${live}, the newest green main commit; nothing to deploy`);
  if (yes(liveIsAncestorOfTarget)) return { ship: true, blocked: false, reason: `production is behind at ${live} and this run carries it forward to ${target}${moved}` };
  if (yes(targetIsAncestorOfLive)) {
    return notice(`production is ahead at ${live}; the newest green main commit ${target} is already in it, so there is nothing to add`);
  }
  return blocked(`histories diverged from ${live}; deploying ${target} would drop commits production already carries, so a person decides`);
}

/** `key=value` lines for $GITHUB_OUTPUT; the reason is one line so a log reader gets the whole sentence. */
export function decisionOutputs(decision) {
  return [
    `is_tip=${decision.ship ? "true" : "false"}`,
    `blocked=${decision.blocked ? "true" : "false"}`,
    `reason=${String(decision.reason).replace(/\s+/g, " ").trim()}`,
  ].join("\n");
}

const argOf = (argv, name) => {
  const index = argv.indexOf(`--${name}`);
  return index >= 0 && index + 1 < argv.length ? argv[index + 1] : "";
};

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const argv = process.argv.slice(2);
  const decision = decideDeployTarget({
    live: argOf(argv, "live"),
    target: argOf(argv, "target"),
    tip: argOf(argv, "tip"),
    headSha: argOf(argv, "head"),
    liveIsAncestorOfTarget: argOf(argv, "live-ancestor-of-target"),
    targetIsAncestorOfLive: argOf(argv, "target-ancestor-of-live"),
  });
  process.stdout.write(`${decisionOutputs(decision)}\n`);
  process.stderr.write(`deploy-target: ${decision.ship ? "ship" : decision.blocked ? "blocked" : "nothing owed"} - ${decision.reason}\n`);
}

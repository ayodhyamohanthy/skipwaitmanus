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
 *
 * DEPLOY-honour-dispatched-head (incident #7856; owner fix shape, docs/deploy-target-mismatch.md, 1 Jan 2027): when
 * the workflow passes `requestedState` - the verdict scripts/releaseTarget.mjs --requested gave on the head this run
 * was dispatched for - the decision is about that head and nothing else:
 *   ship what was requested   production is behind the requested head and it qualified, or its own CI is still
 *                             running (the release gate waits for that run and refuses anything but green with the
 *                             journeys executed);
 *   nothing owed              production already runs the requested head, or is ahead of it;
 *   blocked: <reason>         the requested head cannot ship (its verdict and the newest journey-tested commit are
 *                             both named), histories diverged, or a sha is unreadable.
 * The newest journey-tested commit (`target`) is only named in a refusal. It is never shipped in the requested
 * head's place: that substitution is what made every Deploy API run red on 1 Jan 2027 (seven in a row).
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
export function decideDeployTarget({
  live, target, tip, headSha, liveIsAncestorOfTarget = false, targetIsAncestorOfLive = false,
  requestedState, requestedWhy = "", liveIsAncestorOfHead = false, headIsAncestorOfLive = false,
} = {}) {
  if (requestedState !== undefined && requestedState !== null && requestedState !== "") {
    return decideRequestedHead({ live, target, headSha, requestedState, requestedWhy, liveIsAncestorOfHead, headIsAncestorOfLive, liveIsAncestorOfTarget });
  }
  const blocked = reason => ({ ship: false, blocked: true, reason, target: "", decision: `blocked: ${reason}` });
  const notice = reason => ({ ship: false, blocked: false, reason, target: target ?? "", decision: "nothing owed" });
  const moved = tip && headSha && tip !== headSha ? ` (main moved to ${tip} after this run was queued, and the target is re-resolved here)` : "";

  if (!live || live === "unknown" || !FULL_SHA.test(live)) {
    return blocked("production sha is unreadable, so this run cannot prove production is behind the resolved green commit; failing loudly instead of shipping blind");
  }
  if (!target || !FULL_SHA.test(target)) {
    return blocked(`no readable green main commit to deploy while production serves ${live}; production stays where it is until one exists`);
  }
  if (live === target) return notice(`production already runs ${live}, the newest green main commit; nothing to deploy`);
  if (yes(liveIsAncestorOfTarget)) return { ship: true, blocked: false, reason: `production is behind at ${live} and this run carries it forward to ${target}${moved}`, target, decision: "ship the resolved target" };
  if (yes(targetIsAncestorOfLive)) {
    return notice(`production is ahead at ${live}; the newest green main commit ${target} is already in it, so there is nothing to add`);
  }
  return blocked(`histories diverged from ${live}; deploying ${target} would drop commits production already carries, so a person decides`);
}

/** The honour-or-refuse decision about the head this run was dispatched for (DEPLOY-honour-dispatched-head). */
function decideRequestedHead({ live, target, headSha, requestedState, requestedWhy, liveIsAncestorOfHead, headIsAncestorOfLive, liveIsAncestorOfTarget }) {
  const blocked = reason => ({ ship: false, blocked: true, reason, target: "", decision: `blocked: ${reason}` });
  const notice = reason => ({ ship: false, blocked: false, reason, target: headSha, decision: "nothing owed" });
  if (!live || live === "unknown" || !FULL_SHA.test(live)) {
    return blocked("production sha is unreadable, so this run cannot prove production is behind the head it was dispatched for; failing loudly instead of shipping blind");
  }
  if (!headSha || !FULL_SHA.test(headSha)) return blocked(`the head this run was dispatched for ("${headSha ?? ""}") is not a full sha`);
  if (live === headSha) return notice(`production already runs ${headSha}, the head this run was dispatched for; nothing to deploy`);
  if (yes(headIsAncestorOfLive)) return notice(`production is ahead at ${live}; the requested head ${headSha} is already in it, so there is nothing to add`);
  if (!yes(liveIsAncestorOfHead)) {
    return blocked(`histories diverged from ${live}; deploying the requested head ${headSha} would drop commits production already carries, so a person decides`);
  }
  const why = String(requestedWhy ?? "").trim();
  // DEPLOY-docs-only-head (1 Jan 2027, Deploy API run 53132737962): production is behind the head only by
  // documentation, so it already serves the head and nothing ships; asked after the diverged check above.
  if (requestedState === "unchanged") {
    return notice(`production at ${live} already serves the requested head ${headSha}${why ? `: ${why}` : ""}; nothing to deploy`);
  }
  if (requestedState === "qualified" || requestedState === "pending") {
    return {
      ship: true, blocked: false, target: headSha, decision: "ship what was requested",
      reason: `production is behind at ${live} and this run ships ${headSha}, the head it was dispatched for${why ? `: ${why}` : ""}`,
    };
  }
  const newest = target && FULL_SHA.test(target) && target !== headSha
    ? `the newest journey-tested main commit is ${target}, and it is not shipped in its place (a run ships only the commit it was dispatched for); dispatch again once the head qualifies`
    : "no journey-tested commit could be named either; production stays where it is";
  if (requestedState === "refused") {
    // DEPLOY-ship-newest-green (owner, 2 Jan 2027): this REVERSES DEPLOY-honour-dispatched-head's refusal to
    // substitute, and the reversal is the owner's, made after the morning of 2 Jan when six consecutive main tips
    // were superseded before their CI finished and nothing deployed for over an hour. A commit that passed CI and
    // was then buried by two more merges is still a commit that passed; deploying it is strictly better than
    // deploying nothing, and the alternative - refusing until a tip survives - makes the site's freshness a
    // function of merge timing rather than of test results.
    // Guarded so it can never ship blind: the head must have reached no verdict (that is what "refused" means
    // here), a green main commit must be nameable and different from it, and production must be an ancestor of
    // that commit, so nothing production carries is dropped. Both commits are named in the reason, which the
    // workflow prints and puts in the run summary, because a silent substitution is how nobody can say what is
    // live. The substitution is refused, not attempted, when any of the three does not hold.
    const green = target && FULL_SHA.test(target) && target !== headSha ? target : null;
    if (green && yes(liveIsAncestorOfTarget)) {
      return {
        ship: true, blocked: false, target: green, decision: "ship-substitute",
        reason: `the requested head ${headSha} cannot ship (${why || "it reached no verdict"}), so this run ships ${green} instead - the newest main commit whose own CI concluded green - and production at ${live} is an ancestor of it, so nothing production carries is dropped`,
      };
    }
    return blocked(`the requested head ${headSha} cannot ship: ${why || "it did not qualify"}; ${newest}`);
  }
  return blocked(`the requested head ${headSha} has an unknown verdict "${requestedState}"; ${newest}`);
}

/** `key=value` lines for $GITHUB_OUTPUT; the reason is one line so a log reader gets the whole sentence. */
export function decisionOutputs(decision) {
  const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim();
  return [
    `is_tip=${decision.ship ? "true" : "false"}`,
    `blocked=${decision.blocked ? "true" : "false"}`,
    `reason=${oneLine(decision.reason)}`,
    `target=${oneLine(decision.target)}`,
    `decision=${oneLine(decision.decision)}`,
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
    requestedState: argOf(argv, "requested-state"),
    requestedWhy: argOf(argv, "requested-why"),
    liveIsAncestorOfHead: argOf(argv, "live-ancestor-of-head"),
    headIsAncestorOfLive: argOf(argv, "head-ancestor-of-live"),
  });
  process.stdout.write(`${decisionOutputs(decision)}\n`);
  process.stderr.write(`deploy-target: ${decision.ship ? "ship" : decision.blocked ? "blocked" : "nothing owed"} - ${decision.reason}\n`);
}

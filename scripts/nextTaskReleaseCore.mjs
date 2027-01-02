// D-212: pure evidence classification. Missing observations are never a breach.
const isSha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const known = state => ["green", "red"].includes(state) ? state : "unknown";
const combine = states => states.includes("red") ? "red" : states.every(s => s === "green") ? "green" : "unknown";
const workflowState = run => !run || run.status !== "completed" ? "unknown"
  : run.conclusion === "success" ? "green"
  : ["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion) ? "red" : "unknown";
const issuesState = (issues, complete = true) => Array.isArray(issues) ? issues.length ? "red" : complete ? "green" : "unknown" : "unknown";
const issueNumbers = issues => Array.isArray(issues) ? issues.map(i => i.number).filter(Number.isSafeInteger) : [];
const REQUIRED_CHECK_GREEN = new Set(["success", "skipped"]);
const REQUIRED_CHECK_RED = new Set(["failure", "error", "timed_out"]);
const requiredCheckState = checks => !Array.isArray(checks) || checks.length === 0 ? "unknown"
  : combine(checks.map(check => !check || check.status !== "completed" ? "unknown"
    : REQUIRED_CHECK_GREEN.has(check.conclusion) ? "green"
    : REQUIRED_CHECK_RED.has(check.conclusion) ? "red" : "unknown"));

// REL-light2 (D-212 light 2): the required checks on the exact released PR head decide "Required CI", not the whole
// ci.yml run conclusion. A failed non-required job (for example the decision-id queue check) never turns required CI
// red; it is named beside the required verdict. A missing or unreadable required-check read stays unknown.
function requiredCi(e) {
  if (e.requiredChecks === null) {
    return { state: "unknown", detail: "required checks on the exact released PR head unreadable (D-370); no review dependency" };
  }
  if (Array.isArray(e.requiredChecks)) {
    const state = requiredCheckState(e.requiredChecks);
    const failed = Array.isArray(e.failedNonRequired) ? e.failedNonRequired.filter(name => typeof name === "string" && name) : [];
    const note = failed.length ? `; non-required failed: ${failed.join(", ")}` : "";
    return { state, detail: `required checks ${state}${note}; exact released PR head (D-370); no review dependency` };
  }
  return { state: workflowState(e.checks), detail: "CI workflow on the exact released PR head (D-370); no review dependency" };
}

const API_GRACE_MINUTES = 60;

// D-1119: a health read identifies an instance. Only a proven ancestor gets rollout grace.
function liveApiIdentity(e) {
  const live = e.liveApi, tag = e.expectedApi;
  const age = e.now - Date.parse(e.deployApi?.created_at ?? "");
  const minutes = Number.isFinite(age) && age >= 0 ? Math.floor(age / 60_000) : null;
  const timing = minutes === null ? "rollout age is unknown" : `rollout age: ${minutes} min`;
  const report = (state, detail) => ({ state, detail: `${detail}; ${timing}` });
  if (!isSha(live) || !isSha(tag)) {
    return report("unknown", `API commit: ${isSha(live) ? live : "unreadable"}; api-runtime: ${isSha(tag) ? tag : "unreadable"}`);
  }
  if (live === tag) return report("green", `API serves api-runtime ${tag}`);
  if (e.liveApiIsAncestor === false) {
    // PICKER-release-ahead-grace (D-1210, issue #5368): Deploy API serves its target before acceptance moves the
    // marker, so a descendant of api-runtime inside the newest Deploy API run's head is a rollout ahead of the marker
    // while that run is still going, within the same bounded window an ancestor gets. Once the run has finished, a
    // live API the tag still does not contain is an unaccepted or out-of-pipeline release: red, as before. Anything
    // off the tag's line, or outside the running deploy, stays red at once.
    const running = typeof e.deployApi?.status === "string" && e.deployApi.status !== "completed";
    if (e.liveApiAheadInDeploy === true && running) {
      const ahead = `API serves ${live}, ahead of api-runtime ${tag} while Deploy API is still running (the marker moves after acceptance)`;
      if (minutes === null) return report("unknown", ahead);
      const stalled = minutes >= API_GRACE_MINUTES;
      return { state: stalled ? "red" : "unknown",
        detail: `${ahead}; ${stalled ? "rollout stalled" : "rolling out"}, ${minutes} min into a ${API_GRACE_MINUTES} min window` };
    }
    return report("red", `API serves ${live}, which api-runtime ${tag} does not contain`);
  }
  if (e.liveApiIsAncestor !== true) return report("unknown", `API ancestry unreadable: ${live} vs api-runtime ${tag}`);

  const relation = `API serves ancestor ${live} of api-runtime ${tag}`;
  if (minutes === null) return report("unknown", relation);
  const stalled = minutes >= API_GRACE_MINUTES;
  return { state: stalled ? "red" : "unknown",
    detail: `${relation}; ${stalled ? "rollout stalled" : "rolling out"}, ${minutes} min into a ${API_GRACE_MINUTES} min window` };
}

export function releaseLights(e = {}) {
  const apiIdentity = liveApiIdentity(e);
  const sha = isSha(e.liveWeb) ? e.liveWeb : null;
  const identity = (live, expected) => !isSha(live) || !isSha(expected) ? "unknown" : live === expected ? "green" : "red";
  const verification = sha && e.verified?.sha === sha
    ? e.verified.state === "success" ? "green" : ["failure", "error"].includes(e.verified.state) ? "red" : "unknown"
    : "unknown";
  const jobs = typeof e.jobs?.ok === "boolean" ? e.jobs.ok ? "green" : "red" : "unknown";
  const required = requiredCi(e);
  const light = (number, label, state, detail) => ({ number, label, state, sha, detail });
  return {
    sha, apiSha: isSha(e.liveApi) ? e.liveApi : null,
    incidents: [...new Set([...issueNumbers(e.downIssues), ...issueNumbers(e.incidents)])],
    lights: [
      light(1, "Built right", known(e.mainCi?.state), `main CI: ${e.mainCi?.state ?? "unknown"}`),
      light(2, "Required CI", required.state, required.detail),
      light(3, "Landed cleanly", known(e.landed), "merged PR into main, merge commit and retired branch/markers"),
      light(4, "Deployed", combine([workflowState(e.deployApi), workflowState(e.deployWeb)]),
        `Deploy API: ${workflowState(e.deployApi)}; Deploy Web: ${workflowState(e.deployWeb)}`),
      light(5, "Verified live", combine([apiIdentity.state, identity(e.liveWeb, e.expectedWeb), verification]),
        `${apiIdentity.detail}; web vs newest successful Pages deploy; release/verified on live web SHA`),
      light(6, "Watched", combine([issuesState(e.downIssues, e.downIssuesComplete), jobs]),
        `watchdog: ${issuesState(e.downIssues, e.downIssuesComplete)}; job heartbeats: ${jobs}`),
      light(7, "No open incident", issuesState(e.incidents, e.incidentsComplete),
        Array.isArray(e.incidents) ? `open incident issues: ${e.incidentsComplete === false ? "at least " : ""}${e.incidents.length}` : "incident issues unreadable"),
    ],
  };
}

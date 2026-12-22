// D-212: pure evidence classification. Missing observations are never a breach.
const isSha = value => typeof value === "string" && /^[a-f0-9]{40}$/.test(value);
const known = state => ["green", "red"].includes(state) ? state : "unknown";
const combine = states => states.includes("red") ? "red" : states.every(s => s === "green") ? "green" : "unknown";
const workflowState = run => !run || run.status !== "completed" ? "unknown"
  : run.conclusion === "success" ? "green"
  : ["failure", "timed_out", "action_required", "startup_failure"].includes(run.conclusion) ? "red" : "unknown";
const issuesState = (issues, complete = true) => Array.isArray(issues) ? issues.length ? "red" : complete ? "green" : "unknown" : "unknown";
const issueNumbers = issues => Array.isArray(issues) ? issues.map(i => i.number).filter(Number.isSafeInteger) : [];

const API_GRACE_MS = 60 * 60 * 1_000;

function liveApiIdentity(e) {
  const live = e.liveApi, tag = e.expectedApi;
  if (!isSha(live) || !isSha(tag)) return { state: "unknown", detail: "API or api-runtime unreadable" };
  if (live === tag) return { state: "green", detail: `API serves api-runtime ${tag}` };
  if (e.liveApiIsAncestor === false) return { state: "red", detail: `API serves ${live}, which api-runtime ${tag} does not contain` };
  if (e.liveApiIsAncestor !== true) return { state: "unknown", detail: `API ancestry unreadable: ${live} vs api-runtime ${tag}` };
  const started = Date.parse(e.deployApi?.created_at ?? "");
  const age = (e.now ?? Date.now()) - started;
  if (!Number.isFinite(age) || age < 0) return { state: "unknown", detail: `API serves ancestor ${live} of ${tag}; rollout age is unknown` };
  const minutes = Math.floor(age / 60_000);
  const state = age < API_GRACE_MS ? "unknown" : "red";
  const status = state === "unknown" ? "rolling out" : "rollout stalled";
  return { state, detail: `API serves ancestor ${live} of ${tag}; ${status}, ${minutes} min into a 60 min window` };
}

export function releaseLights(e = {}) {
  const apiIdentity = liveApiIdentity(e);
  const sha = isSha(e.liveWeb) ? e.liveWeb : null;
  const identity = (live, expected) => !isSha(live) || !isSha(expected) ? "unknown" : live === expected ? "green" : "red";
  const verification = sha && e.verified?.sha === sha
    ? e.verified.state === "success" ? "green" : ["failure", "error"].includes(e.verified.state) ? "red" : "unknown"
    : "unknown";
  const jobs = typeof e.jobs?.ok === "boolean" ? e.jobs.ok ? "green" : "red" : "unknown";
  const light = (number, label, state, detail) => ({ number, label, state, sha, detail });
  return {
    sha, apiSha: isSha(e.liveApi) ? e.liveApi : null,
    incidents: [...new Set([...issueNumbers(e.downIssues), ...issueNumbers(e.incidents)])],
    lights: [
      light(1, "Built right", known(e.mainCi?.state), `main CI: ${e.mainCi?.state ?? "unknown"}`),
      light(2, "Required CI", workflowState(e.checks), "CI workflow on the exact released PR head (D-370); no review dependency"),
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

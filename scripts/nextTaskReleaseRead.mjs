// Read-only D-212 observations; every provider boundary is parsed before use.
import { z } from "zod";
import { readGitCommitMeta, webTargetOf } from "./releaseSmokeCore.mjs";
import { releaseLights } from "./nextTaskReleaseCore.mjs";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const run = z.object({ id: z.number().int().positive(), head_sha: sha, head_branch: z.string().nullable(),
  status: z.string(), conclusion: z.string().nullable(), created_at: z.string().datetime() });
const runs = z.object({ workflow_runs: z.array(run) });
const issue = z.object({ number: z.number().int().positive(), title: z.string(), state: z.literal("open"),
  pull_request: z.object({}).optional() });
const statuses = z.object({ sha, statuses: z.array(z.object({ context: z.string(), state: z.string(),
  description: z.string().nullable().optional(),
  created_at: z.string().datetime(), updated_at: z.string().datetime() })) });
const pull = z.object({ number: z.number().int().positive(), merged_at: z.string().nullable(), merge_commit_sha: sha.nullable(),
  head: z.object({ sha, ref: z.string() }), base: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }) }) });
const newest = list => [...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.id - a.id)[0] ?? null;
const REQUIRED_CHECK_FALLBACK = ["typecheck", "unit + component + route tests", "production build", "Analyze (javascript-typescript)"];
const checkRun = z.object({ name: z.string(), status: z.string(), conclusion: z.string().nullable() });
const checkRuns = z.object({ total_count: z.number().int().nonnegative().optional(), check_runs: z.array(checkRun) });
const FAILED_CHECK = new Set(["failure", "error", "timed_out"]);
/** Required check names from the main ruleset when readable; null when the rules payload is unreadable. */
const requiredNamesFrom = rules => {
  if (!Array.isArray(rules)) return null;
  const names = [];
  for (const rule of rules) {
    if (!rule || typeof rule !== "object" || rule.type !== "required_status_checks") continue;
    const list = rule.parameters && typeof rule.parameters === "object" ? rule.parameters.required_status_checks : null;
    if (!Array.isArray(list)) continue;
    for (const item of list) if (item && typeof item.context === "string" && item.context) names.push(item.context);
  }
  return [...new Set(names)];
};

export async function readLiveRelease({ repo, github, mainCi, tryGit, fetchImpl = fetch, warn = console.error }) {
  // All additional reads share one wall-clock budget; claims do not wait on a broken monitor.
  const signal = AbortSignal.timeout(20_000);
  const get = route => github(repo, route, { signal });
  const safe = async (source, read) => {
    try { return await read(); }
    catch { warn(`next-task: live release ${source} unreadable; light is unknown, not a landing hold`); return null; }
  };
  const now = Date.now();
  const publicText = async (route, allowed = [200], headers) => {
    const res = await fetchImpl(`https://skipwait.me${route}`, { redirect: "error", cache: "no-store", headers, signal });
    if (!allowed.includes(res.status)) throw new Error("public health response unavailable");
    const body = await res.text();
    if (body.length > 1_000_000) throw new Error("public health response too large");
    return body;
  };
  const deployments = file => safe(file, async () => runs.parse(await get(`/actions/workflows/${file}/runs?branch=main&per_page=100`))
    .workflow_runs.filter(r => r.head_branch === "main"));
  const openIssues = async (source, route, matches) => {
    const found = [];
    for (let page = 1; page <= 5; page++) {
      const rows = await safe(`${source} issues`, async () => z.array(issue).parse(await get(`${route}&per_page=100&page=${page}`)));
      if (!rows) return { issues: found, complete: false };
      found.push(...rows.filter(r => !r.pull_request && matches(r)));
      if (rows.length < 100) return { issues: found, complete: true };
    }
    warn(`next-task: live release ${source} issues pagination incomplete; no unobserved zero is inferred`);
    return { issues: found, complete: false };
  };
  const [apiRuns, webRuns, expectedApi, liveApi, liveWeb, incidents, jobHealth] = await Promise.all([
    deployments("deploy-api.yml"), deployments("deploy-pages.yml"),
    safe("api-runtime", async () => {
      const ref = z.object({ object: z.object({ type: z.enum(["commit", "tag"]), sha }) }).parse(await get("/git/ref/tags/api-runtime"));
      if (ref.object.type === "commit") return ref.object.sha;
      return z.object({ object: z.object({ type: z.literal("commit"), sha }) }).parse(await get(`/git/tags/${ref.object.sha}`)).object.sha;
    }),
    safe("API identity", async () => {
      // D-1064: a cached commit can misidentify the instance during a rollout.
      const body = await publicText(`/api/health?cb=${now}`, [200], {
        "cache-control": "no-cache", pragma: "no-cache", accept: "application/json",
      });
      return z.object({ commitSha: sha }).parse(JSON.parse(body)).commitSha;
    }),
    safe("web identity", async () => sha.parse(readGitCommitMeta(await publicText("/")))),
    openIssues("incident", "/issues?state=open&labels=incident", () => true),
    safe("job heartbeats", async () => z.object({ ok: z.boolean() }).parse(JSON.parse(await publicText("/api/health/jobs", [200, 503])))),
  ]);
  // The watchdog's existing issue has no label contract. Paginate all open issues,
  // then inspect its exact title prefix; never substitute GitHub search's capped index.
  const downIssuesRead = openIssues("watchdog", "/issues?state=open", r => /^SkipWait DOWN(?:\b|:)/.test(r.title));
  const verifiedRead = liveWeb ? safe("release/verified", async () => {
    const data = statuses.parse(await get(`/commits/${liveWeb}/status?per_page=100`));
    if (data.sha !== liveWeb) throw new Error("status SHA mismatch");
    // Combined status can page contexts; a missing context is unknown, never success.
    const status = [...data.statuses].filter(s => s.context === "release/verified")
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    return status ? { state: status.state, sha: data.sha } : null;
  }) : null;
  const governanceRead = liveWeb ? safe("released PR governance", async () => {
    const associated = z.array(pull).parse(await get(`/commits/${liveWeb}/pulls?per_page=100`));
    const pr = associated.find(p => p.merge_commit_sha === liveWeb && p.merged_at && p.base.ref === "main" && p.base.repo.full_name === repo);
    if (!pr) return { checks: null, landed: "unknown" };
    const parents = tryGit("rev-list", "--parents", "-n", "1", liveWeb);
    const ancestry = tryGit("merge-base", "--is-ancestor", liveWeb, "origin/main");
    // A failed predicate and an unreadable Git invocation both return null.
    // A commit outside main proves a dirty landing; a failed read proves nothing.
    const onMain = ancestry === "" ? true
      : sha.safeParse(tryGit("rev-list", "-1", `origin/main..${liveWeb}`)).success ? false : null;
    const slug = pr.head.ref.split("/").at(-1);
    const refs = tryGit("for-each-ref", "--format=%(refname)", `refs/remotes/origin/${pr.head.ref}`,
      `refs/remotes/origin/agent/review/${slug}`, `refs/remotes/origin/agent/heartbeat/${slug}`);
    // DEPLOY-squash-only: the released commit is one parent (a GitHub squash) or two (a historical merge commit).
    const parentCount = parents === null ? null : parents.trim().split(/\s+/).length;
    const landed = parents === null || refs === null || onMain === null ? "unknown"
      : onMain && (parentCount === 2 || parentCount === 3) && !refs ? "green" : "red";
    const prRuns = runs.parse(await get(`/actions/workflows/ci.yml/runs?head_sha=${pr.head.sha}&event=pull_request&per_page=10`));
    const ci = newest(prRuns.workflow_runs.filter(r => r.head_sha === pr.head.sha));
    // D-370 + REL-light2: the required checks on the exact released PR head decide light 2; a failed non-required job
    // (for example the decision-id queue check) is named beside a green verdict instead of turning it red. An
    // unreadable check-runs read stays unknown (requiredChecks null); an unreadable rules read uses the fixed names.
    let requiredChecks = null, failedNonRequired = null;
    if (ci && ci.status === "completed") {
      try {
        const [rulesRaw, checksRaw] = await Promise.all([
          get("/rules/branches/main").catch(() => null),
          get(`/commits/${pr.head.sha}/check-runs?per_page=100`),
        ]);
        const names = requiredNamesFrom(rulesRaw);
        const requiredNames = names && names.length ? names : [...REQUIRED_CHECK_FALLBACK];
        const list = checkRuns.parse(checksRaw).check_runs;
        requiredChecks = requiredNames.map(name => {
          const hit = list.find(c => c.name === name);
          return hit ? { name, status: hit.status, conclusion: hit.conclusion } : { name, status: "missing", conclusion: null };
        });
        failedNonRequired = list.filter(c => c.status === "completed" && FAILED_CHECK.has(c.conclusion) && !requiredNames.includes(c.name)).map(c => c.name);
      } catch {
        requiredChecks = null;
        failedNonRequired = null;
      }
    }
    // D-370: CI is the evidence; a successful review step alone never proves it.
    return { landed, checks: ci, requiredChecks, failedNonRequired };
  }) : null;
  // REL-web-target-verify: after REL-web-follows-api a Pages run deploys the API's commit (the target), not its
  // head_sha. The workflow records the target as release/web-target on the run's head commit; fall back to the
  // head when the status is absent (runs before this change) or unreadable.
  const newestWeb = newest((webRuns ?? []).filter(r => r.status === "completed" && r.conclusion === "success"));
  const webTargetRead = newestWeb ? safe("release/web-target", async () => {
    const data = statuses.parse(await get(`/commits/${newestWeb.head_sha}/status?per_page=100`));
    if (data.sha !== newestWeb.head_sha) throw new Error("status SHA mismatch");
    return webTargetOf(data.statuses);
  }) : null;
  const [downIssues, verified, governance, webTarget] = await Promise.all([downIssuesRead, verifiedRead, governanceRead, webTargetRead]);
  const liveApiIsAncestor = !expectedApi || !liveApi || liveApi === expectedApi ? null : await safe("API ancestry", () => {
    if (tryGit("merge-base", "--is-ancestor", liveApi, expectedApi) === "") return true;
    // tryGit returns null for both a negative predicate and a Git error. A commit
    // outside the tag proves divergence even when the histories have no common root.
    const outside = tryGit("rev-list", "-1", `${expectedApi}..${liveApi}`);
    return sha.safeParse(outside).success ? false : null;
  });
  // PICKER-release-ahead-grace (D-1210, issue #5368): Deploy API serves its target before its acceptance step moves
  // the marker, so for a minute or two the live API is ahead of api-runtime. Proven only when the tag is an ancestor
  // of the live commit and the live commit is in the newest Deploy API run's head (the run that may be rolling it
  // out). tryGit's "" proves each; null (no, or a Git error) proves nothing and the old red stands.
  const deployHead = newest(apiRuns ?? [])?.head_sha;
  const contains = (older, newer) => tryGit("merge-base", "--is-ancestor", older, newer) === "";
  const liveApiAheadInDeploy = liveApiIsAncestor === false && Boolean(deployHead)
    && contains(expectedApi, liveApi) && (liveApi === deployHead || contains(liveApi, deployHead));
  return releaseLights({ now, mainCi, ...governance, deployApi: newest(apiRuns ?? []), deployWeb: newest(webRuns ?? []),
    expectedApi, expectedWeb: webTarget ?? newestWeb?.head_sha,
    liveApi, liveApiIsAncestor, liveApiAheadInDeploy, liveWeb, verified, incidents: incidents.issues, incidentsComplete: incidents.complete,
    downIssues: downIssues.issues, downIssuesComplete: downIssues.complete, jobs: jobHealth });
}

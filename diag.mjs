import { gitHubClient, evaluateRelease } from "/tmp/gate2/scripts/require-green-release.mjs";
const H = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" };
const gh = gitHubClient({ apiUrl: "https://api.github.com", repo: "ayodhyamohanthy/skipwaitmanus", token: process.env.GITHUB_TOKEN });
const tip = await gh.mainTip();
console.log("main tip:", tip);
const c = await (await fetch(`https://api.github.com/repos/ayodhyamohanthy/skipwaitmanus/commits/${tip}`, { headers: H })).json();
console.log("parents:", c.parents.map(p => p.sha).join(" "), "| files:", (c.files ?? []).length);
const v = await evaluateRelease({ gh, sha: tip, target: "api", runId: "0" });
console.log("VERDICT:", v.state);
console.log("REASON:", v.reason);
const runs = await (await fetch(`https://api.github.com/repos/ayodhyamohanthy/skipwaitmanus/actions/workflows/ci.yml/runs?head_sha=${c.parents[1]?.sha}&per_page=100`, { headers: H })).json();
for (const r of runs.workflow_runs ?? []) {
  console.log(`prhead run ${r.id} event=${r.event} status=${r.status} conclusion=${r.conclusion} base=${r.pull_requests?.[0]?.base?.sha ?? "-"} head=${r.head_sha?.slice(0,9)}`);
}

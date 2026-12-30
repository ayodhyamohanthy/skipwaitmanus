const R = "ayodhyamohanthy/skipwaitmanus";
const H = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" };
const get = async p => { const r = await fetch(`https://api.github.com/repos/${R}${p}`, { headers: H }); if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`); return r.json(); };
const tip = (await get("/commits/main")).sha;
const c = await get(`/commits/${tip}`);
const [first, second] = c.parents.map(p => p.sha);
console.log("tip", tip);
console.log("first", first, "second", second);
console.log("changed files:", (c.files ?? []).map(f => f.filename).join(", "));
const own = (await get(`/actions/workflows/ci.yml/runs?head_sha=${tip}&per_page=100&exclude_pull_requests=true`)).workflow_runs;
for (const r of own) console.log(`own run ${r.id} event=${r.event} ${r.status}/${r.conclusion}`);
const prr = (await get(`/actions/workflows/ci.yml/runs?head_sha=${second}&per_page=100`)).workflow_runs.filter(r => r.event === "pull_request");
for (const r of prr) console.log(`pr run ${r.id} ${r.status}/${r.conclusion} attempt=${r.run_attempt} created=${r.created_at}`);
const cmp = await get(`/compare/${first}...${second}`);
console.log("merge_base", cmp.merge_base_commit.sha, "ahead", cmp.ahead_by, "behind", cmp.behind_by);
const between = await get(`/compare/${cmp.merge_base_commit.sha}...${first}`);
console.log("commits between merge_base and first:", between.total_commits, "listed:", (between.commits ?? []).length);
for (const k of (between.commits ?? [])) {
  const runs = (await get(`/actions/workflows/ci.yml/runs?head_sha=${k.sha}&per_page=100&exclude_pull_requests=true`)).workflow_runs.filter(r => r.head_branch === "main" && (r.event === "push" || r.event === "workflow_dispatch"));
  const newest = runs.sort((a, b) => b.id - a.id)[0];
  console.log(`  ${k.sha.slice(0,9)} ${newest ? `${newest.status}/${newest.conclusion}` : "NO RUN"} ${k.commit.message.split("\n")[0].slice(0,60)}`);
}

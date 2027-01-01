const R = "ayodhyamohanthy/skipwaitmanus";
const H = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" };
const get = async p => { const r = await fetch(`https://api.github.com/repos/${R}${p}`, { headers: H }); if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`); return r.json(); };
const runs = (await get("/actions/workflows/deploy-api.yml/runs?per_page=8")).workflow_runs;
for (const r of runs) console.log(`${r.id} ${r.event} ${r.status}/${r.conclusion} head=${r.head_sha?.slice(0,9)} created=${r.created_at}`);
const target = runs.find(r => r.head_sha?.startsWith("b145e9257")) ?? runs[0];
console.log("\n== jobs of", target.id);
const jobs = (await get(`/actions/runs/${target.id}/jobs?per_page=50`)).jobs;
for (const j of jobs) {
  console.log(`JOB ${j.name} ${j.status}/${j.conclusion}`);
  for (const s of j.steps ?? []) console.log(`   ${s.number} ${s.status}/${s.conclusion} ${s.name}`);
}

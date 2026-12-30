const R = "ayodhyamohanthy/skipwaitmanus";
const H = { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" };
const get = async p => { const r = await fetch(`https://api.github.com/repos/${R}${p}`, { headers: H }); if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`); return r.json(); };
const ok = (await get("/actions/workflows/deploy-api.yml/runs?status=success&per_page=10")).workflow_runs;
console.log("== recent SUCCESSFUL deploy-api runs");
for (const r of ok) console.log(`${r.id} ${r.event} head=${r.head_sha?.slice(0,9)} created=${r.created_at}`);
const b = (await get("/actions/workflows/deploy-api.yml/runs?head_sha=b145e9257&per_page=20")).workflow_runs;
console.log("== runs at b145e9257:", b.length);
for (const r of b) console.log(`${r.id} ${r.event} ${r.status}/${r.conclusion} created=${r.created_at}`);
const pick = b.find(r => r.conclusion === "success") ?? ok[0];
if (pick) {
  console.log("\n== jobs of", pick.id, pick.head_sha?.slice(0,9), pick.conclusion);
  for (const j of (await get(`/actions/runs/${pick.id}/jobs?per_page=50`)).jobs) {
    console.log(`JOB ${j.name} ${j.status}/${j.conclusion}`);
    for (const s of j.steps ?? []) console.log(`   ${s.number} ${s.status}/${s.conclusion} ${s.name}`);
  }
}

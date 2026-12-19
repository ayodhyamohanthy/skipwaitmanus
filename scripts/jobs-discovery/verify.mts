import { readFileSync, appendFileSync, existsSync } from "node:fs";
const WT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const FC = process.env.DISCOVERY_DIR ?? `${WT}/.discovery`;
const { createBoardProof } = await import(`${WT}/server/jobsIndex.ts`);
const { EnvHttpProxyAgent, fetch: uf } = await import(`${WT}/node_modules/undici/index.js`);
const agent = new EnvHttpProxyAgent();
const get = async (url: string, host: string) => {
  if (new URL(url).hostname !== host) return { ok: false, reason: "refused_host" } as const;
  try {
    const r = await uf(url, { dispatcher: agent, redirect: "manual", headers: { accept: "application/json, text/html" } });
    if (!r.ok) return { ok: false, reason: "http_error", status: r.status } as const;
    const text = await r.text();
    return { ok: true, text, bytes: text.length } as const;
  } catch { return { ok: false, reason: "network_error" } as const; }
};
const io = {
  text: get,
  json: async (url: string, host: string) => { const r = await get(url, host); if (!r.ok) return r; try { return { ok: true, payload: JSON.parse(r.text), bytes: r.bytes } as const; } catch { return { ok: false, reason: "invalid_json" } as const; } },
  leverPace: () => new Promise<void>(res => setTimeout(res, 1000)),
};
const { readDiscoveryBoard } = await import(`${WT}/server/boardDiscoveryProviders.ts`);
const { boardTargets } = await import(`${WT}/server/discoveredCompanyJobs.ts`);
type In = { name: string; domain: string; country: string | null; provider: "greenhouse" | "ashby" | "lever"; token: string };
const input: In[] = JSON.parse(readFileSync(`${FC}/verify-in.json`, "utf8"));
const out = `${FC}/verify-out.jsonl`;
const done = new Set(existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map(l => { const d = JSON.parse(l); return `${d.provider}:${d.token}:${d.domain}`; }) : []);
const host = { greenhouse: "job-boards.greenhouse.io", ashby: "jobs.ashbyhq.com", lever: "jobs.lever.co" } as const;
let i = 0;
const queue = input.filter(row => !done.has(`${row.provider}:${row.token}:${row.domain}`));
for (const row of input) {
  if (done.has(`${row.provider}:${row.token}:${row.domain}`)) continue;
  const target = { provider: row.provider, token: row.token, boardUrl: `https://${host[row.provider]}/${row.token}` };
  const candidate = { name: row.name, domain: row.domain };
  const guessable = boardTargets(candidate).some((t: { provider: string; token: string }) => t.provider === row.provider && t.token === row.token);
  let result: unknown = null, jobs = -1, evidence: unknown = null, err: string | null = null;
  try {
    const probe = await readDiscoveryBoard(target, { io });
    if (probe.status === "found") { jobs = probe.jobs.length; evidence = probe.evidence && { name: probe.evidence.name, website: probe.evidence.website, hosts: probe.evidence.jobHosts.slice(0, 3) }; }
    else err = probe.status === "failed" ? probe.reason : "absent";
    result = await createBoardProof({ target, io, deadlineMs: 30_000 })(candidate, { nameTrusted: true });
  } catch (e) { err = String(e).slice(0, 120); }
  const r = result as { state?: string; proof?: string } | null;
  appendFileSync(out, JSON.stringify({ ...row, guessable, jobs, state: r?.state ?? null, proof: r?.proof ?? null, evidence, err }) + "\n");
  if (++i % 25 === 0) console.log(new Date().toISOString().slice(11, 19), "verified", i);
}
console.log("done", i);

import { readFileSync, appendFileSync, existsSync } from "node:fs";
// Boards found by Exa come without a company: read each board's own evidence (name, website, job hosts), take the
// official domain it names, and run the unchanged createBoardProof for that domain with an untrusted name, so only
// a board whose own website or job links sit on that domain can pass (D-424 (3) "domain" proof).
const WT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const FC = process.env.DISCOVERY_DIR ?? `${WT}/.discovery`;
const { EnvHttpProxyAgent, fetch: uf } = await import(`${WT}/node_modules/undici/index.js`);
const agent = new EnvHttpProxyAgent();
const PACE_MS = Number(process.env.PACE_MS ?? 0);
let nextAt = 0;
const pace = async () => {
  if (!(PACE_MS > 0)) return;
  const now = Date.now();
  const slot = Math.max(now, nextAt);
  nextAt = slot + PACE_MS;
  if (slot > now) await new Promise<void>(res => setTimeout(res, slot - now));
};
const UA = "skipwait.me job catalog (+https://skipwait.me/contact)";
const get = async (url: string, host: string) => {
  if (new URL(url).hostname !== host) return { ok: false, reason: "refused_host" } as const;
  await pace();
  try {
    const r = await uf(url, { dispatcher: agent, redirect: "manual", headers: { accept: "application/json, text/html", "user-agent": UA } });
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
const { createBoardProof } = await import(`${WT}/server/jobsIndex.ts`);
const { registrableDomain } = await import(`${WT}/server/discoveredCompanyJobs.ts`);
const ATS = /(greenhouse\.io|ashbyhq\.com|lever\.co|workable\.com|myworkdayjobs\.com|smartrecruiters\.com|icims\.com|bamboohr\.com|recruitee\.com|personio\.(de|com)|teamtailor\.com|rippling\.com|linkedin\.com|indeed\.com)$/;
const hostMap: Record<string, string> = { "greenhouse.io": "job-boards.greenhouse.io", "ashbyhq.com": "jobs.ashbyhq.com", "lever.co": "jobs.lever.co", "eu.lever.co": "jobs.eu.lever.co" };
const prov: Record<string, "greenhouse" | "ashby" | "lever"> = { "greenhouse.io": "greenhouse", "ashbyhq.com": "ashby", "lever.co": "lever", "eu.lever.co": "lever" };
const boards = new Set<string>();
for (const line of readFileSync(`${FC}/exa-results.jsonl`, "utf8").split("\n")) {
  if (!line) continue;
  for (const [site, token] of (JSON.parse(line).boards as [string, string][])) if (prov[site] && /^[a-z0-9][a-z0-9-]{0,62}$/.test(token)) boards.add(`${site}|${token}`);
}
const out = `${FC}/verify-exa.jsonl`;
const done = new Set(existsSync(out) ? readFileSync(out, "utf8").trim().split("\n").filter(Boolean).map(l => { const d = JSON.parse(l); return `${d.site}|${d.token}`; }) : []);
const queue = [...boards].filter(key => !done.has(key));
console.log("exa boards", boards.size, "todo", queue.length);
let n = 0;
await Promise.all(Array.from({ length: Number(process.env.CONC ?? 4) }, async () => {
  for (let key = queue.shift(); key; key = queue.shift()) {
    const [site, token] = key.split("|");
    const target = { provider: prov[site], token, boardUrl: `https://${hostMap[site]}/${token}` };
    let rec: Record<string, unknown> = { site, token };
    try {
      const probe = await readDiscoveryBoard(target, { io });
      if (probe.status !== "found") rec = { ...rec, state: probe.status, reason: (probe as { reason?: string }).reason };
      else {
        const ev = probe.evidence;
        const hosts = [ev.website ? new URL(ev.website).hostname : "", ...ev.jobHosts].filter(h => h && !ATS.test(registrableDomain(h)));
        const domain = hosts.length ? registrableDomain(hosts[0]) : null;
        rec = { ...rec, name: ev.name, website: ev.website, jobs: probe.jobs.length, domain };
        if (domain && ev.name) {
          const r = await createBoardProof({ target, io, deadlineMs: 30_000 })({ name: ev.name.trim(), domain }, { nameTrusted: false });
          rec = { ...rec, state: r.state, proof: (r as { proof?: string }).proof ?? null };
        } else rec = { ...rec, state: "no_domain" };
      }
    } catch (e) { rec = { ...rec, state: "error", reason: String(e).slice(0, 100) }; }
    appendFileSync(out, JSON.stringify(rec) + "\n");
    if (++n % 100 === 0) console.log(new Date().toISOString().slice(11, 19), "exa verified", n);
  }
}));
console.log("done", n);

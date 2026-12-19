import { writeFileSync } from "node:fs";
const WT = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const { EnvHttpProxyAgent, fetch: uf } = await import(`${WT}/node_modules/undici/index.js`);
const { JOB_SOURCE_USER_AGENT } = await import(`${WT}/server/jobSources/fetch.ts`);
const { createBoardProof } = await import(`${WT}/server/jobsIndex.ts`);
const { createPoliteBoardIo, createRobotsGate, createHostGuard, createHostPacer, createReadMeter } = await import(`${WT}/server/jobsIndexSweep.ts`);
const { JOBS_INDEX_SEED_BOARD_ENTRIES } = await import(`${WT}/server/jobsIndexSeedBoards.ts`);
const agent = new EnvHttpProxyAgent();
// The sweep's guarded fetch resolves DNS itself, which this sandbox's proxy does not allow: the same request, through the proxy.
const get = async (url: string, host: string) => {
  if (new URL(url).hostname !== host) return { ok: false, reason: "refused_host" } as const;
  try {
    const r = await uf(url, { dispatcher: agent, redirect: "manual", headers: { accept: "application/json, text/html, text/plain", "user-agent": JOB_SOURCE_USER_AGENT } });
    if (!r.ok) return { ok: false, reason: "http_error", status: r.status } as const;
    const text = await r.text();
    return { ok: true, text, bytes: text.length } as const;
  } catch { return { ok: false, reason: "network_error" } as const; }
};
const base = {
  text: get,
  json: async (url: string, host: string) => { const r = await get(url, host); if (!r.ok) return r; try { return { ok: true, payload: JSON.parse(r.text), bytes: r.bytes } as const; } catch { return { ok: false, reason: "invalid_json" } as const; } },
  leverPace: () => new Promise<void>(res => setTimeout(res, 1000)),
};
const meter = createReadMeter();
const guard = createHostGuard({ pace: createHostPacer(), meter });
const robots = createRobotsGate({ fetchText: (url: string, host: string) => guard.request(host, 250, () => get(url, host)) });
const io = createPolitBoardIoSafe();
function createPolitBoardIoSafe() { return createPoliteBoardIo(base, robots, guard); }
const lookup = createBoardProof({ io, deadlineMs: 120_000 });
const out: unknown[] = [];
const queue = [...JOBS_INDEX_SEED_BOARD_ENTRIES];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let entry = queue.shift(); entry; entry = queue.shift()) {
    const r = await lookup({ name: entry.name, domain: entry.domain }, { nameTrusted: true });
    out.push({ domain: entry.domain, provider: entry.board.provider, token: entry.board.token, ...r });
    if (out.length % 25 === 0) console.log(new Date().toISOString().slice(11, 19), out.length);
  }
}));
writeFileSync(`${process.env.DISCOVERY_DIR ?? WT + "/.discovery"}/polite-out.json`, JSON.stringify(out));
console.log("done", out.length, JSON.stringify(meter.totals()));

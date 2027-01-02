import { fetchAshbyJobBoard } from "./server/jobSources/ashby";
(async () => {
  for (const token of ["infinite", "replit"]) {
    const r: any = await fetchAshbyJobBoard({ provider: "ashby", boardToken: token });
    console.log(token, JSON.stringify({ ok: r.ok, reason: r.reason, status: r.status, jobs: r.jobs?.length, bytes: r.bytes, message: r.message }));
  }
})().catch(e => { console.error("probe error:", e?.message ?? e); process.exit(1); });

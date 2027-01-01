import { fetchAshbyJobBoard } from "./server/jobSources/ashby";
import { fetchGreenhouseJobBoard } from "./server/jobSources/greenhouse";
const tokens = ["confluent","coursera","deel","highspot","infinite","loom","magic-patterns","spendesk","spotify","swiftsku","treasury-prime"];
(async () => {
  for (const token of tokens) {
    const out: string[] = [];
    for (const provider of ["ashby","greenhouse"] as const) {
      try {
        const r: any = provider === "ashby"
          ? await fetchAshbyJobBoard({ provider: "ashby", boardToken: token })
          : await fetchGreenhouseJobBoard({ provider: "greenhouse", boardToken: token });
        out.push(`${provider}:${r.ok ? `ok/${r.jobs?.length ?? 0}` : `fail/${r.reason ?? r.status ?? "?"}`}`);
      } catch (e: any) { out.push(`${provider}:throw/${String(e?.message ?? e).slice(0,40)}`); }
    }
    console.log(token.padEnd(16), out.join("  "));
  }
})();

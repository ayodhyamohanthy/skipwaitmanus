import { fetchGuardedJson, fetchGuardedText } from "./fetch";
import type { BoardIo } from "../discoveredJobBoards";
import { robotsAllows } from "./careerRobots";

// Shared across lookups: bound outbound work and leave one second between requests to each host.
const hosts = new Map<string, number>();
let active = 0;
export function resetCareerFetchBudget(): void { hosts.clear(); active = 0; }
export async function permittedCareerRead(io: BoardIo, url: string, format: "text" | "json") {
  const parsed = new URL(url);
  const robots = await io.text(`${parsed.origin}/robots.txt`, parsed.hostname);
  if (!robots.ok && !(robots.reason === "http_error" && robots.status === 404)) return robots;
  if (robots.ok && !robotsAllows(robots.text, parsed.pathname + parsed.search)) return { ok: false as const, reason: "refused_host" as const };
  return format === "json" ? io.json(url, parsed.hostname) : io.text(url, parsed.hostname);
}
export function pacedCareerIo(io: BoardIo): BoardIo {
  const read = async <T>(host: string, call: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    for (const [key, at] of Array.from(hosts)) if (at < now - 60_000) hosts.delete(key);
    const next = Math.max(now, hosts.get(host) ?? now);
    if (active >= 8 || hosts.size >= 500 && !hosts.has(host) || next - now > 4_000) throw new Error("career_source_busy");
    active += 1;
    hosts.set(host, next + 1_000);
    try {
      if (next > now) await new Promise(resolve => setTimeout(resolve, next - now));
      return await call();
    } finally { active -= 1; }
  };
  return {
    text: (url, host) => read(host, () => io.text(url, host)),
    json: (url, host) => read(host, () => io.json(url, host)),
    leverPace: io.leverPace,
  };
}
export const careerIo: BoardIo = pacedCareerIo({
  text: (url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: 4 * 1024 * 1024 }),
  json: (url, host) => fetchGuardedJson(url, { allowedHost: host }),
  leverPace: async () => undefined,
});

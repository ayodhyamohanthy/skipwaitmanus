import { getDomain } from "tldts";
import { fetchGuardedJson, fetchGuardedText } from "./fetch";
import type { BoardIo } from "../discoveredJobBoards";
import { robotsAllows } from "./careerRobots";
import { refusedCareerHost, type RefusedCareerHost } from "./sourceAdmission";

// Shared across lookups: bound outbound work and leave one second between requests to each host.
const hosts = new Map<string, number>();
let active = 0;
export function resetCareerFetchBudget(): void { hosts.clear(); active = 0; }
/** The most redirects one read follows, for the page and for its robots.txt alike. */
export const CAREER_READ_MAX_REDIRECTS = 3;

const siteOf = (host: string): string => getDomain(host.toLowerCase().replace(/\.$/, ""), { allowPrivateDomains: true }) ?? "";

/**
 * Where a refused redirect points, when it stays on the same site: the same registrable domain, https, no
 * credentials or port (the fetcher already refuses the rest). razorpay.com/careers -> /careers/ and microsoft.com
 * -> www.microsoft.com are followed; a redirect to any other site never is. Null otherwise.
 */
export function sameSiteRedirect(from: string, result: { ok: boolean; reason?: string; location?: string }): string | null {
  if (result.ok || result.reason !== "redirect_refused" || !result.location) return null;
  try {
    const source = new URL(from);
    const target = new URL(result.location);
    const site = siteOf(source.hostname);
    if (!site || siteOf(target.hostname) !== site || target.protocol !== "https:" || target.href === source.href) return null;
    return target.href;
  } catch {
    return null;
  }
}

/** D-1211/D-1253: a refused host answers before any io call and tells the caller's observer which entry refused it. */
function refusedRead(hostname: string, onRefused?: (entry: RefusedCareerHost) => void) {
  const entry = refusedCareerHost(hostname);
  if (!entry) return null;
  onRefused?.(entry);
  return { ok: false as const, reason: "refused_host" as const };
}

/** A site's robots.txt, following its own same-site redirects (RFC 9309 section 2.3.1.2); the rules apply to the host asked. */
async function readRobots(io: BoardIo, origin: string, onRefused?: (entry: RefusedCareerHost) => void) {
  let url = `${origin}/robots.txt`;
  // D-1211/D-1253: a refused host gets no request at all, robots.txt included, and no same-site redirect hop to one.
  const refused = refusedRead(new URL(url).hostname, onRefused);
  if (refused) return refused;
  let result = await io.text(url, new URL(url).hostname);
  for (let hop = 0; hop < CAREER_READ_MAX_REDIRECTS; hop += 1) {
    const next = sameSiteRedirect(url, result);
    if (!next) break;
    const nextHost = new URL(next).hostname;
    const refusedNext = refusedRead(nextHost, onRefused);
    if (refusedNext) return refusedNext;
    url = next;
    result = await io.text(url, nextHost);
  }
  return result;
}

/**
 * One permitted read: robots.txt first, then the page or feed. D-500 follow-up: a page read follows the site's own
 * same-site redirects (at most CAREER_READ_MAX_REDIRECTS), asking each new address through the same guarded
 * fetcher and checking that host's robots.txt again. Before this, every company whose /careers answers with a
 * redirect (a trailing slash, www, a locale) was read as having no careers page. A redirected page carries
 * `finalUrl`, the address its links are relative to. A redirect to another site is never followed: the failure
 * keeps its `location`, so a caller may recognise a known careers board in it.
 */
export async function permittedCareerRead(io: BoardIo, url: string, format: "text" | "json", onRefused?: (entry: RefusedCareerHost) => void) {
  let current = url;
  for (let hop = 0; ; hop += 1) {
    const parsed = new URL(current);
    // D-1211/D-1253: consult the refusal list once here so every caller inherits it, before robots.txt or any page.
    const refused = refusedRead(parsed.hostname, onRefused);
    if (refused) return refused;
    const robots = await readRobots(io, parsed.origin, onRefused);
    if (!robots.ok && !(robots.reason === "http_error" && robots.status === 404)) return robots;
    if (robots.ok && !robotsAllows(robots.text, parsed.pathname + parsed.search)) return { ok: false as const, reason: "refused_host" as const };
    if (format === "json") return io.json(current, parsed.hostname);
    const page = await io.text(current, parsed.hostname);
    const next = hop < CAREER_READ_MAX_REDIRECTS ? sameSiteRedirect(current, page) : null;
    if (!next) return page.ok && current !== url ? { ...page, finalUrl: current } : page;
    current = next;
  }
}
/**
 * JOBS-careers-page-per-org (D-1127, 24 Dec 2026): the per-host interval is a politeness default, not a hard limit.
 * Every caller keeps one request per second unless it says otherwise; only a per-org board reading its own sitemap
 * on its own host asks for the faster interval, and that path drops back to the default on a 429 or a challenge.
 */
export function pacedCareerIo(io: BoardIo, opts: { intervalMs?: number } = {}): BoardIo {
  const intervalMs = opts.intervalMs ?? 1_000;
  const read = async <T>(host: string, call: () => Promise<T>): Promise<T> => {
    const now = Date.now();
    for (const [key, at] of Array.from(hosts)) if (at < now - 60_000) hosts.delete(key);
    const next = Math.max(now, hosts.get(host) ?? now);
    if (active >= 8 || hosts.size >= 500 && !hosts.has(host) || next - now > 4_000) throw new Error("career_source_busy");
    active += 1;
    hosts.set(host, next + intervalMs);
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
export const PER_ORG_READ_INTERVAL_MS = 500;

/** The per-org board reader: two requests a second on the board's own host (D-1127), same fetchers and robots. */
export const perOrgCareerIo: BoardIo = pacedCareerIo({
  text: (url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: 4 * 1024 * 1024 }),
  json: (url, host) => fetchGuardedJson(url, { allowedHost: host }),
  leverPace: async () => undefined,
}, { intervalMs: PER_ORG_READ_INTERVAL_MS });

export const careerIo: BoardIo = pacedCareerIo({
  text: (url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: 4 * 1024 * 1024 }),
  json: (url, host) => fetchGuardedJson(url, { allowedHost: host }),
  leverPace: async () => undefined,
});

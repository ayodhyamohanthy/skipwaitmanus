// SEARCH-worldwide-company-jobs (D-423): read one public, keyless careers board and the evidence
// that says whose board it is. Greenhouse names its board in its API; Ashby and Lever name the
// company and its website on the board's own public page. Every provider answer is Zod-validated,
// every request goes through the guarded fetch (one allowlisted host, no redirects, timeout, cap).
// SmartRecruiters is not read: its API's robots.txt disallows every crawler but LinkedIn's.
import { z } from "zod";
import type { DiscoveredJobProvider } from "../shared/discoveredJobs";
import { fetchGuardedJson, fetchGuardedText, type GuardedFetchResult, type GuardedTextResult } from "./jobSources/fetch";
import { parseGreenhouseJobs, type NormalizedCatalogJob } from "./jobSources/greenhouse";
import { parseAshbyJobs } from "./jobSources/ashby";
import { parseLeverJobs, waitLeverCrawlDelay } from "./jobSources/lever";
import { careerIo } from "./jobSources/careerRead";
import { isSourceAdmitted } from "./jobSources/sourceAdmission";
import { secondRouteBoardIo } from "./jobSources/secondRoute";
import { readAshbyPageBoard, readGreenhousePageBoard, readLeverPageBoard, type PageBoardResult } from "./jobSources/providerPageFallback";

export const BOARD_PAGE_MAX_BYTES = 4 * 1024 * 1024;

/** The I/O a probe needs; tests inject it, production uses the guarded fetchers. */
export type BoardIo = {
  json(url: string, host: string): Promise<GuardedFetchResult>;
  text(url: string, host: string): Promise<GuardedTextResult>;
  /** Lever's robots.txt asks for one second between requests (shared with the catalog sync). */
  leverPace(): Promise<void>;
  /** Extra sources have their own shared host pacing and outbound budget. */
  careerIo?: BoardIo;
};

export const guardedBoardIo: BoardIo = {
  json: (url, host) => fetchGuardedJson(url, { allowedHost: host }),
  text: (url, host) => fetchGuardedText(url, { allowedHost: host, maxBytes: BOARD_PAGE_MAX_BYTES }),
  leverPace: () => waitLeverCrawlDelay(),
  careerIo,
};

/** What the board says about itself: its company name, its website, and the hosts its job links use. */
export type BoardEvidence = { name?: string; website?: string; jobHosts: string[] };
export type BoardProbe =
  | { status: "found"; provider: DiscoveredJobProvider; boardUrl: string; jobs: NormalizedCatalogJob[]; evidence: BoardEvidence; officialLink?: boolean }
  | { status: "absent" }
  | { status: "failed"; reason: string };
export type BoardTarget = { provider: DiscoveredJobProvider; token: string; region?: "eu" };

/** A board slug, never a URL: anything else is refused before a request is made. */
export const BOARD_TOKEN = /^[a-z0-9][a-z0-9-]{0,62}$/;

const absentOrFailed = (res: { ok: false; reason: string; status?: number }): BoardProbe =>
  res.reason === "http_error" && res.status === 404 ? { status: "absent" } : { status: "failed", reason: res.reason };

const jobHostsOf = (jobs: NormalizedCatalogJob[]): string[] => {
  const hosts = new Set<string>();
  for (const job of jobs) {
    try { hosts.add(new URL(job.applyUrl).hostname.toLowerCase()); } catch { /* the job is dropped later */ }
  }
  return Array.from(hosts);
};

function parseJobs(parse: (payload: unknown) => NormalizedCatalogJob[], payload: unknown): NormalizedCatalogJob[] | null {
  try { return parse(payload); } catch { return null; }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", apos: "'" };
const decodeEntities = (value: string) => value.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, name: string) => ENTITIES[name] ?? "");

/** Ashby's hosted page embeds its organisation: { name, publicWebsite, hostedJobsPageSlug }. */
export function ashbyPageEvidence(html: string, token: string): { name?: string; website?: string } {
  const start = html.indexOf("\"organization\":{");
  if (start < 0) return {};
  const block = html.slice(start, start + 4_000);
  const read = (key: string) => {
    const match = new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.){1,500}")`).exec(block);
    if (!match) return undefined;
    try { return z.string().parse(JSON.parse(match[1])); } catch { return undefined; }
  };
  // The organisation must be this board's: its own slug, never another embedded organisation.
  if (read("hostedJobsPageSlug")?.toLowerCase() !== token.toLowerCase()) return {};
  return { name: read("name"), website: read("publicWebsite") };
}

/** Lever's hosted page names the company in its title and links its website as "<Company> Home Page". */
export function leverPageEvidence(html: string): { name?: string; website?: string } {
  const home = /<a href="(https?:\/\/[^"]{1,500})">([^<]{1,200}?) Home Page<\/a>/.exec(html);
  const title = /<title>([^<]{1,200})<\/title>/.exec(html);
  return {
    name: home ? decodeEntities(home[2]).trim() : title ? decodeEntities(title[1]).trim() : undefined,
    website: home ? decodeEntities(home[1]) : undefined,
  };
}

const greenhouseBoardSchema = z.object({ name: z.string().max(300) });

function pageProbe(
  provider: "greenhouse" | "ashby" | "lever",
  boardUrl: string,
  page: Extract<PageBoardResult, { ok: true }>,
): BoardProbe {
  return {
    status: "found", provider, boardUrl, jobs: page.jobs,
    evidence: {
      ...(page.name ? { name: page.name } : {}),
      ...(page.website ? { website: page.website } : {}),
      jobHosts: jobHostsOf(page.jobs),
    },
  };
}

async function probeGreenhouse(io: BoardIo, token: string): Promise<BoardProbe> {
  const host = "boards-api.greenhouse.io";
  const pageIo = io === guardedBoardIo ? secondRouteBoardIo() : io;
  const board = await io.json(`https://${host}/v1/boards/${token}`, host);
  if (!board.ok) {
    const page = await readGreenhousePageBoard(pageIo, token);
    return page.ok ? pageProbe("greenhouse", `https://job-boards.greenhouse.io/${token}`, page) : absentOrFailed(board);
  }
  const meta = greenhouseBoardSchema.safeParse(board.payload);
  if (!meta.success) {
    const page = await readGreenhousePageBoard(pageIo, token);
    return page.ok ? pageProbe("greenhouse", `https://job-boards.greenhouse.io/${token}`, page) : { status: "failed", reason: "invalid_payload" };
  }
  const list = await io.json(`https://${host}/v1/boards/${token}/jobs`, host);
  if (!list.ok) {
    const page = await readGreenhousePageBoard(pageIo, token);
    return page.ok ? pageProbe("greenhouse", `https://job-boards.greenhouse.io/${token}`, page) : absentOrFailed(list);
  }
  const jobs = parseJobs(parseGreenhouseJobs, list.payload);
  if (!jobs) {
    const page = await readGreenhousePageBoard(pageIo, token);
    return page.ok ? pageProbe("greenhouse", `https://job-boards.greenhouse.io/${token}`, page) : { status: "failed", reason: "invalid_payload" };
  }
  return { status: "found", provider: "greenhouse", boardUrl: `https://job-boards.greenhouse.io/${token}`, jobs, evidence: { name: meta.data.name, jobHosts: jobHostsOf(jobs) } };
}

async function probeAshby(io: BoardIo, token: string): Promise<BoardProbe> {
  const pageIo = io === guardedBoardIo ? secondRouteBoardIo() : io;
  const list = await io.json(`https://api.ashbyhq.com/posting-api/job-board/${token}`, "api.ashbyhq.com");
  if (!list.ok) {
    const page = await readAshbyPageBoard(pageIo, token);
    return page.ok ? pageProbe("ashby", `https://jobs.ashbyhq.com/${token}`, page) : absentOrFailed(list);
  }
  const jobs = parseJobs(parseAshbyJobs, list.payload);
  if (!jobs) {
    const page = await readAshbyPageBoard(pageIo, token);
    return page.ok ? pageProbe("ashby", `https://jobs.ashbyhq.com/${token}`, page) : { status: "failed", reason: "invalid_payload" };
  }
  const boardUrl = `https://jobs.ashbyhq.com/${token}`;
  const page = await io.text(boardUrl, "jobs.ashbyhq.com");
  if (!page.ok) return { status: "failed", reason: `evidence_${page.reason}` };
  return { status: "found", provider: "ashby", boardUrl, jobs, evidence: { ...ashbyPageEvidence(page.text, token), jobHosts: jobHostsOf(jobs) } };
}

async function probeLever(io: BoardIo, token: string, region?: "eu"): Promise<BoardProbe> {
  const api = region === "eu" ? "api.eu.lever.co" : "api.lever.co";
  const site = region === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co";
  const paced = (base: BoardIo): BoardIo => ({
    json: async (url, host) => { await base.leverPace(); return base.json(url, host); },
    text: async (url, host) => { await base.leverPace(); return base.text(url, host); },
    leverPace: base.leverPace,
  });
  const pageIo = io === guardedBoardIo ? secondRouteBoardIo() : paced(io);
  await io.leverPace();
  const list = await io.json(`https://${api}/v0/postings/${token}?mode=json`, api);
  if (!list.ok) {
    const page = await readLeverPageBoard(pageIo, token, region);
    return page.ok ? pageProbe("lever", `https://${site}/${token}`, page) : absentOrFailed(list);
  }
  const jobs = parseJobs(parseLeverJobs, list.payload);
  if (!jobs) {
    const page = await readLeverPageBoard(pageIo, token, region);
    return page.ok ? pageProbe("lever", `https://${site}/${token}`, page) : { status: "failed", reason: "invalid_payload" };
  }
  const boardUrl = `https://${site}/${token}`;
  await io.leverPace();
  const page = await io.text(boardUrl, site);
  if (!page.ok) return { status: "failed", reason: `evidence_${page.reason}` };
  return { status: "found", provider: "lever", boardUrl, jobs, evidence: { ...leverPageEvidence(page.text), jobHosts: jobHostsOf(jobs) } };
}

/** Read one board. A missing board is "absent"; any other failure is "failed" (never read as absent). */
export async function probeBoard(io: BoardIo, target: BoardTarget): Promise<BoardProbe> {
  if (!BOARD_TOKEN.test(target.token)) return { status: "failed", reason: "invalid_input" };
  // D-524: an unadmitted provider is denied before any provider I/O.
  if (!isSourceAdmitted(target.provider)) return { status: "failed", reason: "invalid_input" };
  try {
    if (target.provider === "greenhouse") return await probeGreenhouse(io, target.token);
    if (target.provider === "ashby") return await probeAshby(io, target.token);
    if (target.provider === "lever") return await probeLever(io, target.token, target.region);
    return { status: "failed", reason: "invalid_input" };
  } catch {
    return { status: "failed", reason: "network_error" };
  }
}

// Second-route readers (D-609): each provider's public board page, read only through the same D-452 (4)
// rules as its primary feed (robots.txt, one request at a time per host, the crawler user-agent, cap).
// Every page reader returns a complete list or fails: a partial or unreadable page never replaces a good list.
import { z } from "zod";
import type { BoardIo } from "../discoveredJobBoards";
import { permittedCareerRead } from "./careerRead";
import { parseCareerPage, pageName } from "./careerPage";
import { careerJob, type CareerBoard } from "./careerJson";
import {
  catalogEmploymentTypeFromSource, parseGreenhouseLocation,
  type FetchJobBoardResult, type NormalizedCatalogJob,
} from "./greenhouse";
import { plainTextSnippet } from "./plainText";

export type PageFailure = { ok: false; reason: string; status?: number };
export type PageBoardResult =
  | { ok: true; jobs: NormalizedCatalogJob[]; bytes: number; name?: string; website?: string }
  | PageFailure;
export type CareerPageResult = { ok: true; board: CareerBoard; bytes: number } | PageFailure;

type PermittedPage = { ok: true; text: string; bytes: number; finalUrl: string } | PageFailure;

function failureOf(result: { reason: string; status?: number }): PageFailure {
  return { ok: false, reason: result.reason, ...(typeof result.status === "number" ? { status: result.status } : {}) };
}

async function readPermittedPage(io: BoardIo, url: string): Promise<PermittedPage> {
  let response: Awaited<ReturnType<typeof permittedCareerRead>>;
  try { response = await permittedCareerRead(io, url, "text"); } catch { return { ok: false, reason: "network_error" }; }
  if (!response.ok) return failureOf(response);
  if (!("text" in response)) return { ok: false, reason: "invalid_payload" };
  return {
    ok: true, text: response.text, bytes: response.bytes,
    finalUrl: "finalUrl" in response && typeof response.finalUrl === "string" ? response.finalUrl : url,
  };
}

/** Extracts the JSON object/array assigned to a page global such as window.__remixContext (bounded HTML). */
function assignedJson(html: string, marker: string): unknown {
  const markerAt = html.indexOf(marker);
  if (markerAt < 0) return undefined;
  let cursor = html.indexOf("=", markerAt + marker.length);
  if (cursor < 0) return undefined;
  cursor += 1;
  while (cursor < html.length && /\s/.test(html[cursor] ?? "")) cursor += 1;
  const start = cursor;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (; cursor < html.length; cursor += 1) {
    const char = html[cursor] ?? "";
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") inString = false;
      continue;
    }
    if (char === "\"") { inString = true; continue; }
    if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") {
      depth -= 1;
      if (depth === 0) {
        try { return JSON.parse(html.slice(start, cursor + 1)); } catch { return undefined; }
      }
    }
  }
  return undefined;
}

const HTML_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: "\"", "#39": "'", apos: "'", "#x27": "'", nbsp: "\u00a0",
};

function decodeHtml(value: string): string {
  // One pass only, so an encoded entity such as &amp;lt; is never decoded twice.
  return value.replace(/&(amp|lt|gt|quot|#39|apos|#x27|nbsp);/g, (match, name: string) => HTML_ENTITIES[name] ?? match);
}

function stripTags(value: string): string {
  return decodeHtml(value.replace(/<[^>]*>/g, " ")).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function uniqueJobs(jobs: NormalizedCatalogJob[]): NormalizedCatalogJob[] | null {
  const ids = new Set<string>();
  for (const job of jobs) {
    if (!job.externalId || ids.has(job.externalId)) return null;
    ids.add(job.externalId);
  }
  return jobs;
}

// ---------------------------------------------------------------- Greenhouse public board page

const greenhouseDepartmentSchema = z.union([
  z.object({ name: z.string().nullable().optional() }).passthrough(),
  z.string(),
  z.null(),
]);
const greenhousePageJobSchema = z.object({
  id: z.union([z.number().int().positive(), z.string().min(1)]),
  title: z.string().min(1),
  absolute_url: z.string().url(),
  location: z.string().nullable().optional(),
  published_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
  department: greenhouseDepartmentSchema.optional(),
}).passthrough();
const greenhouseJobPostsSchema = z.object({
  count: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  total_pages: z.number().int().nonnegative(),
  data: z.array(greenhousePageJobSchema),
}).passthrough();
const greenhouseContextSchema = z.object({
  state: z.object({
    loaderData: z.record(z.string(), z.object({ jobPosts: greenhouseJobPostsSchema.optional() }).passthrough()),
  }),
});

function parseGreenhousePage(html: string, pageUrl: string): (Omit<Extract<PageBoardResult, { ok: true }>, "bytes" | "name" | "website"> & { page: number; totalPages: number; total: number }) | PageFailure {
  const raw = assignedJson(html, "window.__remixContext");
  if (raw !== undefined) {
    const parsed = greenhouseContextSchema.safeParse(raw);
    if (parsed.success) {
      const entry = Object.values(parsed.data.state.loaderData).find(value => value.jobPosts);
      const posts = entry?.jobPosts;
      if (posts) {
        if (posts.data.length !== posts.count) return { ok: false, reason: "incomplete_career_feed" };
        const jobs = posts.data.map(job => {
          const department = typeof job.department === "string" ? job.department : job.department?.name ?? null;
          return careerJob({
            id: String(job.id), title: job.title, url: job.absolute_url, location: job.location ?? null,
            department, date: job.published_at ?? job.updated_at ?? null,
          });
        });
        return { ok: true, jobs, page: posts.page, totalPages: posts.total_pages, total: posts.total };
      }
    }
  }
  try {
    const board = parseCareerPage(html, pageUrl, Date.now());
    if (board.jobs.length > 0) return { ok: true, jobs: board.jobs, page: 1, totalPages: 1, total: board.jobs.length };
  } catch { /* fall through to a failed read */ }
  return { ok: false, reason: "incomplete_career_feed" };
}

export async function readGreenhousePageBoard(io: BoardIo, token: string): Promise<PageBoardResult> {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(token)) return { ok: false, reason: "invalid_input" };
  const base = `https://job-boards.greenhouse.io/${encodeURIComponent(token)}`;
  const first = await readPermittedPage(io, base);
  if (!first.ok) return first;
  const firstPage = parseGreenhousePage(first.text, first.finalUrl);
  if (!firstPage.ok) return firstPage;
  if (firstPage.totalPages > 200) return { ok: false, reason: "over_cap" };
  if (firstPage.totalPages > 0 && firstPage.page !== 1) return { ok: false, reason: "incomplete_career_feed" };
  if (firstPage.jobs.length === 0) return { ok: false, reason: "incomplete_career_feed" };
  const jobs = uniqueJobs([...firstPage.jobs]);
  if (!jobs) return { ok: false, reason: "invalid_payload" };
  let bytes = first.bytes;
  for (let pageNumber = 2; pageNumber <= firstPage.totalPages; pageNumber += 1) {
    const next = await readPermittedPage(io, `${base}?page=${pageNumber}`);
    if (!next.ok) return next;
    const parsed = parseGreenhousePage(next.text, next.finalUrl);
    if (!parsed.ok) return parsed;
    if (parsed.page !== pageNumber || parsed.totalPages !== firstPage.totalPages || parsed.total !== firstPage.total) {
      return { ok: false, reason: "incomplete_career_feed" };
    }
    for (const job of parsed.jobs) {
      if (jobs.some(existing => existing.externalId === job.externalId)) return { ok: false, reason: "invalid_payload" };
      jobs.push(job);
    }
    bytes += next.bytes;
  }
  if (jobs.length !== firstPage.total) return { ok: false, reason: "incomplete_career_feed" };
  const name = pageName(first.text);
  return { ok: true, jobs, bytes, ...(name ? { name } : {}) };
}

// ---------------------------------------------------------------- Ashby public board page

const ashbySecondaryLocationSchema = z.object({ locationName: z.string().nullable().optional() }).passthrough();
const ashbyPagePostingSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  teamId: z.string().nullable().optional(),
  locationName: z.string().nullable().optional(),
  workplaceType: z.string().nullable().optional(),
  employmentType: z.string().nullable().optional(),
  secondaryLocations: z.array(ashbySecondaryLocationSchema).nullable().optional(),
}).passthrough();
const ashbyAppSchema = z.object({
  organization: z.object({
    name: z.string().max(300).nullable().optional(),
    publicWebsite: z.string().nullable().optional(),
    hostedJobsPageSlug: z.string().nullable().optional(),
  }).passthrough().optional(),
  jobBoard: z.object({
    teams: z.array(z.object({ id: z.string().min(1), name: z.string().nullable().optional() }).passthrough()).nullable().optional(),
    jobPostings: z.array(ashbyPagePostingSchema).nullable().optional(),
  }).passthrough().optional(),
}).passthrough();

export function parseAshbyBoardPage(html: string, token: string, pageUrl: string): PageBoardResult {
  const raw = assignedJson(html, "window.__appData");
  const parsed = ashbyAppSchema.safeParse(raw);
  if (parsed.success && parsed.data.jobBoard?.jobPostings) {
    const postings = parsed.data.jobBoard.jobPostings;
    if (postings.length === 0) return { ok: false, reason: "incomplete_career_feed" };
    const teams = new Map<string, string>();
    for (const team of parsed.data.jobBoard.teams ?? []) if (team.name) teams.set(team.id, team.name);
    const jobs: NormalizedCatalogJob[] = postings.map(job => {
      const rawLocation = job.locationName ?? null;
      const primary = parseGreenhouseLocation(rawLocation);
      const wp = (job.workplaceType ?? "").toLowerCase();
      let workMode = primary.workMode;
      if (wp.includes("hybrid")) workMode = "hybrid";
      else if (wp.includes("remote")) workMode = "remote";
      else if (wp.includes("onsite") || wp.includes("on-site")) workMode = "onsite";
      const locations = [...primary.locations];
      for (const secondary of job.secondaryLocations ?? []) {
        if (!secondary.locationName) continue;
        for (const loc of parseGreenhouseLocation(secondary.locationName).locations) if (!locations.includes(loc)) locations.push(loc);
      }
      if (locations.length === 0 && workMode === "remote") locations.push("Remote");
      const employmentType = catalogEmploymentTypeFromSource(job.employmentType);
      return {
        externalId: job.id,
        title: plainTextSnippet(job.title, 300),
        rawLocation,
        locations,
        workMode,
        department: job.teamId ? teams.get(job.teamId) ?? null : null,
        applyUrl: `https://jobs.ashbyhq.com/${encodeURIComponent(token)}/${encodeURIComponent(job.id)}`,
        snippet: "",
        publishedAt: null,
        ...(employmentType ? { employmentType } : {}),
      };
    });
    const complete = uniqueJobs(jobs);
    if (!complete) return { ok: false, reason: "invalid_payload" };
    const organization = parsed.data.organization;
    const ownOrganization = organization?.hostedJobsPageSlug?.toLowerCase() === token.toLowerCase();
    const name = ownOrganization ? organization?.name ?? pageName(html) : pageName(html);
    const website = ownOrganization ? organization?.publicWebsite ?? undefined : undefined;
    return { ok: true, jobs: complete, bytes: html.length, ...(name ? { name } : {}), ...(website ? { website } : {}) };
  }
  try {
    const board = parseCareerPage(html, pageUrl, Date.now());
    if (board.jobs.length > 0) {
      const complete = uniqueJobs(board.jobs);
      if (!complete) return { ok: false, reason: "invalid_payload" };
      return { ok: true, jobs: complete, bytes: html.length, ...(board.name ? { name: board.name } : {}), ...(board.website ? { website: board.website } : {}) };
    }
  } catch { /* fall through */ }
  return { ok: false, reason: "incomplete_career_feed" };
}

export async function readAshbyPageBoard(io: BoardIo, token: string): Promise<PageBoardResult> {
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(token)) return { ok: false, reason: "invalid_input" };
  const url = `https://jobs.ashbyhq.com/${encodeURIComponent(token)}`;
  const page = await readPermittedPage(io, url);
  if (!page.ok) return page;
  return parseAshbyBoardPage(page.text, token, page.finalUrl);
}

// ---------------------------------------------------------------- Lever public board page

function leverPageEvidence(html: string): { name?: string; website?: string } {
  const home = /<a href="(https?:\/\/[^"]{1,500})">([^<]{1,200}?) Home Page<\/a>/.exec(html);
  const title = /<title>([^<]{1,200})<\/title>/.exec(html);
  return {
    name: home ? decodeHtml(home[2]).trim() : title ? decodeHtml(title[1]).trim() : undefined,
    website: home ? decodeHtml(home[1]) : undefined,
  };
}

function attrOf(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(tag);
  return match?.[1];
}

export function parseLeverBoardPage(html: string, pageUrl: string): PageBoardResult {
  const starts = Array.from(html.matchAll(/<div\b[^>]*data-qa-posting-id="([^"]+)"[^>]*>/gi));
  const jobs: NormalizedCatalogJob[] = [];
  if (starts.length > 0) {
    for (let index = 0; index < starts.length; index += 1) {
      const start = starts[index];
      if (!start) continue;
      const id = start[1] ?? "";
      const end = starts[index + 1]?.index ?? html.length;
      const chunk = html.slice((start.index ?? 0) + start[0].length, end);
      const titleMatch = /data-qa="posting-name"[^>]*>([\s\S]*?)<\/h5>/i.exec(chunk);
      const linkTag = Array.from(chunk.matchAll(/<a\b[^>]*>/gi)).map(tag => tag[0]).find(tag => /posting-title/i.test(tag));
      const url = linkTag ? attrOf(linkTag, "href") : undefined;
      if (!id || !titleMatch || !url) return { ok: false, reason: "incomplete_career_feed" };
      let workplace = "";
      let commitment = "";
      let location = "";
      let team = "";
      for (const span of Array.from(chunk.matchAll(/<span\b([^>]*)>([\s\S]*?)<\/span>/gi))) {
        const tag = span[1] ?? "";
        const classes = attrOf(tag, "class") ?? "";
        const text = stripTags(span[2] ?? "");
        if (/workplace/i.test(classes)) workplace = text;
        else if (/commitment/i.test(classes)) commitment = text;
        else if (/sort-by-location|small-category-label location/i.test(classes)) location = text;
        else if (/sort-by-team|department/i.test(classes)) team = text;
      }
      jobs.push(careerJob({
        id, title: stripTags(titleMatch[1] ?? ""), url: decodeHtml(url),
        location: location || undefined, mode: workplace || undefined,
        employmentType: commitment || undefined, department: team || undefined,
      }));
    }
    const complete = uniqueJobs(jobs);
    if (!complete) return { ok: false, reason: "invalid_payload" };
    return { ok: true, jobs: complete, bytes: html.length, ...leverPageEvidence(html) };
  }
  try {
    const board = parseCareerPage(html, pageUrl, Date.now());
    if (board.jobs.length > 0) {
      const complete = uniqueJobs(board.jobs);
      if (!complete) return { ok: false, reason: "invalid_payload" };
      return { ok: true, jobs: complete, bytes: html.length, ...(board.name ? { name: board.name } : {}), ...(board.website ? { website: board.website } : {}) };
    }
  } catch { /* fall through */ }
  return { ok: false, reason: "incomplete_career_feed" };
}

export async function readLeverPageBoard(io: BoardIo, token: string, region?: "eu"): Promise<PageBoardResult> {
  if (!/^[a-z0-9][a-z0-9.-]*$/i.test(token)) return { ok: false, reason: "invalid_input" };
  const site = region === "eu" ? "jobs.eu.lever.co" : "jobs.lever.co";
  const url = `https://${site}/${encodeURIComponent(token)}`;
  const page = await readPermittedPage(io, url);
  if (!page.ok) return page;
  return parseLeverBoardPage(page.text, page.finalUrl);
}

// ---------------------------------------------------------------- shared career page (Workable, Recruitee, Personio, Teamtailor)

export async function readCareerPageBoard(io: BoardIo, boardUrl: string): Promise<CareerPageResult> {
  const page = await readPermittedPage(io, boardUrl);
  if (!page.ok) return page;
  let board: CareerBoard;
  try {
    board = parseCareerPage(page.text, page.finalUrl, Date.now());
  } catch {
    return { ok: false, reason: "invalid_payload" };
  }
  if (board.jobs.length === 0) return { ok: false, reason: "incomplete_career_feed" };
  const complete = uniqueJobs(board.jobs);
  if (!complete) return { ok: false, reason: "invalid_payload" };
  return { ok: true, board: { ...board, jobs: complete }, bytes: page.bytes };
}

export function toFetchFailure(result: PageFailure): Extract<FetchJobBoardResult, { ok: false }> {
  switch (result.reason) {
    case "invalid_input":
    case "refused_host":
    case "redirect_refused":
    case "http_error":
    case "over_cap":
    case "invalid_json":
    case "network_error":
    case "unsafe_destination":
    case "invalid_payload":
      return { ok: false, reason: result.reason, ...(typeof result.status === "number" ? { status: result.status } : {}) };
    default:
      return { ok: false, reason: "invalid_payload" };
  }
}

export function isThrottleOrRefusal(result: PageFailure): boolean {
  return result.reason === "http_error" && (result.status === 403 || result.status === 429);
}

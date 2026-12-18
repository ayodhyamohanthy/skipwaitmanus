// JOBS-sources-open-lists (D-609, packet docs/plans/JOBS-engine.md §3.15): the monthly open-list input.
// Reads an openly licensed ATS board directory (StoreSignal ATS job boards directory, CC BY 4.0, and any
// other openly licensed board list with the same columns), keeps the boards on the permitted systems the
// D-570 seed can record (Greenhouse, Ashby, Lever), and ties each board to the official domain its own
// board evidence names before it may be recorded. Pure parsing/filtering lives here so the runner
// (scripts/jobs-discovery/open-lists.mts) and the tests share one contract.
import { JOBS_INDEX_BOARD_TOKEN, type JobsIndexCandidate } from "../../shared/jobsIndex";
import { boardProof, type JobsIndexProof } from "../../server/jobsIndex";
import { registrableDomain } from "../../server/discoveredCompanyJobs";
import type { BoardEvidence } from "../../server/discoveredJobBoards";

/** The licence asks for this credit wherever the list is used (D-609, §3.15). */
export const STORESIGNAL_CREDIT = {
  name: "StoreSignal ATS job boards directory",
  url: "https://github.com/storesignalhq/ats-job-boards",
  license: "CC BY 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
} as const;

export const STORESIGNAL_CREDIT_LINE =
  `Source: ${STORESIGNAL_CREDIT.name} (${STORESIGNAL_CREDIT.url}), ${STORESIGNAL_CREDIT.license} (${STORESIGNAL_CREDIT.licenseUrl}).`;

/** The systems the D-570 recorded seed can hold (server/jobsIndexSeedBoards.ts). */
export const OPEN_LIST_PERMITTED_SYSTEMS = ["greenhouse", "ashby", "lever"] as const;
export type OpenListSystem = (typeof OPEN_LIST_PERMITTED_SYSTEMS)[number];

/** §3.8: a board over 1,500 open jobs waits until a person has looked at it. */
export const OPEN_LIST_MAX_OPEN_JOBS = 1500;

/** Job-board vendors and shared hosts: never a company's own official domain. */
export const OPEN_LIST_EXCLUDED_DOMAINS = [
  "ashbyhq.com", "greenhouse.io", "lever.co", "workable.com", "recruitee.com", "personio.de", "personio.com",
  "teamtailor.com", "rippling.com", "smartrecruiters.com", "bamboohr.com", "breezy.hr", "pinpointhq.com",
  "notion.site", "github.io", "webflow.io", "wixsite.com", "squarespace.com", "wordpress.com", "godaddysites.com",
  "linkedin.com", "indeed.com", "glassdoor.com", "naukri.com", "jobgether.com", "welcometothejungle.com", "levertest.com",
] as const;

/** §3.8: job aggregators, job sites, staffing and recruiting firms, and test boards are left out. */
const EXCLUDED_NAME = /\b(staffing|recruit(?:ing|ment|er|ers)?|talent|headhunt(?:ing|er)?|manpower|outsourc(?:ing|ed)?|placement|employment agency|job board|job posts?|jobs? board|test board|dummy|sample)\b/i;

export type OpenListBoardRow = {
  readonly ats: string;
  readonly slug: string;
  readonly companyName: string;
  readonly openJobs: number;
  readonly boardUrl: string;
  readonly apiUrl: string;
};

export type OpenListCandidate = OpenListBoardRow & { readonly system: OpenListSystem };

export type OpenListProvenEntry = {
  readonly name: string;
  readonly domain: string;
  readonly board: { readonly provider: OpenListSystem; readonly token: string };
  readonly openJobs: number;
  readonly proof: JobsIndexProof;
};

/** RFC 4180 CSV rows (quoted fields may hold commas, quotes and newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 1; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') { quoted = true; continue; }
    if (ch === ",") { row.push(field); field = ""; continue; }
    if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field); field = "";
      if (row.some(cell => cell !== "")) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  row.push(field);
  if (row.some(cell => cell !== "")) rows.push(row);
  return rows;
}

const REQUIRED_COLUMNS = ["ats", "slug", "company_name", "open_jobs", "board_url", "api_url"] as const;

/** Parse a StoreSignal-shaped board list (header row + one row per board). Unknown columns are ignored. */
export function parseOpenListCsv(csvText: string): OpenListBoardRow[] {
  const [header, ...body] = parseCsv(csvText);
  if (!header) throw new Error("open-list CSV is empty");
  const index = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]));
  for (const column of REQUIRED_COLUMNS) {
    if (!index.has(column)) throw new Error(`open-list CSV is missing column ${column}`);
  }
  const cell = (row: string[], column: (typeof REQUIRED_COLUMNS)[number]) => (row[index.get(column) ?? -1] ?? "").trim();
  const rows: OpenListBoardRow[] = [];
  for (const row of body) {
    const ats = cell(row, "ats").toLowerCase();
    const slug = cell(row, "slug");
    const openJobs = Number(cell(row, "open_jobs"));
    if (!ats || !slug || !Number.isFinite(openJobs) || openJobs < 0) continue;
    rows.push({
      ats, slug, companyName: cell(row, "company_name"), openJobs: Math.floor(openJobs),
      boardUrl: cell(row, "board_url"), apiUrl: cell(row, "api_url"),
    });
  }
  return rows;
}

export function normalizeCompanyName(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

/** The board's own name without the board-page decorations ("Careers at X", "X Careers", "X - LinkedIn"). */
export function cleanBoardName(name: string): string {
  const cleaned = name
    .replace(/^\s*careers\s+at\s+/i, "")
    .replace(/\s*(?:careers?|career\s+opportunities|career\s+site|job\s+board)\s*$/i, "")
    .replace(/\s*-\s*linkedin\s*$/i, "")
    .replace(/\s*\(production\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || name.trim();
}

export function isExcludedOpenListName(name: string): boolean {
  return EXCLUDED_NAME.test(name);
}

export function isExcludedOpenListDomain(domain: string): boolean {
  const host = domain.toLowerCase().replace(/\.$/, "");
  const registrable = registrableDomain(host);
  if (!registrable) return true;
  return OPEN_LIST_EXCLUDED_DOMAINS.some(excluded => host === excluded || host.endsWith(`.${excluded}`) || registrable === excluded || registrable.endsWith(`.${excluded}`));
}

export type OpenListExisting = {
  readonly boards: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
  readonly domains: ReadonlySet<string>;
};

export function openListExisting(seed: readonly { name: string; domain: string }[], boards: readonly { board: { provider: string; token: string } }[]): OpenListExisting {
  return {
    boards: new Set(boards.map(entry => `${entry.board.provider}:${entry.board.token}`)),
    names: new Set(seed.map(entry => normalizeCompanyName(entry.name)).filter(Boolean)),
    domains: new Set(seed.map(entry => registrableDomain(entry.domain)).filter(Boolean)),
  };
}

/**
 * The boards this month's run may prove: permitted systems, a valid seed token, not already recorded,
 * not a staffing/aggregator/test board, and not over the 1,500-job review cap. Most open jobs first.
 */
export function openListCandidates(rows: readonly OpenListBoardRow[], existing: OpenListExisting): OpenListCandidate[] {
  const seen = new Set<string>();
  const candidates: OpenListCandidate[] = [];
  for (const row of rows) {
    if (!(OPEN_LIST_PERMITTED_SYSTEMS as readonly string[]).includes(row.ats)) continue;
    if (!JOBS_INDEX_BOARD_TOKEN.test(row.slug)) continue;
    if (row.openJobs > OPEN_LIST_MAX_OPEN_JOBS) continue;
    if (isExcludedOpenListName(row.companyName) || isExcludedOpenListName(row.slug.replace(/[-_]+/g, " "))) continue;
    const key = `${row.ats}:${row.slug}`;
    if (seen.has(key) || existing.boards.has(key)) continue;
    if (row.companyName && existing.names.has(normalizeCompanyName(row.companyName))) continue;
    seen.add(key);
    candidates.push({ ...row, system: row.ats as OpenListSystem });
  }
  return candidates.sort((a, b) => b.openJobs - a.openJobs || a.system.localeCompare(b.system) || a.slug.localeCompare(b.slug));
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try { return new URL(url).hostname.toLowerCase(); } catch { return undefined; }
}

/** The company website the board's own page names (Greenhouse board page JSON: orgUrl or logo href). */
export function greenhousePageWebsite(html: string): string | undefined {
  const orgUrl = /"orgUrl"\s*:\s*"((?:[^"\\]|\\.){1,500})"/.exec(html)?.[1];
  if (orgUrl) {
    try { return JSON.parse(`"${orgUrl}"`) as string; } catch { /* fall through */ }
  }
  const logo = /"logo"\s*:\s*\{\s*"href"\s*:\s*"((?:[^"\\]|\\.){1,500})"/.exec(html)?.[1];
  if (logo) {
    try { return JSON.parse(`"${logo}"`) as string; } catch { /* fall through */ }
  }
  return undefined;
}

/**
 * The official website the board's own evidence names: the board page's website (Ashby/Lever), a job
 * link on the company's own host (Greenhouse), or the Greenhouse board page's orgUrl/logo link.
 */
export function boardWebsiteFromEvidence(evidence: BoardEvidence, pageHtml?: string): string | undefined {
  const candidates: string[] = [];
  if (evidence.website) candidates.push(evidence.website);
  for (const host of evidence.jobHosts) candidates.push(`https://${host}`);
  if (pageHtml) {
    const fromPage = greenhousePageWebsite(pageHtml);
    if (fromPage) candidates.push(fromPage);
  }
  for (const url of candidates) {
    const host = hostOf(url);
    if (!host) continue;
    const domain = registrableDomain(host);
    if (!domain || isExcludedOpenListDomain(domain)) continue;
    return url;
  }
  return undefined;
}

/**
 * Tie one board to the domain its own evidence names (D-570 proof, "domain" arm only) and return the
 * recordable seed entry, or null when the evidence names no official domain or the proof does not hold.
 */
export function provenOpenListEntry(input: {
  provider: OpenListSystem;
  token: string;
  openJobs: number;
  csvName?: string;
  evidence: BoardEvidence;
  pageHtml?: string;
}): OpenListProvenEntry | null {
  const website = boardWebsiteFromEvidence(input.evidence, input.pageHtml);
  if (!website) return null;
  const domain = registrableDomain(hostOf(website) ?? "");
  if (!domain || isExcludedOpenListDomain(domain)) return null;
  const name = cleanBoardName((input.evidence.name ?? input.csvName ?? "").trim());
  if (!name) return null;
  const candidate: JobsIndexCandidate = { name, domain };
  const proof = boardProof({ ...input.evidence, website }, input.token, candidate);
  if (proof !== "domain") return null;
  return { name, domain, board: { provider: input.provider, token: input.token }, openJobs: input.openJobs, proof };
}

/** Keep one entry per registrable domain and per normalized name, against the existing seed and the run. */
export function dedupeProvenEntries(entries: readonly OpenListProvenEntry[], existing: OpenListExisting): OpenListProvenEntry[] {
  const domains = new Set(existing.domains);
  const names = new Set(existing.names);
  const kept: OpenListProvenEntry[] = [];
  for (const entry of entries) {
    const domain = registrableDomain(entry.domain);
    const name = normalizeCompanyName(entry.name);
    if (!domain || !name || domains.has(domain) || names.has(name)) continue;
    domains.add(domain);
    names.add(name);
    kept.push(entry);
  }
  return kept;
}

/** One line for server/jobsIndexSeedBoards.ts. */
export function openListEntryLine(entry: OpenListProvenEntry): string {
  return `  { name: ${JSON.stringify(entry.name)}, domain: ${JSON.stringify(entry.domain)}, board: { provider: ${JSON.stringify(entry.board.provider)}, token: ${JSON.stringify(entry.board.token)} } },`;
}

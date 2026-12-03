// SEARCH-jobs-index (D-432 (3)): the worldwide jobs index contract. A company whose public
// Greenhouse, Ashby or Lever board passes the D-424 (3) ownership proof joins the directory from its
// official domain (D-423) with one machine-verified job source; the existing catalog sync then fills
// catalogJobs, so a job-title search reaches those jobs. Background only: a page view never crawls.
// Off until its release check; nothing here names a person, a query or an account.
import { z } from "zod";
import { discoveredCompanySchema } from "./companies";

/** Off: the sweep returns "flag_off" before it reads a candidate or contacts a board. */
export const JOBS_INDEX_ENABLED = false;
/** New companies (verified sources) the index may add per UTC day, counted from durable audit rows. */
export const JOBS_INDEX_DAILY_ADDITION_LIMIT = 200;
/** Candidates one run may read from its sources, and the most it may report as processed. */
export const JOBS_INDEX_CANDIDATE_LIMIT = 200;
/** Boards checked per hourly run, so a run stays short and never delays the jobs after it. */
export const JOBS_INDEX_RUN_CHECK_LIMIT = 20;
/** Companies probed at once; each provider host is also paced on its own. */
export const JOBS_INDEX_CONCURRENCY = 3;
/** A run starts no new check after this long. */
export const JOBS_INDEX_RUN_BUDGET_MS = 2 * 60_000;
/** One company's whole proof (every board read) must finish within this, or nothing is written. */
export const JOBS_INDEX_CANDIDATE_DEADLINE_MS = 45_000;
/** Search picks from the last 30 days rank first. */
export const JOBS_INDEX_REACH_DAYS = 30;
/** A company whose boards answered and proved nothing is not re-read for 30 days. */
export const JOBS_INDEX_RECHECK_NOT_PROVEN_DAYS = 30;
/** A company whose boards could not be read is tried again the next day. */
export const JOBS_INDEX_RECHECK_UNAVAILABLE_DAYS = 1;
/** Machine marker carried in the source's evidence URL fragment (no new column, D-432 (3)). */
export const JOBS_INDEX_EVIDENCE_MARKER = "skipwait-jobs-index-proof-v1";
/** Audit actions (operationalActivityLogs): a company the index admitted (D-423 writes, system actor), one per
 * verified source added (the daily cap counts these), and one per checked company (the re-check cache). */
export const JOBS_INDEX_COMPANY_ADDED_ACTION = "jobs_index.company_added";
export const JOBS_INDEX_SOURCE_ADDED_ACTION = "jobs_index.source_added";
export const JOBS_INDEX_CHECKED_ACTION = "jobs_index.checked";

export const JOBS_INDEX_PROVIDERS = ["greenhouse", "ashby", "lever"] as const;
export const jobsIndexProviderSchema = z.enum(JOBS_INDEX_PROVIDERS);
export type JobsIndexProvider = z.infer<typeof jobsIndexProviderSchema>;

/** The public board page each provider serves, the only hosts an evidence URL may name. */
export const JOBS_INDEX_BOARD_HOSTS: Readonly<Record<JobsIndexProvider, readonly string[]>> = {
  greenhouse: ["job-boards.greenhouse.io"],
  ashby: ["jobs.ashbyhq.com"],
  lever: ["jobs.lever.co", "jobs.eu.lever.co"],
};

/** A board slug, never a URL (the same shape server/discoveredJobBoards.ts reads). */
export const JOBS_INDEX_BOARD_TOKEN = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Special-use names (RFC 2606, RFC 6761 and friends) are never a company's official domain. */
const RESERVED_TLDS = new Set(["test", "example", "invalid", "localhost", "local", "internal", "onion", "arpa"]);
export const jobsIndexDomainSchema = discoveredCompanySchema.shape.domain
  .refine(domain => !RESERVED_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1)), "Use a real official domain");

/** A company to check: its name and official domain only. No query, account or person. */
export const jobsIndexCandidateSchema = z.strictObject({
  name: z.string().trim().min(1).max(160),
  domain: jobsIndexDomainSchema,
});
export type JobsIndexCandidate = z.infer<typeof jobsIndexCandidateSchema>;

/** Where a candidate came from, in priority order (D-432 (3), ruling Dec 3). */
export const JOBS_INDEX_ORIGINS = ["reach", "suggestion", "directory", "seed"] as const;
export const jobsIndexOriginSchema = z.enum(JOBS_INDEX_ORIGINS);
export type JobsIndexOrigin = z.infer<typeof jobsIndexOriginSchema>;

/** The board page URL a proven board is known by, with the machine marker as its fragment. */
export function jobsIndexEvidenceUrl(boardUrl: string): string {
  return `${boardUrl}#${JOBS_INDEX_EVIDENCE_MARKER}`;
}

/** One verified source to register: provider, slug, and the board page that proved it. */
export const jobsIndexBoardSourceSchema = z.strictObject({
  provider: jobsIndexProviderSchema,
  boardToken: z.string().regex(JOBS_INDEX_BOARD_TOKEN),
  evidenceUrl: z.string().max(2048),
}).superRefine((source, ctx) => {
  let url: URL;
  try { url = new URL(source.evidenceUrl); } catch {
    ctx.addIssue({ code: "custom", path: ["evidenceUrl"], message: "Use the board's own page" });
    return;
  }
  const sameBoard = url.protocol === "https:" && url.port === "" && url.username === "" && url.password === "" && url.search === ""
    && JOBS_INDEX_BOARD_HOSTS[source.provider].includes(url.hostname)
    && url.pathname === `/${source.boardToken}` && url.hash === `#${JOBS_INDEX_EVIDENCE_MARKER}`;
  if (!sameBoard) ctx.addIssue({ code: "custom", path: ["evidenceUrl"], message: "Use the board's own page with the index marker" });
});
export type JobsIndexBoardSource = z.infer<typeof jobsIndexBoardSourceSchema>;

/** The provider and slug a public board page names, or null when it is no supported board page. */
export function boardSourceFromUrl(provider: JobsIndexProvider, boardUrl: string): JobsIndexBoardSource | null {
  let url: URL;
  try { url = new URL(boardUrl); } catch { return null; }
  if (url.hash !== "") return null;
  const parsed = jobsIndexBoardSourceSchema.safeParse({ provider, boardToken: url.pathname.slice(1), evidenceUrl: jobsIndexEvidenceUrl(boardUrl) });
  return parsed.success ? parsed.data : null;
}

/** Every way one company's check can end. */
export const JOBS_INDEX_STATUSES = ["added", "already_indexed", "not_proven", "unavailable", "conflict", "hidden", "daily_cap"] as const;
export const jobsIndexStatusSchema = z.enum(JOBS_INDEX_STATUSES);
export type JobsIndexStatus = z.infer<typeof jobsIndexStatusSchema>;

/** One run's totals. `failed` counts store errors only; a board that could not be read is "unavailable", not a failure. */
export const jobsIndexSweepResultSchema = z.strictObject({
  processed: z.number().int().min(0).max(JOBS_INDEX_CANDIDATE_LIMIT),
  added: z.number().int().min(0),
  failed: z.number().int().min(0),
  skipped: z.enum(["flag_off", "daily_cap"]).optional(),
}).refine(result => result.added + result.failed <= result.processed, "Added and failed cannot exceed processed");
export type JobsIndexSweepResult = z.infer<typeof jobsIndexSweepResultSchema>;

/** The UTC day [start, end) a moment falls in; the daily cap counts additions inside it. */
export function utcDayBounds(nowMs: number): { start: Date; end: Date } {
  const start = new Date(nowMs);
  start.setUTCHours(0, 0, 0, 0);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

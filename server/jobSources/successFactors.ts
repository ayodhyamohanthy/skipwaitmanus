// SuccessFactors career-site adapter (issue #4408, SEARCH-jobs-successfactors). SuccessFactors serves a
// server-rendered search page: 25 rows a page, paginated by `startrow`, with the total in the pagination label.
// Deloitte India is the first employer on it (southasiacareers.deloitte.com, "Results 1 – 25 of 2487" on
// 21 Dec 2026), and Wipro, HCLTech and SAP share the platform, which is why it is a provider rather than a
// one-off scraper.
//
// Measured shape of one row (21 Dec 2026):
//   <tr class="data-row">
//     <td class="colTitle"> … <a class="jobTitle-link" href="/job/<Slug>/<JobId>/">Title</a> …
//     <td class="colLocation"> … <span class="jobLocation">Bengaluru, IN</span> …
//     <td class="colDate"> … <span class="jobDate">Dec 21, 2026</span> …
// Every row carries the same title twice (a desktop `hidden-phone` copy and a mobile `visible-phone` copy), so
// the reader takes the first of each field inside a row and never concatenates them.
import type { NormalizedCatalogJob, FetchJobBoardResult } from "./greenhouse";
import { boardCursorOffset, boardCursorValue, boardPassStartedAt } from "./boardCursor";
import { fetchGuardedText } from "./fetch";
import { isSourceAdmitted, successFactorsHostAdmitted } from "./sourceAdmission";

export const SUCCESS_FACTORS_PAGE_SIZE = 25;

/** The search URL for one page of a SuccessFactors career site. */
export function successFactorsPageUrl(origin: string, startRow: number): string {
  const base = origin.replace(/\/+$/, "");
  const row = Number.isFinite(startRow) && startRow > 0 ? Math.floor(startRow) : 0;
  return `${base}/search/?q=&startrow=${row}`;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** The text of an HTML fragment, with the entities a job title actually carries decoded. */
export function decodeHtmlText(value: string): string {
  return value
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, body: string) => {
      if (body.startsWith("#x") || body.startsWith("#X")) {
        const code = Number.parseInt(body.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      if (body.startsWith("#")) {
        const code = Number.parseInt(body.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
      }
      return ENTITIES[body.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** The portal's own total ("Results <b>1 – 25</b> of <b>2487</b>"), or null when the label is not there. */
export function successFactorsTotal(html: string): number | null {
  const match = /of\s*<b>\s*([\d,]+)\s*<\/b>/i.exec(html ?? "");
  if (!match) return null;
  const total = Number.parseInt(match[1].replace(/,/g, ""), 10);
  return Number.isFinite(total) ? total : null;
}

const ROW_START = /<tr[^>]*class="[^"]*\bdata-row\b[^"]*"[^>]*>/gi;
// The anchor's attributes come in either order on the live page (the desktop copy writes href first, the mobile
// copy writes class first), so the tag is read as attributes rather than as one fixed attribute order.
const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
const TITLE_LINK_CLASS = /\bjobTitle-link\b/;
const HREF = /\bhref\s*=\s*"([^"]+)"/i;

function titleLinkOf(row: string): { href: string; title: string } | null {
  ANCHOR.lastIndex = 0;
  for (let match = ANCHOR.exec(row); match; match = ANCHOR.exec(row)) {
    const attrs = match[1];
    if (!TITLE_LINK_CLASS.test(attrs)) continue;
    const href = HREF.exec(attrs)?.[1];
    if (!href) continue;
    return { href, title: match[2] };
  }
  return null;
}
const LOCATION = /<span[^>]*class="[^"]*\bjobLocation\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i;
const DATE = /<span[^>]*class="[^"]*\bjobDate\b[^"]*"[^>]*>([\s\S]*?)<\/span>/i;
const JOB_ID = /\/(\d+)\/?$/;

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

/** "Dec 21, 2026" as an ISO date at UTC midnight, or null when the portal shows something else. */
export function successFactorsDate(value: string | null | undefined): string | null {
  const match = /^([A-Za-z]{3})[a-z]*\s+(\d{1,2}),\s*(\d{4})$/.exec((value ?? "").trim());
  if (!match) return null;
  const month = MONTHS[match[1].toLowerCase()];
  if (!month) return null;
  const day = String(Number.parseInt(match[2], 10)).padStart(2, "0");
  return `${match[3]}-${month}-${day}T00:00:00.000Z`;
}

/**
 * One page of a SuccessFactors career site as catalog jobs. The posting's own id is the trailing numeric segment
 * of its path; a row without one is dropped rather than given a made-up id, because the id is the only thing that
 * makes a re-read idempotent.
 */
export function parseSuccessFactorsJobs(html: string, origin: string): NormalizedCatalogJob[] {
  const text = html ?? "";
  const base = origin.replace(/\/+$/, "");
  const starts: number[] = [];
  ROW_START.lastIndex = 0;
  for (let match = ROW_START.exec(text); match; match = ROW_START.exec(text)) starts.push(match.index);
  if (!starts.length) return [];

  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < starts.length; index += 1) {
    const row = text.slice(starts[index], index + 1 < starts.length ? starts[index + 1] : text.length);
    const link = titleLinkOf(row);
    if (!link) continue;
    const href = decodeHtmlText(link.href);
    const id = JOB_ID.exec(href.split("?")[0].split("#")[0])?.[1];
    if (!id || seen.has(id)) continue;
    const title = decodeHtmlText(link.title);
    if (!title) continue;
    seen.add(id);
    const rawLocation = LOCATION.exec(row)?.[1] ? decodeHtmlText(LOCATION.exec(row)![1]) : null;
    const published = DATE.exec(row)?.[1] ? successFactorsDate(decodeHtmlText(DATE.exec(row)![1])) : null;
    const applyUrl = href.startsWith("http") ? href : `${base}${href.startsWith("/") ? "" : "/"}${href}`;
    jobs.push({
      externalId: id,
      title,
      rawLocation,
      locations: rawLocation ? [rawLocation] : [],
      workMode: rawLocation && /\bremote\b/i.test(rawLocation) ? "remote" : "unknown",
      department: null,
      applyUrl,
      snippet: "",
      publishedAt: published,
    });
  }
  return jobs;
}

/**
 * The absolute ceiling one read may walk, 25 rows a page: 1,200 pages is 30,000 postings. It is a guard against a portal
 * that never stops paginating, not a truncation point (page-cap row, 22 Dec 2026; JOBS-successfactors-page-cap,
 * D-33000000000000, issue #7586): the read stops on the portal's own total, and the old cap of 60 silently truncated
 * Deloitte at 1,500 of its 2,487 India roles while the endpoint reported `complete`, so 987 postings were missing and
 * nothing said so. The largest SuccessFactors board we carry, EY at 9,842 postings (394 pages), sits far below it, so a
 * board growing past 10,000 postings no longer fails every sweep. A read that reaches the ceiling before the total still
 * fails closed (D-175).
 */
export const SUCCESS_FACTORS_MAX_PAGES = 1200;

/**
 * Pages one sweep may spend on a board, 25 rows a page: 120 pages is 3,000 postings, so EY's 394-page board drains
 * across four sweeps the way Workday's does, and the 2,487-posting Deloitte board (100 pages) still lands in one sweep.
 */
export const SUCCESS_FACTORS_SWEEP_PAGE_BUDGET = 120;

/**
 * The host a SuccessFactors source names. Its token is the tenant host itself, the same shape Teamtailor uses for a
 * board on the employer's own domain (D-1025): there is no platform-wide identifier, and the tenant is the unit of
 * admission (D-1033).
 */
export function successFactorsHostOf(token: string): string | null {
  const host = (token ?? "").trim().toLowerCase();
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? host : null;
}

/**
 * Reads a SuccessFactors career site: page after page by `startrow` until the portal's own total is reached or the
 * portal repeats a byte-identical page. A sweep that spends its page budget before the total keeps its place in the
 * row's `etag` (`cursor:<rows>@pass:<iso>`) and the next sweep resumes there, publishing nothing as whole until a pass
 * reaches the total (JOBS-successfactors-page-cap, D-33000000000000, issue #7586). A failed page, a two-changed-page
 * stop or a board bigger than the ceiling before the total is a failed read, never a shorter board (D-175). An
 * unadmitted host is refused before any request, and only the admitted host can be requested at all.
 */
export async function fetchSuccessFactorsJobBoard(
  source: { provider: string; boardToken: string; evidenceUrl?: string; etag?: string | null },
  opts: { fetchImpl?: Parameters<typeof fetchGuardedText>[1]["fetchImpl"]; maxPages?: number; pageBudget?: number; now?: () => number } = {}
): Promise<FetchJobBoardResult> {
  const host = successFactorsHostOf(source.boardToken);
  if (!host) return { ok: false, reason: "invalid_input" };
  if (!successFactorsHostAdmitted(host) || !isSourceAdmitted("successfactors", host)) return { ok: false, reason: "invalid_input" };
  const origin = `https://${host}`;
  const pages = Math.max(1, Math.min(opts.maxPages ?? SUCCESS_FACTORS_MAX_PAGES, SUCCESS_FACTORS_MAX_PAGES));
  const budget = Math.max(1, Math.min(opts.pageBudget ?? SUCCESS_FACTORS_SWEEP_PAGE_BUDGET, pages));
  // Where this read starts: at the top, or where the last sweep stopped (the row's etag carries the cursor). The pass
  // that cursor belongs to keeps its stamp across slices, so a pass that began before a posting was last seen can prove
  // it (JOBS-absence-by-pass).
  const resumeOffset = boardCursorOffset(source.etag) ?? 0;
  const firstPage = resumeOffset > 0 ? Math.floor(resumeOffset / SUCCESS_FACTORS_PAGE_SIZE) : 0;
  const resumed = firstPage > 0;
  const priorRows = firstPage * SUCCESS_FACTORS_PAGE_SIZE;
  const passStartedAt = boardPassStartedAt(source.etag) ?? new Date(opts.now?.() ?? Date.now());
  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  let bytes = 0;
  let total: number | null = null;
  // A page that adds nothing new ends the read - unless the page itself changed. Startrow paging over a list that
  // shifts between requests (postings added or withdrawn while we walk it) can serve a page we have already seen,
  // and stopping there left Deloitte 131 postings short of the portal's own total on 22 Dec 2026. A portal that
  // ignores startrow answers every page with the same bytes, and that still stops at once.
  let repeatedPage = "";
  let stalePages = 0;
  let complete = false;
  let stoppedForShift = false;
  let lastPage = firstPage - 1;
  for (let spent = 0; spent < budget; spent += 1) {
    const page = firstPage + spent;
    if (page >= pages) break;
    lastPage = page;
    const read = await fetchGuardedText(successFactorsPageUrl(origin, page * SUCCESS_FACTORS_PAGE_SIZE), {
      allowedHost: [host], maxBytes: 2 * 1024 * 1024, fetchImpl: opts.fetchImpl,
    });
    // A failed page is a failed read, not a shorter board: the rows read so far are never returned as complete.
    if (!read.ok) return { ok: false, reason: read.reason };
    bytes += read.bytes;
    if (total === null) total = successFactorsTotal(read.text);
    const fresh = parseSuccessFactorsJobs(read.text, origin).filter(job => !seen.has(job.externalId));
    for (const job of fresh) { seen.add(job.externalId); jobs.push(job); }
    if (!fresh.length) {
      // A portal that ignores startrow repeats the same bytes: that natural end is a complete read.
      if (read.text === repeatedPage) { complete = true; break; }
      stalePages += 1;
      if (stalePages >= 2) { stoppedForShift = true; break; }
    } else {
      stalePages = 0;
    }
    repeatedPage = read.text;
    // The rows collected across this pass are this slice's plus the rows the earlier slices covered (resumeOffset is
    // always a page boundary the reader wrote itself): a fresh read compares its own count, exactly as before, and a
    // resumed slice adds what the cursor already covered.
    if (total !== null && priorRows + jobs.length >= total) { complete = true; break; }
  }
  if (complete) {
    // A resumed read that reaches the end is the last slice of a pass: the pass completes, but the slice never closes
    // a posting it could not have seen (JOBS-accumulate); only a fresh read that reached the end in one pass is whole.
    return { ok: true, notModified: false, jobs, bytes, etag: null, whole: !resumed, passComplete: true, ...(total === null ? {} : { total }) };
  }
  // A two-changed-page stop or a read with no portal total before the end cannot say where it is: a failed read (D-175).
  if (stoppedForShift || total === null) return { ok: false, reason: "invalid_payload" };
  const nextPage = lastPage + 1;
  // The ceiling itself was reached before the portal's total: a board bigger than the ceiling is not carried shorter.
  if (nextPage >= pages) return { ok: false, reason: "invalid_payload" };
  // The sweep's page budget ran out before the total: keep the place in the row's etag and let the next sweep carry on.
  return {
    ok: true, notModified: false, jobs, bytes,
    etag: boardCursorValue(nextPage * SUCCESS_FACTORS_PAGE_SIZE, passStartedAt),
    whole: false, total,
  };
}

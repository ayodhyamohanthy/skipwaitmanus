// JOBS-numbered-pages (D-612, D-443): the server-rendered /jobs HTML for crawlers and agents — the same
// 50-role page, total count and numbered page links the app shows, as real anchors a plain fetch can follow.
import { jobPath } from "./jobPath";
import {
  buildJobsResultsSearch, jobsResultsPagination, jobsResultsPageHref, JOBS_RESULTS_PAGE_SIZE, locatedJobsNoMatchSentence,
  type JobsResultsFilters, type JobsResultsJob, type JobsResultsResponse,
} from "./jobsResults";
import { searchListUpdatedLabel } from "./search";

const SITE = "https://skipwait.me";
export const JOBS_LIST_TITLE = "Browse roles worth a referral — skipwait.me";
export const JOBS_LIST_DESCRIPTION = "Search published roles, save the ones you like, and request a private referral from a verified employee at the company.";

const WORK_MODE_LABELS: Record<JobsResultsJob["workMode"], string> = { onsite: "On-site", hybrid: "Hybrid", remote: "Remote", unknown: "Work mode not specified" };
const EMPLOYMENT_TYPE_LABELS: Record<NonNullable<JobsResultsJob["employmentType"]>, string> = {
  full_time: "Full-time", part_time: "Part-time", contract: "Contract", temporary: "Temporary", internship: "Internship",
};

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
/** JSON inside <script> must not be able to close the tag (same escapes as shared/companySeoHtml.ts). */
const safeJson = (value: unknown): string => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => ({ "<": "\\u003c", ">": "\\u003e", "&": "\\u0026", "\u2028": "\\u2028", "\u2029": "\\u2029" })[character] ?? character);

function dayOf(value: string | null | undefined): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
}

/** Self-canonical address for a numbered page: /jobs for page 1, /jobs?page=<n> after it. */
export function jobsListCanonicalUrl(page: number): string {
  return page > 1 ? `${SITE}/jobs?page=${page}` : `${SITE}/jobs`;
}

export function jobsListPaginationMarkup(pagination: ReturnType<typeof jobsResultsPagination>, filters: JobsResultsFilters, selectedId: number | null): string {
  if (pagination.lastPage <= 1) return "";
  const href = (page: number) => escapeHtml(jobsResultsPageHref(filters, page, selectedId));
  const parts: string[] = [];
  if (pagination.previous !== null) parts.push(`<a href="${href(pagination.previous)}" rel="prev" aria-label="Previous page">Previous</a>`);
  for (const item of pagination.items) {
    if (item.kind === "ellipsis") { parts.push(`<span aria-hidden="true">…</span>`); continue; }
    const current = item.page === pagination.page;
    parts.push(`<a href="${href(item.page)}" aria-label="Page ${item.page}"${current ? ' aria-current="page"' : ""}>${item.page}</a>`);
  }
  if (pagination.next !== null) parts.push(`<a href="${href(pagination.next)}" rel="next" aria-label="Next page">Next</a>`);
  return `<nav aria-label="Job results pages">${parts.join(" ")}</nav>`;
}

/** ItemList of this page's roles, each pointing at its server-rendered job page. */
export function jobsListJsonLd(response: JobsResultsResponse, page: number): Record<string, unknown> {
  const offset = (page - 1) * JOBS_RESULTS_PAGE_SIZE;
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Jobs on skipwait.me",
    url: jobsListCanonicalUrl(page),
    numberOfItems: response.total,
    itemListElement: response.jobs.map((job, index) => ({
      "@type": "ListItem",
      position: offset + index + 1,
      url: `${SITE}${jobPath(job)}`,
      name: `${job.title} at ${job.companyName}`,
    })),
  };
}

/** D-755/D-452 (8): the list's newest source fetch time beside the count; nothing when the API gives no time. */
function updatedMarkup(updatedAt: string | undefined, now: Date): string {
  const label = searchListUpdatedLabel(updatedAt, now);
  if (!updatedAt || !label) return "";
  return ` <time datetime="${escapeHtml(updatedAt)}">${escapeHtml(label)}</time>`;
}

export function jobsListMarkup(response: JobsResultsResponse, filters: JobsResultsFilters, selectedId: number | null, page: number, now: Date = new Date()): string {
  const pagination = jobsResultsPagination(page, response.total);
  // D-1029: a loc link is a ranked place; a strict location filter wins whenever both are present.
  const rankedPlace = filters.location !== undefined ? undefined : filters.loc;
  const rankedTotal = rankedPlace !== undefined ? response.locationTotal : undefined;
  const count = rankedPlace !== undefined && rankedTotal !== undefined
    ? `<p role="status"><strong>${rankedTotal.toLocaleString("en-US")}</strong> in ${escapeHtml(rankedPlace)} · <strong>${response.total.toLocaleString("en-US")}</strong> across all locations${updatedMarkup(response.updatedAt, now)}</p>`
    : `<p role="status"><strong>${response.total.toLocaleString("en-US")}</strong> ${response.total === 1 ? "job matches" : "jobs match"} this search.${updatedMarkup(response.updatedAt, now)}</p>`;
  const roleItem = (job: JobsResultsJob) => {
    const company = `<a href="/explore/${encodeURIComponent(job.companySlug)}">${escapeHtml(job.companyName)}</a>`;
    const where = job.locations.length ? job.locations.join(" · ") : "Location not specified";
    const facts = [where, job.workMode !== "unknown" ? WORK_MODE_LABELS[job.workMode] : null, job.employmentType ? EMPLOYMENT_TYPE_LABELS[job.employmentType] : null].filter(Boolean).join(" · ");
    const posted = dayOf(job.publishedAt);
    return `<li><a href="${escapeHtml(jobPath(job))}">${escapeHtml(job.title)}</a> — ${company} · ${escapeHtml(facts)}${posted ? ` · Posted <time datetime="${escapeHtml(posted)}">${escapeHtml(posted)}</time>` : ""}</li>`;
  };
  const list = (jobs: JobsResultsJob[]) => `<ul aria-label="Job results">${jobs.map(roleItem).join("")}</ul>`;
  let body: string;
  if (response.total === 0) body = `<p>No jobs match this search.</p>`;
  else if (rankedPlace !== undefined && rankedTotal !== undefined) {
    const here = response.jobs.filter(job => job.locationMatch === true);
    const elsewhere = response.jobs.filter(job => !here.includes(job));
    body = (here.length > 0
      ? `<h2>Matching jobs in ${escapeHtml(rankedPlace)}</h2>${list(here)}`
      : `<p>${escapeHtml(locatedJobsNoMatchSentence(rankedPlace, rankedTotal, elsewhere.length > 0))}</p>`)
      + (elsewhere.length > 0 ? `<h2>Matching jobs in other locations</h2>${list(elsewhere)}` : "");
  } else body = list(response.jobs);
  return `<main data-skipwait-snapshot="jobs">`
    + `<h1>Browse roles worth a referral.</h1>`
    + `<p>Search published roles, save the ones you like, and request a private referral from a verified employee at the company. Referrers stay anonymous.</p>`
    + count
    + body
    + jobsListPaginationMarkup(pagination, filters, selectedId)
    + `<p><a href="/start">Request a referral for a role link you already have</a> · <a href="/explore">Explore companies</a></p>`
    + `</main>`;
}

/** Rewrite the app shell head for the /jobs list: title, description, self-canonical and social tags. */
function rewriteJobsListHead(shell: string, page: number): string | null {
  if (!/<div id="root">\s*<\/div>/.test(shell) || !/<title>[^<]*<\/title>/.test(shell)) return null;
  const canonical = jobsListCanonicalUrl(page);
  const title = escapeHtml(JOBS_LIST_TITLE);
  const description = escapeHtml(JOBS_LIST_DESCRIPTION);
  return shell
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`)
    .replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${escapeHtml(canonical)}" />`)
    .replace(/<meta property="og:title" content="[^"]*"\s*\/?>/, () => `<meta property="og:title" content="${title}" />`)
    .replace(/<meta property="og:description" content="[^"]*"\s*\/?>/, () => `<meta property="og:description" content="${description}" />`)
    .replace(/<meta property="og:url" content="[^"]*"\s*\/?>/, () => `<meta property="og:url" content="${escapeHtml(canonical)}" />`)
    .replace(/<meta name="twitter:title" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:title" content="${title}" />`)
    .replace(/<meta name="twitter:description" content="[^"]*"\s*\/?>/, () => `<meta name="twitter:description" content="${description}" />`);
}

/** Rewrite the app shell for the /jobs list: title, description, self-canonical, social tags, body and ItemList data. */
export function renderJobsListPage(shell: string, response: JobsResultsResponse, filters: JobsResultsFilters, selectedId: number | null, page: number, now: Date = new Date()): string | null {
  const rewritten = rewriteJobsListHead(shell, page);
  if (rewritten === null) return null;
  return rewritten
    .replace(/<div id="root">\s*<\/div>/, () => `<div id="root">${jobsListMarkup(response, filters, selectedId, page, now)}</div>`)
    .replace("</head>", () => `<script type="application/ld+json" data-skipwait-jsonld="jobs-list">${safeJson(jobsListJsonLd(response, page))}</script></head>`)
    .replace("</body>", () => `${jobsPageSeedScript(response, filters, page)}</body>`);
}

/**
 * JOBS-page-seed (23 Dec 2026): the page-1 answer the worker already fetched, so the app paints those rows
 * instead of fetching the same page a second time. `key` is exactly the request the client would make for the
 * same page, so a seeded answer is only ever used when it answers that request; a location default, a typed
 * place or any other difference makes the keys differ and the client fetches as it always did.
 */
export function jobsPageSeedKey(filters: JobsResultsFilters, page: number): string {
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  params.set("offset", String((Math.max(1, page) - 1) * JOBS_RESULTS_PAGE_SIZE));
  return `/api/jobs/results?${params.toString()}`;
}

export function jobsPageSeedScript(response: JobsResultsResponse, filters: JobsResultsFilters, page: number): string {
  return `<script type="application/json" data-skipwait-jobs-seed="1">${safeJson({ key: jobsPageSeedKey(filters, page), response })}</script>`;
}

export type JobsListShellParts = { readonly head: string; readonly tail: string };
export type JobsListStreamParts = { readonly head: string; readonly body: string };

const MODULE_SCRIPT_TYPE = /\btype="module"/i;
const MODULE_SCRIPT_SRC = /\bsrc="([^"]*)"/i;
const ENTRY_MODULE_SRC = /^\/assets\/[A-Za-z0-9_-][A-Za-z0-9._-]*\.js$/;

/** D-925: the shell's app entry module URL when it names exactly one same-origin asset, or null. */
export function streamedEntryModule(shell: string): string | null {
  const sources: string[] = [];
  const tagPattern = /<script\b[^>]*>/gi;
  let match = tagPattern.exec(shell);
  while (match !== null) {
    const tag = match[0];
    if (MODULE_SCRIPT_TYPE.test(tag)) {
      const src = MODULE_SCRIPT_SRC.exec(tag)?.[1];
      if (src !== undefined) sources.push(src);
    }
    match = tagPattern.exec(shell);
  }
  const [only, ...rest] = sources;
  return only !== undefined && rest.length === 0 && ENTRY_MODULE_SRC.test(only) ? only : null;
}

/**
 * D-925 (Refs #3633): module scripts run only after the document has been parsed, and the streamed
 * /jobs response stays open until /api/jobs/results answers (up to the 2.5 s read timeout and its
 * 6 s retry). This inline classic script in the first chunk starts the same app entry module as soon
 * as its graph loads, so React mounts and the primary action becomes usable while the API is still
 * pending. The deferred module tag later resolves to the already-evaluated module and runs it once.
 */
export function streamEntryStartScript(shell: string): string {
  const entry = streamedEntryModule(shell);
  return entry === null ? "" : `<script>import(${JSON.stringify(entry)});</script>`;
}

/**
 * Split the rewritten /jobs shell at the empty #root: the head chunk (through the opening root tag)
 * can be sent immediately, and the tail closes the document after the list is injected.
 */
export function splitJobsListShell(shell: string, page: number): JobsListShellParts | null {
  const rewritten = rewriteJobsListHead(shell, page);
  if (rewritten === null) return null;
  const match = /<div id="root">\s*<\/div>/.exec(rewritten);
  if (!match) return null;
  return {
    head: `${rewritten.slice(0, match.index)}${streamEntryStartScript(rewritten)}<div id="root">`,
    tail: rewritten.slice(match.index + match[0].length),
  };
}

/**
 * The streamed /jobs page: the shell head is sent first, then the server-rendered list, the closing
 * root, the ItemList JSON-LD and the shell tail. The cleanup script removes the injected list if the
 * app has already mounted into #root (React replaces it when it mounts later).
 */
export function renderJobsListStream(shell: string, response: JobsResultsResponse, filters: JobsResultsFilters, selectedId: number | null, page: number, now: Date = new Date()): JobsListStreamParts | null {
  const parts = splitJobsListShell(shell, page);
  if (parts === null) return null;
  const cleanup = `<script>(function(){var r=document.getElementById("root");var s=r&&r.querySelector('[data-skipwait-snapshot="jobs"]');if(s&&r.childNodes.length>1)s.remove();})();</script>`;
  return {
    head: parts.head,
    body: `${jobsListMarkup(response, filters, selectedId, page, now)}</div>${cleanup}<script type="application/ld+json" data-skipwait-jsonld="jobs-list">${safeJson(jobsListJsonLd(response, page))}</script>${jobsPageSeedScript(response, filters, page)}${parts.tail}`,
  };
}

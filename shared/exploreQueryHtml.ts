// AGENT-READ-explore-query (D-443, D-1392): the /explore?q= answer as escaped plain HTML for crawlers, agents
// and LLMs that do not run JavaScript. Every fact comes from the public /api/search answer; an unknown shape
// or missing snapshot anchor returns null so the caller can serve today's page.
import type { SearchCompanyHit, SearchJobHit, SearchResponse } from "./search";
import { SEARCH_QUERY_MAX } from "./search";

/** How many role results the server-rendered answer lists; the rest are one link away on /jobs?q=. */
export const EXPLORE_QUERY_ANSWER_LIMIT = 10;

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes every HTML-significant character before a query or API value reaches the page. */
export function escapeQueryHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
}

/** The trimmed query the search contract accepts, or null when there is nothing to answer. */
export function exploreQueryText(raw: string | null | undefined): string | null {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length === 0 || value.length > SEARCH_QUERY_MAX) return null;
  return value;
}

function companyItemMarkup(company: SearchCompanyHit): string {
  const blurb = company.blurb.trim();
  const facts = [company.industry.trim(), company.location.trim()].filter(value => value !== "");
  const functions = company.functions.map(item => item.trim()).filter(value => value !== "");
  const parts = [`<li><a href="/explore/${encodeURIComponent(company.slug)}">${escapeQueryHtml(company.name)}</a>`];
  if (blurb !== "") parts.push(`<p>${escapeQueryHtml(blurb)}</p>`);
  if (facts.length > 0) parts.push(`<p>${facts.map(escapeQueryHtml).join(" · ")}</p>`);
  if (functions.length > 0) parts.push(`<p>Functions: ${functions.map(escapeQueryHtml).join(", ")}</p>`);
  parts.push("</li>");
  return parts.join("");
}

function jobItemMarkup(job: SearchJobHit): string {
  return `<li><a href="/explore/${encodeURIComponent(job.companySlug)}">${escapeQueryHtml(job.title)} at ${escapeQueryHtml(job.companyName)}</a></li>`;
}

/**
 * The answer section from a /api/search response: the company facts and a link to its page, or the top role
 * results with their company links and a link to /jobs?q=. Null for a shape the page does not answer.
 */
export function exploreQueryAnswerMarkup(answer: SearchResponse): string | null {
  const query = exploreQueryText(answer.query);
  if (query === null) return null;
  if (answer.kind === "company-name") {
    if (answer.companies.length === 0) return null;
    const items = answer.companies.map(companyItemMarkup).join("");
    return `<section data-testid="explore-query-answer" aria-label="Search results"><h2>Search results for &quot;${escapeQueryHtml(query)}&quot;</h2><ul>${items}</ul></section>`;
  }
  if (answer.kind === "job-title") {
    if (answer.jobs.length === 0) return null;
    const top = answer.jobs.slice(0, EXPLORE_QUERY_ANSWER_LIMIT);
    const jobsHref = `/jobs?q=${encodeURIComponent(query)}`;
    return `<section data-testid="explore-query-answer" aria-label="Search results"><h2>Search results for &quot;${escapeQueryHtml(query)}&quot;</h2><ul>${top.map(jobItemMarkup).join("")}</ul><p><a href="${jobsHref}">More ${escapeQueryHtml(query)} roles</a></p></section>`;
  }
  return null;
}

function exploreQueryHead(answer: SearchResponse, query: string): { title: string; description: string } | null {
  if (answer.kind === "company-name") {
    const company = answer.companies[0];
    if (!company) return null;
    const facts = [company.industry.trim(), company.location.trim()].filter(value => value !== "").join(" · ");
    return {
      title: `${company.name} referrals — skipwait.me`,
      description: `Search results for "${query}": ${company.name}${facts !== "" ? ` — ${facts}` : ""}. See the company page on skipwait.me.`,
    };
  }
  if (answer.kind === "job-title") {
    if (answer.jobs.length === 0) return null;
    return {
      title: `${query} jobs — skipwait.me`,
      description: `Search results for "${query}": ${query} roles from companies on skipwait.me.`,
    };
  }
  return null;
}

const EXPLORE_SNAPSHOT_ANCHOR = /(<main data-skipwait-snapshot="explore">[\s\S]*?<\/ul>)/;

/**
 * Inserts the query answer into the prerendered /explore snapshot, right after its seed list, and rewrites the
 * title and meta description to name the query. The canonical stays /explore (no new indexable URL). Returns
 * null when the snapshot anchor is missing or the answer shape is unrecognised, so the caller serves today's page.
 */
export function injectExploreQueryAnswer(html: string, answer: SearchResponse, query: string): string | null {
  const markup = exploreQueryAnswerMarkup(answer);
  const head = exploreQueryHead(answer, query);
  if (markup === null || head === null) return null;
  const anchor = EXPLORE_SNAPSHOT_ANCHOR.exec(html);
  if (!anchor) return null;
  const end = anchor.index + anchor[0].length;
  const injected = `${html.slice(0, end)}${markup}${html.slice(end)}`;
  return injected
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeQueryHtml(head.title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i, `<meta name="description" content="${escapeQueryHtml(head.description)}" />`);
}

// AGENT-READ-demand-list (D-443, D-086): the public demand list as plain HTML for agents and LLMs that do not
// run JavaScript. One renderer using shared/companyDemand.ts copy so a word never differs from the client.
import {
  DEMAND_LIST_HEADING,
  DEMAND_UNLISTED_EMPLOYEE_LINE,
  DEMAND_UNLISTED_SEEKER_LINE,
  demandCountLine,
  demandFewLine,
  type DemandListEntry,
} from "./companyDemand";

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes every HTML-significant character before a value reaches the page. */
export function escapeDemandHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
}

/** The sentence the client renders for an entry; null for "none", which is never printed. */
function demandSentence(entry: DemandListEntry): string | null {
  if (entry.demand.state === "count") return demandCountLine(entry.name, entry.demand.people);
  if (entry.demand.state === "few") return demandFewLine(entry.name);
  return null;
}

/** One help line split at its question, as the client renders it, with the instruction as the link. */
function helpLineMarkup(copy: string, href: string): string {
  const splitAt = copy.lastIndexOf("?");
  if (splitAt === -1) return `<p><a href="${href}">${escapeDemandHtml(copy)}</a></p>`;
  return `<p>${escapeDemandHtml(copy.slice(0, splitAt + 1))} <a href="${href}">${escapeDemandHtml(copy.slice(splitAt + 2))}</a></p>`;
}

/**
 * The client's demand list section as escaped HTML, in the server's order. An empty list (or one holding only
 * "none" entries) renders nothing, exactly like the client component.
 */
export function demandListMarkup(entries: readonly DemandListEntry[]): string {
  const items = entries.flatMap(entry => {
    const sentence = demandSentence(entry);
    return sentence === null
      ? []
      : [`<li><a href="/explore/${escapeDemandHtml(entry.slug)}">${escapeDemandHtml(sentence)}</a></li>`];
  });
  if (items.length === 0) return "";
  return `<section data-testid="company-demand-list" aria-label="${escapeDemandHtml(DEMAND_LIST_HEADING)}"><h2>${escapeDemandHtml(DEMAND_LIST_HEADING)}</h2><ul>${items.join("")}</ul>${helpLineMarkup(DEMAND_UNLISTED_SEEKER_LINE, "/ask")}${helpLineMarkup(DEMAND_UNLISTED_EMPLOYEE_LINE, "/refer")}</section>`;
}

const EXPLORE_SNAPSHOT_SEED_LIST = /(<main data-skipwait-snapshot="explore">[\s\S]*?<\/ul>)/;

/**
 * Inserts the demand list into the prerendered /explore document right after its seed list. Returns the page
 * unchanged when there is nothing to show, and null when the document is not the expected snapshot so the
 * caller can serve today's page.
 */
export function injectExploreDemandList(html: string, entries: readonly DemandListEntry[]): string | null {
  const markup = demandListMarkup(entries);
  if (markup === "") return html;
  const anchor = EXPLORE_SNAPSHOT_SEED_LIST.exec(html);
  if (!anchor) return null;
  const end = anchor.index + anchor[0].length;
  return `${html.slice(0, end)}${markup}${html.slice(end)}`;
}

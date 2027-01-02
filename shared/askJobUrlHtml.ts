// AGENT-READ-ask-joburl-html (D-443, D-153): the /ask?jobUrl= answer as escaped plain HTML for crawlers, agents
// and LLMs that do not run JavaScript. Every fact comes from the public POST /api/job-link/preview answer; an
// unknown shape, an unusable preview or a missing snapshot anchor returns null so the caller can serve today's page.
import { z } from "zod";

export const askJobUrlPreviewSchema = z.object({
  canonicalUrl: z.string().min(1),
  status: z.enum(["fresh", "unreachable"]),
  employerConfidence: z.enum(["verified", "direct-domain", "ambiguous", "unreachable"]),
  companyDomain: z.string().optional(),
  companyName: z.string().optional(),
  roleTitle: z.string().optional(),
  fetched: z.boolean().optional(),
  catalogListed: z.boolean().optional(),
  reason: z.string().optional(),
  recoveryAction: z.string().optional(),
});
export type AskJobUrlPreview = z.infer<typeof askJobUrlPreviewSchema>;

const HTML_ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes every HTML-significant character before a preview or link value reaches the page. */
export function escapeAskJobUrlHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => HTML_ESCAPES[character] ?? character);
}

const SAFE_CONFIDENCE: ReadonlySet<string> = new Set(["verified", "direct-domain"]);

type UsablePreview = { preview: AskJobUrlPreview; company: string; role: string };

/**
 * A preview this page may answer from: the employer is safely named (verified or direct-domain with a company
 * domain) and the answer is either a fresh posting or a catalog-listed role that is no longer reachable (which can
 * still be sent). Everything else is null so the caller serves today's page unchanged.
 */
function usablePreview(value: unknown): UsablePreview | null {
  const parsed = askJobUrlPreviewSchema.safeParse(value);
  if (!parsed.success) return null;
  const preview = parsed.data;
  if (!SAFE_CONFIDENCE.has(preview.employerConfidence)) return null;
  const domain = (preview.companyDomain ?? "").trim();
  if (domain === "") return null;
  const company = (preview.companyName ?? "").trim() || domain;
  const catalogClosed = preview.catalogListed === true && preview.status === "unreachable";
  if (preview.status !== "fresh" && !catalogClosed) return null;
  return { preview, company, role: (preview.roleTitle ?? "").trim() };
}

/** True when the preview can answer the page: a safe employer and a fresh or catalog-listed role. */
export function isUsableAskJobUrlPreview(value: unknown): boolean {
  return usablePreview(value) !== null;
}

function postingHeading(role: string, company: string): string {
  return `From the posting: ${role !== "" ? role : "a role"} at ${company}`;
}

/**
 * The answer section from a /api/job-link/preview response: the posting's role and company, the public posting
 * link, the preview's own reason and the sign-in next step. Null for a shape the page cannot answer.
 */
export function askJobUrlAnswerMarkup(value: unknown, link: string): string | null {
  const usable = usablePreview(value);
  if (usable === null) return null;
  const { preview, company, role } = usable;
  const canonical = preview.canonicalUrl.trim();
  const shownLink = typeof link === "string" && link.trim() !== "" ? link.trim() : canonical;
  const reason = (preview.reason ?? "").trim();
  const parts = [
    '<section data-testid="ask-job-url-answer" aria-label="Job link">',
    `<h2>${escapeAskJobUrlHtml(postingHeading(role, company))}</h2>`,
  ];
  if (preview.catalogListed === true && preview.status === "unreachable") {
    parts.push(`<p>This role is in the SkipWait job catalog.${reason !== "" ? ` ${escapeAskJobUrlHtml(reason)}` : ""} You can still send a referral request for it.</p>`);
  } else if (reason !== "") {
    parts.push(`<p>${escapeAskJobUrlHtml(reason)}</p>`);
  }
  parts.push(`<p><a href="${escapeAskJobUrlHtml(canonical)}" rel="nofollow noopener">${escapeAskJobUrlHtml(shownLink)}</a></p>`);
  parts.push('<p><a href="/sign-in">Sign in to ask for a referral</a></p>');
  parts.push("</section>");
  return parts.join("");
}

function postingHost(link: string): string {
  try {
    return new URL(link).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** The title and meta description naming the role and company, or null when the preview is not usable. */
export function askJobUrlHead(value: unknown, link: string): { title: string; description: string } | null {
  const usable = usablePreview(value);
  if (usable === null) return null;
  const { company, role } = usable;
  const host = postingHost(link);
  const from = host !== "" ? ` from the posting on ${host}` : "";
  const title = `${role !== "" ? role : "a role"} at ${company} — ask for a referral — skipwait.me`;
  const description = role !== ""
    ? `${role} at ${company}${from}. Ask a verified employee for a referral; your name and resume stay private until they accept.`
    : `A role at ${company}${from}. Ask a verified employee for a referral; your name and resume stay private until they accept.`;
  return { title, description };
}

const ASK_SNAPSHOT_ANCHOR = /<main data-skipwait-snapshot="ask">[\s\S]*?<\/main>/;
const TITLE_TAG = /<title>[^<]*<\/title>/;
const DESCRIPTION_META = /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i;

/**
 * Replaces the prerendered /ask snapshot's inner markup and rewrites the title and meta description. The canonical
 * stays /ask and `noindex, follow` stays untouched. Returns null when the snapshot anchor is missing or the answer
 * shape is unrecognised, so the caller serves today's page unchanged.
 */
export function injectAskJobUrlAnswer(html: string, value: unknown, link: string): string | null {
  const markup = askJobUrlAnswerMarkup(value, link);
  const head = askJobUrlHead(value, link);
  if (markup === null || head === null) return null;
  const anchor = html.match(ASK_SNAPSHOT_ANCHOR);
  if (!anchor || anchor.index === undefined) return null;
  const replaced = `${html.slice(0, anchor.index)}<main data-skipwait-snapshot="ask">${markup}</main>${html.slice(anchor.index + anchor[0].length)}`;
  return replaced
    .replace(TITLE_TAG, () => `<title>${escapeAskJobUrlHtml(head.title)}</title>`)
    .replace(DESCRIPTION_META, () => `<meta name="description" content="${escapeAskJobUrlHtml(head.description)}" />`);
}

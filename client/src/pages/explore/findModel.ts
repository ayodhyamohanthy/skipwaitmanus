// Pure helpers for Find a referral (design/goal-ui/pick/find-a-referral.*).
// D-176 (owner, Oct 24): the directory has NO availability framing - no open
// labels, chips or open-first grouping. Availability stays a server fact that
// only routes the ask after it is sent; the list is alphabetical, period.
// Money lines say what the code does (shared/moneyCopy.ts, D-063): an ask at
// a company spends a credit when a verified employee can see it, a company
// with no available employee waits for free (D-034) and holds the ask if the
// seeker has no credit then (D-047).
import type { PublicCompany } from "@shared/companies";
import { JOB_FUNCTIONS, parseJobFunction, type JobFunction } from "@shared/jobFunctions";
import { isForbiddenJobLinkHost } from "@shared/jobLinkHosts";
import { completeTargetRoleUrl, HOSTED_JOB_PLATFORMS, isValidTargetRoleUrl, jobLinkFitsCompany, TARGET_ROLE_URL_ERROR } from "@shared/referralUrl";
import { isJobsListPreview, isOwnJobPageLink, type JobLinkPreview } from "./jobLinkPrefill";

export type DirectoryFilter = { query: string; fn: JobFunction | null };
export const FILTER_FUNCTIONS: readonly JobFunction[] = JOB_FUNCTIONS;

export function companyMatches(company: PublicCompany, filter: DirectoryFilter): boolean {
  const query = filter.query.trim().toLowerCase();
  if (query && !`${company.name} ${company.industry} ${company.functions.join(" ")}`.toLowerCase().includes(query)) return false;
  if (filter.fn && !company.functions.some(label => label === filter.fn || parseJobFunction(label) === filter.fn)) return false;
  return true;
}

// PERF-explore-warm-budget: the directory sort used to compare every pair with
// localeCompare(name, "en", { sensitivity: "base" }), which builds a collator per comparison.
// Measured on 500 names: 11.80 ms per sort that way against 0.19 ms with one hoisted
// Intl.Collator carrying the same locale and options - 62x - and /explore's directory is
// larger than 500. The ordering is unchanged: same locale, same options, same defaults.
const DIRECTORY_COLLATOR = new Intl.Collator("en", { sensitivity: "base" });

export function filterCompanies(companies: readonly PublicCompany[], filter: DirectoryFilter): PublicCompany[] {
  return companies
    .filter(company => companyMatches(company, filter))
    .sort((a, b) => DIRECTORY_COLLATOR.compare(a.name, b.name));
}

export const directorySummary = (shown: readonly PublicCompany[]) => ({ total: shown.length });

/** EXPLORE-directory-chunk (D-590): the Find directory renders 24 rows at a time, so a phone page is not 41 screens tall. */
export const DIRECTORY_CHUNK_SIZE = 24;

/** The first `visibleCount` companies of the filtered directory, in order. Pure; the filtered total stays the caller's. */
export function visibleDirectoryChunk<T>(companies: readonly T[], visibleCount: number): T[] {
  return companies.slice(0, Math.max(0, Math.floor(visibleCount)));
}

export type LinkHint = { tone: "pass" | "muted"; text: string } | { tone: "error"; text: string } | null;

const possessive = (name: string) => `${name}${name.toLowerCase().endsWith("s") ? "’" : "’s"}`;
const indefiniteArticle = (name: string) => (/^[aeiou]/i.test(name.trim()) ? "an" : "a");

const hostOf = (value: string) => {
  try { return new URL(completeTargetRoleUrl(value).trim()).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; }
};

/**
 * D-781: a link on a host we never fetch (D-452 (4)) has no employer we can read,
 * so with no company selected the field says what does work instead of asking the
 * seeker to select a company that can never make it match.
 */
export const UNREADABLE_JOB_LINK_HINT = "We don’t read links from this job board, so we can’t match it to a company. Paste the company’s own careers-page link, or search the company’s name on Find and pick it there.";
/**
 * SCORECARD-ask-unlisted (owner, 21 Dec 2026): with no company picked, the field used to say
 * "Select the company listed on the job". For a company the directory does not hold there is
 * nothing to select, so that sentence sent the person to a list their employer is not on. The
 * working door is the product's own worldwide search: search the name on Find, pick the company
 * there, and that handoff asks for this link (useAskComposer's pick hint). No promise is made that
 * the link itself will match; the send still verifies the company server-side.
 */
export const UNLISTED_COMPANY_HINT = "Pick the company for this link. If it isn’t listed yet, search its name on Find, pick it there, then paste the link here.";
/** D-17100: the words /start already shows (GoalStart.tsx:230) while a lookup for the link is in flight. */
export const CHECKING_JOB_LINK_HINT = "Checking the link…";

export const UNREADABLE_JOB_LINK_FIX = "Paste a link from the company’s own careers site, or search the company’s name on Find and pick it there, then send.";

/** A valid link on a host we never fetch, with no company selected to match it to. */
export function isUnreadableJobLink(url: string, company: Pick<PublicCompany, "name" | "domains"> | null): boolean {
  if (company) return false;
  const trimmed = url.trim();
  if (!isValidTargetRoleUrl(trimmed)) return false;
  const host = hostOf(trimmed);
  return host !== null && isForbiddenJobLinkHost(host);
}

/** What the job-link field says under itself. `touched` decides whether an unfinished link is an error yet. */
export function linkHint(url: string, company: Pick<PublicCompany, "name" | "domains"> | null, touched: boolean, preview?: JobLinkPreview | null, pending = false): LinkHint {
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (!isValidTargetRoleUrl(trimmed)) return touched ? { tone: "error", text: TARGET_ROLE_URL_ERROR } : null;
  if (!company) {
    if (isUnreadableJobLink(trimmed, null)) return { tone: "error", text: UNREADABLE_JOB_LINK_HINT };
    return { tone: "muted", text: pending ? CHECKING_JOB_LINK_HINT : UNLISTED_COMPANY_HINT };
  }
  // D-9675 (ASK-jobs-list-known-employer): a jobs-list link on the company's own domain is not a posting
  // match; the jobs-list line under the field says what the link is.
  if (isJobsListPreview(preview)) return null;
  // ASK-own-job-page-link: a link to our own job page names a catalog posting, not the site, so the
  // host check below would call a Relling link "not from Relling". The posting line under the field
  // speaks, and on a company door the mismatch line blocks Send: the field adds no second verdict.
  if (isOwnJobPageLink(trimmed)) return null;
  if (!jobLinkFitsCompany(trimmed, company.domains)) return { tone: "error", text: `This link isn’t from ${company.name}. Paste a job link from ${possessive(company.name)} own careers page.` };
  const host = hostOf(trimmed);
  const onJobBoard = host !== null && HOSTED_JOB_PLATFORMS.some(domain => host === domain || host.endsWith(`.${domain}`)) && !company.domains.some(domain => host === domain || host.endsWith(`.${domain}`));
  return onJobBoard
    ? { tone: "muted", text: `We’ll check whether this job link belongs to ${indefiniteArticle(company.name)} ${company.name} role before creating your request.` }
    : { tone: "pass", text: `Matches ${possessive(company.name)} careers site` };
}

const GENERIC_SEGMENTS = new Set(["jobs", "job", "view", "careers", "career", "apply", "application", "positions", "position", "openings", "opening", "detail", "details", "en", "us", "in", "www"]);
const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPAQUE_HEX_SEGMENT = /^[0-9a-f]{16,}$/i;
const isOpaqueJobId = (segment: string) => UUID_SEGMENT.test(segment) || OPAQUE_HEX_SEGMENT.test(segment);

/**
 * A role title read from the job link the seeker pasted, for the drawer's
 * context line. It never invents one: a link with no readable slug (a numeric
 * job id, a UUID from Ashby/Lever or an opaque long hex token) returns null,
 * and the line shows the company alone.
 */
export function roleTitleFromUrl(url: string): string | null {
  let segments: string[];
  try { segments = new URL(completeTargetRoleUrl(url).trim()).pathname.split("/").map(segment => decodeURIComponent(segment)).filter(Boolean); }
  catch { return null; }
  const candidate = [...segments].reverse().find(segment => /[a-z]{2,}/i.test(segment) && !GENERIC_SEGMENTS.has(segment.toLowerCase()) && !/^\d+$/.test(segment) && !isOpaqueJobId(segment));
  if (!candidate) return null;
  const words = candidate
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  return words.map(word => (word.length <= 3 && word === word.toUpperCase() ? word : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())).join(" ").slice(0, 80);
}

/** The /api/company-referrals/quote answer: the by-level cost under V2 (D-132) and the banded allocation (D-219/D-367). */
export type AskCostQuote = {
  cost: number;
  /** Null when the server could not read the balance: the price stands, the balance line is unknown (BUG-quote-500). */
  totalAvailable: number | null;
  shortfall: number;
  level?: number;
  coverageStatus?: "covered" | "waiting_for_company_coverage";
  acceptedCost?: import("@shared/acceptedAskCost").AcceptedAskCost;
};

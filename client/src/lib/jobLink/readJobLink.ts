// LANDING-link-first (D-508): reads a pasted job link from its address alone. No request leaves
// the browser, so this answers at once and cannot be blocked by a careers site: the link itself is
// what a verified employee opens, and the employer is in the address where the address carries it.
// The server stays the authority on the employer (the ask form's preview and the send); nothing
// here is sent anywhere.
//
// A link is "ready" only when the request form itself would admit it: the tidy https link is passed
// through extensionJobUrlSchema, the rule `/ask?jobUrl=` applies (shared/extensionHandoff.ts), so
// the landing never hands over a link the next page refuses.
import { extensionJobUrlSchema } from "@shared/extensionHandoff";
import { completeTargetRoleUrl } from "@shared/referralUrl";
import { POINTED_BRANDS, brandOf, isShortLink, matchPlatform } from "./platforms";

/** The request form accepts a handed-over link up to this length (shared/extensionHandoff.ts). */
export const JOB_LINK_MAX = 2048;
/** Pasted text longer than this is not a link; nothing is parsed. */
export const JOB_LINK_INPUT_MAX = 8192;

export type JobLinkSource =
  /** The company's own site: `domain` is the host without its "careers."/"jobs." label. */
  | { kind: "company-site"; domain: string }
  /** A service hosting many employers: `handle` is this employer's name in the address, when it has one. */
  | { kind: "hosted"; platform: string; handle: string | null }
  /** A job board, form, document or post: the address does not say which employer. */
  | { kind: "board"; platform: string };

export type JobLinkRefusal =
  /** A link to SkipWait itself. */
  | "own-site"
  /** Not a public web address (a private network name, an IP address). */
  | "not-public"
  /** A link shortener: where the posting lives is hidden behind it. */
  | "short-link"
  | "too-long";

export type JobLinkReading =
  | { state: "empty" }
  /** Plain words: no link in the text at all. */
  | { state: "not-a-link"; text: string }
  | { state: "refused"; reason: JobLinkRefusal }
  | {
      state: "ready";
      /** The tidy https link carried into the request form, exactly as `/ask?jobUrl=` reads it. */
      url: string;
      host: string;
      source: JobLinkSource;
      /** False when the address looks like a careers page or a list rather than one job. */
      specific: boolean;
    };

export type ReadyJobLink = Extract<JobLinkReading, { state: "ready" }>;

/** Marketing trackers that are not part of where the posting lives. */
const TRACKING_PARAM = /^(?:utm_[a-z0-9_]+|gclid|fbclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|igshid)$/i;

/** Query keys that point at one posting. */
const JOB_ID_PARAM = /^(?:gh_jid|jid|jk|vjk|job|jobid|job_id|jobreqid|reqid|req_id|req|pid|oid|id|token|posting|postingid|currentjobid|jobkey)$/i;

/** Path parts that are a careers page's structure, not a posting. */
const STRUCTURE_SEGMENTS = new Set([
  "careers", "career", "jobs", "job", "join", "join-us", "joinus", "work-with-us", "workwithus", "openings", "open-positions",
  "positions", "opportunities", "vacancies", "search", "results", "all", "home", "index.html", "index.htm", "index.php",
  "about", "about-us", "company", "life", "teams", "locations", "students", "embed", "job_app", "apply", "recruiting", "companies",
]);

const LOCALE_SEGMENT = /^[a-z]{2}(?:[-_][a-z]{2})?$/i;

/** Host labels that say which part of a company's site this is, never which company. */
const SITE_SECTION_LABELS = new Set(["www", "jobs", "job", "careers", "career", "apply", "hiring", "talent", "recruiting", "join"]);
const SECOND_LEVEL_ENDINGS = new Set(["co", "com", "org", "net", "ac", "gov", "edu"]);

function parseWebUrl(candidate: string): URL | null {
  try {
    const url = new URL(candidate);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? url : null;
  } catch {
    return null;
  }
}

/** True when the person typed or pasted an explicit web scheme somewhere in the text. */
export function hasExplicitScheme(value: string): boolean {
  return /https?:\/\//i.test(value) || value.trim().startsWith("//");
}

/**
 * A company site's host without its section label: "google.com" for careers.google.com,
 * "acme.co.uk" for jobs.acme.co.uk. It is what the address says, shown as written; it is
 * never used as proof of an employer.
 */
export function siteDomainOf(host: string): string {
  const labels = host.split(".");
  while (labels.length > 2 && SITE_SECTION_LABELS.has(labels[0] ?? "")) {
    // "jobs.co.uk" is a registered name, not a section of "co.uk".
    if (labels.length === 3 && SECOND_LEVEL_ENDINGS.has(labels[1] ?? "") && (labels[2] ?? "").length === 2) break;
    labels.shift();
  }
  return labels.join(".");
}

/**
 * A board's list page with one job open beside it carries the job only in its query. Point at the
 * posting itself, so the link still means that job after the rest of the query is gone.
 */
function pointAtThePosting(url: URL, brand: string | null): void {
  if (brand === "linkedin") {
    const current = url.searchParams.get("currentJobId");
    const viewed = url.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/)?.[1];
    const jobId = current && /^\d+$/.test(current) ? current : viewed;
    url.pathname = jobId ? `/jobs/view/${jobId}` : url.pathname.replace(/\/+$/, "") || "/";
    url.search = "";
    return;
  }
  if (brand === "indeed") {
    const viewed = url.searchParams.get("vjk");
    if (viewed && /^[a-z0-9]+$/i.test(viewed) && !url.pathname.startsWith("/viewjob")) {
      url.pathname = "/viewjob";
      url.search = `?jk=${viewed}`;
    }
  }
}

function tidy(url: URL, brand: string | null): URL {
  const tidied = new URL(url.toString());
  tidied.protocol = "https:";
  tidied.username = "";
  tidied.password = "";
  tidied.hash = "";
  pointAtThePosting(tidied, brand);
  for (const key of Array.from(tidied.searchParams.keys())) {
    if (TRACKING_PARAM.test(key)) tidied.searchParams.delete(key);
  }
  return tidied;
}

/** True when the address points at one posting rather than a careers page or a list of jobs. */
function looksLikeOneJob(url: URL, employerHandle: string | null, brand: string | null): boolean {
  // LinkedIn has many kinds of page; only /jobs/view/<id> is one posting.
  if (brand === "linkedin") return /^\/jobs\/view\/\d+$/.test(url.pathname);
  if (Array.from(url.searchParams.keys()).some(key => JOB_ID_PARAM.test(key))) return true;
  const handle = employerHandle?.toLowerCase() ?? null;
  return url.pathname
    .split("/")
    .filter(Boolean)
    .some(segment => {
      const lower = segment.toLowerCase();
      return lower !== handle && !STRUCTURE_SEGMENTS.has(lower) && !LOCALE_SEGMENT.test(segment);
    });
}

export function readJobLink(input: string): JobLinkReading {
  const text = input.trim();
  if (!text) return { state: "empty" };
  if (text.length > JOB_LINK_INPUT_MAX) return { state: "refused", reason: "too-long" };

  // completeTargetRoleUrl adds a missing "https://", lifts a link out of other words and drops
  // wrapping quotes, exactly as the request form does (owner, Nov 19 2026).
  const explicit = hasExplicitScheme(text);
  const parsed = parseWebUrl(completeTargetRoleUrl(text).trim());
  if (!parsed) return { state: "not-a-link", text };

  const rawHost = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  if (rawHost === "skipwait.me" || rawHost.endsWith(".skipwait.me")) return { state: "refused", reason: "own-site" };
  if (isShortLink(rawHost)) return { state: "refused", reason: "short-link" };

  const brand = brandOf(rawHost, POINTED_BRANDS);
  const tidied = tidy(parsed, brand).toString();
  if (tidied.length > JOB_LINK_MAX) return { state: "refused", reason: "too-long" };

  // The request form's own admission rule. Words with a dot ("3.5", a private host name) that
  // nobody typed a scheme for are words, not a refused link.
  const admitted = extensionJobUrlSchema.safeParse(tidied);
  if (!admitted.success) return explicit ? { state: "refused", reason: "not-public" } : { state: "not-a-link", text };

  const url = new URL(admitted.data);
  const host = url.hostname;
  const match = matchPlatform(url, host);
  const source: JobLinkSource =
    match === null ? { kind: "company-site", domain: siteDomainOf(host) }
    : match.platform.kind === "hosted" ? { kind: "hosted", platform: match.platform.name, handle: match.handle }
    : { kind: "board", platform: match.platform.name };

  return { state: "ready", url: admitted.data, host, source, specific: looksLikeOneJob(url, match?.handle ?? null, brand) };
}

/**
 * True when the text is a link a person clearly meant as one: a typed scheme, or an address with a
 * path. A bare "stripe.com" in the single search bar could be a company search, so it searches (D-617).
 */
export function isDeliberateLink(input: string): boolean {
  const reading = readJobLink(input);
  if (reading.state !== "ready") return false;
  const url = new URL(reading.url);
  return hasExplicitScheme(input) || url.pathname.length > 1 || url.search.length > 1;
}

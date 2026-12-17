// Reads a pasted job link from its address alone. No request leaves the
// browser, so this answers at once and cannot be blocked by a career site:
// the company is in the address, and the link itself is what an employee
// opens. Anything the live site can add later (the company's proper name, the
// role) is extra, never a condition.
import { parse as parseHost } from "tldts";
import { completeJobLink, hasExplicitScheme, parseWebUrl } from "./completeLink";
import { isShortLink, matchPlatform } from "./platforms";

/** The live request form accepts a handed-over link up to this length. */
export const JOB_LINK_MAX = 2048;
/** Pasted text longer than this is not a link; nothing is parsed. */
const INPUT_MAX = 8192;

export type JobLinkSource =
  /** The company's own site: `domain` is its registered domain ("google.com" for careers.google.com). */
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
      /** The tidy https link that is carried into the request form. */
      url: string;
      host: string;
      source: JobLinkSource;
      /** False when the address looks like a careers page or a list rather than one job. */
      specific: boolean;
    };

export type ReadyJobLink = Extract<JobLinkReading, { state: "ready" }>;

const LOCAL_HOST = /(?:^|\.)(?:localhost|local|internal|invalid|test|example|onion|lan|home|arpa)$/;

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

/**
 * A board's list page with one job open beside it carries the job only in its
 * query. Point at the posting itself, so the link still means that job after
 * the rest of the query is gone.
 */
function pointAtThePosting(url: URL, brand: string | null): void {
  if (brand === "linkedin") {
    url.hostname = "linkedin.com";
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
    return;
  }
  if (brand === "wellfound") {
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    url.search = "";
  }
}

function tidy(url: URL, brand: string | null): URL {
  const tidied = new URL(url.toString());
  tidied.protocol = "https:";
  tidied.username = "";
  tidied.password = "";
  tidied.hash = "";
  tidied.hostname = tidied.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  pointAtThePosting(tidied, brand);
  for (const key of [...tidied.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) tidied.searchParams.delete(key);
  }
  return tidied;
}

/** True when the address points at one posting rather than a careers page or a list of jobs. */
function looksLikeOneJob(url: URL, employerHandle: string | null, brand: string | null): boolean {
  // LinkedIn has many kinds of page; only /jobs/view/<id> is one posting.
  if (brand === "linkedin") return /^\/jobs\/view\/\d+$/.test(url.pathname);
  if ([...url.searchParams.keys()].some((key) => JOB_ID_PARAM.test(key))) return true;
  const handle = employerHandle?.toLowerCase() ?? null;
  return url.pathname
    .split("/")
    .filter(Boolean)
    .some((segment) => {
      const lower = segment.toLowerCase();
      return lower !== handle && !STRUCTURE_SEGMENTS.has(lower) && !LOCALE_SEGMENT.test(segment);
    });
}

export function readJobLink(input: string): JobLinkReading {
  const text = input.trim();
  if (!text) return { state: "empty" };
  if (text.length > INPUT_MAX) return { state: "refused", reason: "too-long" };

  const explicit = hasExplicitScheme(text);
  const parsed = parseWebUrl(completeJobLink(text).trim());
  if (!parsed) return { state: "not-a-link", text };

  const rawHost = parsed.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  const facts = parseHost(rawHost, { allowPrivateDomains: false, detectIp: true });

  // "node.js" and "3.5" have dots but are words, not addresses: without a real
  // public ending and without a typed scheme, treat the text as words.
  const domain = facts.isIp !== true && facts.isIcann === true && facts.domain ? facts.domain : null;
  if (domain === null) return explicit ? { state: "refused", reason: "not-public" } : { state: "not-a-link", text };
  if (LOCAL_HOST.test(rawHost)) return { state: "refused", reason: "not-public" };
  if (domain === "skipwait.me") return { state: "refused", reason: "own-site" };
  if (isShortLink(rawHost)) return { state: "refused", reason: "short-link" };

  const brand = facts.domainWithoutSuffix ?? null;
  const url = tidy(parsed, brand);
  if (url.toString().length > JOB_LINK_MAX) return { state: "refused", reason: "too-long" };

  const host = url.hostname;
  const match = matchPlatform(url, host, brand);
  const source: JobLinkSource =
    match === null ? { kind: "company-site", domain }
    : match.platform.kind === "hosted" ? { kind: "hosted", platform: match.platform.name, handle: match.handle }
    : { kind: "board", platform: match.platform.name };

  return {
    state: "ready",
    url: url.toString(),
    host,
    source,
    specific: looksLikeOneJob(url, match?.handle ?? null, brand),
  };
}

/**
 * True when the text is a link a person clearly meant as one: a typed scheme,
 * or an address with a path. A bare "stripe.com" in a search box is a company
 * search, not a job link.
 */
export function isDeliberateLink(input: string): boolean {
  const reading = readJobLink(input);
  if (reading.state !== "ready") return false;
  const url = new URL(reading.url);
  return hasExplicitScheme(input) || url.pathname.length > 1 || url.search.length > 1;
}

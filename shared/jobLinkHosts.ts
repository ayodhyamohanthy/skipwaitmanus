// JOBS-url-any (D-501 (4.6)): which pasted job links we may read and which we never fetch.
// Permitted boards are the D-465 readers; every other hosted job platform, aggregator and
// forbidden ATS is classified here so a link answer never reaches one of their hosts.
import { HOSTED_JOB_PLATFORMS, normalizeTargetRoleUrl } from "./referralUrl";
import type { JobCatalogProvider } from "./jobCatalog";

export type JobLinkHostKind = "permitted-board" | "forbidden" | "company";
export type PermittedJobBoardLink = {
  provider: JobCatalogProvider;
  boardToken: string;
  boardUrl: string;
  /** True only for a single job page, never a board root or API address. */
  isJobUrl: boolean;
  /** START-catalog-preview (D-754): the provider's job id from a single job page (Ashby/Lever path id, Greenhouse job id), when present. */
  externalId?: string;
};

const TOKEN = /^[a-z0-9][a-z0-9._-]{0,119}$/i;
const BOARD_TOKEN = /^[a-z0-9][a-z0-9-]{0,62}$/i;
const RESERVED = new Set([
  "www", "www2", "api", "app", "apply", "jobs", "careers", "career", "help", "support", "status", "blog",
  "static", "cdn", "assets", "login", "embed", "j", "v0", "v1", "posting-api", "postings", "fa", "us1", "us2", "eu", "ap",
  "recruiting", "portal", "company", "companies",
]);
const RESERVED_PATTERN = /^(?:wd\d{1,3}|career\d*)$/i;

const normalizedHost = (value: string) => value.trim().toLowerCase().replace(/\.$/, "");
const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);
const usableToken = (value: string | null | undefined, pattern = BOARD_TOKEN) => {
  const token = (value ?? "").trim();
  return pattern.test(token) && !RESERVED.has(token.toLowerCase()) && !RESERVED_PATTERN.test(token) ? token : null;
};

const GREENHOUSE_HOSTS = new Set([
  "boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io",
]);

export function isPermittedJobBoardHost(hostname: string): boolean {
  const host = normalizedHost(hostname);
  if (!host) return false;
  if (GREENHOUSE_HOSTS.has(host) || host === "jobs.ashbyhq.com" || host === "jobs.lever.co" || host === "jobs.eu.lever.co") return true;
  if (host === "apply.workable.com" || host.endsWith(".workable.com")) return true;
  if (host.endsWith(".jobs.personio.de") || host.endsWith(".jobs.personio.com")) return true;
  return host.endsWith(".teamtailor.com") || host.endsWith(".recruitee.com");
}

/** Every hosted job platform that is not one of the permitted readers, plus Workday's own site. */
export function isForbiddenJobLinkHost(hostname: string): boolean {
  const host = normalizedHost(hostname);
  if (!host || isPermittedJobBoardHost(host)) return false;
  return HOSTED_JOB_PLATFORMS.some(domain => under(host, domain)) || under(host, "workday.com");
}

const SUCCESSFACTORS_VENDOR_HOSTS = ["successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu"];

/**
 * START-successfactors-catalog-preview (D-1328): a SuccessFactors vendor-host career link
 * (`*.successfactors.com`, `*.successfactors.eu`, `*.sapsf.com`, `*.sapsf.eu`). Such a host stays
 * forbidden and is never fetched; the preview may only answer it from a verified catalog row.
 */
export function isSuccessFactorsVendorHost(hostname: string): boolean {
  const host = normalizedHost(hostname);
  return Boolean(host) && SUCCESSFACTORS_VENDOR_HOSTS.some(domain => under(host, domain));
}

export function classifyJobLinkHost(hostname: string): JobLinkHostKind {
  if (isPermittedJobBoardHost(hostname)) return "permitted-board";
  return isForbiddenJobLinkHost(hostname) ? "forbidden" : "company";
}

/**
 * A permitted board's canonical board root and whether the link is one job page. A board root,
 * API or malformed link returns null or `isJobUrl: false`; it is never guessed into a job.
 */
export function permittedJobBoardFromUrl(value: string): PermittedJobBoardLink | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
    const host = normalizedHost(url.hostname);
    const parts = url.pathname.split("/").filter(Boolean);

    if (GREENHOUSE_HOSTS.has(host)) {
      const eu = host.includes(".eu.");
      const boardUrl = (token: string) => `https://job-boards.${eu ? "eu." : ""}greenhouse.io/${token}`;
      if (parts[0] === "embed") {
        const token = usableToken(url.searchParams.get("for"), TOKEN);
        const jobId = usableToken(url.searchParams.get("token"), TOKEN);
        const isJobUrl = url.pathname.startsWith("/embed/job_app");
        return token ? { provider: "greenhouse", boardToken: token, boardUrl: boardUrl(token), isJobUrl, ...(isJobUrl && jobId ? { externalId: jobId } : {}) } : null;
      }
      const token = usableToken(parts[0], TOKEN);
      const isJobUrl = parts[1] === "jobs" && Boolean(parts[2]);
      const jobId = isJobUrl && parts.length === 3 ? usableToken(parts[2], TOKEN) : null;
      return token ? { provider: "greenhouse", boardToken: token, boardUrl: boardUrl(token), isJobUrl, ...(jobId ? { externalId: jobId } : {}) } : null;
    }

    if (host === "jobs.ashbyhq.com") {
      const token = usableToken(parts[0], TOKEN);
      if (!token) return null;
      const isJobUrl = parts.length >= 2 && parts[1] !== "jobs";
      const jobId = isJobUrl && (parts.length === 2 || (parts.length === 3 && parts[2] === "application")) ? usableToken(parts[1], TOKEN) : null;
      return { provider: "ashby", boardToken: token, boardUrl: `https://jobs.ashbyhq.com/${token}`, isJobUrl, ...(jobId ? { externalId: jobId } : {}) };
    }

    if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
      const token = usableToken(parts[0], TOKEN);
      if (!token) return null;
      const eu = host === "jobs.eu.lever.co";
      const isJobUrl = parts.length >= 2;
      const jobId = isJobUrl && (parts.length === 2 || (parts.length === 3 && parts[2] === "apply")) ? usableToken(parts[1], TOKEN) : null;
      return { provider: "lever", boardToken: token, boardUrl: `https://jobs.${eu ? "eu." : ""}lever.co/${token}`, isJobUrl, ...(jobId ? { externalId: jobId } : {}) };
    }

    if (host === "apply.workable.com") {
      const token = usableToken(parts[0]);
      if (!token) return null;
      const job = (parts[1] === "j" || parts[1] === "jobs") && Boolean(parts[2]);
      return { provider: "workable", boardToken: token, boardUrl: `https://apply.workable.com/${token}/`, isJobUrl: job };
    }
    if (host.endsWith(".workable.com")) {
      const token = usableToken(host.slice(0, -".workable.com".length));
      if (!token || token.includes(".")) return null;
      const job = (parts[0] === "j" || parts[0] === "jobs") && Boolean(parts[1]);
      return { provider: "workable", boardToken: token, boardUrl: `https://apply.workable.com/${token}/`, isJobUrl: job };
    }

    for (const suffix of [".jobs.personio.de", ".jobs.personio.com"]) {
      if (!host.endsWith(suffix)) continue;
      const token = usableToken(host.slice(0, -suffix.length));
      if (!token || token.includes(".")) return null;
      return { provider: "personio", boardToken: token, boardUrl: `https://${host}`, isJobUrl: parts[0] === "job" && Boolean(parts[1]) };
    }

    if (host.endsWith(".teamtailor.com")) {
      const token = usableToken(host.slice(0, -".teamtailor.com".length));
      if (!token || token.includes(".")) return null;
      return { provider: "teamtailor", boardToken: token, boardUrl: `https://${host}`, isJobUrl: parts[0] === "jobs" && Boolean(parts[1]) };
    }

    if (host.endsWith(".recruitee.com")) {
      const token = usableToken(host.slice(0, -".recruitee.com".length));
      if (!token || token.includes(".")) return null;
      return { provider: "recruitee", boardToken: token, boardUrl: `https://${host}`, isJobUrl: parts[0] === "o" && Boolean(parts[1]) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * One unambiguous employer handle taken from a forbidden host's own link text, never by asking the host.
 * `<company>.wd5.myworkdayjobs.com`, SmartRecruiters' first path segment and the named ATS tenant hosts
 * qualify; a plain LinkedIn, Indeed, Glassdoor or Naukri job link carries no company in its URL.
 */
export function forbiddenJobHostEmployerToken(value: string): string | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
    const host = normalizedHost(url.hostname);
    if (!isForbiddenJobLinkHost(host)) return null;
    const parts = url.pathname.split("/").filter(Boolean);

    const workday = /^([a-z0-9][a-z0-9-]{0,62})\.wd\d{1,3}\.myworkday(?:jobs|site)\.com$/.exec(host);
    if (workday) return usableToken(workday[1]);

    if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com" || host === "www.smartrecruiters.com") return usableToken(parts[0]);
    if (host === "ats.rippling.com") return usableToken(parts[0]);
    if (host === "jobs.zoho.com") return parts[0] === "portal" ? usableToken(parts[1]) : null;

    for (const suffix of [".bamboohr.com", ".keka.com", ".darwinbox.in", ".darwinbox.com", ".zohorecruit.com", ".zohorecruit.in", ".zohorecruit.eu", ".taleo.net", ".freshteam.com", ".applytojob.com", ".icims.com"]) {
      if (!host.endsWith(suffix)) continue;
      const token = usableToken(host.slice(0, -suffix.length));
      return token && !token.includes(".") ? token : null;
    }

    for (const suffix of [".successfactors.com", ".successfactors.eu", ".sapsf.com", ".sapsf.eu"]) {
      if (!host.endsWith(suffix)) continue;
      const fromQuery = usableToken(url.searchParams.get("company"));
      if (fromQuery) return fromQuery;
      const prefix = host.slice(0, -suffix.length);
      if (prefix.includes(".")) return usableToken(prefix.split(".").pop());
      return usableToken(prefix);
    }

    if (host.endsWith(".oraclecloud.com")) {
      const labels = host.slice(0, -".oraclecloud.com".length).split(".");
      return usableToken(labels[0]);
    }
    return null;
  } catch {
    return null;
  }
}

/** A SmartRecruiters job page's board token and numeric posting id, for the read-only catalog lookup. */
export type SmartRecruitersJobLink = {
  provider: "smartrecruiters";
  boardToken: string;
  externalId: string;
};

const SMARTRECRUITERS_HOSTS = new Set(["jobs.smartrecruiters.com", "careers.smartrecruiters.com"]);
const SMARTRECRUITERS_ID = /^(\d+)(?:-[a-z0-9][a-z0-9._-]*)?$/i;
const SMARTRECRUITERS_SLUG = /^[a-z0-9][a-z0-9._-]*$/i;

/**
 * START-smartrecruiters-preview (D-1296): reads the board token and numeric posting id from a
 * SmartRecruiters job page (`/<company>/<numeric id>`, optional trailing slug ignored). The host
 * stays forbidden and is never fetched; anything else returns null.
 */
export function smartRecruitersJobLinkFromUrl(value: string): SmartRecruitersJobLink | null {
  try {
    const url = new URL(value);
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password || url.port) return null;
    const host = normalizedHost(url.hostname);
    if (!SMARTRECRUITERS_HOSTS.has(host)) return null;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts.length < 2 || parts.length > 3) return null;
    const boardToken = usableToken(parts[0], TOKEN);
    const externalId = parts[1].match(SMARTRECRUITERS_ID)?.[1];
    if (!boardToken || !externalId) return null;
    if (parts.length === 3 && !SMARTRECRUITERS_SLUG.test(parts[2])) return null;
    return { provider: "smartrecruiters", boardToken, externalId };
  } catch {
    return null;
  }
}

/** The one canonical form an apply URL is compared by: no fragment, `www.` or trailing slash. */
export function canonicalJobApplyUrl(value: string): string | null {
  try {
    const url = new URL(normalizeTargetRoleUrl(value));
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return null;
  }
}

/** Boards whose job has a posting page at `/<board>/<job>` and its application form one segment below it. */
const POSTING_FORM_SEGMENT: Readonly<Record<string, string>> = {
  "jobs.ashbyhq.com": "application",
  "jobs.lever.co": "apply",
  "jobs.eu.lever.co": "apply",
};

/**
 * The other page of one Ashby or Lever job, canonical: the application form for a posting page, the posting
 * page for an application form; null for any other link. The catalog stores the posting page (issue #3054,
 * D-562), so a pasted link in either form, and a row still holding the form until the next sync, match.
 */
export function jobApplyUrlCounterpart(value: string): string | null {
  const canonical = canonicalJobApplyUrl(value);
  if (!canonical) return null;
  const url = new URL(canonical);
  const formSegment = POSTING_FORM_SEGMENT[url.hostname];
  if (!formSegment) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 3 && parts[2] === formSegment) {
    url.pathname = `/${parts[0]}/${parts[1]}`;
  } else if (parts.length === 2) {
    url.pathname = `/${parts[0]}/${parts[1]}/${formSegment}`;
  } else {
    return null;
  }
  return url.toString();
}

/** One job's link: equal canonical forms, or the posting page and application form of one Ashby or Lever job. */
export function sameJobApplyUrl(a: string, b: string): boolean {
  const left = canonicalJobApplyUrl(a);
  const right = canonicalJobApplyUrl(b);
  if (!left || !right) return false;
  return left === right || jobApplyUrlCounterpart(left) === right;
}

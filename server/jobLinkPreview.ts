import { Agent, fetch as undiciFetch } from "undici";
import { lookup } from "node:dns/promises";
import ipaddr from "ipaddr.js";
import { normalizeTargetRoleUrl, reviewedEmployerFromTargetRoleUrl } from "../shared/referralUrl";
import { directEmployerDomainFromTargetUrl, isHostedJobPlatform, type EmployerDomainResolution, type EmployerDomainResolver } from "./employerRouting";
import { isValidTargetRoleUrl } from "../shared/referralUrl";
import { BoundedTtlCache } from "./boundedTtlCache";
import type { EmployerSuggestion } from "./employerSuggestion";
import { isPermittedJobBoardHost, permittedJobBoardFromUrl } from "../shared/jobLinkHosts";

export type EmployerConfidence = "verified"|"direct-domain"|"ambiguous"|"unreachable";
export type JobLinkPreview = { canonicalUrl:string; status:"fresh"|"unreachable"; employerConfidence:EmployerConfidence; companyDomain?:string; companyName?:string; roleTitle?:string; fetched?:boolean; catalogListed?:boolean; companySuggestion?:EmployerSuggestion; reason:string; recoveryAction:string };
const cache=new BoundedTtlCache<string,JobLinkPreview>(5000);
const pending=new Map<string,Promise<JobLinkPreview>>();
export function resetJobLinkPreviewCache(){cache.clear();pending.clear()}
export function jobLinkPreviewCacheSize(){return cache.size}
const blockedRanges=new Set(["unspecified","broadcast","multicast","linkLocal","loopback","private","uniqueLocal","carrierGradeNat","reserved","rfc6052"]);
// ipaddr reports an IPv4 address written in IPv6 form (`::ffff:169.254.169.254`) as
// its own `ipv4Mapped` range, so classifying it directly admits loopback, private
// space, carrier-grade NAT, and the cloud metadata service. `URL.hostname` also
// brackets IPv6 literals, which `ipaddr.parse` does not accept.
export function isPublicAddress(address:string){try{const parsed=ipaddr.parse(address.replace(/^\[|\]$/g,""));const checked=parsed instanceof ipaddr.IPv6&&parsed.isIPv4MappedAddress()?parsed.toIPv4Address():parsed;return !blockedRanges.has(checked.range())}catch{return false}}
export async function pinnedDispatcher(hostname:string){const answers=await lookup(hostname,{all:true,verbatim:true});if(!answers.length||answers.some(a=>!isPublicAddress(a.address)))throw Error("unsafe_destination");const allowed=new Map(answers.map(a=>[a.address,a.family]));return new Agent({connect:{lookup:(_host,opts,cb)=>{const first=answers[0];if(!allowed.has(first.address))return cb(Error("dns_rebinding"),"",4);if((opts as {all?:boolean}).all)return cb(null,answers as never);cb(null,first.address,first.family)}}});}
const allowedHostedApi=(url:URL)=>
  (url.hostname==="www.linkedin.com"&&url.pathname.startsWith("/jobs-guest/jobs/api/jobPosting/")) ||
  ((url.hostname==="boards.greenhouse.io"||url.hostname==="job-boards.greenhouse.io") && /^\/[a-z0-9._-]+(?:\/|$)/i.test(url.pathname));
export const PUBLIC_JOB_LINK_MAX_BYTES = 512_000;
export const PUBLIC_JOB_LINK_TIMEOUT_MS = 5_000;
/** Callers that read a whole job page (Skippy's job-text reader) may ask for more, still bounded. */
export const PUBLIC_JOB_LINK_MAX_BYTES_CAP = 2_000_000;
export const PUBLIC_JOB_LINK_TIMEOUT_MS_CAP = 15_000;
export type PublicJobLinkFetchOptions = { maxBytes?: number; timeoutMs?: number };
export function boundedPublicJobLinkOption(value: number | undefined, fallback: number, cap: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(1, Math.floor(value)), cap);
}
export async function fetchPublicJobLink(input:string, options:PublicJobLinkFetchOptions={}){
  const maxBytes=boundedPublicJobLinkOption(options.maxBytes,PUBLIC_JOB_LINK_MAX_BYTES,PUBLIC_JOB_LINK_MAX_BYTES_CAP);
  const timeoutMs=boundedPublicJobLinkOption(options.timeoutMs,PUBLIC_JOB_LINK_TIMEOUT_MS,PUBLIC_JOB_LINK_TIMEOUT_MS_CAP);
  let current=new URL(input);
  for(let redirect=0;redirect<8;redirect++){
    if(!["http:","https:"].includes(current.protocol))throw Error("unsupported_protocol");
    // ASK-preview-permitted-board-redirect: a company link may redirect onto its own permitted board
    // (e.g. transperfect.com -> transperfect.recruitee.com), which is a D-465 reader; forbidden hosts stay blocked.
    if(isHostedJobPlatform(current.hostname)&&!allowedHostedApi(current)&&!isPermittedJobBoardHost(current.hostname))throw Error("hosted_redirect_blocked");
    const dispatcher=await pinnedDispatcher(current.hostname);
    const response=await undiciFetch(current,{dispatcher,redirect:"manual",signal:AbortSignal.timeout(timeoutMs),headers:{"user-agent":"skipwait.me job preview","accept":"text/html,application/xhtml+xml"}});
    if(response.status>=300&&response.status<400){const location=response.headers.get("location");if(!location)throw Error("bad_redirect");current=new URL(location,current);continue}
    if(!response.ok)throw Error("unreachable");
    const length=Number(response.headers.get("content-length")||0);
    if(length>maxBytes){await response.body?.cancel();return {canonicalUrl:current.toString(),body:""}}
    const reader=response.body?.getReader();let total=0;const chunks:Uint8Array[]=[];
    while(reader){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>maxBytes){await reader.cancel();return {canonicalUrl:current.toString(),body:""}}chunks.push(value)}
    return {canonicalUrl:current.toString(),body:Buffer.concat(chunks).toString("utf8")}
  }
  throw Error("redirect_limit");
}
/**
 * F1 (PR #1172 review): the body is attacker-controlled - any public domain can be
 * pasted, the route needs no sign-in, and a query string defeats the cache - so tag
 * scanning must never rescan the rest of the body from every unclosed tag. Every pass
 * below walks forward with indexOf from a monotonically increasing position and gives
 * up when a tag cannot close, so a 512 KB body of repeated opening tags costs one
 * linear pass instead of ~17 seconds. The candidate count is bounded as well.
 */
const TAG_SCAN_LIMIT = 500;
type OpenTag = { attributes: string; contentStart: number };
/** HTML tag names are ASCII-case-insensitive; retain offsets into the original text. */
function tagStart(body: string, name: string, from: number): number {
  for (let open = body.indexOf("<", from); open >= 0; open = body.indexOf("<", open + 1)) {
    if (body.slice(open + 1, open + name.length + 1).toLowerCase() === name) return open;
  }
  return -1;
}
/** The next `<name ...>` at or after `from`, or undefined; never rescans backwards. */
function nextOpenTag(body: string, name: string, from: number, seen: number): (OpenTag & { at: number }) | undefined {
  if (seen >= TAG_SCAN_LIMIT) return undefined;
  const open = tagStart(body, name, from);
  if (open < 0) return undefined;
  const after = open + name.length + 1;
  const boundary = body[after];
  if (boundary === undefined) return undefined;
  if (boundary !== ">" && boundary !== "/" && !/\s/.test(boundary)) return nextOpenTag(body, name, after, seen + 1);
  const close = body.indexOf(">", after);
  if (close < 0) return undefined; // the tag never closes: nothing after it can be a real tag
  return { attributes: body.slice(after, close), contentStart: close + 1, at: open };
}
/** The inner text of the first well-formed `<name ...>…</name>`, or undefined. */
function tagText(body: string, name: string): string | undefined {
  let from = 0;
  for (let seen = 0; seen < TAG_SCAN_LIMIT; seen += 1) {
    const tag = nextOpenTag(body, name, from, 0);
    if (!tag) return undefined;
    const close = tagStart(body, `/${name}`, tag.contentStart);
    if (close < 0) return undefined; // no closing tag anywhere after it
    const nextOpen = tagStart(body, name, tag.contentStart);
    if (nextOpen >= 0 && nextOpen < close) {
      // A nested opening tag before the close: this one is malformed, resume at the next.
      from = nextOpen;
      continue;
    }
    return body.slice(tag.contentStart, close);
  }
  return undefined;
}
const ROLE_TITLE_LIMIT = 120;
// Bound work before regex cleanup, not just the eventual display string.
const RAW_TITLE_LIMIT = 4_096;
const JSON_LD_MAX_DEPTH = 64;
const JSON_LD_MAX_NODES = 1_000;
const HTML_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeHtmlEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    const lower = entity.toLowerCase();
    const code = lower.startsWith("#x") ? Number.parseInt(lower.slice(2), 16) : lower.startsWith("#") ? Number.parseInt(lower.slice(1), 10) : undefined;
    if (code !== undefined) return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    return HTML_ENTITIES[lower] ?? whole;
  });
}
function cleanTitle(value: string) {
  return decodeHtmlEntities(value.slice(0, RAW_TITLE_LIMIT)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}
function metaContent(tag: string, key: string): string | undefined {
  const attributes: Record<string, string> = {};
  let position = 0;
  // Consume each attribute once, including valueless names and malformed values.
  // An unanchored name/value regex retries every suffix of a long invalid name.
  while (position < tag.length) {
    while (position < tag.length && /[\s/]/.test(tag[position])) position += 1;
    const nameStart = position;
    while (position < tag.length && !/[\s=/>]/.test(tag[position])) position += 1;
    if (position === nameStart) { position += 1; continue; }
    const name = tag.slice(nameStart, position).toLowerCase();
    while (position < tag.length && /\s/.test(tag[position])) position += 1;
    if (tag[position] !== "=") continue;
    position += 1;
    while (position < tag.length && /\s/.test(tag[position])) position += 1;
    const quote = tag[position];
    let valueStart: number;
    let valueEnd: number;
    if (quote === '"' || quote === "'") {
      valueStart = position + 1;
      valueEnd = tag.indexOf(quote, valueStart);
      if (valueEnd < 0) break;
      position = valueEnd + 1;
    } else {
      valueStart = position;
      while (position < tag.length && !/[\s"'<>]/.test(tag[position])) position += 1;
      valueEnd = position;
    }
    if (name === "property" || name === "name" || name === "content") attributes[name] = tag.slice(valueStart, valueEnd);
  }
  const name = (attributes.property ?? attributes.name ?? "").toLowerCase();
  return name === key ? attributes.content : undefined;
}
function jsonLdRecords(value: unknown): Record<string, unknown>[] {
  // Both queued values (including arrays/primitives) and depth are bounded;
  // an iterative walk never consumes the JS call stack for page-supplied JSON.
  const records: Record<string, unknown>[] = [];
  const pending: Array<{ value: unknown; depth: number }> = [{ value, depth: 0 }];
  let scheduled = 1;
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || current.depth > JSON_LD_MAX_DEPTH) continue;
    if (Array.isArray(current.value)) {
      for (let index = Math.min(current.value.length, JSON_LD_MAX_NODES - scheduled) - 1; index >= 0; index -= 1) {
        pending.push({ value: current.value[index], depth: current.depth + 1 });
        scheduled += 1;
      }
      continue;
    }
    if (!current.value || typeof current.value !== "object") continue;
    const record = current.value as Record<string, unknown>;
    records.push(record);
    for (let index = 2; index >= 0; index -= 1) {
      const key = ["@graph", "itemListElement", "mainEntity"][index];
      if (key in record && scheduled < JSON_LD_MAX_NODES) {
        pending.push({ value: record[key], depth: current.depth + 1 });
        scheduled += 1;
      }
    }
  }
  return records;
}
function jobPostingTitle(body: string): string | undefined {
  let from = 0;
  for (let seen = 0; seen < TAG_SCAN_LIMIT; seen += 1) {
    const tag = nextOpenTag(body, "script", from, 0);
    if (!tag) return undefined;
    if (!/\btype\s*=\s*["']?application\/ld\+json["']?/i.test(tag.attributes)) { from = tag.contentStart; continue; }
    const close = tagStart(body, "/script", tag.contentStart);
    if (close < 0) return undefined; // unclosed JSON-LD: nothing after it is parseable
    let parsed: unknown;
    try { parsed = JSON.parse(body.slice(tag.contentStart, close)); } catch { from = tag.contentStart; continue; }
    for (const record of jsonLdRecords(parsed)) {
      const type = record["@type"];
      const isJobPosting = type === "JobPosting" || (Array.isArray(type) && type.includes("JobPosting"));
      if (isJobPosting && typeof record.title === "string" && record.title.trim()) return record.title;
    }
    from = tag.contentStart;
  }
  return undefined;
}
const JOB_POSTING_PATH_WORDS = new Set(["jobs", "job", "careers", "positions", "openings", "roles", "vacancies", "apply"]);
const JOB_POSTING_ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const JOB_POSTING_QUERY_KEYS = ["gh_jid", "jobId", "job_id", "jid"];
/**
 * ASK-careers-page-role-title: true only when the URL names one job posting: a permitted board's job page, a
 * numeric or UUID path segment after a job path word, or a job id query parameter. A board root, a careers
 * page or a home page is not a job posting.
 */
export function isJobPostingUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (permittedJobBoardFromUrl(value)?.isJobUrl === true) return true;
    const parts = url.pathname.split("/").filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
    for (let index = 0; index < parts.length - 1; index += 1) {
      if (JOB_POSTING_PATH_WORDS.has(parts[index].toLowerCase()) && JOB_POSTING_ID.test(parts[index + 1])) return true;
    }
    return JOB_POSTING_QUERY_KEYS.some(key => {
      const found = url.searchParams.get(key);
      return found !== null && JOB_POSTING_ID.test(found);
    });
  } catch { return false; }
}
const JOB_INDEX_WORDS = new Set(["jobs", "job", "careers", "career", "positions", "openings", "roles", "vacancies", "job-openings", "open-roles", "opportunities", "job-search", "search", "join-us", "work-with-us"]);
/**
 * EXTENSION-jobs-list (owner, Dec 24 2026): a bare jobs index - a board root, /careers, /jobs - is a page the seeker
 * can reach and read, not a broken link. Only the last path segment is judged, so a posting whose id or slug follows a
 * list word ("/jobs/12345", "/careers/senior-designer") is never called a list.
 */
export function looksLikeJobsIndexUrl(value: string): boolean {
  // A posting URL can still end in a list word ("/careers/job?gh_jid=..."), so a single posting always wins.
  if (isJobPostingUrl(value)) return false;
  try {
    const url = new URL(value);
    const parts = url.pathname.split("/").filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
    if (parts.length === 0) return false;
    if (JOB_INDEX_WORDS.has(parts[parts.length - 1].toLowerCase())) return true;
    const board = permittedJobBoardFromUrl(value);
    return board !== null && !board.isJobUrl && parts.length <= 1;
  } catch { return false; }
}
// A careers or job-board page title is a slogan, not a role (ASK-careers-page-role-title).
const CAREERS_PAGE_TITLE = /\b(?:careers?|open roles|open positions|job openings|all jobs|browse jobs|find jobs|search jobs|current openings|join our team|join us|work with us|life at|is hiring|talent community|home|stage)\b|hiring!/i;
// ASK-role-title-slogan: a job posting's page title can still be a slogan or a generic word.
const SLOGAN_PAGE_TITLE = /\b(?:we['’]re hiring|we are hiring|now hiring|hiring now|lead your journey|start your career|find your next role|job opportunities|apply now|openings|vacancies)\b/i;
const GENERIC_PAGE_TITLE = new Set(["positions", "openings", "vacancies", "jobs", "careers", "home", "stage", "search", "results", "job search", "job board", "apply", "application"]);
function isGenericOrSloganTitle(title: string): boolean {
  return GENERIC_PAGE_TITLE.has(title.trim().toLowerCase()) || CAREERS_PAGE_TITLE.test(title) || SLOGAN_PAGE_TITLE.test(title);
}
/**
 * ASK-role-title-slogan: a page title like "We're hiring | Harness" or "Positions" is not a role. When a title
 * carries "|" segments, keep the first segment only when it is a real role title and the rest is a site name or
 * slogan ("… | Lead Your Journey - with Flix."); a generic or slogan first segment rejects the whole title.
 */
function pageTitleRole(title: string, companyName?: string): string | undefined {
  const segments = title.split("|").map(segment => segment.trim()).filter(Boolean);
  if (segments.length > 1) {
    const [first, ...rest] = segments;
    if (isGenericOrSloganTitle(first)) return undefined;
    const company = companyName?.trim().toLowerCase();
    const restIsSiteOrSlogan = rest.some(segment => isGenericOrSloganTitle(segment) || (company !== undefined && company !== "" && segment.toLowerCase() === company));
    if (restIsSiteOrSlogan) return first;
  }
  return isGenericOrSloganTitle(title) ? undefined : title;
}
/** The role title from a body already fetched, or undefined: JSON-LD JobPosting, then a job post's og:title, <title>. Never a second request (D-094 item 2). */
export function extractRoleTitle(body: string, companyName?: string, { jobPostingUrl = true }: { jobPostingUrl?: boolean } = {}): string | undefined {
  const postingTitle = jobPostingTitle(body);
  let fallbackTitle: string | undefined;
  // ASK-careers-page-role-title: a page's og:title/<title> is a role title only from a job posting, never a careers
  // page, board root or home page; a JSON-LD JobPosting title is always a role title.
  if (postingTitle === undefined && jobPostingUrl) {
    let ogTitle: string | undefined;
    let from = 0;
    for (let seen = 0; seen < TAG_SCAN_LIMIT; seen += 1) {
      const tag = nextOpenTag(body, "meta", from, 0);
      if (!tag) break;
      const value = metaContent(tag.attributes, "og:title");
      if (typeof value === "string" && value.trim()) { ogTitle = value; break; }
      from = tag.contentStart;
    }
    fallbackTitle = ogTitle ?? tagText(body, "title");
  }
  const raw = postingTitle ?? fallbackTitle;
  if (typeof raw !== "string") return undefined;
  const cleaned = cleanTitle(raw);
  if (!cleaned) return undefined;
  const candidate = postingTitle === undefined ? pageTitleRole(cleaned, companyName) : cleaned;
  if (candidate === undefined) return undefined;
  const title = candidate.slice(0, ROLE_TITLE_LIMIT).trim();
  if (!title) return undefined;
  if (companyName && title.toLowerCase() === companyName.trim().toLowerCase()) return undefined;
  return title;
}
export async function previewJobLink(input: string, resolve: EmployerDomainResolver, fetcher = fetchPublicJobLink): Promise<JobLinkPreview> {
  const canonicalUrl = normalizeTargetRoleUrl(input);
  if (!isValidTargetRoleUrl(canonicalUrl)) throw Error("unsafe_cache_key");
  const hit = cache.get(canonicalUrl); if (hit) return hit;
  const active = pending.get(canonicalUrl); if (active) return active;
  const work = (async () => {
    let resolution: string | EmployerDomainResolution | undefined;
    try { resolution = await resolve(canonicalUrl, { withEvidence: true }); } catch { /* unresolved */ }
    const evidence = typeof resolution === "object" ? resolution : undefined;
    const domain = typeof resolution === "string" ? resolution : evidence?.domain;
    const verifiedSource = evidence?.evidence === "verified-job-source";
    const direct = directEmployerDomainFromTargetUrl(canonicalUrl);
    const reviewed = reviewedEmployerFromTargetRoleUrl(canonicalUrl);
    const companyName = reviewed?.name ?? (verifiedSource ? evidence.companyName : undefined);
    const host = new URL(canonicalUrl).hostname;
    const requestedBody = Boolean(direct || host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io");
    let reachable = Boolean(reviewed);
    let body: string | undefined;
    let finalUrl: string | undefined;
    if (requestedBody) {
      try { const fetched = await fetcher(canonicalUrl); body = fetched.body; finalUrl = fetched.canonicalUrl; reachable = true; } catch { reachable = false; }
    }
    // ASK-careers-page-role-title: the page title comes from the final URL after redirects, so a dead job link that
    // lands on the board page (or a careers page) is not a job posting, and its slogan is not the role title.
    const roleTitle = body === undefined ? undefined : extractRoleTitle(body, companyName, { jobPostingUrl: isJobPostingUrl(finalUrl ?? canonicalUrl) });
    // FIRSTVISIT-job-link-company: a hosted link the send would route (an exact board-slug or page match)
    // is named here too, so the composer refuses only what the send refuses. A direct domain still needs its page.
    const routedHostedLink = evidence?.evidence === "legacy" && !direct;
    const trustedDomain = domain && (reachable || reviewed || verifiedSource || routedHostedLink) ? domain : undefined;
    const uncheckedSource = verifiedSource && !reachable;
    const uncheckedHosted = routedHostedLink && !reachable;
    // EXTENSION-jobs-list: name a jobs list for what it is instead of blaming the link the seeker just clicked.
    // ASK-jobs-list-known-employer: a jobs index on a recognised employer (own domain or verified board) gets the
    // same jobs-list answer as an unrecognised one — a board root or /jobs page is never a posting.
    const listingPage = looksLikeJobsIndexUrl(canonicalUrl);
    const listingAnswer: JobLinkPreview = {
      canonicalUrl, status: reachable ? "fresh" : "unreachable",
      employerConfidence: reachable ? "ambiguous" : "unreachable", ...(roleTitle ? { roleTitle } : {}), fetched: requestedBody,
      reason: "This link is a jobs list, not one job posting.",
      recoveryAction: "Open the role you want, then paste its link.",
    };
    const value: JobLinkPreview = listingPage ? listingAnswer : trustedDomain ? {
      canonicalUrl, status: reachable ? "fresh" : "unreachable",
      employerConfidence: reviewed || verifiedSource ? "verified" : "direct-domain",
      companyDomain: trustedDomain, ...(companyName ? { companyName } : {}),
      ...(roleTitle ? { roleTitle } : {}), fetched: requestedBody,
      reason: uncheckedSource ? "Company identified from its verified job board. We have not checked this posting."
        : uncheckedHosted ? "Company identified from the job link. We have not checked this posting."
        : reachable ? "Company identified from the job link." : "Company identified from a reviewed listing, but the job page could not be reached.",
      recoveryAction: uncheckedSource || uncheckedHosted ? "Check that the job is still open, then continue."
        : reachable ? "Continue to your resume." : "Check that the job is still open.",
    } : {
      canonicalUrl, status: reachable ? "fresh" : "unreachable",
      employerConfidence: reachable ? "ambiguous" : "unreachable", ...(roleTitle ? { roleTitle } : {}), fetched: requestedBody,
      reason: reachable ? "We could not safely identify one company from this hosted job link." : "We could not reach this job link.",
      recoveryAction: reachable ? "Choose the company that posted it." : "Check the link and try again.",
    };
    cache.set(canonicalUrl, value, value.status === "fresh" ? 120000 : 15000);
    return value;
  })();
  pending.set(canonicalUrl, work);
  try { return await work; } finally { pending.delete(canonicalUrl); }
}

// Workday career-site adapter (issue #4521, SEARCH-jobs-workday). Workday serves a career site through an
// unauthenticated JSON search endpoint:
//
//   POST https://<tenant>.wd<N>.myworkdayjobs.com/wday/cxs/<tenant>/<site>/jobs
//   {"appliedFacets":{},"limit":20,"offset":N,"searchText":"<term>"}
//   -> {"total":<int>,"jobPostings":[{"title","externalPath","postedOn","bulletFields":["<reqId>","<location>"]}]}
//
// Two traps, both measured on Accenture on 22 Dec 2026:
//   1. `total` is not the match count. An empty search and a search for "designer" both report 2000, which is a cap on
//      the whole board rather than the size of the result set.
//   2. `total` is unreliable after the first page: with an empty search at offset 20 the API reported 0 while still
//      returning 20 postings.
// So the reader pages until a page comes back SHORT and never stops on `total`. Trusting a portal's own total is the
// failure the SuccessFactors reader was fixed for on the same night; this provider repeats the trap in a different shape.
//
// The token is the host the postings live on plus one path segment, because one Workday tenant hosts several career
// sites (Accenture runs AccentureCareers, AccentureLeadershipCareers, AvanadeCareers and AvanadeLeadershipCareers on one
// host). A bare host is still a valid token shape for every provider that only needs a host, so this widens the token
// shape additively rather than changing it: `workdayTargetOf` accepts both and reports which it read.
import { and, eq } from "drizzle-orm";
import { catalogJobs } from "../../drizzle/schema";
// The pool is reached lazily, for the same reason server/_core/seekerEmailCode.ts reaches its lookup that way: a
// module-level import of ../db puts the whole connection module into the graph of every test that imports this file,
// and a test that only wants workdayTargetOf or the throttle state then has to mock an export list it never uses.
import type { getDb } from "../db";
import type { NormalizedCatalogJob, FetchJobBoardResult } from "./greenhouse";
import { fetchGuardedJson, fetchGuardedText, fetchGuardedWorkdayJobs, type GuardedFetchOptions } from "./fetch";
import { isSourceAdmitted, workdayTargetAdmitted } from "./sourceAdmission";
import { boardCursorValue, boardPassStartedAt } from "./boardCursor";

export const WORKDAY_PAGE_SIZE = 20;

/**
 * Workday rate-limits hard, and a throttled read is the employer telling us our rate is wrong rather than an error to
 * retry (owner, 22 Dec 2026). The rules this file keeps:
 *   - a 429 ends the read at once: no second attempt inside the request that earned it, ever;
 *   - the wait is the provider's own Retry-After when it sent one, otherwise exponential with jitter;
 *   - the wait is remembered PER HOST, because one host serves many employers - hammering one tenant gets the whole
 *     host's range blocked and every employer on it goes dark at once, not just the one being read;
 *   - a source that is still inside its wait finishes on a later sweep instead of fighting for it in this one;
 *   - requests to a host are sequential (one page at a time), which is the in-flight cap.
 */
export const WORKDAY_BASE_BACKOFF_MS = 5_000;
/**
 * The measured shape of Workday's limit: six pages in one burst were fine at 06:23, seven in a row earned the first 429
 * at 07:01, and single spaced requests still succeeded in between. So it is a short-window rate per client, and the
 * answer is spacing plus a budget rather than backoff alone (owner, 22 Dec 2026):
 *   - at least this long between two requests to the same host - sequential is not enough if sequential means back to
 *     back;
 *   - at most WORKDAY_SWEEP_PAGE_BUDGET pages per host per read, so one big board cannot consume the sweep's allowance
 *     and starve the other tenants on that host.
 */
export const WORKDAY_MIN_HOST_INTERVAL_MS = 3_000;
export const WORKDAY_SWEEP_PAGE_BUDGET = 6;
/** The count Workday reports is capped here, so a board reporting exactly this is not reporting its own size. */
// D-1283: this cap is ours, not the provider's. It ends a pass so a cursor stops walking past the end of a search that
// cannot return more; a listing whose pass ended here says so instead of letting the count read as a size.
export const WORKDAY_TOTAL_CAP = 2000;
const hostLastRequestAt = new Map<string, number>();
export const WORKDAY_MAX_BACKOFF_MS = 30 * 60_000;
const hostThrottle = new Map<string, { until: number; strikes: number }>();

/**
 * JOBS-workday-pod-throttle (31 Dec 2026): Workday rate-limits a POD, not a tenant. `crowdstrike.wd5` and `visa.wd5`
 * are two hostnames on one server, and on 31 Dec 2026 three tenants across `wd5` and `wd3` were refused with 429 in
 * the same second (12:00:27Z) while our back-off, keyed on the tenant hostname, saw three unrelated hosts and asked
 * all three. The key for every wait below is therefore the pod: `wd5.myworkdayjobs.com`, never the employer's host.
 */
const POD_HOST = /^[a-z0-9-]+\.(wd\d+)\.myworkdayjobs\.com$/i;
export function workdayPodOf(host: string): string {
  const lowered = String(host ?? "").trim().toLowerCase();
  const match = POD_HOST.exec(lowered);
  return match ? `${match[1]}.myworkdayjobs.com` : lowered;
}

/** When this host may next be read, 0 when it may be read now. */
export function workdayHostReadyAt(host: string): number {
  return hostThrottle.get(workdayPodOf(host))?.until ?? 0;
}

/** Forget every host's wait. Tests only. */
export function resetWorkdayThrottleForTests(): void {
  hostThrottle.clear();
  hostLastRequestAt.clear();
}

/** Record a refusal: the provider's own Retry-After wins, otherwise a jittered exponential backoff per host. */
export function noteWorkdayThrottle(host: string, retryAfterMs: number | null | undefined, nowMs: number = Date.now()): number {
  const key = workdayPodOf(host);
  const previous = hostThrottle.get(key)?.strikes ?? 0;
  const strikes = Math.min(previous + 1, 10);
  const exponential = Math.min(WORKDAY_BASE_BACKOFF_MS * 2 ** (strikes - 1), WORKDAY_MAX_BACKOFF_MS);
  // Jitter keeps several sources on one host from coming back in lockstep after a shared refusal.
  const jittered = Math.round(exponential * (0.75 + Math.random() * 0.5));
  const wait = Math.max(0, Math.min(retryAfterMs ?? jittered, WORKDAY_MAX_BACKOFF_MS));
  const until = nowMs + wait;
  hostThrottle.set(key, { until, strikes });
  return until;
}

/** A completed read clears the host's strikes, so a host that recovers is not punished for one bad minute. */
export function clearWorkdayThrottle(host: string): void {
  hostThrottle.delete(workdayPodOf(host));
}
/** A page cap, not a total: the reader stops on a short page, so this only bounds a board that never ends. */
export const WORKDAY_MAX_PAGES = 200;

const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const SITE = /^[A-Za-z0-9._-]{1,64}$/;

export type WorkdayTarget = {
  /** The host the postings live on, lowercased: `accenture.wd103.myworkdayjobs.com`. */
  host: string;
  /** The career site on that host: `AccentureCareers`. Null when the token carried only a host. */
  site: string | null;
  /** The tenant the CXS path needs: the host's first label, `accenture`. */
  tenant: string;
};

/**
 * The target a Workday source names. Two shapes are accepted, and only these:
 *   `host`                  - the bare host, which every provider that needs only a host still uses (D-1025);
 *   `host/site`             - one path segment, which is what Workday needs.
 * Anything else (a scheme, a deeper path, a trailing slash, a port, a query) is refused rather than cleaned up.
 */
export function workdayTargetOf(token: string): WorkdayTarget | null {
  const raw = (token ?? "").trim();
  if (!raw || raw.includes("://") || raw.includes("?") || raw.includes("#") || raw.includes(":")) return null;
  const parts = raw.split("/");
  if (parts.length > 2) return null;
  const host = parts[0].toLowerCase();
  if (!HOST.test(host)) return null;
  const site = parts.length === 2 ? parts[1] : null;
  if (parts.length === 2 && !SITE.test(site as string)) return null;
  const tenant = host.split(".")[0];
  return { host, site, tenant };
}

/** The search endpoint for one page. Refuses a target with no site: the site cannot be guessed from the host. */
export function workdaySearchUrl(target: WorkdayTarget): string | null {
  if (!target.site) return null;
  return `https://${target.host}/wday/cxs/${target.tenant}/${target.site}/jobs`;
}

/** The public page of one posting, which is where the JSON-LD JobPosting block lives. */
export function workdayPostingUrl(target: WorkdayTarget, externalPath: string): string | null {
  if (!target.site) return null;
  const path = (externalPath ?? "").trim();
  if (!path.startsWith("/job/") || path.includes("..")) return null;
  return `https://${target.host}/en-US/${target.site}${path}`;
}

/** The search body for one page. The term is the caller's; the rest is fixed. */
export function workdaySearchBody(searchText: string, offset: number): string {
  const start = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  return JSON.stringify({ appliedFacets: {}, limit: WORKDAY_PAGE_SIZE, offset: start, searchText: searchText ?? "" });
}

type WorkdayPosting = { title?: unknown; externalPath?: unknown; postedOn?: unknown; locationsText?: unknown; bulletFields?: unknown };

/** The postings on one page, or null when the payload is not a Workday search response at all. */
export function workdayPagePostings(payload: unknown): WorkdayPosting[] | null {
  if (!payload || typeof payload !== "object") return null;
  const postings = (payload as { jobPostings?: unknown }).jobPostings;
  return Array.isArray(postings) ? (postings as WorkdayPosting[]) : null;
}

/**
 * A read that stopped before the end of the board leaves its place in `etag` as `cursor:<offset>`, and the next sweep
 * starts there instead of at the top. A board read to its end clears the cursor, so the following sweep reads it whole.
 */
export function workdayCursorOf(etag: string | null | undefined): number {
  const match = /(?:^|@)cursor:(\d+)(?:@|$)/.exec(String(etag ?? "").trim());
  const value = match ? Number(match[1]) : 0;
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** The board's own count of postings, which is what a read has to match before it may call itself complete. */
export function workdayPageTotal(payload: unknown): number | null {
  if (!payload || typeof payload !== "object") return null;
  const total = (payload as { total?: unknown }).total;
  return typeof total === "number" && Number.isFinite(total) && total >= 0 ? total : null;
}

/**
 * JOBS-workday-work-mode (#5730): the posting's own location label is the one mode signal the list payload carries
 * ("Remote, UK", "Taiwan - Remote", "Hybrid - London"). A label with no mode word stays `unknown` - never the
 * greenhouse parser's onsite default, which would publish a located role the employer never stated.
 */
export function workdayWorkModeFromLocation(location: string | null | undefined): "hybrid" | "remote" | "unknown" {
  const text = typeof location === "string" ? location : "";
  if (/\bhybrid\b/i.test(text)) return "hybrid";
  if (/\bremote\b/i.test(text)) return "remote";
  return "unknown";
}

/** One posting as a catalog job. The list carries no description or real date; the mode comes only from its label. */
export function workdayJobOf(target: WorkdayTarget, posting: WorkdayPosting): NormalizedCatalogJob | null {
  const title = typeof posting.title === "string" ? posting.title.trim() : "";
  const externalPath = typeof posting.externalPath === "string" ? posting.externalPath.trim() : "";
  if (!title || !externalPath) return null;
  const applyUrl = workdayPostingUrl(target, externalPath);
  if (!applyUrl) return null;
  const fields = Array.isArray(posting.bulletFields) ? posting.bulletFields.filter((value): value is string => typeof value === "string") : [];
  const reqId = fields[0]?.trim();
  // The location is `locationsText` on the boards measured on 22-23 Dec 2026 ("India - Gurgaon", "Washington -
  // Seattle Campus"); `bulletFields` carries only the requisition id there, so the second bullet is the fallback for
  // older shapes rather than the primary. Reading the bullet first published every job with no location at all.
  const locationsText = typeof posting.locationsText === "string" ? posting.locationsText.trim() : "";
  const location = locationsText || fields[1]?.trim() || "";
  // "2 Locations" is a count, not a place: kept as the raw text, but not a location a filter can match on.
  const singlePlace = location !== "" && !/^\d+\s+locations?$/i.test(location);
  const externalId = reqId || externalPath.split("/").filter(Boolean).pop() || externalPath;
  return {
    externalId,
    title,
    rawLocation: location || null,
    locations: singlePlace ? [location] : [],
    workMode: workdayWorkModeFromLocation(location),
    department: null,
    applyUrl,
    snippet: "",
    // "Posted 18 Days Ago" is not a date. The posting page's JSON-LD carries the real one, and that is the verified read.
    publishedAt: null,
  };
}


/**
 * The posting page's own JSON-LD JobPosting block, which is the verified read: title, posted date, country, city and
 * req id in one place. Measured on Accenture 22 Dec 2026:
 *   {"title":"Product Designer","datePosted":"2026-12-11","identifier":{"value":"14969243"},
 *    "jobLocation":{"address":{"addressCountry":"India","addressLocality":"Bengaluru, BDC10A"}}}
 * The list a search returns has none of this but a relative "Posted 18 Days Ago", so a posting is only ever verified
 * from here.
 */
export type WorkdayPostingFacts = {
  title: string;
  postedAt: string | null;
  country: string | null;
  locality: string | null;
  reqId: string | null;
};

export function parseWorkdayPostingJsonLd(html: string): WorkdayPostingFacts | null {
  // Array.from, not a spread: the typecheck target refuses a spread of a RegExpStringIterator (TS2802).
  const blocks = Array.from(String(html ?? "").matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi));
  for (const block of blocks) {
    let parsed: unknown;
    try { parsed = JSON.parse(block[1].trim()); } catch { continue; }
    const candidates = Array.isArray(parsed) ? parsed : [parsed];
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== "object") continue;
      const posting = candidate as Record<string, unknown>;
      if (posting["@type"] !== "JobPosting") continue;
      const title = typeof posting.title === "string" ? posting.title.trim() : "";
      if (!title) continue;
      const identifier = posting.identifier as { value?: unknown } | undefined;
      const location = posting.jobLocation as { address?: Record<string, unknown> } | undefined;
      const address = location?.address ?? {};
      const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null);
      return {
        title,
        postedAt: text(posting.datePosted),
        country: text(address.addressCountry),
        locality: text(address.addressLocality),
        reqId: text(identifier?.value),
      };
    }
  }
  return null;
}

/** Reads one posting page and returns its JSON-LD facts, or null when the page carries none. */
export async function fetchWorkdayPostingFacts(
  target: WorkdayTarget,
  externalPath: string,
  opts: { fetchImpl?: GuardedFetchOptions["fetchImpl"] } = {},
): Promise<{ ok: true; facts: WorkdayPostingFacts; url: string } | { ok: false; reason: string }> {
  const url = workdayPostingUrl(target, externalPath);
  if (!url || !workdayTargetAdmitted(target)) return { ok: false, reason: "invalid_input" };
  const read = await fetchGuardedText(url, { allowedHost: [target.host], maxBytes: 2 * 1024 * 1024, fetchImpl: opts.fetchImpl });
  if (!read.ok) return { ok: false, reason: read.reason };
  const facts = parseWorkdayPostingJsonLd(read.text);
  return facts ? { ok: true, facts, url } : { ok: false, reason: "invalid_payload" };
}

/**
 * JOBS-workday-work-mode (#5730): the CXS detail endpoint for one posting. The list payload carries no mode; the
 * detail's `jobPostingInfo.remoteType` states it on tenants that set one (observed 27 Dec 2026: Genpact "Hybrid"
 * and "Office", Salesforce "Remote Home-Based" and "Office - Flexible"); Postman and Expedia answer no remoteType.
 */
export function workdayDetailUrl(target: WorkdayTarget, externalPath: string): string | null {
  if (!target.site) return null;
  const path = (externalPath ?? "").trim();
  if (!path.startsWith("/job/") || path.includes("..") || path.includes("?") || path.includes("#")) return null;
  return `https://${target.host}/wday/cxs/${target.tenant}/${target.site}${path}`;
}

/** The Workday target and posting path a public apply URL names, or null when it is not a Workday posting URL. */
export function workdayDetailTargetOf(applyUrl: string): { target: WorkdayTarget; externalPath: string } | null {
  try {
    const raw = String(applyUrl ?? "");
    if (/(?:^|[/?])\.\.(?:[/?#]|$)/.test(raw)) return null;
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (!host.endsWith(".myworkdayjobs.com")) return null;
    const parts = url.pathname.split("/").filter(Boolean).map(part => { try { return decodeURIComponent(part); } catch { return part; } });
    const jobIndex = parts.indexOf("job");
    if (jobIndex < 1) return null;
    const siteParts = parts.slice(0, jobIndex);
    if (siteParts.length > 1 && /^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(siteParts[0])) siteParts.shift();
    if (siteParts.length !== 1) return null;
    const target = workdayTargetOf(`${host}/${siteParts[0]}`);
    if (!target) return null;
    const tail = parts.slice(jobIndex);
    if (tail.length >= 2 && tail[tail.length - 1] === "apply") tail.pop();
    const externalPath = `/${tail.join("/")}`;
    return workdayDetailUrl(target, externalPath) ? { target, externalPath } : null;
  } catch { return null; }
}

/**
 * The mode a Workday detail `jobPostingInfo.remoteType` states, over the values observed on the admitted tenants
 * (27 Dec 2026): "Remote Home-Based" -> remote; "Hybrid" -> hybrid; "Office" -> onsite; "Office - Flexible" and
 * any unrecognised value stay unknown, because a flexible office is not a stated mode. A tenant with no
 * remoteType keeps the mode its location label gave.
 */
export function workdayRemoteTypeMode(value: unknown): "onsite" | "hybrid" | "remote" | "unknown" {
  if (typeof value !== "string") return "unknown";
  const text = value.trim().toLowerCase().replace(/\s+/g, " ");
  if (!text || text.includes("flexible")) return "unknown";
  if (/\bremote\b/.test(text)) return "remote";
  if (/\bhybrid\b/.test(text)) return "hybrid";
  if (/\b(?:on-?site|office)\b/.test(text)) return "onsite";
  return "unknown";
}

/** The detail payload's jobPostingInfo.remoteType, or null when the answer is not a Workday detail payload. */
export function parseWorkdayDetailRemoteType(payload: unknown): { remoteType: string | null } | null {
  if (!payload || typeof payload !== "object") return null;
  const info = (payload as { jobPostingInfo?: unknown }).jobPostingInfo;
  if (!info || typeof info !== "object" || Array.isArray(info)) return null;
  const remoteType = (info as { remoteType?: unknown }).remoteType;
  return { remoteType: typeof remoteType === "string" && remoteType.trim() ? remoteType.trim() : null };
}

/**
 * Read one posting's detail remoteType under the board reader's rules: an admitted target only, no request inside
 * a host's 429 wait, the host's minimum interval held before the request, and a 429/403 remembered per host with
 * no retry here.
 */
export async function fetchWorkdayDetailRemoteType(
  target: WorkdayTarget,
  externalPath: string,
  opts: { fetchImpl?: GuardedFetchOptions["fetchImpl"]; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<{ ok: true; remoteType: string | null } | { ok: false; reason: string }> {
  const url = workdayDetailUrl(target, externalPath);
  if (!url || !target.site) return { ok: false, reason: "invalid_input" };
  if (!workdayTargetAdmitted(target) || !isSourceAdmitted("workday", `${target.host}/${target.site}`)) return { ok: false, reason: "invalid_input" };
  const now = opts.now ?? (() => Date.now());
  const readyAt = workdayHostReadyAt(target.host);
  if (readyAt > now()) return { ok: false, reason: "throttled" };
  const last = hostLastRequestAt.get(workdayPodOf(target.host));
  if (last !== undefined) {
    const wait = WORKDAY_MIN_HOST_INTERVAL_MS - (now() - last);
    if (wait > 0) await (opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))))(wait);
  }
  hostLastRequestAt.set(workdayPodOf(target.host), now());
  const read = await fetchGuardedJson(url, { allowedHost: [target.host], fetchImpl: opts.fetchImpl });
  if (!read.ok) {
    if (read.reason === "http_error" && (read.status === 429 || read.status === 403)) noteWorkdayThrottle(target.host, read.retryAfterMs, now());
    return { ok: false, reason: read.reason };
  }
  const parsed = parseWorkdayDetailRemoteType(read.payload);
  if (!parsed) return { ok: false, reason: "invalid_payload" };
  return { ok: true, remoteType: parsed.remoteType };
}

/** One job's mode read is not repeated on every page view; a failed, throttled or empty answer waits this long. */
export const WORKDAY_DETAIL_RETRY_MS = 10 * 60_000;
const detailAttemptedAt = new Map<number, number>();
const detailInFlight = new Set<number>();

/** Forget every in-flight and retry record. Tests only. */
export function resetWorkdayDetailStateForTests(): void {
  detailAttemptedAt.clear();
  detailInFlight.clear();
}

/**
 * Persist a sourced Workday mode over an unknown stored mode only; a stated mode is never overwritten.
 *
 * INJECT-db (2 Jan 2027): the getter is a parameter, not an import reached through this module. fullReadForce.test.ts
 * imports this file for resetWorkdayThrottleForTests and carried a ../db mock only because the import above was
 * static; production passes nothing and gets getDb.
 */
export async function persistWorkdayWorkMode(
  jobId: number,
  mode: "onsite" | "hybrid" | "remote",
  opts: { getDb?: typeof getDb } = {},
): Promise<boolean> {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return false;
  const db = await (opts.getDb ?? (async () => (await import("../db")).getDb()))();
  if (!db) return false;
  const result = await db.update(catalogJobs).set({ workMode: mode }).where(and(eq(catalogJobs.id, jobId), eq(catalogJobs.workMode, "unknown")));
  const header = Array.isArray(result) ? result[0] : result;
  return Number((header as { affectedRows?: number } | undefined)?.affectedRows ?? 0) > 0;
}

/**
 * JOBS-workday-work-mode (#5730): when a job page reads a Workday job whose stored mode is still unknown, source
 * the detail remoteType in the background and persist the mode so later reads carry it. Never awaited by a page
 * request; at most one read per job at a time and none again inside WORKDAY_DETAIL_RETRY_MS; a 429 is remembered
 * on the host and leaves the row unknown.
 */
export function resolveWorkdayWorkModeInBackground(
  jobId: number,
  applyUrl: string,
  opts: { fetchImpl?: GuardedFetchOptions["fetchImpl"]; now?: () => number; sleep?: (ms: number) => Promise<void>; persist?: (jobId: number, mode: "onsite" | "hybrid" | "remote") => Promise<boolean> } = {},
): Promise<void> {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return Promise.resolve();
  const parsed = workdayDetailTargetOf(applyUrl);
  if (!parsed) return Promise.resolve();
  const at = (opts.now ?? (() => Date.now()))();
  const attempted = detailAttemptedAt.get(jobId);
  if (attempted !== undefined && at - attempted < WORKDAY_DETAIL_RETRY_MS) return Promise.resolve();
  if (detailInFlight.has(jobId)) return Promise.resolve();
  detailAttemptedAt.set(jobId, at);
  detailInFlight.add(jobId);
  return (async () => {
    try {
      const read = await fetchWorkdayDetailRemoteType(parsed.target, parsed.externalPath, opts);
      if (!read.ok || read.remoteType === null) return;
      const mode = workdayRemoteTypeMode(read.remoteType);
      if (mode === "unknown") return;
      await (opts.persist ?? persistWorkdayWorkMode)(jobId, mode);
    } catch { /* an unread or unsaved mode leaves the row unknown; the page has already answered */ }
    finally { detailInFlight.delete(jobId); }
  })();
}

/**
 * Reads a Workday career site: page after page until a page comes back with fewer rows than asked for, or the page cap
 * is reached. `total` is read for nothing and never ends the read.
 */
export async function fetchWorkdayJobBoard(
  // `etag` is our own stored resume cursor for this board, not a validator: Workday's search endpoint is a POST and
  // fetchGuardedWorkdayJobs sends no conditional request, so nothing here compares it against the host. Declared for
  // the same reason greenhouse declares it - the sync hands the stored row's etag to every reader - and read below to
  // start where the last sweep stopped (JOBS-accumulate, 23 Dec 2026).
  source: { provider: string; boardToken: string; evidenceUrl?: string; etag?: string | null },
  opts: {
    fetchImpl?: GuardedFetchOptions["fetchImpl"]; maxPages?: number; searchText?: string; now?: () => number;
    /**
     * The ids the caller already holds for this board. When every posting on the first page is already known, the
     * board has nothing new at the top and the rest of the walk is skipped: that is what keeps an hourly sweep from
     * re-reading a whole board every hour, and it is the same lever that keeps the rate limit out of reach. `total` is
     * not used for this either, for the same reason it is not used to stop.
     */
    knownExternalIds?: readonly string[];
    /** Pages this read may spend on the host. The sweep's own allowance, not the board's size. */
    pageBudget?: number;
    /** Test seam: never actually sleep. */
    sleep?: (ms: number) => Promise<void>;
    /**
     * JOBS-admission-reprobe (owner, 3 Jan 2027): the sweep sets this for one read of a host whose refusal is a
     * challenge, once the re-probe interval has passed. It passes that refusal and nothing else - a robots or
     * page_count refusal is refused with or without it - and the outcome decides whether the host stays admitted.
     */
    probeAdmission?: boolean;
  } = {}
): Promise<FetchJobBoardResult> {
  const target = workdayTargetOf(source.boardToken);
  const url = target ? workdaySearchUrl(target) : null;
  if (!target || !url) return { ok: false, reason: "invalid_input" };
  const probe = opts.probeAdmission === true ? { probe: true } : {};
  if (!workdayTargetAdmitted(target, probe) || !isSourceAdmitted("workday", `${target.host}/${target.site}`, probe)) return { ok: false, reason: "invalid_input" };
  const pages = Math.max(1, Math.min(opts.maxPages ?? WORKDAY_MAX_PAGES, WORKDAY_MAX_PAGES));
  const budget = Math.max(1, Math.min(opts.pageBudget ?? WORKDAY_SWEEP_PAGE_BUDGET, pages));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const searchText = opts.searchText ?? "";
  const jobs: NormalizedCatalogJob[] = [];
  const seen = new Set<string>();
  const known = opts.knownExternalIds ? new Set(opts.knownExternalIds) : null;
  let bytes = 0;
  // The board's own total, read from the first page. A read that comes back short of it is not the whole board, and
  // must never be stored as one - the failure that put 50 of Expedia's 115 postings on the site labelled "complete".
  let boardTotal: number | null = null;
  let stoppedOnKnownIds = false;
  let finished = false;
  // Where this read starts: at the top, or where the last sweep stopped. A board bigger than the sweep's budget is
  // read across consecutive sweeps instead of being restarted from the top and never finishing.
  let offset = workdayCursorOf(source.etag);
  const resumed = offset > 0;
  // JOBS-absence-by-pass (owner, 24 Dec 2026): the stamp of the pass this read belongs to, carried across slices in
  // the cursor. A read that starts at the top begins a pass; a resumed read keeps the one it was already in. It is
  // taken once, at the read's start, because every slice of one read belongs to the same pass - including the tail
  // return below, which is outside the page loop.
  const passStartedAt = boardPassStartedAt(source.etag) ?? new Date(opts.now?.() ?? Date.now());
  let pagesRead = 0;
  // Whether this read ended because a window added nothing, which is the one end that is the board's own end without
  // the board having said so. It is named separately so the tail return can say which end it reached.
  let endedByRepeatedWindow = false;
  // JOBS-cap-repeat (owner, 26 Dec 2026): at or above the provider's cap, a window that adds nothing is the cap
  // talking, not the board ending. Workday repeats ids it has already served past that point, so the repetition says
  // "there is no new page here", never "the board has ended". Genpact, measured 25-26 Dec 2026: the repeated window
  // ended a pass at a capped total, the pass closed the 255 postings it had not returned (2117 -> 1862), the next pass
  // re-added 100 of them, and the count oscillated. Ending at the cap instead closes nothing, because a board of
  // exactly the cap cannot be told from a truncated one.
  let endedAtCap = false;
  // JOBS-accumulate (owner, 25 Dec 2026): Workday caps every search at 2,000 postings, so an offset at or past that cap
  // has nothing left to read - there is no page 2,001 to ask for. Genpact's cursor climbed to 4,680 doing exactly that,
  // six requests a sweep for ids it already held, and its walk could never end because the board's own total is the cap
  // and a capped total is deliberately never trusted as a size. This ends the pass instead of walking past the end.
  if (offset >= WORKDAY_TOTAL_CAP) {
    // `cap`, not `end` (JOBS-absence-by-pass, owner, 25 Dec 2026): this pass is over, but the board was not read
    // whole - a board of exactly the cap cannot be told from a truncated one - so the end may close nothing and must
    // not mark the board as read in full. boardPassCompletion is what enforces both.
    return { ok: true, notModified: false, jobs, bytes, etag: null, whole: false, passComplete: "cap" };
  }
  while (pagesRead < budget) {
    // JOBS-workday-count-unobservable (31 Dec 2026): the walk can reach the cap mid-read as well as start past it. The
    // cursor moves 120 postings a sweep (1800 -> 1920 -> 2040), so a resumed read never starts at 2,000; it crosses it
    // here, and past it Workday answers an empty or repeated window with total 0, which the checks below read as the
    // board's own end. That end closed 43 genpact postings on 31 Dec (2049 -> 2006) and published no cap flag. The
    // check before the loop and this one are the same rule: at the cap there is no page left to ask for.
    if (offset >= WORKDAY_TOTAL_CAP) { finished = true; endedAtCap = true; break; }
    // Inside a wait this host set: make no request at all, and let the sweep come back later. A throttled source
    // finishes on a later sweep rather than fighting for it in this one.
    const now = opts.now?.() ?? Date.now();
    const readyAt = workdayHostReadyAt(target.host);
    if (readyAt > now) {
      if (pagesRead === 0) return { ok: false, reason: "http_error", status: 429, retryAfterMs: readyAt - now };
      return { ok: true, notModified: false, jobs, bytes, etag: boardCursorValue(offset, passStartedAt), whole: false };
    }
    // Never back to back: hold the host's minimum interval before each request after the first.
    const last = hostLastRequestAt.get(workdayPodOf(target.host));
    if (last !== undefined) {
      const wait = WORKDAY_MIN_HOST_INTERVAL_MS - (now - last);
      if (wait > 0) await sleep(wait);
    }
    hostLastRequestAt.set(workdayPodOf(target.host), opts.now?.() ?? Date.now());
    const read = await fetchGuardedWorkdayJobs(url, workdaySearchBody(searchText, offset), {
      allowedHost: [target.host], fetchImpl: opts.fetchImpl,
    });
    // A 304 cannot happen here (the search POST sends no validator), but the result type allows it and the payload
    // must not be read off it. The flag, not the key, is what distinguishes the two shapes.
    if (read.ok && read.notModified) {
      if (pagesRead === 0) return { ok: false, reason: "http_error", status: 304 };
      return { ok: true, notModified: false, jobs, bytes, etag: boardCursorValue(offset, passStartedAt), whole: false };
    }
    if (!read.ok) {
      // 429 or 403 from the host: remember the wait per host and stop. Never a retry here.
      if (read.reason === "http_error" && (read.status === 429 || read.status === 403)) {
        // A throttle is a rate signal for the whole host, not a partial board: the rows read so far are dropped and the
        // source is held, so nothing is published on the strength of a read the host cut short.
        noteWorkdayThrottle(target.host, read.retryAfterMs, now);
        return { ok: false, reason: "http_error", status: read.status, ...(read.retryAfterMs === undefined ? {} : { retryAfterMs: read.retryAfterMs }) };
      }
      if (pagesRead === 0) return { ok: false, reason: read.reason };
      return { ok: true, notModified: false, jobs, bytes, etag: boardCursorValue(offset, passStartedAt), whole: false };
    }
    bytes += read.bytes;
    const postings = workdayPagePostings(read.payload);
    if (!postings) {
      if (pagesRead === 0) return { ok: false, reason: "invalid_payload" };
      return { ok: true, notModified: false, jobs, bytes, etag: boardCursorValue(offset, passStartedAt), whole: false };
    }
    if (boardTotal === null) boardTotal = workdayPageTotal(read.payload);
    pagesRead += 1;
    if (postings.length === 0) { finished = true; break; }
    let added = 0;
    for (const posting of postings) {
      const job = workdayJobOf(target, posting);
      if (job && !seen.has(job.externalId)) { seen.add(job.externalId); jobs.push(job); added += 1; }
    }
    // A window that adds nothing is the end of the board. Past its end the API repeats postings it has already served,
    // so no short page ever arrives and the walk would otherwise continue forever, one window an hour, re-reading ids
    // the row already holds. This is the signal that does not depend on trusting the board's reported total.
    if (added === 0 && pagesRead > 0) {
      finished = true;
      endedByRepeatedWindow = true;
      endedAtCap = boardTotal !== null && boardTotal >= WORKDAY_TOTAL_CAP;
      break;
    }
    // Nothing new at the top of the board: the caller already holds every id on the first page, so the rest of the
    // walk would only re-read rows it has. This only applies to a read that started at the top.
    if (!resumed && pagesRead === 1 && known && postings.every(posting => {
      const job = workdayJobOf(target, posting);
      return job ? known.has(job.externalId) : true;
    })) { stoppedOnKnownIds = true; break; }
    offset += postings.length;
    const countedBoard = boardTotal !== null && boardTotal > 0 && boardTotal < WORKDAY_TOTAL_CAP;
    // The board told us its size: reaching it is the end. Without a usable count, a short page is the end.
    if (countedBoard && offset >= (boardTotal as number)) { finished = true; break; }
    if (!countedBoard && postings.length < WORKDAY_PAGE_SIZE) { finished = true; break; }
  }
  clearWorkdayThrottle(target.host);
  // The rows read are published either way: a board too big for one sweep surfaces the postings it did read, and its
  // cursor tells the next sweep where to carry on. A finished read clears the cursor, so the board reads whole next
  // time. The cursor is also what makes the publication partial rather than complete.
    // JOBS-accumulate: stopping because the top page is already known reads only that page. The board is NOT whole,
  // so it must not close a row it never read - the etag is cleared so the next sweep starts at the top, and `whole`
  // carries the fact the etag alone cannot.
  if (stoppedOnKnownIds) return { ok: true, notModified: false, jobs, bytes, etag: null, whole: false };
  // JOBS-accumulate (owner, 24 Dec 2026): reaching the end of the board on a RESUMED read is not the same as reading
  // the whole board. It is the last window of an accumulation, and the rows it does not contain are held from the
  // previous fifteen windows. Treating it as whole closed 863 Salesforce postings in one sweep on 23 Dec 2026 - the
  // publication said complete over its last 96. Only a read that started at offset 0 and reached the end in one pass
  // may close what it did not return; a resumed read never closes, and the nine-hour absence rule retires what really
  // vanished.
  // JOBS-absence-by-pass (owner, 25 Dec 2026): `end` says this read was itself a pass over the board from the top to
  // its own end, which is what a repeated window proves when the read started at the top. A resumed read that reaches
  // the same end is not a whole pass on its own - it is the last window of one - so it says only that it reached the
  // end (`true`), and boardPassCompletion decides whether that finishes the pass it belongs to.
  // JOBS-cap-repeat: a repeated window on a capped board names itself `cap`, exactly like an offset past the cap, so
  // boardPassCompletion cannot treat it as the end of a pass and the store closes nothing on it.
  const passComplete = finished
    ? (endedAtCap ? "cap" as const : endedByRepeatedWindow && !resumed ? "end" as const : true as const)
    : false;
  return { ok: true, notModified: false, jobs, bytes, etag: finished ? null : boardCursorValue(offset, passStartedAt), whole: finished && !resumed && !endedAtCap, passComplete };
}

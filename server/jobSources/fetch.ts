// Guarded job-board fetcher (D-174-job-catalog, packet section 5.5). Every
// request goes out through the DNS-pinned dispatcher from jobLinkPreview, to
// exactly one allowlisted host, following no redirects, with a 20 s timeout
// and a 25 MB cap. Above the cap the source becomes failing - a truncated
// job list is never returned, because a partial list would silently close
// real openings.

import { z } from "zod";
import { fetch as undiciFetch } from "undici";
import { pinnedDispatcher } from "../jobLinkPreview";
import { combineSignals, currentRefreshSignal } from "../companySeoAbort";

export const JOB_SOURCE_TIMEOUT_MS = 20_000;
/** Names SkipWait's crawler with a contact URL (D-452 (4)); robots.txt groups for "skipwait" or "skipwait.me" apply. */
export const JOB_SOURCE_USER_AGENT = "skipwait.me job catalog (+https://skipwait.me/contact)";
export const JOB_SOURCE_MAX_BYTES = 25 * 1024 * 1024;

/** Allowlisted hosts for external job board APIs (D-174-job-catalog, D-174-job-sources-more). */
export const ALLOWED_JOB_SOURCE_HOSTS = [
  "boards-api.greenhouse.io",
  "api.ashbyhq.com",
  "api.lever.co",
  "api.eu.lever.co",
  // JOBS-smartrecruiters (D-1095): the one host its public postings API answers on.
  "api.smartrecruiters.com",
] as const;
export type AllowedJobSourceHost = (typeof ALLOWED_JOB_SOURCE_HOSTS)[number];

export type GuardedFetchFailure =
  | { ok: false; reason: "refused_host" | "redirect_refused" | "http_error" | "over_cap" | "invalid_json" | "network_error" | "unsafe_destination"; status?: number; /** A reader's own sentence about what it could not read, where a bare reason would hide it. */ detail?: string; /** Where a refused redirect points (page reads only): never followed here. */ location?: string; /** A provider's own Retry-After, in milliseconds, when it sent one on a refusal. */ retryAfterMs?: number }
  | { ok: false; reason: "invalid_input" };
export type GuardedFetchResult = { ok: true; payload: unknown; bytes: number } | GuardedFetchFailure;

export type GuardedTextResult = { ok: true; text: string; bytes: number } | GuardedFetchFailure;
export type GuardedFetchOptions = { allowedHost: string | readonly string[]; fetchImpl?: typeof undiciFetch; signal?: AbortSignal };

// RFC 9110 §8.8.3: one entity-tag, not a wildcard/list. No trimming, decoding or
// weak-prefix case folding: the stored VARCHAR(255) and outgoing bytes must match.
const jobSourceEtagSchema = z.string().max(255).regex(/^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/);
/** RFC 9110 §10.2.3 Retry-After: delay-seconds or an HTTP date. Null when absent or unreadable. */
export function parseRetryAfterMs(value: string | null | undefined, nowMs: number = Date.now()): number | null {
  const raw = (value ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw)) return Math.min(Number(raw) * 1000, 60 * 60_000);
  const at = Date.parse(raw);
  if (!Number.isFinite(at)) return null;
  return Math.min(Math.max(0, at - nowMs), 60 * 60_000);
}

export function parseJobSourceEtag(value: string | null | undefined): string | null {
  const parsed = jobSourceEtagSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

type NotModifiedBoard = { ok: true; notModified: true; bytes: 0; etag: string };
export type GuardedJobBoardJsonResult =
  | { ok: true; notModified: false; payload: unknown; bytes: number; etag: string | null }
  | NotModifiedBoard
  | GuardedFetchFailure;

/** Conditional reads are restricted to the existing public board JSON APIs,
 * never policy/HTML requests or arbitrary caller-supplied headers. */
export async function fetchGuardedJobBoardJson(
  url: string,
  opts: GuardedFetchOptions & { etag?: string | null }
): Promise<GuardedJobBoardJsonResult> {
  return fetchConditionalJson(url, opts, (host, path) =>
    host === "boards-api.greenhouse.io" ? /^\/v1\/boards\/[a-z0-9-]+\/jobs$/i.test(path)
      : host === "api.ashbyhq.com" ? /^\/posting-api\/job-board\/[a-z0-9.-]+$/i.test(path)
      : host === "api.smartrecruiters.com" ? /^\/v1\/companies\/[a-z0-9._-]+\/postings$/i.test(path)
      : (host === "api.lever.co" || host === "api.eu.lever.co") && /^\/v0\/postings\/[a-z0-9.-]+$/i.test(path));
}

/**
 * SEARCH-full-description (D-465 (6)): one posting on a Greenhouse, Lever or SmartRecruiters board,
 * read with the same validator rules as the board itself (D-452 (4): conditional reads). The path
 * is one board token and one posting id and the URL carries no query, so nothing a caller typed
 * can be fetched.
 */
export async function fetchGuardedJobPostingJson(
  url: string,
  opts: GuardedFetchOptions & { etag?: string | null }
): Promise<GuardedJobBoardJsonResult> {
  return fetchConditionalJson(url, opts, (host, path, search) => !search && (
    host === "boards-api.greenhouse.io" ? /^\/v1\/boards\/[a-z0-9-]+\/jobs\/[1-9]\d{0,18}$/i.test(path)
      : host === "api.smartrecruiters.com" ? /^\/v1\/companies\/[a-z0-9][a-z0-9._-]{0,119}\/postings\/[a-z0-9][a-z0-9-]{0,63}$/i.test(path)
      : (host === "api.lever.co" || host === "api.eu.lever.co") && /^\/v0\/postings\/[a-z0-9.-]+\/[a-z0-9-]+$/i.test(path)));
}

async function fetchConditionalJson(
  url: string,
  opts: GuardedFetchOptions & { etag?: string | null },
  supported: (host: string, path: string, search: string) => boolean
): Promise<GuardedJobBoardJsonResult> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, reason: "invalid_input" }; }
  if (!supported(parsed.hostname, parsed.pathname, parsed.search) || parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || parsed.hash) {
    return { ok: false, reason: "refused_host" };
  }
  const res = await fetchGuardedBytes(url, { ...opts, etag: parseJobSourceEtag(opts.etag), accept: "application/json", maxBytes: JOB_SOURCE_MAX_BYTES });
  if (!res.ok || "notModified" in res) return res;
  try {
    return { ok: true, notModified: false, payload: JSON.parse(res.body.toString("utf8")), bytes: res.bytes, etag: res.etag };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

/**
 * SEARCH-jobs-workday (issue #4521): Workday's career-site search is a POST whose body is the query, so it needs a
 * guarded POST rather than a guarded GET. Same guard as every other job-source read - one allowlisted host, https,
 * no redirect, the 20-second timeout, the byte cap, the pinned dispatcher - plus a path shape that allows exactly one
 * tenant segment and one site segment under `/wday/cxs/`, so nothing a caller typed can reach another endpoint.
 */
export async function fetchGuardedWorkdayJobs(
  url: string,
  body: string,
  opts: GuardedFetchOptions & { maxBytes?: number }
): Promise<GuardedJobBoardJsonResult> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, reason: "invalid_input" }; }
  const allowed = Array.isArray(opts.allowedHost) ? opts.allowedHost.includes(parsed.hostname) : parsed.hostname === opts.allowedHost;
  if (!allowed || parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || parsed.hash || parsed.search
    || !/^\/wday\/cxs\/[a-z0-9._-]{1,64}\/[A-Za-z0-9._-]{1,64}\/jobs$/.test(parsed.pathname)) {
    return { ok: false, reason: "refused_host" };
  }
  const res = await fetchGuardedBytes(url, { ...opts, etag: null, accept: "application/json", maxBytes: opts.maxBytes ?? JOB_SOURCE_MAX_BYTES, method: "POST", body });
  if (!res.ok) return res;
  if ("notModified" in res) return { ok: false, reason: "http_error", status: 304 };
  try {
    return { ok: true, notModified: false, payload: JSON.parse(res.body.toString("utf8")), bytes: res.bytes, etag: null };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

/**
 * JOBS-phenom (D-1126, owner, 23 Dec 2026): a phenom career site answers its posting list on a POST to `/widgets`,
 * the same call its own search page makes. Same guard as every other job-source read - one allowlisted host, https,
 * no redirect, the 20-second timeout, the byte cap, the pinned dispatcher - and a path that can only be `/widgets`,
 * so nothing a caller typed can reach another endpoint on that host.
 */
export async function fetchGuardedPhenomWidgets(
  url: string,
  body: string,
  opts: GuardedFetchOptions & { maxBytes?: number }
): Promise<GuardedJobBoardJsonResult> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return { ok: false, reason: "invalid_input" }; }
  const allowed = Array.isArray(opts.allowedHost) ? opts.allowedHost.includes(parsed.hostname) : parsed.hostname === opts.allowedHost;
  if (!allowed || parsed.protocol !== "https:" || parsed.port || parsed.username || parsed.password || parsed.hash || parsed.search
    || parsed.pathname !== "/widgets") {
    return { ok: false, reason: "refused_host" };
  }
  const res = await fetchGuardedBytes(url, { ...opts, etag: null, accept: "application/json", maxBytes: opts.maxBytes ?? JOB_SOURCE_MAX_BYTES, method: "POST", body });
  if (!res.ok) {
    // JOBS-phenom-evidence (owner, 24 Dec 2026): an admin read "http_error" with no number in it while Adobe's own
    // board answered every other client. The status is the board's answer, so it travels in the sentence.
    if (res.reason !== "http_error" || res.detail || res.status === undefined) return res;
    return { ...res, detail: `the board answered HTTP ${res.status}` };
  }
  if ("notModified" in res) return { ok: false, reason: "http_error", status: 304, detail: "the board answered 304 to a read that sends no validator" };
  const text = res.body.toString("utf8");
  try {
    return { ok: true, notModified: false, payload: JSON.parse(text), bytes: res.bytes, etag: null };
  } catch {
    return { ok: false, reason: "invalid_json", detail: `the board answered ${res.bytes} bytes that are not JSON: ${phenomBodySnippet(text)}` };
  }
}

/**
 * The first 200 characters of a body a reader could not parse, with runs of whitespace collapsed, so the sentence an
 * admin reads can tell a challenge page from a JSON error document and from a list that was cut off mid-array.
 */
export function phenomBodySnippet(text: string, limit = 200): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > limit ? `${collapsed.slice(0, limit)}...` : collapsed;
}

export async function fetchGuardedJson(url: string, opts: GuardedFetchOptions): Promise<GuardedFetchResult> {
  const res = await fetchGuardedBytes(url, { ...opts, etag: null, accept: "application/json", maxBytes: JOB_SOURCE_MAX_BYTES });
  if (!res.ok) return res;
  if ("notModified" in res) return { ok: false, reason: "http_error", status: 304 };
  let payload: unknown;
  try {
    payload = JSON.parse(res.body.toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
  return { ok: true, payload, bytes: res.bytes };
}

/**
 * SEARCH-worldwide-company-jobs (D-423): a board's own public page, read as text under the same guard
 * (one allowlisted host, no redirects, timeout, byte cap) so its company name and website can be read.
 */
export async function fetchGuardedText(url: string, opts: GuardedFetchOptions & { maxBytes: number }): Promise<GuardedTextResult> {
  const res = await fetchGuardedBytes(url, { ...opts, etag: null, accept: "text/html", exposeRedirect: true });
  if (!res.ok) return res;
  if ("notModified" in res) return { ok: false, reason: "http_error", status: 304 };
  return { ok: true, text: res.body.toString("utf8"), bytes: res.bytes };
}

/** A redirect's target as an absolute public https address with no credentials or port, or undefined. */
function redirectLocation(value: string | null, from: URL): string | undefined {
  if (!value || value.length > 2_000) return undefined;
  try {
    const target = new URL(value, from);
    return target.protocol === "https:" && !target.username && !target.password && !target.port ? target.href : undefined;
  } catch {
    return undefined;
  }
}

async function fetchGuardedBytes(
  url: string,
  opts: GuardedFetchOptions & { accept: string; maxBytes: number; etag?: string | null; exposeRedirect?: boolean; method?: "GET" | "POST"; body?: string }
): Promise<{ ok: true; body: Buffer; bytes: number; etag: string | null } | NotModifiedBoard | GuardedFetchFailure> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: "invalid_input" };
  }
  const isAllowedHost = Array.isArray(opts.allowedHost)
    ? opts.allowedHost.includes(parsed.hostname)
    : parsed.hostname === opts.allowedHost;
  if (parsed.protocol !== "https:" || !isAllowedHost) {
    return { ok: false, reason: "refused_host" };
  }
  let response;
  let dispatcher;
  try {
    dispatcher = opts.fetchImpl ? undefined : await pinnedDispatcher(parsed.hostname);
  } catch {
    // The DNS pin refused the destination (unresolvable or private address):
    // a distinct failure reason from a network error - no request was made.
    return { ok: false, reason: "unsafe_destination" };
  }
  const etag = parseJobSourceEtag(opts.etag);
  try {
    const doFetch = opts.fetchImpl ?? undiciFetch;
    // The 20 s request timeout, plus the refresh's own signal when this read is one the refresh
    // scheduler can walk away from: aborting it stops the request instead of leaking it.
    const refreshSignal = opts.signal ?? currentRefreshSignal();
    response = await doFetch(url, {
      dispatcher,
      redirect: "manual",
      ...(opts.method === "POST" ? { method: "POST", body: opts.body ?? "" } : {}),
      signal: refreshSignal ? combineSignals(AbortSignal.timeout(JOB_SOURCE_TIMEOUT_MS), refreshSignal) : AbortSignal.timeout(JOB_SOURCE_TIMEOUT_MS),
      headers: {
        accept: opts.accept,
        "user-agent": JOB_SOURCE_USER_AGENT,
        ...(opts.method === "POST" ? { "content-type": "application/json" } : {}),
        ...(etag ? { "if-none-match": etag } : {}),
      },
    });
  } catch {
    return { ok: false, reason: "network_error" };
  }
  // RFC 9110 §15.4.5: 304 has no content, even when Content-Length describes
  // the selected representation. Only a condition we actually sent permits it.
  if (response.status === 304 && etag) return { ok: true, notModified: true, bytes: 0, etag };
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    // The redirect is still refused here. A page read is told where it points, so the career reader can decide
    // whether to ask for that address in its own guarded request (same site only); a board feed read is not.
    const location = opts.exposeRedirect ? redirectLocation(response.headers.get("location"), parsed) : undefined;
    return { ok: false, reason: "redirect_refused", status: response.status, ...(location ? { location } : {}) };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    // A refusal that names its own wait is the provider telling us our rate is wrong. Keep that number: the reader
    // honours it rather than guessing, and never retries inside the request that earned it.
    const retryAfterMs = parseRetryAfterMs(response.headers.get("retry-after"));
    return { ok: false, reason: "http_error", status: response.status, ...(retryAfterMs === null ? {} : { retryAfterMs }) };
  }
  const declared = Number(response.headers.get("content-length") || 0);
  if (declared > opts.maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "over_cap" };
  }
  const reader = response.body?.getReader();
  if (!reader) return { ok: false, reason: "network_error" };
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > opts.maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: "over_cap" };
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, reason: "network_error" };
  }
  return { ok: true, body: Buffer.concat(chunks), bytes: total, etag: parseJobSourceEtag(response.headers.get("etag")) };
}

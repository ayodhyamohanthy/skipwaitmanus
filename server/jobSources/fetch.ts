// Guarded job-board fetcher (D-174-job-catalog, packet section 5.5). Every
// request goes out through the DNS-pinned dispatcher from jobLinkPreview, to
// exactly one allowlisted host, following no redirects, with a 20 s timeout
// and a 25 MB cap. Above the cap the source becomes failing - a truncated
// job list is never returned, because a partial list would silently close
// real openings.

import { fetch as undiciFetch } from "undici";
import { pinnedDispatcher } from "../jobLinkPreview";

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
] as const;
export type AllowedJobSourceHost = (typeof ALLOWED_JOB_SOURCE_HOSTS)[number];

export type GuardedFetchFailure =
  | { ok: false; reason: "refused_host" | "redirect_refused" | "http_error" | "over_cap" | "invalid_json" | "network_error" | "unsafe_destination"; status?: number }
  | { ok: false; reason: "invalid_input" };
export type GuardedFetchResult = { ok: true; payload: unknown; bytes: number } | GuardedFetchFailure;

export type GuardedTextResult = { ok: true; text: string; bytes: number } | GuardedFetchFailure;
type GuardedFetchOptions = { allowedHost: string | readonly string[]; fetchImpl?: typeof undiciFetch };

export async function fetchGuardedJson(url: string, opts: GuardedFetchOptions): Promise<GuardedFetchResult> {
  const res = await fetchGuardedBytes(url, { ...opts, accept: "application/json", maxBytes: JOB_SOURCE_MAX_BYTES });
  if (!res.ok) return res;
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
  const res = await fetchGuardedBytes(url, { ...opts, accept: "text/html" });
  if (!res.ok) return res;
  return { ok: true, text: res.body.toString("utf8"), bytes: res.bytes };
}

async function fetchGuardedBytes(
  url: string,
  opts: GuardedFetchOptions & { accept: string; maxBytes: number }
): Promise<{ ok: true; body: Buffer; bytes: number } | GuardedFetchFailure> {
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
  try {
    const doFetch = opts.fetchImpl ?? undiciFetch;
    response = await doFetch(url, {
      dispatcher,
      redirect: "manual",
      signal: AbortSignal.timeout(JOB_SOURCE_TIMEOUT_MS),
      headers: { accept: opts.accept, "user-agent": JOB_SOURCE_USER_AGENT },
    });
  } catch {
    return { ok: false, reason: "network_error" };
  }
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "redirect_refused", status: response.status };
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return { ok: false, reason: "http_error", status: response.status };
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
  return { ok: true, body: Buffer.concat(chunks), bytes: total };
}

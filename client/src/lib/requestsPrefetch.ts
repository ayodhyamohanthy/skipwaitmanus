// PERF-requests-usable (Refs #2665): index.html starts the three /requests reads at page load on /requests, from any
// cookie session (the sw-signed-in hint is not required), in parallel with the route shell and the app download, so the
// page's next step and its LCP (the Skippy paragraph) do not wait for auth.me, then /api/company-referrals/mine and its
// open referrals, and only then /api/skippie/access. Each read takes its one early answer once; a stale, absent or
// network-failed answer asks the server normally.

/** An early answer older than this is not used: the page asks the server for a fresh one. */
export const REQUESTS_PREFETCH_MAX_AGE_MS = 30_000;

export type RequestsPrefetchKey = "mine" | "interests" | "skippy";
type PrefetchedRequests = { at: number } & Partial<Record<RequestsPrefetchKey, Promise<Response>>>;
const holder = globalThis as unknown as { __swRequests?: PrefetchedRequests };

/** Takes this key's early answer once (removing it from the holder), or null when absent, stale or failed. */
export function takePrefetchedRequests(key: RequestsPrefetchKey): Promise<Response | null> | null {
  const early = holder.__swRequests;
  if (!early) return null;
  if (Date.now() - early.at > REQUESTS_PREFETCH_MAX_AGE_MS) { holder.__swRequests = undefined; return null; }
  const answer = early[key];
  if (!answer) return null;
  delete early[key];
  if (!early.mine && !early.interests && !early.skippy) holder.__swRequests = undefined;
  return answer.catch(() => null);
}

/** True while sw-prefetch.js left an unread early answer waiting (the prefetched page skips the skeleton hold). */
export function hasPrefetchedRequests(): boolean {
  const early = holder.__swRequests;
  if (!early) return false;
  if (Date.now() - early.at > REQUESTS_PREFETCH_MAX_AGE_MS) { holder.__swRequests = undefined; return false; }
  return Boolean(early.mine || early.interests || early.skippy);
}

/** The early answer when one is waiting and arrived; otherwise what `request` sends, started at once. */
export async function earlyOrRequest(take: Promise<Response | null> | null, request: () => Promise<Response>): Promise<Response> {
  const prefetched = take ? await take : null;
  return prefetched ?? request();
}

/** An early auth.me answer older than this is not used: the app asks the server for a fresh one. */
export const AUTH_ME_PREFETCH_MAX_AGE_MS = 30_000;
const AUTH_ME_BATCH_INPUT = '{"0":{"json":null,"meta":{"values":["undefined"]}}}';
type PrefetchedAuthMe = { at: number; response?: Promise<Response> };
const authHolder = globalThis as unknown as { __swAuthMe?: PrefetchedAuthMe };

function requestUrlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return "";
}

function headersHaveAuthorization(headers: HeadersInit | undefined): boolean {
  if (!headers) return false;
  if (typeof Headers !== "undefined" && headers instanceof Headers) return headers.has("authorization");
  if (Array.isArray(headers)) return headers.some(([name]) => name.toLowerCase() === "authorization");
  return Object.keys(headers).some(name => name.toLowerCase() === "authorization");
}

/** True only for the single-procedure, cookie-authenticated auth.me batch that index.html prefetches. */
export function isPrefetchedAuthMeRequest(input: RequestInfo | URL, init?: RequestInit): boolean {
  let url: URL;
  try { url = new URL(requestUrlOf(input), "http://skipwait.local"); } catch { return false; }
  if (url.pathname !== "/api/trpc/auth.me" || url.searchParams.get("batch") !== "1") return false;
  if (url.searchParams.get("input") !== AUTH_ME_BATCH_INPUT) return false;
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  return !headersHaveAuthorization(init?.headers) && !headersHaveAuthorization(request?.headers);
}

/** Takes the early auth.me answer once for the matching cookie batch; null when absent, stale, another request or failed. */
export function takePrefetchedAuthMe(input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> | null {
  const early = authHolder.__swAuthMe;
  if (!early) return null;
  if (Date.now() - early.at > AUTH_ME_PREFETCH_MAX_AGE_MS) { authHolder.__swAuthMe = undefined; return null; }
  if (!isPrefetchedAuthMeRequest(input, init)) return null;
  const answer = early.response;
  authHolder.__swAuthMe = undefined;
  if (!answer) return null;
  return answer.catch(() => null);
}

// PERF-phone-budget-2500-next: sw-prefetch.js starts auth.me with the HTML, in parallel with the entry
// download, so the signed-in routes do not wait for the app to mount before the session check starts.
// The tRPC link takes that one early answer once; a stale, absent or failed answer asks the server normally.

/** An early answer older than this is not used: the app asks the server for a fresh one. */
export const AUTH_PREFETCH_MAX_AGE_MS = 30_000;

type PrefetchedAuth = { at: number; response: Promise<Response> };
const holder = globalThis as unknown as { __swAuthMe?: PrefetchedAuth };

/** The early auth.me answer for this request URL, taken once, or null when absent, stale, failed or another call. */
export function takePrefetchedAuthMe(input: RequestInfo | URL): Promise<Response | null> | null {
  const early = holder.__swAuthMe;
  if (!early) return null;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!url.includes("/api/trpc/auth.me")) return null;
  holder.__swAuthMe = undefined;
  if (Date.now() - early.at > AUTH_PREFETCH_MAX_AGE_MS) return null;
  return early.response.catch(() => null);
}

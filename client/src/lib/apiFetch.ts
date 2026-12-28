import { withTimeBound } from "./abortSignals";
import { captureClientError } from "./sentry";
import { isApiErrorReported } from "./apiResponse";

// REL-client-capture (D-212): a thin wrapper over fetch that records the calls
// that fail the way an outage looks (a 5xx, an HTML page where JSON was
// expected, a network failure) and otherwise stays invisible. It returns and
// throws exactly what fetch did, never reads the body, and reports each route at
// most once per page load so a retry loop cannot spend the Sentry quota.
// Reports carry a route template only: no query, token, id, body or message
// from the server (packet rule 3).

type ApiFailureKind = "api_5xx" | "api_html_response" | "api_network_error" | "api_read_timeout";

/**
 * READ-DEADLINE: the net under a hang, not a latency policy.
 *
 * A read that never settles leaves its consumer pending forever: React Query keeps
 * `isPending`, a `loading` flag is only cleared inside `.then`, and the branch that would
 * show an error or a Try again is never reached. On the company door that meant a skeleton
 * for good; on the referral call panel, "Loading calls…" for good.
 *
 * The number is deliberately far above any working read. Measured from the Slow 4G perf
 * runs (e2e/perfBudget.e2e.ts), a whole page - document, bundle, every read on it, paint -
 * finishes in about 2.6 s, so a legitimate read here is a fraction of a second; a hang is
 * infinite. The net only has to clear the slowest working read, and being too high costs a
 * user nothing they were not already losing, while being too low breaks working pages on a
 * bad connection for everyone. A call that is legitimately long brings its own signal from
 * timeoutSignal() and owns its own bound.
 *
 * The deadline exists to make an error branch reachable. It is not a latency budget, and a
 * timeout is not a verdict on the server: it means we stopped waiting.
 *
 * Writes are out of scope on purpose. A bare timeout on a POST turns "Saving…" into "did it
 * save?", which is the same blindness with a button on it; a write path needs a deadline
 * plus a re-read of what the write was about, and that is its own change.
 */
export const READ_DEADLINE_MS = 15_000;

/** Only reads are bounded: a method with no body. Writes keep their existing behaviour. */
function isBoundedRead(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): boolean {
  if (init?.body !== undefined && init.body !== null) return false;
  const method = requestMethod(input, init);
  return method === "GET" || method === "HEAD";
}

const reportedRoutes = new Set<string>();
const reportedQueryErrors = new Set<string>();

const ID_SEGMENT = /^(?:\d+|[A-Za-z0-9_-]{16,})$/;

/** A path with its query and hash dropped and every id-like segment replaced by `:id`. */
export function apiRouteTemplate(raw: string): string {
  let pathname: string;
  try {
    pathname = new URL(raw, "http://route.invalid").pathname;
  } catch {
    return "[unparsed]";
  }
  return pathname.split("/").map(segment => (ID_SEGMENT.test(segment) ? ":id" : segment)).join("/");
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  return "";
}

function requestMethod(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): string {
  if (init?.method) return init.method.toUpperCase();
  if (typeof Request !== "undefined" && input instanceof Request) return input.method.toUpperCase();
  return "GET";
}

function report(kind: ApiFailureKind, input: Parameters<typeof fetch>[0], init: RequestInit | undefined, status?: number): void {
  try {
    const route = apiRouteTemplate(requestUrl(input));
    if (reportedRoutes.has(route)) return;
    reportedRoutes.add(route);
    captureClientError(new Error(`${kind} ${route}`), {
      source: "api-fetch",
      kind,
      route,
      method: requestMethod(input, init),
      ...(status === undefined ? {} : { status }),
    });
  } catch {
    // Reporting must never change what the caller sees.
  }
}

function inspect(response: unknown, input: Parameters<typeof fetch>[0], init: RequestInit | undefined): void {
  try {
    if (!response || typeof response !== "object") return;
    const { status, headers } = response as { status?: unknown; headers?: unknown };
    const code = typeof status === "number" ? status : undefined;
    if (code !== undefined && code >= 500) { report("api_5xx", input, init, code); return; }
    const contentType = headers && typeof (headers as Headers).get === "function" ? (headers as Headers).get("content-type") : null;
    if (contentType && contentType.toLowerCase().includes("text/html")) report("api_html_response", input, init, code);
  } catch {
    // A test double or an unusual response is returned untouched.
  }
}

function isAbort(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

/** Same signature and result as fetch; records outage-shaped failures. */
export async function apiFetch(...args: Parameters<typeof fetch>): Promise<Response> {
  const [input, init] = args;
  // A caller that brings its own signal owns the bound, so a legitimately long read passes
  // its own deadline instead of being cut off by this one.
  const bound = init?.signal || !isBoundedRead(input, init) ? null : withTimeBound(READ_DEADLINE_MS);
  let response: Response;
  try {
    response = await (bound ? globalThis.fetch(input, { ...(init ?? {}), signal: bound.signal }) : globalThis.fetch(...args));
  } catch (error) {
    if (bound?.didTimeOut()) {
      report("api_read_timeout", input, init);
      throw new DOMException(`The read did not answer within ${READ_DEADLINE_MS} ms.`, "TimeoutError");
    }
    if (!isAbort(error)) report("api_network_error", input, init);
    throw error;
  } finally {
    bound?.done();
  }
  inspect(response, input, init);
  return response;
}

function httpStatusOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { data?: { httpStatus?: unknown } | null; status?: unknown; statusCode?: unknown };
  for (const value of [candidate.data?.httpStatus, candidate.status, candidate.statusCode]) {
    if (typeof value === "number") return value;
  }
  return undefined;
}

/**
 * React Query and mutation cache errors (client/src/main.tsx). A 4xx is the
 * user's or the session's, not an outage, and is not reported. The
 * "Unexpected token '<'" parse error is the API answering HTML: it is reported
 * as api_html_response with a fixed message instead of being dropped.
 */
export function reportQueryCacheError(error: unknown, kind: "query" | "mutation"): void {
  try {
    if (isAbort(error) || isApiErrorReported(error)) return;
    const source = kind === "query" ? "react-query" : "react-mutation";
    if (error instanceof Error && error.message.includes("Unexpected token '<'")) {
      if (reportedQueryErrors.has("api_html_response")) return;
      reportedQueryErrors.add("api_html_response");
      captureClientError(new Error("api_html_response"), { source, kind: "api_html_response" });
      return;
    }
    const status = httpStatusOf(error);
    if (status !== undefined && status >= 400 && status < 500) return;
    const key = `${source}:${error instanceof Error ? error.message : String(error)}`;
    if (reportedQueryErrors.has(key)) return;
    reportedQueryErrors.add(key);
    captureClientError(error, status === undefined ? { source } : { source, status });
  } catch {
    // Reporting must never break the query cache.
  }
}

export function resetApiFetchReportsForTests(): void {
  reportedRoutes.clear();
  reportedQueryErrors.clear();
}

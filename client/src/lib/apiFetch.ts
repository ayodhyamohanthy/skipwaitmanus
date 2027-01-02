import { POOL_BUSY_MESSAGE } from "../../../shared/poolBusy";
import { captureClientError } from "./sentry";
import { isApiErrorReported } from "./apiResponse";

// REL-client-capture (D-212): a thin wrapper over fetch that records the calls
// that fail the way an outage looks (a 5xx, an HTML page where JSON was
// expected, a network failure) and otherwise stays invisible. It returns and
// throws exactly what fetch did, never reads the body, and reports each route at
// most once per page load so a retry loop cannot spend the Sentry quota.
// Reports carry a route template only: no query, token, id, body or message
// from the server (packet rule 3).

type ApiFailureKind = "api_5xx" | "api_html_response" | "api_network_error";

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

// DEPLOY-validating-503-retry (29 Dec 2026): a 503 whose body says state:"validating" is the API answering "not yet",
// not "no". That answer comes from a gate in front of the routes, so the request never reached a handler: nothing was
// written and nothing was left half-done, which is why this one response can be sent again and no other can. A 500, a
// 502 or a network failure may have run the handler, so none of them is retried here.
//
// One retry, only for that status and that body, after Retry-After (capped), with the caller's own init object passed
// through unchanged - so an idempotency key the caller put in it travels with both attempts, and a submit that did
// land cannot land twice.
const VALIDATING_RETRY_CAP_MS = 2_000;

function retryAfterMs(response: Response): number {
  const raw = typeof response.headers?.get === "function" ? response.headers.get("retry-after") : null;
  const seconds = raw === null ? Number.NaN : Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) return 1_000;
  return Math.min(seconds * 1_000, VALIDATING_RETRY_CAP_MS);
}

async function isStillValidating(response: Response): Promise<boolean> {
  if (!response || response.status !== 503 || typeof response.clone !== "function") return false;
  try {
    const body = await response.clone().json() as { state?: unknown } | null;
    return body?.state === "validating";
  } catch {
    // A body that is not JSON is not this answer, and reading it must never change what the caller sees.
    return false;
  }
}

// POOL-queue-bound (1 Jan 2027): a 503 carrying the pool-busy sentence is the request pool refusing a caller because
// its queue was full. That refusal happens before the handler runs, so nothing was written and the request can be sent
// again - a different answer from the validating one ("not yet"), and one that deserves a shorter wait: a queue frees in
// milliseconds or it does not. One retry, like the other.
const POOL_BUSY_RETRY_MS = 400;

async function isPoolBusy(response: Response): Promise<boolean> {
  if (!response || response.status !== 503 || typeof response.clone !== "function") return false;
  try {
    return (await response.clone().text()).includes(POOL_BUSY_MESSAGE);
  } catch {
    // A body that cannot be read is not this answer, and reading it must never change what the caller sees.
    return false;
  }
}

/** A body that can be sent twice. A stream is consumed by the first attempt, so it is never replayed. */
function replayable(init: RequestInit | undefined): boolean {
  const body = init?.body;
  if (body === undefined || body === null || typeof body === "string") return true;
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return true;
  if (typeof FormData !== "undefined" && body instanceof FormData) return true;
  if (typeof Blob !== "undefined" && body instanceof Blob) return true;
  return false;
}

/**
 * DEPLOY-validating-503-request-input (1 Jan 2027): `replayable` reads `init.body`, so a caller that passes a Request
 * object carries the body inside the Request, the check passes, and the second send then throws "body already used" -
 * a clean 503 turned into an exception the caller has to handle. A Request can be sent twice only if it is copied
 * before the first send, because that send consumes its body; one whose body cannot be copied is not retried at all.
 *
 * The copy is taken only for a Request that carries its own body, which is the uncommon call shape (the two hundred
 * and seventy-four call sites pass a URL and an init), so the ordinary POST pays nothing for this. A GET Request has
 * no body to consume and is sent again as itself.
 */
type Replay = { readonly input: Parameters<typeof fetch>[0]; readonly init: RequestInit | undefined };

function replayCopy(input: Parameters<typeof fetch>[0], init: RequestInit | undefined): Replay | null {
  if (!replayable(init)) return null;
  // fetch replaces a Request's body with init.body, so the Request itself is not consumed in that case.
  if (init?.body !== undefined) return { input, init };
  if (typeof Request === "undefined" || !(input instanceof Request) || input.body === null) return { input, init };
  try {
    return { input: input.clone(), init };
  } catch {
    return null;
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/**
 * DEPLOY-validating-503-retry-every-call-site (1 Jan 2027): the retry above only ever reached the call sites that
 * import apiFetch - eighteen of them, against two hundred and seventy-four that call fetch directly. A form POST
 * answered 503 in the boot window is lost at every one of those, which is the defect the retry was written for.
 * Editing two hundred call sites is not the fix; wrapping the one function they all call is. `installValidatingRetry`
 * puts the same one retry, under the same conditions, in front of every fetch on the page.
 */
const RETRY_WRAPPED = Symbol.for("skipwait.validatingRetryInstalled");

function retryWrapperInstalled(): boolean {
  const current = globalThis.fetch as unknown as Record<symbol, unknown> | undefined;
  return typeof globalThis.fetch === "function" && current?.[RETRY_WRAPPED] === true;
}

/**
 * Installs the validating-503 retry on globalThis.fetch once per page. Idempotent: a second call is a no-op, so a
 * double import cannot stack two retries. `apiFetch` reads the same mark and leaves the retry to the wrapper, so a
 * request is sent at most twice however it was made.
 */
export function installValidatingRetry(): void {
  const base = globalThis.fetch;
  if (typeof base !== "function" || retryWrapperInstalled()) return;
  const wrapped = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    // Taken before the first send: that send consumes a Request's body, so a copy made afterwards cannot be sent.
    const replay = replayCopy(input, init);
    const first = await base(input, init);
    if (!replay || init?.signal?.aborted) return first;
    if (await isPoolBusy(first)) {
      await wait(POOL_BUSY_RETRY_MS);
      if (init?.signal?.aborted) return first;
      return base(replay.input, replay.init);
    }
    if (!await isStillValidating(first)) return first;
    await wait(retryAfterMs(first));
    if (init?.signal?.aborted) return first;
    return base(replay.input, replay.init);
  };
  (wrapped as unknown as Record<symbol, unknown>)[RETRY_WRAPPED] = true;
  globalThis.fetch = wrapped as typeof fetch;
}

/** Same signature and result as fetch; records outage-shaped failures. */
export async function apiFetch(...args: Parameters<typeof fetch>): Promise<Response> {
  const [input, init] = args;
  // Taken before the first send, for the same reason as in the wrapper: a Request's body is consumed by that send.
  const replay = replayCopy(input, init);
  let response: Response;
  try {
    response = await globalThis.fetch(...args);
  } catch (error) {
    if (!isAbort(error)) report("api_network_error", input, init);
    throw error;
  }
  inspect(response, input, init);
  // POOL-queue-bound: the pool refused this caller; the handler never ran, so sending it again is safe and is the only
  // way a bound turns a hang into an answer rather than into an error the person reads.
  if (!retryWrapperInstalled() && replay && !init?.signal?.aborted && await isPoolBusy(response)) {
    await wait(POOL_BUSY_RETRY_MS);
    if (init?.signal?.aborted) return response;
    try {
      response = await globalThis.fetch(replay.input, replay.init);
    } catch (error) {
      if (!isAbort(error)) report("api_network_error", input, init);
      throw error;
    }
    inspect(response, input, init);
  }
  // DEPLOY-validating-503-retry: one retry, and only when the API says it is still validating. When the page-wide
  // wrapper is installed it has already made that retry, and doing it again here would send the request three times.
  if (!retryWrapperInstalled() && replay && !init?.signal?.aborted && await isStillValidating(response)) {
    await wait(retryAfterMs(response));
    if (init?.signal?.aborted) return response;
    try {
      response = await globalThis.fetch(replay.input, replay.init);
    } catch (error) {
      if (!isAbort(error)) report("api_network_error", input, init);
      throw error;
    }
    inspect(response, input, init);
  }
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

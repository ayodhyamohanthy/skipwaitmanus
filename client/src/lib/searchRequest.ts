import type { z } from "zod";
import { markApiErrorReported, readApiJson } from "./apiResponse";
import { captureClientError } from "./sentry";

export const SEARCH_SERVER_ERROR = "Search hit a problem on our side. Try again in a moment.";
export const SEARCH_OFFLINE_ERROR = "Check your connection and try again.";
const RETRY_DELAY_MS = 1_000;

type SearchRoute = "/api/search" | "/api/companies/search";
type SearchFailureKind = "server" | "network" | "invalid-response";
interface SearchRequestOptions {
  invalidError(): Error;
  signal?: AbortSignal;
}

class SearchRequestError extends Error {
  constructor(readonly status?: number, offline: boolean = false) {
    super(offline ? SEARCH_OFFLINE_ERROR : SEARCH_SERVER_ERROR);
    this.name = "SearchRequestError";
  }
}

const isAbort = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";

function terminalFailure(route: SearchRoute, kind: SearchFailureKind, status?: number): Error {
  // Only an actual fetch failure while offline supports connection advice, never an HTTP response.
  const offline = kind === "network" && typeof navigator !== "undefined" && navigator.onLine === false;
  const error = markApiErrorReported(new SearchRequestError(status, offline));
  try {
    captureClientError(error, { source: "search-request", route, kind, ...(status === undefined ? {} : { status }) });
  } catch {
    // Reporting must not change the failure the seeker receives.
  }
  return error;
}

function waitForRetry(signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => { signal?.removeEventListener("abort", abort); resolve(); }, RETRY_DELAY_MS);
    signal?.addEventListener("abort", abort, { once: true });
  });
}

/** D-499: one retry for a 5xx or fetch failure; schema/4xx/abort failures are never retried. */
export async function searchRequest<T>(route: SearchRoute, params: URLSearchParams, schema: z.ZodType<T>, options: SearchRequestOptions): Promise<T> {
  const { signal } = options;
  const url = `${route}?${params.toString()}`;
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted();
    let response: Response;
    try {
      response = await fetch(url, { credentials: "same-origin", signal });
    } catch (error) {
      if (signal?.aborted || isAbort(error)) throw error;
      if (attempt === 0) { await waitForRetry(signal); continue; }
      throw terminalFailure(route, "network");
    }
    signal?.throwIfAborted();
    if (response.status >= 500 && response.status < 600) {
      if (attempt === 0) { await waitForRetry(signal); continue; }
      throw terminalFailure(route, "server", response.status);
    }
    if (response.status === 400) throw Object.assign(options.invalidError(), { status: 400 });
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500) throw new SearchRequestError(response.status);
      throw terminalFailure(route, "invalid-response", response.status);
    }
    try {
      const payload = await readApiJson(response, SEARCH_SERVER_ERROR, { report: false });
      signal?.throwIfAborted();
      const parsed = schema.safeParse(payload);
      if (parsed.success) return parsed.data;
    } catch (error) {
      if (signal?.aborted) signal.throwIfAborted();
      if (isAbort(error)) throw error;
    }
    throw terminalFailure(route, "invalid-response", response.status);
  }
}

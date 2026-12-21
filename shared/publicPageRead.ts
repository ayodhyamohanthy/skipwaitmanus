// PUBLIC-PAGE-READ (D-645): one bounded JSON read for every server-rendered public page. The first bound, the
// single retry and its longer bound live here only, so /jobs, /jobs/<id> and /explore/<slug> cannot drift.
export const PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS = 2500;
export const PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS = 6000;

export type PublicPageReadFetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
export type PublicPageReadSchema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

/** The parsed JSON, or the HTTP status of the failed answer (null when the API never answered). */
export type PublicPageRead<T> =
  | { ok: true; data: T }
  | { ok: false; status: number | null };

export type PublicPageReadOptions<T> = {
  url: string;
  schema: PublicPageReadSchema<T>;
  headers?: Record<string, string>;
  fetcher?: PublicPageReadFetcher;
  firstTimeoutMs?: number;
  retryTimeoutMs?: number;
};

function retryableStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

type Attempt<T> = { result: PublicPageRead<T>; retry: boolean };

async function attempt<T>(options: PublicPageReadOptions<T>, timeoutMs: number): Promise<Attempt<T>> {
  let response: Response;
  try {
    const init: RequestInit = {
      headers: { accept: "application/json", ...options.headers },
      signal: AbortSignal.timeout(timeoutMs),
    };
    response = await (options.fetcher ? options.fetcher.fetch(options.url, init) : fetch(options.url, init));
  } catch {
    // A timeout or a network error never reached an answer, so the one retry may still be answered.
    return { result: { ok: false, status: null }, retry: true };
  }
  if (!response.ok) {
    const status = response.status;
    return { result: { ok: false, status }, retry: retryableStatus(status) };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // A 2xx that is not JSON answered; it is never retried.
    return { result: { ok: false, status: response.status }, retry: false };
  }
  const parsed = options.schema.safeParse(body);
  return parsed.success
    ? { result: { ok: true, data: parsed.data }, retry: false }
    : { result: { ok: false, status: response.status }, retry: false };
}

/**
 * Read one public JSON endpoint within two bounded attempts: the first bound (2.5 s), then, only after a timeout,
 * a 5xx, a 408/429 or a network error, one retry with the longer bound (6 s). A real 4xx and a 2xx that fails
 * its schema are final after one read. The two bounds stay well under a Pages Function's own limit.
 */
export async function readPublicPageJson<T>(options: PublicPageReadOptions<T>): Promise<PublicPageRead<T>> {
  const first = await attempt(options, options.firstTimeoutMs ?? PUBLIC_PAGE_READ_FIRST_TIMEOUT_MS);
  if (first.result.ok || !first.retry) return first.result;
  const second = await attempt(options, options.retryTimeoutMs ?? PUBLIC_PAGE_READ_RETRY_TIMEOUT_MS);
  return second.result;
}

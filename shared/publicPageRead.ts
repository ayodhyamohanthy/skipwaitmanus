// P0-jobs-page-fallback (D-645): the one bounded read every server-rendered public page uses, so a single
// slow /api/jobs/results answer is retried once with a longer bound instead of driving the page to the SPA
// shell (no roles, no count, no page links, and a job URL answering the home page's own canonical).

/** The fetch surface both the Pages Function binding and the global runtime satisfy. */
export interface PublicPageReadFetcher {
  fetch(input: Request | URL | string, init?: RequestInit): Promise<Response>;
}

export interface PublicPageReadOptions {
  /** Bounds the first attempt. */
  readonly firstTimeoutMs: number;
  /** Bounds the single retry; must be longer than `firstTimeoutMs`. */
  readonly retryTimeoutMs: number;
  /** Extra headers; used for the UA and accept lines of each page's read. */
  readonly headers?: Record<string, string>;
}

export interface PublicPageReadResult {
  readonly status: number;
  /** Parsed JSON when the body was valid JSON, else null (an unparseable 200 is an invalid read). */
  readonly json: unknown | null;
}

const RETRYABLE_STATUS = new Set<number>([408, 429]);

function isRetryable(status: number): boolean {
  return status >= 500 || RETRYABLE_STATUS.has(status);
}

/**
 * One read with a single, strictly longer retry. Retried: a timeout (our own abort), a network error, and
 * a `5xx`/`408`/`429`. Never retried: a real `4xx` (an authoritative answer) and a `2xx` whose body is not
 * valid JSON (returned as `{ status, json: null }`, so the caller fails without a second attempt). Returns
 * `null` when both attempts exhausted the retryable failures.
 */
export async function readPublicPageJson(
  fetcher: PublicPageReadFetcher | undefined,
  url: string,
  options: PublicPageReadOptions,
): Promise<PublicPageReadResult | null> {
  if (options.retryTimeoutMs <= options.firstTimeoutMs) {
    throw new Error("publicPageRead: retryTimeoutMs must be longer than firstTimeoutMs");
  }
  const fetchImpl = fetcher ? fetcher.fetch : fetch;
  const headers = options.headers ?? {};
  for (const timeoutMs of [options.firstTimeoutMs, options.retryTimeoutMs]) {
    let response: Response;
    try {
      response = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      continue; // timeout or network error: retry once.
    }
    if (isRetryable(response.status)) continue;
    if (response.status >= 400 && response.status < 500) {
      return { status: response.status, json: null };
    }
    let json: unknown | null = null;
    try {
      json = await response.json();
    } catch {
      // Invalid JSON on an otherwise-successful answer: fail this read, without a retry.
    }
    return { status: response.status, json };
  }
  return null;
}

/** The same two bounds every page function uses (D-645): 2.5 s then 6 s. */
export const PUBLIC_PAGE_READ_BOUNDS = { firstTimeoutMs: 2500, retryTimeoutMs: 6000 } as const;

/**
 * A real fallback must not present itself as a rendered page nor be cached: the pristine shell with
 * `x-skipwait-snapshot-fallback` and `no-store`. Null when the shell could not be read (callers fall
 * through to `context.next()` exactly as today).
 */
export function publicPageFallback(shell: string | null): Response | null {
  if (shell === null) return null;
  return new Response(shell, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-skipwait-snapshot-fallback": "1" },
  });
}

/** What a fallback at an identifiable URL must say about itself. */
export interface PublicPageFallbackFacts {
  /** The page's own address, so a fallback never claims another page's canonical. */
  readonly canonicalUrl: string;
  readonly title: string;
  readonly description: string;
}

/**
 * The shell rewritten to the URL it is answering: its own canonical, its own title and description, and
 * `noindex` while it carries no page facts. The app still mounts over it, so a person hitting a hiccup gets
 * the page; the next crawl, once the API answers, gets the rendered one. A shell without a canonical is
 * left alone and stays a plain fallback.
 */
export function rewriteShellForFallback(shell: string, facts: PublicPageFallbackFacts): string {
  const escape = (value: string): string => value.replace(/[&<>"']/g, character => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
  const canonical = escape(facts.canonicalUrl);
  const title = escape(facts.title);
  const description = escape(facts.description);
  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${title}</title>`)
    .replace(/<meta name="description" content="[^"]*"\s*\/?>/, () => `<meta name="description" content="${description}" />`);
  if (/<link rel="canonical" href="[^"]*"\s*\/?>/.test(html)) {
    html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, () => `<link rel="canonical" href="${canonical}" />`);
  }
  // No page facts are rendered in a fallback, so it must not be indexed as this page.
  html = html.replace(/<meta name="robots" content="[^"]*"\s*\/?>/, () => `<meta name="robots" content="noindex" />`);
  if (!/<meta name="robots"/.test(html)) html = html.replace(/<\/head>/, () => `<meta name="robots" content="noindex" /></head>`);
  return html;
}
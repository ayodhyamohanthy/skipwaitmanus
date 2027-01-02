// AGENT-READ-ask-joburl-html (D-443, D-153): the /ask Pages Function answers a plain fetch of
// /ask?jobUrl=<job link> with the company, role, posting link and sign-in next step from the public
// POST /api/job-link/preview answer, so crawlers, agents and LLMs read the posting without JavaScript.
// Every invalid link, failure, unusable preview or missing anchor serves today's page unchanged.
import { askJobUrlPreviewSchema, injectAskJobUrlAnswer, isUsableAskJobUrlPreview, type AskJobUrlPreview } from "../../shared/askJobUrlHtml";
import { readExtensionJobUrl } from "../../shared/extensionHandoff";

const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** A warm preview answers in about 0.15 s; a cold one can take over 2 s. After this bound the page is sent unchanged. */
export const ASK_JOBURL_PREVIEW_WAIT_MS = 1200;
/** Keeps a fresh, usable answer at the edge for half a minute so one preview call is paid once per colo, not per visitor. */
export const ASK_JOBURL_EDGE_CACHE_SECONDS = 30;
const READ_HEADERS = {
  "content-type": "application/json",
  accept: "application/json",
  "user-agent": "skipwait-ask-page/1.0 (+https://skipwait.me/llms.txt)",
};

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher };
type CacheStorage = { default?: { match: (request: Request) => Promise<Response | undefined>; put: (request: Request, response: Response) => Promise<void> } };

/** Resolves with the value, or null after `ms`, so a slow API never holds the page past its bound. */
function waitAtMost<T>(promise: Promise<T | null>, ms: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), ms);
    void promise.then(
      value => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(null); },
    );
  });
}

/** Today's page headers with the new body's length left to the runtime. */
function htmlResponse(base: Response, html: string): Response {
  const headers = new Headers(base.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.set("content-type", "text/html; charset=utf-8");
  return new Response(html, { status: base.status, statusText: base.statusText, headers });
}

/** The public preview answer for one normalized link, edge-cached for 30 s; a failed or unusable answer is not cached. */
async function readPreview(env: Env, target: string, link: string): Promise<AskJobUrlPreview | null> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(`${target}?jobUrl=${encodeURIComponent(link)}`, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? askJobUrlPreviewSchema.safeParse(await hit.json()) : null;
      if (cached?.success && isUsableAskJobUrlPreview(cached.data)) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await waitAtMost((async () => {
    try {
      const init: RequestInit = { method: "POST", headers: READ_HEADERS, body: JSON.stringify({ url: link }) };
      const response = await (env.API ? env.API.fetch(target, init) : fetch(target, init));
      if (response.status !== 200) return null;
      const parsed = askJobUrlPreviewSchema.safeParse(await response.json());
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  })(), ASK_JOBURL_PREVIEW_WAIT_MS);
  if (read === null) return null;
  if (cache && key && isUsableAskJobUrlPreview(read)) {
    try {
      await cache.put(key, new Response(JSON.stringify(read), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${ASK_JOBURL_EDGE_CACHE_SECONDS}` },
      }));
    } catch { /* storing is best effort; the answer is already read */ }
  }
  return read;
}

/** A job link carrying URL credentials is refused before parsing, so the preview never receives them. */
function credentialBearingJobUrl(search: string): boolean {
  const values = new URLSearchParams(search).getAll("jobUrl");
  if (values.length !== 1) return false;
  try {
    const url = new URL(values[0]);
    return url.username !== "" || url.password !== "";
  } catch {
    return false;
  }
}

export const onRequest: PagesFunction<Env> = async context => {
  if (context.request.method !== "GET") return context.next();
  const search = new URL(context.request.url).search;
  if (credentialBearingJobUrl(search)) return context.next();
  const link = readExtensionJobUrl(search);
  if (link === null) return context.next();
  const env = context.env ?? {};
  // Through the binding the URL must be the canonical one the API Worker accepts (functions/explore/[slug].ts).
  const apiOrigin = env.API ? DEFAULT_API_ORIGIN : env.API_ORIGIN || DEFAULT_API_ORIGIN;
  let preview: AskJobUrlPreview | null = null;
  try {
    preview = await readPreview(env, `${apiOrigin}/api/job-link/preview`, link);
  } catch {
    preview = null;
  }
  if (preview === null) console.error("[ask-page] job-link preview unreadable; serving today's page");
  const base = await context.next();
  if (base.status !== 200 || !/text\/html/i.test(base.headers.get("content-type") ?? "")) return base;
  if (preview === null) return base;
  const html = await base.clone().text();
  const injected = injectAskJobUrlAnswer(html, preview, link);
  if (injected === null) {
    console.error("[ask-page] fell back: app shell is not the expected ask template");
    return base;
  }
  return htmlResponse(base, injected);
};

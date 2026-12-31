// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): /p/<handle> answers a plain fetch with the
// profile's real public facts (name, headline, location, verified work, work items, JSON-LD) instead of the home
// page's HTML, so search engines, AI assistants and agents can read it. The app still mounts over it for people.
// Every failure falls back to exactly today's response; nothing here can break the page.
import { z } from "zod";
import { PUBLIC_PROFILE_HANDLE, publicProfilePageProfileSchema, renderPublicProfilePage } from "../../shared/publicProfileHtml";
import { readPublicPageJson } from "../../shared/publicPageRead";

/**
 * A Pages Function's own fetch to https://skipwait.me/api/... never reaches the API Worker (Cloudflare does not
 * run another Worker's route for a same-zone subrequest). The `API` service binding (wrangler.toml) calls the API
 * Worker directly; the canonical URL it receives passes src/worker.ts's host check. Without the binding, the
 * configured origin is tried, and any failure serves the page unchanged.
 */
const DEFAULT_API_ORIGIN = "https://skipwait.me";
/** The pristine SPA shell the build saves (scripts/prerender-public-pages.tsx); index.html holds the landing page. */
export const APP_SHELL_PATH = "/app-shell";
/** A warm API answers in about 0.15 s; after this bound the page is sent unchanged (the app still loads it). */
export const PUBLIC_PROFILE_WAIT_MS = 1200;
/** Keeps a warm answer at the edge for half a minute so one cold API hit is paid once per colo, not per visitor. */
export const PUBLIC_PROFILE_EDGE_CACHE_SECONDS = 30;
const READ_HEADERS = { "user-agent": "skipwait-public-profile-page/1.0 (+https://skipwait.me/llms.txt)" };

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };
type CacheStorage = { default?: { match: (request: Request) => Promise<Response | undefined>; put: (request: Request, response: Response) => Promise<void> } };

const PROFILE_READ_SCHEMA = z.object({ profile: z.unknown() });
type ProfileRead = z.infer<typeof PROFILE_READ_SCHEMA>;

async function readProfile(env: Env, target: string): Promise<ProfileRead | null> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(target, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? PROFILE_READ_SCHEMA.safeParse(await hit.json()) : null;
      if (cached?.success) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await readPublicPageJson({ url: target, schema: PROFILE_READ_SCHEMA, fetcher: env.API, headers: READ_HEADERS });
  if (!read.ok) return null;
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(read.data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${PUBLIC_PROFILE_EDGE_CACHE_SECONDS}` },
      }));
    } catch { /* storing is best effort; the answer is already read */ }
  }
  return read.data;
}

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

export const onRequest: PagesFunction<Env> = async context => {
  const rawHandle = String(context.params.handle ?? "");
  const handle = rawHandle.trim().toLowerCase();
  if (!PUBLIC_PROFILE_HANDLE.test(handle) || context.request.method !== "GET" || !context.env?.ASSETS) return context.next();
  const env = context.env;
  // Through the binding the URL must be the canonical one the API Worker accepts (functions/explore/[slug].ts).
  const apiOrigin = env.API ? DEFAULT_API_ORIGIN : env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const target = `${apiOrigin}/api/p/${encodeURIComponent(handle)}`;
  const [shellResponse, profileRead] = await Promise.all([
    env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null),
    waitAtMost(readProfile(env, target), PUBLIC_PROFILE_WAIT_MS),
  ]);
  const profile = publicProfilePageProfileSchema.safeParse(profileRead?.profile);
  if (!shellResponse?.ok || !profile.success || profile.data.handle !== handle) {
    console.error(`[public-profile-page] fell back for ${handle}: shell=${shellResponse?.status ?? "error"} profile=${profileRead ? "unrenderable" : "unreadable"}`);
    return context.next();
  }
  const html = renderPublicProfilePage(await shellResponse.text(), profile.data);
  if (!html) {
    console.error(`[public-profile-page] fell back for ${handle}: app shell is not the expected template`);
    return context.next();
  }
  // A link-visibility profile is readable by anyone with the link but stays out of search indexes, like the API and client.
  const headers: Record<string, string> = {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "public, max-age=300",
    "x-skipwait-snapshot": "public-profile",
  };
  if (profile.data.visibility === "link") headers["x-robots-tag"] = "noindex";
  return new Response(html, { status: 200, headers });
};

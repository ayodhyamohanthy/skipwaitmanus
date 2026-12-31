// AGENT-READ-public-profile-drive-html (D-443, D-153, D-437, D-434): /drive/<slug> answers a plain fetch with the
// referral drive's real public facts (company, employee proof, title, summary, roles, dates, JSON-LD) instead of
// the home page's HTML, so search engines, AI assistants and agents can read it. The app still mounts over it for
// people. Every failure falls back to exactly today's response; nothing here can break the page.
import { publicReferralDriveSchema, referralDriveSlugSchema, type PublicReferralDrive } from "../../shared/referralDrives";
import { renderReferralDrivePage } from "../../shared/referralDriveHtml";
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
export const REFERRAL_DRIVE_WAIT_MS = 1200;
/** Keeps a warm answer at the edge for half a minute so one cold API hit is paid once per colo, not per visitor. */
export const REFERRAL_DRIVE_EDGE_CACHE_SECONDS = 30;
const READ_HEADERS = { "user-agent": "skipwait-drive-page/1.0 (+https://skipwait.me/llms.txt)" };

type Fetcher = { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
type Env = { API_ORIGIN?: string; API?: Fetcher; ASSETS?: Fetcher };
type CacheStorage = { default?: { match: (request: Request) => Promise<Response | undefined>; put: (request: Request, response: Response) => Promise<void> } };

async function readDrive(env: Env, target: string): Promise<PublicReferralDrive | null> {
  const cache = (globalThis as { caches?: CacheStorage }).caches?.default;
  const key = cache ? new Request(target, { method: "GET" }) : null;
  if (cache && key) {
    try {
      const hit = await cache.match(key);
      const cached = hit ? publicReferralDriveSchema.safeParse(await hit.json()) : null;
      if (cached?.success) return cached.data;
    } catch { /* a broken cache entry is a miss */ }
  }
  const read = await readPublicPageJson({ url: target, schema: publicReferralDriveSchema, fetcher: env.API, headers: READ_HEADERS });
  if (!read.ok) return null;
  if (cache && key) {
    try {
      await cache.put(key, new Response(JSON.stringify(read.data), {
        headers: { "content-type": "application/json", "cache-control": `public, max-age=${REFERRAL_DRIVE_EDGE_CACHE_SECONDS}` },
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
  const slug = String(context.params.driveSlug ?? "");
  if (!referralDriveSlugSchema.safeParse(slug).success || context.request.method !== "GET" || !context.env?.ASSETS) return context.next();
  const env = context.env;
  // Through the binding the URL must be the canonical one the API Worker accepts (functions/explore/[slug].ts).
  const apiOrigin = env.API ? DEFAULT_API_ORIGIN : env.API_ORIGIN || DEFAULT_API_ORIGIN;
  const target = `${apiOrigin}/api/drives/${encodeURIComponent(slug)}`;
  const [shellResponse, drive] = await Promise.all([
    env.ASSETS.fetch(new URL(APP_SHELL_PATH, context.request.url)).catch(() => null),
    waitAtMost(readDrive(env, target), REFERRAL_DRIVE_WAIT_MS),
  ]);
  // Unknown, unpublished, switched-off and ended drives serve today's page unchanged, never a negative claim.
  if (!shellResponse?.ok || drive === null || drive.slug !== slug || Date.parse(drive.expiresAt) <= Date.now()) {
    console.error(`[referral-drive-page] fell back for ${slug}: shell=${shellResponse?.status ?? "error"} drive=${drive ? "unrenderable" : "unreadable"}`);
    return context.next();
  }
  const html = renderReferralDrivePage(await shellResponse.text(), drive);
  if (!html) {
    console.error(`[referral-drive-page] fell back for ${slug}: drive or app shell is not renderable`);
    return context.next();
  }
  return new Response(html, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300",
      "x-skipwait-snapshot": "referral-drive",
    },
  });
};

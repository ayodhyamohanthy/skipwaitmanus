/**
 * Pages middleware: one canonical host, security headers, and an honest status
 * code for URLs that are not part of the product.
 *
 * 1. `www.skipwait.me` 301s to `skipwait.me`. Both hosts answered 200 with
 *    identical content, which split ranking signals and let the same page be
 *    indexed twice.
 * 2. An unknown path must not report 200. The single-page app matches every
 *    path, so before this rule `/home`, `/Wall`, and `/anything` all answered
 *    200 with the home page's HTML and canonical URL — an unbounded set of
 *    duplicate URLs for a crawler to walk. Only a 200 HTML response is
 *    downgraded, so a real 500, a redirect, or a non-HTML asset is untouched,
 *    and a route this list has not caught up with still renders for the
 *    visitor (it only carries a 404 status).
 *
 * Route patterns here are checked against the router by
 * @scripts/seoRouteCoverage.test.ts, which fails if @client/src/App.tsx and
 * this file disagree. Keep that test green when adding a route.
 */

import { COMPANY_SEO_ENABLED, companySeoLookupSchema } from "../shared/companySeo";
import { GROUP_PLAN_PAGES_ENABLED, isGroupPlanPagePath } from "../shared/groupPlanPages";
import { jobPath, jobPathResponseSchema, parseJobQueryId } from "../shared/jobPath";
import { isProductHost, rewriteOriginForHost } from "../shared/publicOrigin";
import { signedInHintAction, signedInHintSetCookie } from "../shared/signedInHint";

/** `:name` matches exactly one path segment; a trailing `/*` matches the rest. */
export const KNOWN_ROUTE_PATTERNS: readonly string[] = [
  "/",
  "/about",
  "/admin-review",
  "/alerts",
  "/app-states",
  "/approve",
  "/ask",
  "/assistants",
  "/agents",
  "/cancellations",
  "/circles",
  "/circles/join/:code",
  "/choosing-a-job-referral-platform",
  "/components",
  "/connect-assistant",
  "/companies/:domain",
  "/contact",
  "/conversation/:requestId",
  "/developer-console",
  "/developers",
  "/drive/:driveSlug",
  "/drives/new",
  "/email-review/:linkToken",
  "/emails",
  "/employer",
  "/employer/billing",
  "/employer/opportunities",
  "/employer/talent",
  "/explore",
  "/explore/:slug",
  "/fast/:linkCode",
  "/for-companies",
  "/company/claim",
  "/company/dashboard/:slug",
  "/forgot-password",
  "/groups/claim",
  "/groups/claim/:token",
  "/groups/permissions",
  "/groups",
  "/guidelines",
  "/help",
  "/how-employees-refer-candidates",
  "/referral-request-message-template",
  "/how-to-ask-for-a-referral",
  "/how-to-get-a-referral-without-knowing-anyone",
  "/linkedin-referral-message-examples",
  "/referral-vs-cold-application",
  "/referral-refund-rules",
  "/job-referral-platform-india", "/hi/job-referral-kaise-maange", "/hi/job-referral-platform",
  "/es",
  "/es/como-pedir-un-referido", "/es/elegir-plataforma-de-referidos",
  "/pt-br",
  "/pt-br/como-pedir-uma-indicacao", "/pt-br/como-escolher-plataforma-de-indicacoes",
  "/how-it-works",
  "/inbox",
  "/invite",
  "/job-referral-platforms",
  "/jobs",
  "/jobs/:jobPath",
  "/landed",
  "/messages",
  "/notifications",
  "/offline",
  "/onboarding",
  "/p/:handle",
  "/plans",
  "/billing",
  "/post-opportunity",
  "/premium",
  "/proof/:token",
  "/pricing",
  "/privacy",
  "/account-deletion",
  "/profile",
  "/queue",
  "/appeal/:token",
  "/r/:token",
  "/radar",
  "/referral-proof",
  "/refer",
  "/refer/:companySlug/:vanityAlias",
  "/referrer",
  "/referrer/find-candidates",
  "/referrer-home",
  "/referrer-setup",
  "/referrer/impact",
  "/refunds",
  "/report",
  "/request",
  "/requests",
  "/reset-password",
  "/reviewer-sign-in",
  "/safety",
  "/settings",
  "/share",
  "/share-card/:token",
  "/request-share/:token",
  "/share-target",
  "/shipping",
  "/sign-in",
  "/start",
  "/suggest-company",
  "/support",
  "/status",
  "/terms",
  "/thread",
  "/thread/:requestId",
  "/verify",
  "/wall",
  "/w/:token",
  "/referrer/wall-link",
  "/verified-history",
  "/history/:token",
  "/for-employees",
  "/how-to-apply-for-jobs",
  "/job-applying-platforms",
  "/skipwait-vs-job-boards",
  "/what-is-skipwait",
  "/wallet",
  "/warm-paths",
  "/work",
  "/admin",
  "/admin/activity",
  "/admin/approvals",
  "/admin/approvals/:kind/:id",
  "/admin/catalog-sync",
  "/admin/companies-import",
  "/admin/flow-health",
  "/admin/partners",
  "/admin/bonuses",
  "/admin/payments",
  "/admin/privacy-requests",
  "/admin/schema",
  "/admin/smoke",
  "/admin/skippie",
  "/admin/feedback",
  "/admin/money-check",
  "/admin/open-referrals",
  "/admin/token-recovery",
  "/admin/users",
  "/admin/users/:id/support",
  "/skippy",
];

/**
 * `/` stays exact; every other pattern tolerates one trailing slash so Pages
 * can still answer `/about/` with its own 308 to `/about`.
 */
const KNOWN_ROUTE_RE = new RegExp(
  `^(?:${KNOWN_ROUTE_PATTERNS.map(pattern => {
    const body = pattern
      .split("/")
      .map(segment => {
        if (segment === "*") return "[^/]+(?:/[^/]+)*";
        if (segment.startsWith(":")) return "[^/]+";
        return segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("/");
    return pattern === "/" ? "/" : `${body}/?`;
  }).join("|")})$`,
);

/** True when the single-page app has a real screen for this path. */
export function isKnownRoute(pathname: string): boolean {
  // Empty path segments (`//`, `/about//`) are never a real screen. They are also
  // the shape a protocol-relative redirect target takes, so they must not be
  // treated as a match here.
  if (pathname.includes("//")) return false;
  const normalized = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  if (normalized.startsWith("/companies/")) {
    const domain = normalized.slice("/companies/".length);
    return COMPANY_SEO_ENABLED && companySeoLookupSchema.safeParse({ version: 1, kind: "worldwide", domain }).success;
  }
  // GROUP-buyer-ui (D-826): while Group Plan is off the app renders its 404 here, so the edge says so too.
  if (isGroupPlanPagePath(normalized) && !GROUP_PLAN_PAGES_ENABLED) return false;
  return KNOWN_ROUTE_RE.test(normalized);
}

/**
 * QUALITY-signed-in-routes-identity (D-1082): the private dynamic routes that are not public or entry
 * pages. They carry `X-Robots-Tag: noindex, follow` so they never claim the home canonical to a crawler.
 * Public dynamic pages (/explore/:slug, /companies/:domain, /jobs/:jobPath, /p/:handle, /drive/:driveSlug)
 * stay indexable, and the function-served token routes keep their own stricter headers.
 */
export const PRIVATE_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/admin(?:\/|$)/,
  /^\/conversation\/[^/]+\/?$/,
  /^\/thread\/[^/]+\/?$/,
  /^\/email-review\/[^/]+\/?$/,
  /^\/company\/dashboard\/[^/]+\/?$/,
  /^\/circles\/join\/[^/]+\/?$/,
  /^\/groups\/claim\/[^/]+\/?$/,
  /^\/appeal\/[^/]+\/?$/,
  /^\/history\/[^/]+\/?$/,
  /^\/w\/[^/]+\/?$/,
  /^\/app-shell\/?$/,
];

const CANONICAL_HOST = "skipwait.me";
const REDIRECTED_HOSTS = new Set([`www.${CANONICAL_HOST}`]);

/**
 * Browser security policy for Pages, assets, errors, and API proxy responses.
 * D-490 A5: Microsoft Clarity's documented hosts (Clarity CSP guide, read 2026-12-16):
 * the loader is https://www.clarity.ms/tag/<projectId>, and collection load-balances across
 * https://*.clarity.ms and https://c.bing.com. The visitor's choice still decides analytics storage.
 */
const CLARITY_HOSTS = "https://*.clarity.ms https://c.bing.com";
/**
 * D-715: Mixpanel's documented hosts — the snippet at https://cdn.mxpnl.com and the ingestion
 * endpoints https://api-js.mixpanel.com (track) and https://api.mixpanel.com (batch/pixel). The
 * script is fetched only after the visitor accepts analytics, but the CSP must allow it then.
 */
const MIXPANEL_SCRIPT_HOSTS = "https://cdn.mxpnl.com";
const MIXPANEL_CONNECT_HOSTS = "https://api-js.mixpanel.com https://api.mixpanel.com";
const CSP_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/",
  `script-src 'self' 'unsafe-inline' https://cdn.usefathom.com https://static.cloudflareinsights.com https://accounts.google.com/gsi/ ${CLARITY_HOSTS} ${MIXPANEL_SCRIPT_HOSTS}`,
  // CWV-beacon-connect (23 Dec 2026): Cloudflare Web Analytics ships a beacon from
  // static.cloudflareinsights.com (already in script-src) and it POSTs its measurements to
  // https://cloudflareinsights.com/cdn-cgi/rum. Without that host in connect-src the beacon loads and
  // every report is blocked, which reads as "no field data" rather than as a CSP error.
  `connect-src 'self' https://api.workos.com https://*.chargebee.com https://api.razorpay.com https://cdn.usefathom.com https://o4511355895676928.ingest.de.sentry.io https://accounts.google.com/gsi/ https://cloudflareinsights.com ${CLARITY_HOSTS} ${MIXPANEL_CONNECT_HOSTS}`,
  "frame-src 'self' https://*.chargebee.com https://api.razorpay.com https://*.razorpay.com https://accounts.google.com/gsi/",
  "report-uri /api/csp-report",
].join("; ");

/**
 * The reset page's URL carries a live WorkOS password-reset token until the page drops it from the address
 * bar; send no Referer at all from it, so the requests made before the app runs never carry the token.
 */
export function referrerPolicyFor(pathname: string): string {
  return pathname === "/reset-password" || pathname === "/reset-password/" || pathname.startsWith("/request-share/") || pathname.startsWith("/proof/") ? "no-referrer" : "strict-origin-when-cross-origin";
}

/**
 * Search-engine ownership files (Yandex: /yandex_<hex>.html) are real static HTML files, not app screens.
 * Pages serves them at the extensionless path after its own 308, so they must keep their 200.
 */
export function isVerificationFile(pathname: string): boolean {
  return /^\/yandex_[0-9a-f]+(?:\.html)?$/.test(pathname);
}

/**
 * The prerendered app-shell page (`/app-shell`, written by scripts/prerender-public-pages.tsx) is an internal
 * built asset the jobs/explore/invite functions read through the ASSETS binding, not an app screen. Pages serves
 * it at the extensionless path after its own 308, so it must keep its 200; unknown paths still report 404.
 */
export function isInternalAsset(pathname: string): boolean {
  return /^\/app-shell\/?$/.test(pathname);
}

/**
 * Paths an earlier version of the site served, still linked from old pages and
 * still crawled (Search Console, 12/11/26: 29 not-found URLs, all of them these
 * shapes). Each answers with the page that replaced it instead of a 404, so an
 * old bookmark or a stale link lands somewhere useful.
 *
 * `/`, `/$`, `/umami` and `/cdn-cgi/l/email-protection` are deliberately absent:
 * they were never pages (a malformed link, an analytics script path and a
 * Cloudflare email-obfuscation artifact), so there is nothing to redirect to.
 */
export const LEGACY_PAGE_REDIRECTS: Readonly<Record<string, string>> = {
  "/login": "/sign-in",
  "/role-select": "/sign-in",
  "/privacy-policy": "/privacy",
  "/terms-and-conditions": "/terms",
  "/subscribe": "/plans",
  "/leaderboard": "/explore",
  "/careers": "/jobs",
};

/** The 301 target for a retired path, or null when the path was never one of them. */
export function legacyRedirectTarget(pathname: string): string | null {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return LEGACY_PAGE_REDIRECTS[trimmed.toLowerCase()] ?? null;
}

type MiddlewareEnv = {
  API?: { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
  API_ORIGIN?: string;
  ASSETS?: { fetch: (input: Request | URL | string, init?: RequestInit) => Promise<Response> };
};
const JOB_REDIRECT_API_ORIGIN = "https://skipwait.me";
const JOB_REDIRECT_TIMEOUT_MS = 2500;

/**
 * DEPLOY-asset-previous-build (30 Dec 2026): a deploy stops serving the build it replaces, so a page open
 * across it asks for a chunk it has never fetched - which is in no cache at all - and got a 404. Measured
 * that night: 55 of 60 chunks from the build live twenty minutes earlier answered 404. The app was correct in
 * every build; the delivery was wrong.
 *
 * The deploy workflow writes the previous deployment's origin here before it uploads, and this answers a miss
 * under /assets/ from that origin. Measured, not documented: `b6ca75b8.skipwait.pages.dev` answered 13.4 hours
 * after its deploy and `6a5cb1a6.skipwait.pages.dev` answered 7.8 hours after its own, so one build of grace
 * covers any session a person keeps open. The grace is set below that measured floor on purpose: a pointer that
 * outlives its origin would only turn a fast 404 into a slow one.
 */
export const PREVIOUS_ASSET_POINTER_PATH = "/deploy-previous.json";
export const PREVIOUS_ASSET_HEADER = "x-asset-from-previous-build";
export const PREVIOUS_ASSET_FETCH_TIMEOUT_MS = 800;
// 7 h, not 6: the two deployments measured still answered 13.4 h and 7.8 h after their own deploy, so the window now
// sits just under the smaller floor instead of under a guess (OPS-asset-retention-window, 30 Dec 2026).
export const PREVIOUS_ASSET_GRACE_MS = 7 * 60 * 60 * 1000;
/**
 * DEPLOY-asset-previous-generations (30 Dec 2026): eighteen successful web deploys landed between 23:57Z and
 * 01:32Z - one every 5.3 minutes - so a pointer holding only the build immediately before was a five-minute
 * window. Measured on that cadence: a chunk from two generations back answered 404 while the page that asked
 * for it was still open, and every component in the export-read cluster failed the same way. Eighteen entries
 * cover the worst hour measured, and each one expires from its own deploy rather than from the latest deploy,
 * so a stale entry can never outlive the origin it names.
 */
// A safety valve, not the window: at the measured 11.4 deploys an hour a 7 h window is about 80 entries, so the cap
// sits far above what a busy day produces and can only catch a malformed pointer.
export const PREVIOUS_ASSET_ORIGIN_COUNT = 120;
/**
 * One budget for the whole walk, never per origin: a fallback that tries eighteen dead origins must still cost
 * no more than the single 404 it replaced, or a broken pointer turns a fast miss into a slow one.
 */
export const PREVIOUS_ASSET_WALK_BUDGET_MS = 800;

type PreviousAssetOrigin = { origin: string; until: number };
const DEPLOYMENT_ORIGIN = /^https:\/\/[a-z0-9-]+\.skipwait\.pages\.dev$/;

/** The pointer is one small file per deployment and never changes inside it, so one read per isolate is enough. */
let previousAssetOriginsMemo: Promise<PreviousAssetOrigin[] | null> | null = null;

/** One pointer per isolate; a test that needs a fresh read clears it rather than reaching into the module. */
export function resetPreviousAssetOriginForTests(): void {
  previousAssetOriginsMemo = null;
}

/**
 * The kept generations, newest first. A single `{origin, until}` object is still read as a one-entry list, so a
 * build uploaded before the list existed keeps working and a malformed file still means the plain 404.
 */
function readPreviousAssetOrigins(env: MiddlewareEnv | undefined): Promise<PreviousAssetOrigin[] | null> {
  if (previousAssetOriginsMemo) return previousAssetOriginsMemo;
  previousAssetOriginsMemo = (async () => {
    if (!env?.ASSETS) return null;
    try {
      const response = await env.ASSETS.fetch(new URL(PREVIOUS_ASSET_POINTER_PATH, "https://skipwait.me"), { signal: AbortSignal.timeout(PREVIOUS_ASSET_FETCH_TIMEOUT_MS) });
      if (!response.ok) return null;
      const parsed: unknown = await response.json();
      if (!parsed || typeof parsed !== "object") return null;
      const listed: unknown[] = Array.isArray((parsed as { origins?: unknown }).origins) ? (parsed as { origins: unknown[] }).origins : [parsed];
      const entries: PreviousAssetOrigin[] = [];
      for (const entry of listed) {
        if (!entry || typeof entry !== "object") continue;
        const origin = (entry as { origin?: unknown }).origin;
        const until = (entry as { until?: unknown }).until;
        if (typeof origin !== "string" || !DEPLOYMENT_ORIGIN.test(origin)) continue;
        if (typeof until !== "number" || !Number.isFinite(until)) continue;
        entries.push({ origin, until });
      }
      if (!entries.length) return null;
      entries.sort((a, b) => b.until - a.until);
      return entries.slice(0, PREVIOUS_ASSET_ORIGIN_COUNT);
    } catch {
      return null;
    }
  })();
  return previousAssetOriginsMemo;
}

/**
 * A missing chunk answered from the newest kept build that still has it. Every failure - no pointer, an expired
 * entry, a refused or slow origin, the walk's budget spent - answers null so the caller falls through to the
 * plain 404: a broken fallback must never be slower than no fallback.
 */
async function previousBuildAsset(env: MiddlewareEnv | undefined, pathname: string, now: number): Promise<Response | null> {
  const origins = await readPreviousAssetOrigins(env);
  if (!origins) return null;
  const deadline = Date.now() + PREVIOUS_ASSET_WALK_BUDGET_MS;
  for (const entry of origins) {
    if (entry.until <= now) continue;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    try {
      const response = await fetch(new URL(pathname, entry.origin), { signal: AbortSignal.timeout(Math.min(remaining, PREVIOUS_ASSET_FETCH_TIMEOUT_MS)) });
      if (!response.ok) continue;
      const body = await response.arrayBuffer();
      if (!body.byteLength) continue;
      return new Response(body, { status: 200, headers: { "content-type": response.headers.get("content-type") || "application/javascript", "cache-control": "public, max-age=31536000, immutable", [PREVIOUS_ASSET_HEADER]: "1" } });
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * PERF-explore-company-logos (D-1220, #4992): company logos are served from our own origin at
 * `/company-logo/<file>` instead of hotlinking commons.wikimedia.org from the browser. The file name is
 * validated against a plain Commons file-name shape (no paths, queries or other hosts), fetched with a
 * descriptive user agent, and cached at the edge; a slow or failed upstream leaves the row's initial in
 * place and never holds the browser open.
 */
const COMPANY_LOGO_PREFIX = "/company-logo/";
const COMPANY_LOGO_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._ ,()'&+-]{0,160}\.(?:svg|png|jpe?g|webp)$/i;
const COMPANY_LOGO_UPSTREAM = "https://commons.wikimedia.org/wiki/Special:FilePath/";
const COMPANY_LOGO_USER_AGENT = "skipwait-logo-proxy/1.0 (+https://skipwait.me/llms.txt)";
const COMPANY_LOGO_WAIT_MS = 1200;
const COMPANY_LOGO_FETCH_TIMEOUT_MS = 8000;
const COMPANY_LOGO_CACHE_SECONDS = 7 * 24 * 60 * 60;
const COMPANY_LOGO_MAX_BYTES = 512 * 1024;
const COMPANY_LOGO_SECURITY_HEADERS = {
  "strict-transport-security": "max-age=15552000; includeSubDomains",
  "x-content-type-options": "nosniff",
};

/** True when `file` is a plain Commons file name the logo proxy may fetch. */
export function isAllowedCompanyLogoFile(file: string): boolean {
  return file.length > 0 && !file.includes("..") && COMPANY_LOGO_FILE_RE.test(file);
}

/** The decoded file name from a `/company-logo/...` path, or null when the path is not one. */
export function companyLogoFileFromPath(pathname: string): string | null {
  if (!pathname.startsWith(COMPANY_LOGO_PREFIX)) return null;
  const raw = pathname.slice(COMPANY_LOGO_PREFIX.length);
  if (!raw || raw.includes("/")) return null;
  try {
    const file = decodeURIComponent(raw);
    return isAllowedCompanyLogoFile(file) ? file : null;
  } catch {
    return null;
  }
}

type LogoCache = {
  match: (request: Request) => Promise<Response | undefined>;
  put: (request: Request, response: Response) => Promise<void>;
};

function logoCache(): LogoCache | null {
  try {
    return typeof caches !== "undefined" ? (caches as unknown as { default?: LogoCache }).default ?? null : null;
  } catch {
    return null;
  }
}

const logoCacheKey = (file: string) => new Request(`https://skipwait.invalid/company-logo/${encodeURIComponent(file)}`, { method: "GET" });

/** Fetch one logo from Commons with a descriptive user agent and cache it at the edge; null on any failure. */
async function fetchCompanyLogo(file: string, cache: LogoCache | null): Promise<Response | null> {
  try {
    const upstream = await fetch(`${COMPANY_LOGO_UPSTREAM}${encodeURIComponent(file)}?width=64`, {
      headers: { accept: "image/*", "user-agent": COMPANY_LOGO_USER_AGENT },
      signal: AbortSignal.timeout(COMPANY_LOGO_FETCH_TIMEOUT_MS),
    });
    const type = upstream.headers.get("content-type") ?? "";
    if (!upstream.ok || !type.startsWith("image/")) return null;
    const body = await upstream.arrayBuffer();
    if (body.byteLength === 0 || body.byteLength > COMPANY_LOGO_MAX_BYTES) return null;
    const response = new Response(body, {
      status: 200,
      headers: {
        "content-type": type,
        "cache-control": `public, max-age=${COMPANY_LOGO_CACHE_SECONDS}, immutable`,
        ...COMPANY_LOGO_SECURITY_HEADERS,
      },
    });
    if (cache) await cache.put(logoCacheKey(file), response.clone()).catch(() => {});
    return response;
  } catch {
    return null;
  }
}

/** Same-origin logo response: edge cache first, a short wait for a fast upstream, then the initial (404) while the cache warms. */
async function companyLogoResponse(context: PagesFunction<MiddlewareEnv>, file: string): Promise<Response> {
  const cache = logoCache();
  const hit = cache ? await cache.match(logoCacheKey(file)).catch(() => undefined) : undefined;
  if (hit) return hit;
  const pending = fetchCompanyLogo(file, cache);
  const wait = new Promise<null>(resolve => setTimeout(() => resolve(null), COMPANY_LOGO_WAIT_MS));
  const first = await Promise.race([pending, wait]);
  if (first) return first;
  if (context.waitUntil) context.waitUntil(pending.catch(() => null));
  return new Response(null, { status: 404, headers: { "cache-control": "no-store", ...COMPANY_LOGO_SECURITY_HEADERS } });
}

/** SEARCH-job-pages-pages: an old `/jobs?job=<id>` link answers 301 to the job's own path when the role is open. */
async function jobQueryRedirectTarget(env: MiddlewareEnv, id: number): Promise<string | null> {
  const apiOrigin = env.API ? JOB_REDIRECT_API_ORIGIN : env.API_ORIGIN || JOB_REDIRECT_API_ORIGIN;
  const url = `${apiOrigin}/api/jobs/${id}`;
  const init: RequestInit = {
    headers: { accept: "application/json", "user-agent": "skipwait-job-redirect/1.0 (+https://skipwait.me/llms.txt)" },
    signal: AbortSignal.timeout(JOB_REDIRECT_TIMEOUT_MS),
  };
  try {
    const response = env.API ? await env.API.fetch(url, init) : await fetch(url, init);
    if (!response.ok) return null;
    const parsed = jobPathResponseSchema.safeParse(await response.json());
    return parsed.success && parsed.data.job.id === id ? jobPath(parsed.data.job) : null;
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction<MiddlewareEnv> = async context => {
  const url = new URL(context.request.url);

  // One host, permanently, so ranking signals and share links agree.
  if (REDIRECTED_HOSTS.has(url.hostname)) {
    const target = `${url.protocol}//${CANONICAL_HOST}${url.pathname}${url.search}`;
    return new Response(null, {
      status: 301,
      headers: { location: target, "cache-control": "public, max-age=3600" },
    });
  }

  // A retired path answers with its replacement, query string intact.
  const legacyTarget = legacyRedirectTarget(url.pathname);
  if (legacyTarget) {
    return new Response(null, {
      status: 301,
      headers: { location: `${legacyTarget}${url.search}`, "cache-control": "public, max-age=3600" },
    });
  }

  // SEARCH-job-pages-pages: an old `/jobs?job=<id>` link canonicalises to the role's own path.
  if ((url.pathname === "/jobs" || url.pathname === "/jobs/") && url.searchParams.getAll("job").length === 1) {
    const jobId = parseJobQueryId(url.searchParams.get("job"));
    if (jobId !== null) {
      const target = await jobQueryRedirectTarget(context.env, jobId);
      if (target !== null) {
        const params = new URLSearchParams(url.searchParams);
        params.delete("job");
        const query = params.toString();
        return new Response(null, {
          status: 301,
          headers: { location: `${target}${query ? `?${query}` : ""}`, "cache-control": "public, max-age=300" },
        });
      }
    }
  }

  // PERF-explore-company-logos: same-origin company logos, never a browser hotlink to Wikimedia.
  if (url.pathname.startsWith(COMPANY_LOGO_PREFIX)) {
    const file = companyLogoFileFromPath(url.pathname);
    if (!file) return new Response(null, { status: 404, headers: { "cache-control": "no-store", ...COMPANY_LOGO_SECURITY_HEADERS } });
    return companyLogoResponse(context, file);
  }

  const response = await context.next();
  const headers = new Headers(response.headers);
  // DEPLOY-sw-cache-header-middleware (D-2000): Cloudflare Pages applies client/public/_headers only to
  // static responses, never to a Function's own response, so the two unversioned worker scripts must set
  // their revalidate header here (the same rule _headers carries). Hashed /assets/* keep their immutable rule.
  if (url.pathname === "/sw.js" || url.pathname === "/sw-prefetch.js") headers.set("Cache-Control", "public, max-age=0, must-revalidate");
  headers.set("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  // D-514: geolocation for this site only, so "Use my location" can ask after a tap; never for frames.
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(self)");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", response.headers.get("Referrer-Policy") === "no-referrer" ? "no-referrer" : referrerPolicyFor(url.pathname));
  headers.delete("Content-Security-Policy-Report-Only");
  headers.set("Content-Security-Policy", CSP_POLICY);
  const contentType = headers.get("content-type") || "";
  const isHtml = contentType.includes("text/html");
  if (isHtml) headers.delete("Access-Control-Allow-Origin");
  // BUG-5898: production HTML is served here (Cloudflare Pages), not by the Express server whose
  // signedInHintCookie sets the readable sw_signed_in=1 hint cookie. Apply the same rule so
  // sw-prefetch.js starts the parallel /inbox reads on a first visit with a session cookie instead of
  // falling back to the serial auth -> access -> bundle chain (12929 ms on slow 4G).
  if (isHtml && (context.request.method === "GET" || context.request.method === "HEAD")) {
    const hint = signedInHintSetCookie(signedInHintAction(context.request.headers.get("cookie")), url.protocol === "https:");
    if (hint) headers.append("Set-Cookie", hint);
  }
  if (url.pathname.startsWith("/companies/") && !isKnownRoute(url.pathname)) headers.set("X-Robots-Tag", "noindex, follow");
  if (url.pathname.startsWith("/request-share/")) headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  // REFERRAL-proof-link (D-556, D-569): the public proof token page is never indexed or cached.
  if (url.pathname.startsWith("/proof/")) { headers.set("X-Robots-Tag", "noindex, nofollow, noarchive"); headers.set("Cache-Control", "private, no-store"); }
  // QUALITY-signed-in-routes-identity (D-1082): private signed-in routes (the admin pages and the token
  // routes that are not public or entry pages) carry noindex, follow so they never claim the home canonical
  // to a crawler. Public dynamic pages (/explore/:slug, /companies/:domain, /jobs/:jobPath, /p/:handle,
  // /drive/:driveSlug) keep their own indexability; /request-share/, /proof/ and the invite/share functions
  // keep their own stricter headers.
  if (!headers.has("X-Robots-Tag") && PRIVATE_ROUTE_PATTERNS.some(pattern => pattern.test(url.pathname))) {
    headers.set("X-Robots-Tag", "noindex, follow");
  }

  // Only a successful HTML page for an unrouted path becomes a 404. Anything
  // already non-200 keeps its own status so real failures stay visible. Internal
  // built assets (/app-shell) are real files, not routes, and keep their 200.
  const status = response.status === 200 && isHtml && !isKnownRoute(url.pathname) && !isVerificationFile(url.pathname) && !isInternalAsset(url.pathname) ? 404 : response.status;
  // DEPLOY-asset-negative-cache (28 Dec 2026): a 404 under /assets/ used to inherit the immutable policy the
  // /assets/* rule sets, so a single request for a hash a colo did not have yet poisoned that colo for a year. IAD
  // served 404 cf-cache-status HIT age 6930 for three hashes the origin and every other colo served 200, and every
  // cold visitor there got a document pointing at files the edge refused. A missing file is not immutable: it must
  // never be cached. A real asset keeps the long policy it earns.
  // DEPLOY-brand-404-body (30 Dec 2026): the same rule for the brand images and the two worker scripts. A missing
  // /brand/ icon answered 404 with the 130 KB app shell too, which an <img> cannot decode and no browser needs to
  // download; the icons are referenced by the manifest, the share cards and the home page, so a miss there is the
  // same class as a missing chunk. Real files keep their own headers above.
  const missingBuiltFile = url.pathname.startsWith("/assets/") || url.pathname.startsWith("/brand/");
  if (status === 404 && missingBuiltFile) {
    const previous = await previousBuildAsset(context.env, url.pathname, Date.now());
    if (previous) {
      for (const [name, value] of previous.headers) headers.set(name, value);
      return new Response(previous.body, { status: 200, statusText: "OK", headers });
    }
    headers.set("Cache-Control", "private, no-store");
    // DEPLOY-asset-404-body (30 Dec 2026): a missing chunk answered 404 with the 130 KB app shell as its body,
    // because the single-page app serves that document for every path. A module loader does not read a status
    // code first: it parses the body as JavaScript, so the browser reported an export or MIME failure at a chunk
    // the page had every right to ask for, and every miss also cost 130 KB. A missing asset is a missing file:
    // answer it with no body. Real assets keep their long policy above; this branch is only the miss.
    headers.delete("content-type");
    headers.delete("content-length");
    headers.set("Content-Type", "text/plain; charset=utf-8");
    return new Response(null, { status: 404, statusText: "Not Found", headers });
  }
  // skipwait.tech serves the product on its own origin: the page it renders must
  // describe .tech (canonical, og:url, structured data, alternates, internal
  // links), never the .me origin. Any other host is untouched.
  if (isHtml && isProductHost(url.hostname)) {
    const rewritten = rewriteOriginForHost(await response.text(), url.hostname);
    headers.delete("content-length");
    return new Response(rewritten, { status, statusText: response.statusText, headers });
  }
  return new Response(response.body, { status, statusText: response.statusText, headers });
};

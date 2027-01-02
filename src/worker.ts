// src/worker.ts
// Worker entry: routes requests to the Container running the Express app.
import { Container, getContainer } from "@cloudflare/containers";

const CONTAINER_ENV_KEYS = [
  // READY-exercises-product: the readiness probe latency budget rides the release.
  "READY_PRODUCT_BUDGET_MS",
  // PERF-company-access-2s: the slow pooled-connection wait threshold the server logs (warn-only).
  "SLOW_POOL_ACQUIRE_MS",
  // POOL-statement-timeout (1 Jan 2027): the per-connection cap on a read statement, in milliseconds. Forwarded so a
  // deploy can tighten it without a build; blank on the server falls back to 15000.
  "DB_STATEMENT_TIMEOUT_MS",
  // DIRECTORY-list-cache (2 Jan 2027): the company-directory cache max age in milliseconds. Forwarded so a deploy
  // can change the bound without a build; blank on the server falls back to 60000.
  "DIRECTORY_LIST_MAX_AGE_MS",
  // NO-SHOW-ban (D-1141): the pepper a permanent ban's email and mobile hashes are salted with, so
  // the banned identities table never holds an address in the clear. Rotating it invalidates every
  // stored ban hash, so it is a container secret, not a switch.
  "NO_SHOW_BAN_PEPPER",
  "NO_SHOW_BAN_ENABLED",
  "COMPANY_CLAIM_ENABLED",
  "GROUP_PLAN_ENABLED", "GROUP_DELEGATED_SEND_ENABLED",
  // RELEASE-nine-switches (owner, 23 Dec 2026): each of these reverses alone from its own Worker var.
  "ERASURE_COMPLETION_ENABLED", "AGENT_PAYMENT_GRANTS_ENABLED", "WEB_PUSH_ENABLED",
  "REASONS_COACH_ENABLED", "REFERRER_CONTINUITY_ENABLED", "REFERRER_EMPLOYMENT_CHANGE_ENABLED",
  "JOIN_COVERAGE_NOTICE_ENABLED",
  "DEMO_TEST_BILLING_ENABLED", "FREE_CREDITS_REQUIRE_CARD_VALIDATION",
  "ADMIN_SMOKE_SECRET", "COMPANY_RESPONSE_SIGNAL_ENABLED", "BONUS_PAGES_ENABLED", "UNMATCHED_DOMAINS_ENABLED", "BYOR_LINK_ENABLED", "REFERRER_PREFERENCE_ROUTING_ENABLED", "AI_MODEL", "AI_PROVIDER_API_KEY", "AI_PROVIDER_BASE_URL",
  // BEDROCK-ai-provider-release (D-481): the six keys server/_core/bedrock.ts reads through its env parameter.
  "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN",
  "BEDROCK_REGION", "AWS_REGION", "BEDROCK_MODEL_ID",
  "BUILT_IN_FORGE_API_KEY", "BUILT_IN_FORGE_API_URL", "BILLING_ENV", "BILLING_LEDGER_READ_TOKEN", "CHARGEBEE_API_KEY",
  "CHARGEBEE_LIVE_API_KEY", "CHARGEBEE_LIVE_DOMAIN", "CHARGEBEE_LIVE_ENABLED",
  "CHARGEBEE_LIVE_SITE", "CHARGEBEE_LIVE_WEBHOOK_SECRET", "CHARGEBEE_SITE",
  "CHARGEBEE_WEBHOOK_SECRET",
  "COMPANIES_HOUSE_API_KEY",
  "DATABASE_URL", "ENABLE_ADMIN_BOOTSTRAP", "ENABLE_ADMIN_SMOKE_FIXTURE",
  "ERROR_ALERT_FROM_EMAIL", "SHARE_IMPACT_CARD_ENABLED", "JWT_SECRET", "NODE_ENV", "OAUTH_SERVER_URL",
  "OPPORTUNITY_HIRING_NOW_TTL_DAYS", "OPPORTUNITY_MAX_OPEN_PER_USER",
  "OPPORTUNITY_MAX_PER_USER_PER_DAY",
  "OWNER_OPEN_ID", "PAYPAL_CLIENT_ID", "PAYPAL_ENV", "PAYPAL_SECRET",
  "PAYPAL_WEBHOOK_ID", "PUBLIC_BASE_URL", "R2_ACCESS_KEY_ID", "R2_ACCOUNT_ID", "R2_BUCKET",
  "R2_SECRET_ACCESS_KEY", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET", "RESEND_API_KEY", "SENTRY_DSN", "SKIPWAIT_ADMIN_EMAIL",
  "INDIA_GST_REGISTERED", "USD_RECURRING_CONFIRMED", "HUMAN_REVIEWERS_STAFFED",
  "EMPLOYER_SPONSORSHIP_ENABLED",
  "FREE_CREDITS_REQUIRE_CARD_VALIDATION",
  "PROMO_GRANTS_ENABLED", "ASK_LEVEL_COST", "PLAN_FAMILY_V2", "BANDED_SALES_ENABLED", "DEMO_TEST_BILLING_ENABLED", "TRUST_CLOUDFLARE_CONNECTING_IP",
  "VITE_APP_ID", "VITE_APP_TITLE", "VITE_GOOGLE_ONE_TAP_CLIENT_ID", "WORKOS_API_KEY", "WORKOS_CLIENT_ID",
  "WORKOS_COOKIE_PASSWORD", "WORKOS_POST_SIGNIN_PATH", "WORKOS_REDIRECT_URI",
  "WORKOS_WEBHOOK_SECRET",
  "ZEPTOMAIL_API_KEY", "ZEPTOMAIL_FROM_EMAIL", "ZEPTOMAIL_FROM_NAME", "TESTMAIL_NAMESPACE",
  // JOBS-cache-instrument (31 Dec 2026): the switch for the per-read facet-cache line. Absent or "false" means
  // the line is never printed; "1" or "true" turns it on for the container without a code change.
  "JOBS_CACHE_LOG",
  "SKIPPIE_AGENT_ENABLED", "SKIPPIE_AGENT_USER_IDS", "SKIPPIE_AGENT_AUTOSEND_ENABLED", "REVIEWER_LOGIN_ENABLED", "PASSKEY_SIGNIN_ENABLED", "PASSKEY_RP_ID", "PASSKEY_ORIGIN", "SKIPPIE_ADMIN_ENABLED", "SKIPPIE_SEEKER_ENABLED", "SKIPPIE_SEEKER_USER_IDS", "SKIPPIE_PURCHASE_ENABLED", "REVERIFY_ENFORCE", "FIRSTVISIT_EMAIL_STEPS_ENABLED", "SENTRY_READ_TOKEN", "REVIEWER_ALLOW_ADMIN", "REVIEWER_SEEKER_PASSWORD_HASH", "REVIEWER_REFERRER_PASSWORD_HASH", "REVIEWER_EMPLOYER_PASSWORD_HASH", "REVIEWER_ADMIN_PASSWORD_HASH",
  "WORK_EMAIL_HMAC_KEY",
  "REASONS_COACH_PROVIDER_URL", "REASONS_COACH_PROVIDER_API_KEY", "REASONS_COACH_MODEL", "REASONS_COACH_FUNDING_POOL_ID", "REASONS_COACH_HMAC_KEY",
  "PUSH_VAPID_PUBLIC_KEY", "PUSH_VAPID_PRIVATE_KEY", "PUSH_ENDPOINT_ENCRYPTION_KEY", "ERASURE_RECOVERY_KEY_RING",
  "ATS_CREDENTIALS_KEY",
  "WHATSAPP_CLOUD_API_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
  "WHATSAPP_ALERT_TEMPLATE_NAME", "WHATSAPP_VERIFY_TEMPLATE_NAME", "WHATSAPP_MONTHLY_MESSAGE_CAP",
  // NO-SHOW-ban (D-1141): the suspended demo identity's derived hash is read by the reviewer door in this container,
  // like the other four demo hashes; its plaintext stays workflow-only.
  "REVIEWER_SUSPENDED_PASSWORD_HASH",
] as const;

/**
 * SkipwaitApi container.
 *
 * Cloudflare Containers do not inherit Worker bindings automatically. Keep
 * this allowlist explicit so the container receives only values the app reads, including secret bindings that may not appear in Object.entries(env).
 */
export class SkipwaitApi extends Container {
  defaultPort = 3000;
  sleepAfter = "10m";
  envVars: Record<string, string> = {};

  constructor(
    ctx: ConstructorParameters<typeof Container>[0],
    env: Record<string, unknown>,
    options?: ConstructorParameters<typeof Container>[2]
  ) {
    super(ctx, env, options);
    for (const key of CONTAINER_ENV_KEYS) {
      const value = env[key];
      if (typeof value === "string" && value.length > 0) this.envVars[key] = value;
    }
  }
}

import { fetchContainerReplayingIdempotent, fetchContainerWithStoppedRecovery } from "./containerRecovery";
import { buildJobsTickRequest, isInternalApiPath, JOBS_SWEEPS_CRON, withoutJobsTickHeader, type JobsTickScope } from "../shared/jobsTick";
import { withEdgeClientIp } from "../shared/clientIp";
import { handleCompanySeoEdge, isCompanySeoEdgePath } from "./companySeoEdge";
import { serveEdgeCachedJobs } from "../shared/edgeJobsCache";
import { serveCompanySeoStaleCopy } from "../shared/companySeoStaleCopy";
import { d1SnapshotStore, servePageSnapshot, snapshotCountriesOf, storePageSnapshot, warmDirectorySnapshot, warmPageSnapshots } from "./pageSnapshots";
import { SNAPSHOT_FORMAT } from "../shared/pageSnapshots";
import { isSitemapChildPath } from "../shared/sitemapChildren";
import { serveEdgeCachedSitemapChild } from "../shared/sitemapChildProxy";

/**
 * Hosts this Worker answers on. skipwait.tech is the product's public site, so
 * it reaches the same API; www variants are included because both zones serve
 * the app on the bare and www hostnames.
 */
const PUBLIC_API_HOSTS = new Set([
  "skipwait.me",
  "www.skipwait.me",
  "skipwait.tech",
  "www.skipwait.tech",
]);

type WorkerEnv = Record<string, unknown> & {
  SkipwaitApi: DurableObjectNamespace<SkipwaitApi>;
  API_RELEASE?: string;
  /** PERF-jobs-cold-snapshot: the D1 database holding the country-keyed first page. Absent means the feature is off. */
  PAGE_SNAPSHOTS?: D1Database;
  /** Comma-separated country labels to keep a copy for. Empty or absent turns the snapshot off. */
  SNAPSHOT_COUNTRIES?: string;
};

function releaseOf(env: WorkerEnv): string {
  return typeof env.API_RELEASE === "string" && /^[a-f0-9]{40}$/.test(env.API_RELEASE) ? env.API_RELEASE.slice(0, 12) : "legacy";
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<Response> {
    // The API Worker is reachable only on the canonical zone route. Never trust
    // forwarded host headers: callers can supply them, while request.url is set
    // by Cloudflare from the matched route.
    const url = new URL(request.url);
    const companySeoPath = isCompanySeoEdgePath(url.pathname);
    const allowedHost = companySeoPath ? url.hostname === "skipwait.me" : PUBLIC_API_HOSTS.has(url.hostname);
    // SEARCH-job-pages-pages: the sitemap index and its child sitemaps are served by the container.
    // JOBS-sitemap-split (D-60000): the children come from the shared list, so a job child the index
    // names (the overflow file included) is allowed here the moment it joins that list.
    const sitemapPath = url.pathname === "/sitemap.xml" || isSitemapChildPath(url.pathname);
    const allowedPath = companySeoPath || url.pathname.startsWith("/api/") || sitemapPath;
    if (url.protocol !== "https:" || !allowedHost || !allowedPath) {
      return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    // SEO-company-edge (D-430): company doors render at the edge while the feature
    // is on; while off the handler passes directory traffic to Pages unchanged.
    // route.fetch() is the container binding; fetch() reaches the configured Pages origin.
    if (companySeoPath) {
      const container = getContainer(env.SkipwaitApi, `skipwaitmanus-api-${releaseOf(env)}`);
      return handleCompanySeoEdge(request, {
        containerFetch: next => container.fetch(next),
        originFetch: next => fetch(next),
      });
    }
    // Internal routes (the scheduled-jobs tick) are reachable only from
    // scheduled() below, never through the public route.
    if (isInternalApiPath(url.pathname)) {
      return new Response("Not Found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    // Single-instance API: all requests to one container for session affinity.
    const release = releaseOf(env);
    const container = getContainer(env.SkipwaitApi, `skipwaitmanus-api-${release}`);
    // A public request can never present the cron's tick token to the container.
    // Client-supplied X-Forwarded-For is never trusted: the container sees one
    // forwarding header, set here from Cloudflare's CF-Connecting-IP.
    const upstream = () => fetchContainerWithStoppedRecovery(container, withEdgeClientIp(withoutJobsTickHeader(request)));
    // PERF-jobs-cold-snapshot: a stored copy answers a first visitor in a country before the edge cache, which
    // by definition has nothing for them. Only a fresh copy is used, and its age travels on the response.
    // PERF-snapshot-format-key (owner, 29 Dec 2026): the stored copy is keyed by the page format, not by the
    // release. Keying by release meant every deploy started a new key space and orphaned the hourly warm - measured
    // 29 Dec: the seven-country warm at 19:25 was unreachable by 19:40. The format moves only when the page's shape
    // changes, so a copy survives an ordinary deploy and cannot cross a format change; the ninety-minute window
    // still does the staleness work. The edge cache below stays keyed by release, because it is a per-build cache.
    const snapshot = await servePageSnapshot(request, {
      store: env.PAGE_SNAPSHOTS ? d1SnapshotStore(env.PAGE_SNAPSHOTS) : null,
      buildId: SNAPSHOT_FORMAT,
      now: () => Date.now(),
      waitUntil: promise => ctx.waitUntil(promise),
    }).catch(() => null);
    if (snapshot) return snapshot;
    // PERF-jobs-cold (D-751): the default first /api/jobs/results page is served from the edge cache;
    // every other API request goes straight to the container.
    // COMPANY-SEO-stale-at-worker (30 Dec 2026): a copy of each company page held here, on the layer that does not
    // swap, so a container whose memory a deploy emptied answers the page instead of a 503. Bounded to a cache read,
    // it says how old the copy is, and it falls through to the container's own answer when it has none.
    // COMPANY-SEO-cold-d1 (31 Dec 2026): that copy cannot answer a slug this colo has never served, and the edge may
    // evict it, so the same answer is stored in D1 and read on a first miss - the third tier between the copy and
    // the 503. It is read alongside the container fetch, so it costs nothing when the container answers.
    const edgeCaches = typeof caches !== "undefined" ? (caches as CacheStorage & { default?: Cache }) : undefined;
    const withCompanySeoCopy = () => serveCompanySeoStaleCopy(request, {
      cache: edgeCaches?.default,
      store: env.PAGE_SNAPSHOTS ? d1SnapshotStore(env.PAGE_SNAPSHOTS) : null,
      waitUntil: promise => ctx.waitUntil(promise),
      now: () => Date.now(),
    }, upstream);
    // JOBS-sitemap-latency: skipwait.me routes the sitemap children to this Worker, so the 10 MB jobs
    // child is cached here for the max-age=3600 it already promises, keyed by path and release.
    const buildId = typeof env.API_RELEASE === "string" && env.API_RELEASE.length > 0 ? env.API_RELEASE : "legacy";
    const withSitemapCache = isSitemapChildPath(url.pathname)
      ? () => serveEdgeCachedSitemapChild(request, {
          cache: edgeCaches?.default,
          buildId,
          waitUntil: promise => ctx.waitUntil(promise),
        }, withCompanySeoCopy)
      : withCompanySeoCopy;
    const served = await serveEdgeCachedJobs(request, {
      buildId,
      waitUntil: promise => ctx.waitUntil(promise),
    }, withSitemapCache);
    // PERF-jobs-cold-snapshot: the first visitor in a country after a deploy pays the render; store what they
    // got, so the second one reads bytes instead of waiting for the hourly cron. The build key is unchanged, so
    // a copy from a previous build is never served.
    if (env.PAGE_SNAPSHOTS) {
      const store = d1SnapshotStore(env.PAGE_SNAPSHOTS);
      // PERF-snapshot-format-key: written under the same format key the reader asks for, so a visitor's own page
      // fills the copy the next visitor in their country reads.
      ctx.waitUntil(storePageSnapshot(request, served.clone(), { store, buildId: SNAPSHOT_FORMAT, now: () => Date.now() }));
    }
    return served;
  },

  // Cron triggers (wrangler.jsonc triggers.crons): POST the scheduled-jobs tick
  // to the same container, signed with HMAC(JWT_SECRET, minute) per
  // shared/jobsTick.ts. The container runs each due job once per window, so a
  // replay after a stopped-instance start is safe. A non-2xx answer throws so
  // the cron invocation is marked failed in Workers observability.
  // P0-jobs-sweeps-overdue / BUG-8241: the :30 trigger runs the two heavy search sweeps and company-seo-refresh;
  // the hourly trigger runs every other job, so neither tick approaches the Worker's 15-minute wall-clock limit.
  async scheduled(controller: ScheduledController, env: WorkerEnv, ctx: ExecutionContext): Promise<void> {
    const secret = typeof env.JWT_SECRET === "string" ? env.JWT_SECRET : "";
    if (!secret) throw new Error("Scheduled jobs tick skipped: JWT_SECRET is not set on the Worker");
    const container = getContainer(env.SkipwaitApi, `skipwaitmanus-api-${releaseOf(env)}`);
    const scope: JobsTickScope = controller.cron === JOBS_SWEEPS_CRON ? "sweeps" : "main";
    const response = await fetchContainerReplayingIdempotent(container, () => buildJobsTickRequest(secret, Date.now(), undefined, scope));
    const body = await response.text();
    if (!response.ok) throw new Error(`Scheduled jobs tick (${controller.cron}) failed with HTTP ${response.status}`);
    console.log(`[jobs] tick ${controller.cron} ${body.slice(0, 1000)}`);
    // PERF-jobs-cold-snapshot: on the hourly tick only, after the jobs have run, re-render the default first page
    // for each configured country and store it. The tick has just woken the container, so these renders are cheap
    // and the next first visitor in each country reads bytes. A failure here never fails the tick: the snapshot is
    // an optimisation, and the container path is still there.
    // PERF-first-api-cold-start (D-1024): the same tick also refreshes the directory copy, so /explore's first
    // paint reads bytes instead of waiting out the container's cold start.
    if (scope === "main") {
      ctx.waitUntil((async () => {
        if (!env.PAGE_SNAPSHOTS) return;
        const store = d1SnapshotStore(env.PAGE_SNAPSHOTS);
        // PERF-snapshot-format-key: the warm writes under the format key the reader asks for, so the copies it
        // renders are still reachable after the next deploy instead of being orphaned by it.
        const buildId = SNAPSHOT_FORMAT;
        // The container renders the same URL a visitor would ask for; the canonical host is the site's own.
        const origin = "https://skipwait.me";
        const fetchPage = (url: string) => fetchContainerWithStoppedRecovery(container, new Request(url, { headers: { accept: "application/json" } }));
        const countries = snapshotCountriesOf(env);
        if (countries.length > 0) {
          const results = await warmPageSnapshots({ store, countries, buildId, origin, fetchPage, now: () => Date.now() });
          console.log(`[snapshot] ${results.map(r => `${r.country ?? "none"}=${r.stored ? "stored" : r.reason ?? r.status}`).join(" ")}`);
        }
        const directory = await warmDirectorySnapshot({ store, buildId, origin, fetchPage, now: () => Date.now() });
        console.log(`[snapshot] directory=${directory.stored ? "stored" : directory.reason ?? directory.status}`);
      })().catch(error => console.log(`[snapshot] warm failed: ${error instanceof Error ? error.message : String(error)}`)));
    }
  },
};

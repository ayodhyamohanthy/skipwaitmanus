import type * as SentryTypes from "@sentry/react";
import { staleChunkReloadStarted } from "@/lib/lazyWithReload";
import { cancelledRequestEvidence } from "@/lib/cancelledRequest";
import {
  scrubTelemetryBreadcrumb,
  scrubTelemetryEvent,
  scrubTelemetryPath,
} from "@shared/telemetryScrub";

declare global {
  interface Window {
    __COMMIT_HASH__?: string;
    __sentryTest?: () => boolean;
    /**
     * Set by our own headless QA walks before any page script runs (Playwright addInitScript). WEBAPP-2G was 1,747
     * events from HeadlessChrome in a US datacenter hitting /plans and /profile, which is scripts/live-qa-signed-in.mjs
     * on a six-hourly cron, not a person: our own checks were filing production errors. The marker keeps them out at
     * the source, so a real user hitting the same failure still reports.
     */
    __swQaTraffic?: boolean;
  }
}

let initialized = false;
/**
 * PERF-sentry-dynamic-import: the SDK used to be a static import, which put its ~91KB into goal-common and made
 * every route evaluate it during boot even though #5932 had already deferred only its init. It is imported on
 * demand now, so its bytes live in their own chunk and the boot task never parses them. Nothing that captures an
 * error waits on it: captures raised before it lands go into the buffer below and are delivered on init, which is
 * the same path the deferred init already used.
 */
let sdk: typeof import("@sentry/react") | null = null;
/**
 * PERF-jobs-script-budget: a capture made before the SDK is initialised used to be dropped (`if (!initialized) return`),
 * which is why the init could not simply be deferred to idle. Boot errors are exactly the ones worth keeping, so they
 * are held here and delivered the moment init succeeds. The cap keeps a page that never initialises - no DSN, our own QA
 * walks, a headless browser - from growing a list nothing will ever read.
 */
const PENDING_CAPTURE_LIMIT = 25;
const pendingCaptures: Array<{ error: unknown; context?: Record<string, unknown> }> = [];
function flushPendingCaptures(): void {
  while (pendingCaptures.length) {
    const next = pendingCaptures.shift();
    if (next && sdk) sdk.captureException(next.error, next.context ? { extra: next.context } : undefined);
  }
}

// Single-use link prefixes that must never leave the device in error telemetry.
// Mirrors the route list in client/src/App.tsx, the Clarity deny-list in
// client/src/lib/clarity.ts, and the token-scrubbing rules in
// shared/telemetryScrub.ts (FND-4: one shared scrubber for every token-bearing
// browser and API route).
const SENSITIVE_PREFIXES = [
  "/email-review/",
  "/share-card/",
  "/request-share/",
  "/fast/",
  "/refer/",
  "/r/",
  "/api/invite-unfurl?",
  "/api/ask-invites/",
  "/api/referrer-fast-track/",
  "/api/referral-share-cards/",
  "/api/referrer-review-links/",
  "/api/documents/by-key/",
] as const;

const MAX_DECODE_PASSES = 2;

// Decodes only well-formed escapes, so one broken escape cannot stop the rest
// of a hostile string from being inspected (D-090 post-fix regression round).
function decodeValidEscapes(value: string): string {
  return value.replace(/%([0-9a-f]{2})/gi, match => {
    try {
      return decodeURIComponent(match);
    } catch {
      return match;
    }
  });
}

function hasSensitivePrefix(value: string): boolean {
  const lower = value.toLowerCase();
  return SENSITIVE_PREFIXES.some(prefix => lower.includes(prefix));
}

// True for a raw token path, a percent-encoded one, a nested/double-encoded
// return target, or a string left encoded after two passes (fail safe).
export function containsSensitivePath(value: string): boolean {
  let current = value;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass++) {
    if (hasSensitivePrefix(current)) return true;
    const decoded = decodeValidEscapes(current);
    if (decoded === current) return false;
    current = decoded;
  }
  if (hasSensitivePrefix(current)) return true;
  return /%[0-9a-f]{2}/i.test(current);
}

// Single-use links carry secrets in the path (referral review tokens, share
// cards, fast-track codes, vanity aliases, storage keys), in browser and API
// URLs alike. These must never leave the device in an event (FND-4).
export function scrubSentryUrl(value: string, origin: string): string {
  try {
    const url = new URL(value, origin);
    const pathname = decodeURIComponent(url.pathname);
    const scrubbed = scrubTelemetryPath(pathname);
    if (scrubbed !== pathname) return scrubbed;
    // Not an anchored route but still carrying a sensitive path: fail safe.
    return containsSensitivePath(pathname) ? "/[redacted]" : pathname;
  } catch {
    return "[redacted]";
  }
}

// Free text never keeps its shape around a secret, so the whole value goes.
export function scrubSentryText(value: string): string {
  return containsSensitivePath(value) ? "[redacted]" : value;
}

function scrubDeepValue(value: unknown, scrub: (input: string) => string, depth = 0): unknown {
  if (typeof value === "string") return scrub(value);
  if (depth >= 8 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => scrubDeepValue(item, scrub, depth + 1));
  const scrubbed: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) scrubbed[key] = scrubDeepValue(item, scrub, depth + 1);
  return scrubbed;
}

// Breadcrumbs (navigation from/to, fetch/xhr url) record the same paths as the
// event URL, so each one goes through the same scrub (D-090 re-review F2).
const BREADCRUMB_URL_KEYS = ["url", "from", "to"] as const;
export function scrubBreadcrumb<T extends { data?: Record<string, unknown>; message?: string }>(breadcrumb: T, origin: string): T {
  const next: T = { ...breadcrumb };
  if (typeof next.message === "string") next.message = scrubSentryText(next.message);
  const data = next.data;
  if (!data) return next;
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    scrubbed[key] =
      (BREADCRUMB_URL_KEYS as readonly string[]).includes(key) && typeof value === "string"
        ? scrubSentryUrl(value, origin)
        : scrubDeepValue(value, scrubSentryText);
  }
  next.data = scrubbed;
  return next;
}

/**
 * Breadcrumb, span and referer URLs: a same-site URL becomes its scrubbed path (no query, no fragment, no
 * single-use token path); another site keeps its origin. Query strings carry what people type and the
 * WorkOS reset token on /reset-password.
 */
export function scrubClientTelemetryUrl(value: string, origin: string): string {
  try {
    const url = new URL(value, origin);
    const path = scrubSentryUrl(url.href, origin);
    return url.origin === origin ? path : `${url.origin}${path}`;
  } catch {
    return "[redacted]";
  }
}

/** Tests only: a capturing transport, so a privacy test sees exactly what would be sent. */
export type ClientSentryTestOverrides = Pick<SentryTypes.BrowserOptions, "transport">;

/**
 * D-1110: a page file the deploy replaced fails as "Failed to fetch dynamically imported module" and the app
 * reloads once to fix it. That reload works, but the error was still reported as an error, so the count read as
 * broken pages rather than recovered reloads - and the bar "no Failed to fetch above ten events a day" was not
 * measurable while it did. An event whose reload has already started is tagged and downgraded, so the number means
 * what it looks like and a genuinely fatal chunk error still stands out.
 */
export function tagRecoveredStaleChunk<Event extends { tags?: Record<string, unknown>; level?: string; exception?: { values?: { value?: string; type?: string }[] } }>(event: Event): Event {
  if (!staleChunkReloadStarted()) return event;
  const values = event.exception?.values ?? [];
  const stale = values.some(value => typeof value?.value === "string" && /dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed/i.test(value.value));
  if (!stale) return event;
  return { ...event, tags: { ...(event.tags ?? {}), stale_chunk: "recovered" }, level: "warning" };
}

// SENTRY-qa-headless (23 Dec 2026): a headless browser is not a person. The marker below only covers the
// walks that set it, and on 23 Dec 2026 twenty-two live-qa scripts launched Chromium without it: 149 of
// the 155 stale-chunk events on the /jobs issue in one seven-day window were HeadlessChrome, and one
// 18-minute sweep filed 62 more. The UA check closes the class rather than the instance, because a new
// walk cannot forget it.
const HEADLESS_BROWSER = /HeadlessChrome/i;

/**
 * A per-tab identifier, so "how many distinct sessions" is a query rather than a guess. sessionStorage is
 * per tab and survives a reload, which is what makes a stale-chunk reload and the failure that preceded it
 * one session. A browser that refuses storage gets a fresh id per page rather than none, because a
 * repeated id would merge two people.
 */
export function clientSessionId(
  storage: Storage | undefined = typeof sessionStorage === "undefined" ? undefined : sessionStorage,
  mint: () => string = () => crypto.randomUUID(),
): string {
  try {
    const existing = storage?.getItem("sw-session-id");
    if (existing) return existing;
    const id = mint();
    storage?.setItem("sw-session-id", id);
    return id;
  } catch {
    return mint();
  }
}

/**
 * Loads the SDK and initialises it. Async since PERF-sentry-dynamic-import: the import cannot settle
 * synchronously, so the answer is a promise. Returns false, without importing anything, when this page must not
 * report at all - our own QA walks, a headless browser, a build with no DSN.
 */
export async function initClientSentry(overrides: ClientSentryTestOverrides = {}): Promise<boolean> {
  if (initialized) return true;
  if (typeof window === "undefined") return false;
  // Our own QA walks mark the page before it boots; they never report as production user errors.
  if (window.__swQaTraffic === true) return false;
  if (HEADLESS_BROWSER.test(typeof navigator === "undefined" ? "" : navigator.userAgent)) return false;
  const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
  if (!dsn) return false;
  const origin = window.location.origin;
  const scrubUrl = (value: string) => scrubClientTelemetryUrl(value, origin);
  const shellSha = (import.meta.env.VITE_GIT_COMMIT_SHA as string | undefined) || undefined;
  let loadedSdk: typeof import("@sentry/react");
  try {
    loadedSdk = await import("@sentry/react");
  } catch {
    // A blocked or failed chunk is not a page failure: the app keeps running and reports nothing.
    return false;
  }
  // A second call that resolved while this one was loading leaves the first init in place.
  if (initialized) return true;
  sdk = loadedSdk;
  loadedSdk.init({
    dsn,
    release: shellSha,
    environment: window.location.hostname === "localhost" ? "development" : "production",
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    initialScope: {
      tags: {
        // The shell the browser is actually running, kept separate from `release` so a filter never depends
        // on how that string is parsed. A failure whose shell_sha is older than the deploy is the stale-shell
        // case; one on the current sha is something else.
        shell_sha: shellSha ?? "unknown",
        session_id: clientSessionId(),
      },
    },
    beforeSend(event) {
      // WEBAPP-2Y (88 events): Google Identity Services throws inside its own XHR readystatechange handler and the
      // browser reports it as an uncaught error on our page. Every frame in the latest event was inside the third-party
      // script and no SkipWait frame was present:
      //   _.ol <- (anonymous) <- Pl.<anonymous> <- Vf <- _.n.dispatchEvent <- Jl <- Ml <- _.n.Ud, all /gsi/client
      // (Chrome 117 on Windows, url /explore, mechanism auto.browser.browserapierrors.xhr.onreadystatechange).
      // There is nothing here for us to fix, and 88 events of it hide the errors we can. Dropped only when EVERY frame
      // belongs to that script, so an error of ours that merely passes through GSI still reports.
      if (isThirdPartyGsiError(event)) return null;
      const scrubbed = tagRecoveredStaleChunk(scrubEvent(event, origin));
      if (scrubbed.user) {
        delete scrubbed.user.ip_address;
        delete scrubbed.user.email;
      }
      return scrubbed;
    },
    beforeSendTransaction: event => scrubTelemetryEvent(event, scrubUrl),
    beforeBreadcrumb: breadcrumb => {
      const scrubbed = scrubBreadcrumb(breadcrumb, origin);
      return scrubTelemetryBreadcrumb(scrubbed, scrubUrl);
    },
    ...overrides,
  });
  initialized = true;
  // SENTRY-8X/68 (1 Jan 2027): the suppression rule in lib/cancelledRequest.ts tests for a teardown, and Sentry
  // records none of the events a teardown consists of - so the evidence the rule asks for was never in the payload,
  // and every event arrived undiagnosable. These breadcrumbs put it on the same timeline as navigation, so the next
  // batch can be split by what actually happened instead of argued about.
  installLifecycleBreadcrumbs(recordLifecycleBreadcrumb);
  // Anything raised between the first script and this line is delivered now, in the order it happened.
  flushPendingCaptures();
  return true;
}

let lifecycleWatchInstalled = false;

/** One lifecycle event, on the same timeline as the SDK's own navigation breadcrumbs. */
function recordLifecycleBreadcrumb(event: string): void {
  sdk?.addBreadcrumb({ category: "navigation", level: "info", message: event });
}

/**
 * Watches the three events a browser fires when a page is going away, and records each one. Registered once from
 * init, and only when there is an SDK to record to. The listeners are passive and do nothing but add a breadcrumb, so
 * they cannot delay the teardown they are watching. Exported for its own test: the SDK keeps process-wide state, so a
 * second init in the same test file would not re-register them.
 */
export function installLifecycleBreadcrumbs(record: (event: string) => void): void {
  if (typeof window === "undefined") return;
  if (lifecycleWatchInstalled) return;
  lifecycleWatchInstalled = true;
  window.addEventListener("pagehide", () => record("pagehide"), { passive: true });
  window.addEventListener("beforeunload", () => record("beforeunload"), { passive: true });
  document.addEventListener("visibilitychange", () => {
    record(document.visibilityState === "hidden" ? "visibilitychange:hidden" : "visibilitychange:visible");
  }, { passive: true });
}

/** The GSI script only: `.../gsi/client` optionally with a query string, never a broader `gsi` match. */
const GSI_SCRIPT = /(^|\/)gsi\/client(\?|$)/;

/** True only when the exception has frames and every one of them is the Google Identity Services script. */
function isThirdPartyGsiError(event: SentryTypes.ErrorEvent): boolean {
  const frames = (event.exception?.values ?? []).flatMap(value => value.stacktrace?.frames ?? []);
  if (frames.length === 0) return false;
  return frames.every(frame => GSI_SCRIPT.test(String(frame.filename ?? frame.abs_path ?? "")));
}

// Every field that can echo a page URL, a request or a caught error goes
// through the same scan, so a token cannot ride in beside the event URL
// (D-090 post-fix regression round).
function scrubEvent(event: SentryTypes.ErrorEvent, origin: string): SentryTypes.ErrorEvent {
  if (typeof event.message === "string") event.message = scrubSentryText(event.message);
  if (typeof event.transaction === "string") event.transaction = scrubSentryText(event.transaction);
  if (event.tags) event.tags = scrubDeepValue(event.tags, scrubSentryText) as typeof event.tags;
  if (event.extra) event.extra = scrubDeepValue(event.extra, scrubSentryText) as typeof event.extra;
  if (event.contexts) event.contexts = scrubDeepValue(event.contexts, scrubSentryText) as typeof event.contexts;
  const request = event.request;
  if (request) {
    if (typeof request.url === "string") request.url = scrubSentryUrl(request.url, origin);
    if (request.query_string !== undefined) {
      request.query_string = scrubDeepValue(request.query_string, scrubSentryText) as typeof request.query_string;
    }
    if (request.headers) request.headers = scrubDeepValue(request.headers, scrubSentryText) as typeof request.headers;
    if (request.data !== undefined) request.data = scrubDeepValue(request.data, scrubSentryText) as typeof request.data;
    if (request.cookies) request.cookies = scrubDeepValue(request.cookies, scrubSentryText) as typeof request.cookies;
  }
  for (const value of event.exception?.values ?? []) {
    if (typeof value.value === "string") value.value = scrubSentryText(value.value);
  }
  // Backstop: anything that reached the event without passing beforeBreadcrumb.
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(crumb => scrubBreadcrumb(crumb, origin));
  return event;
}

export function captureClientError(error: unknown, context?: Record<string, unknown>): void {
  // SENTRY-8X/68: a request the page itself cancelled is not a failure. The rule, and why the URL cannot be the
  // test, live in lib/cancelledRequest.ts - read it before widening this.
  const cancelledBy = cancelledRequestEvidence(error);
  if (cancelledBy) {
    // Not a silent drop: a debug breadcrumb rides along with the next event this session sends, so the branch
    // that suppressed it is visible there. Nothing new is sent for a cancellation itself.
    sdk?.addBreadcrumb({ category: "cancelled-request", level: "debug", message: cancelledBy });
    return;
  }
  if (!initialized) {
    if (pendingCaptures.length < PENDING_CAPTURE_LIMIT) pendingCaptures.push({ error, context });
    return;
  }
  sdk?.captureException(error, context ? { extra: context } : undefined);
}

export function isClientSentryActive(): boolean {
  return initialized;
}

// Manual test hook: sends a fixed test event when active so the Sentry
// dashboard can be verified without throwing real errors. Returns whether
// an event was queued.
export function testClientSentry(): boolean {
  if (!initialized || !sdk) return false;
  sdk.captureException(new Error("Sentry client test event"), { extra: { source: "manual-test" } });
  return true;
}

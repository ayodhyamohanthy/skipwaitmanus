// First: Zod parses jitless before any module can parse (BUG-3042, no eval CSP report per page).
import "./lib/zodJitless";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { trpc } from "@/lib/trpc";
import { COOKIE_NAME, UNAUTHED_ERR_MSG } from '@shared/const';
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import { AuthProvider } from "./_core/auth";
import { DisplayPrefsSync } from "./components/DisplayPrefsSync";
import { SignedInHintSync } from "./components/SignedInHintSync";
import { MOBILE_INSTALL_PROMPT } from "./components/install/installFlags";
import { beginInstallVisit, MOBILE_INSTALL_BAR } from "./components/install/installSupport";
import { attachInstallCapture } from "./components/install/installCapture";
import superjson from "superjson";
import App from "./App";
import { startLogin } from "./const";
import { getGlobalAccessToken } from "./_core/accessToken";
import { installTeardownWatch } from "./lib/cancelledRequest";
import { initializeDevicePreferences } from "./lib/device";
import { loadRevealFonts } from "./lib/revealFonts";
import "./index.css";
import { bootstrapSmoke, smokeFetch, smokeState } from "./contexts/smokeRuntime";
import { captureClientError, initClientSentry, testClientSentry } from "./lib/sentry";
import { installValidatingRetry, reportQueryCacheError } from "./lib/apiFetch";
import { lazyWithReload, recoverFromStaleChunk, reloadOnceForStaleChunk, setChunkImportReporter } from "./lib/lazyWithReload";
import { QuietBoundary } from "./components/app-states/QuietBoundary";
import { DeferredMount } from "./components/DeferredMount";
import { initClarity } from "./lib/clarity";
import { applyAnalyticsConsent, readCookieConsent } from "./lib/cookieConsent";
import { takePrefetchedAuthMe } from "./lib/requestsPrefetch";
import { drainUnusedPrefetch } from "./lib/prefetchDrain";

// PERF-phone-budget-2500 (issue 2239): the install, push and badge UI is not needed for the first
// paint; loading it on demand keeps it out of the entry bundle.
// BUG-stale-chunk: these four use lazyWithReload, so a page opened before a deploy reloads once for the chunk the
// deploy replaced instead of throwing "Failed to fetch dynamically imported module" at a person.
const InstallPrompt = lazyWithReload(() => import("./components/install/InstallPrompt").then(module => ({ default: module.InstallPrompt })));
const InstallBar = lazyWithReload(() => import("./components/install/InstallBar").then(module => ({ default: module.InstallBar })));
const WebPushOffer = lazyWithReload(() => import("./components/push/WebPushControls").then(module => ({ default: module.WebPushOffer })));
const InstalledAppBadge = lazyWithReload(() => import("./components/install/InstalledAppBadge").then(module => ({ default: module.InstalledAppBadge })));
// DEPLOY-validating-503-retry-every-call-site (1 Jan 2027): a form POST that arrives while the API is still
// validating its schema gets a 503 nothing in the client understood, and the edge only retries safe methods, so the
// submission was lost. The retry lives on fetch itself so every call site has it, not only the ones importing
// apiFetch. Installed before anything on the page can send a request.
installValidatingRetry();
// The browser fires beforeinstallprompt once, possibly before the lazy install UI mounts; capture it at boot.
attachInstallCapture();

// PERF-jobs-script-budget: neither SDK is needed for the first interaction, and both do module-level work on the
// boot task. Sentry's capture path holds anything raised before it initialises (lib/sentry.ts), so deferring the
// init keeps boot errors instead of dropping them - which is the only reason this is safe. Clarity injects a remote
// script and carries no error role at all, so it simply waits.
function scheduleIdle(task: () => void): void {
  const idle = (window as { requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
  if (typeof idle === "function") idle(task, { timeout: 2000 });
  else setTimeout(task, 1200);
}
// PERF-phone-budget-2500-next: the Cloudflare Web Analytics beacon (field data,
// docs/DESIGN-BENCHMARK-AUDIT.md section 12) used to be a module script in index.html, so a slow phone
// fetched its 32 KB cross-origin script beside the route chunks. Attach it only after the page has
// loaded and the browser is idle; a fast page still records its field view, the route graph is free of it.
const CLOUDFLARE_BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";
const CLOUDFLARE_BEACON_CONFIG = '{"token": "8f0fd673696f4c04ba777f7bc5fe76ab"}';
function loadCloudflareBeacon(): void {
  if (typeof document === "undefined" || document.querySelector(`script[src="${CLOUDFLARE_BEACON_SRC}"]`)) return;
  const script = document.createElement("script");
  script.type = "module";
  script.src = CLOUDFLARE_BEACON_SRC;
  script.setAttribute("data-cf-beacon", CLOUDFLARE_BEACON_CONFIG);
  document.head.appendChild(script);
}
function scheduleCloudflareBeacon(): void {
  if (typeof window === "undefined") return;
  if (document.readyState === "complete") scheduleIdle(loadCloudflareBeacon);
  else window.addEventListener("load", () => scheduleIdle(loadCloudflareBeacon), { once: true });
}
scheduleCloudflareBeacon();
// PERF-sentry-dynamic-import: initClientSentry now imports the SDK itself, so its ~91KB is fetched here rather
// than evaluated with the entry. Nothing waits on it: captures raised first are buffered and delivered on init.
scheduleIdle(() => {
  void initClientSentry().then(active => {
    if (import.meta.env.DEV) {
      console.info(`[Sentry] client reporting ${active ? "ACTIVE" : "INACTIVE (set VITE_SENTRY_DSN and restart dev to enable)"}`);
    }
  });
});
// SENTRY-dec3: Vite reports a page file that failed to preload (gone after a deploy); reload once instead of
// letting the import fail. A second failure inside a minute is left to the error screen (reloadOnceForStaleChunk).
window.addEventListener("vite:preloadError", event => { if (reloadOnceForStaleChunk()) event.preventDefault(); });
if (import.meta.env.DEV) {
  window.__sentryTest = testClientSentry;
}
let clarityActive = false;
scheduleIdle(() => {
  clarityActive = initClarity();
  if (import.meta.env.DEV) {
    console.info(`[Clarity] replay reporting ${clarityActive ? "ACTIVE" : "INACTIVE (set VITE_CLARITY_PROJECT_ID and restart dev to enable)"}`);
  }
});
// Apply the stored cookie choice on every entry route, not only when the home page mounts the banner.
applyAnalyticsConsent(readCookieConsent());
if (typeof window !== "undefined") {
  // SENTRY-8X/68: a request this page cancelled (route change, reload, backgrounded tab) is reported by the browser
  // as a failed fetch. This watches the three teardown events so the reporter can tell a cancellation from a real
  // network or server failure; see lib/cancelledRequest.ts for the rule.
  installTeardownWatch();
  // SENTRY-chunk-anywhere: an import that failed outside a lazy route used to leave a blank page with no
  // recovery. Any stale-chunk failure a window handler sees now gets the same single reload, and only a failure
  // that is not one reaches Sentry as an error.
  window.addEventListener("error", event => {
    const reason = event.error ?? event.message;
    if (recoverFromStaleChunk(reason)) return;
    captureClientError(reason, { source: "window.onerror" });
  });
  window.addEventListener("unhandledrejection", event => {
    if (recoverFromStaleChunk(event.reason)) return;
    captureClientError(event.reason, { source: "unhandledrejection" });
  });
  // A dynamic import that fails is reported by the wrapper that made it, named, instead of arriving downstream as an
  // undefined property read on the caller's line.
  setChunkImportReporter(captureClientError);
}

const queryClient = new QueryClient();

function initializeDeviceDefaults() {
  if (typeof window === "undefined") return;
  // Keep locale available to Intl consumers without declaring the English-only
  // interface translated or exposing the device preference in the DOM.
  // I18N-lang-writer (27 Dec 2026): the document's language belongs to the route and the server; this keeps the
  // device's Intl preference only.
  initializeDevicePreferences(navigator);
}

initializeDeviceDefaults();

if (import.meta.env.DEV) {
  // Preview sessions may retain a service worker from a production build. Remove it
  // here so Vite always renders the latest source during iterative design work.
  navigator.serviceWorker?.getRegistrations().then((registrations) => {
    registrations.forEach((registration) => { void registration.unregister(); });
  });
} else {
  // Navigation is network-first in the worker, so deep links always prefer the
  // current deploy and only fall back to the cached shell when offline.
  void navigator.serviceWorker?.register("/sw.js").then(registration => {
    registration.update().catch(() => undefined);
    // A waiting worker means a newer deploy is installed. Only prompt when an older worker
    // already controls the page (first installs have nothing to update from).
    const announce = (worker: ServiceWorker | null) => {
      if (worker && navigator.serviceWorker.controller) window.dispatchEvent(new CustomEvent("skipwait:sw-update", { detail: worker }));
    };
    announce(registration.waiting);
    registration.addEventListener("updatefound", () => {
      const worker = registration.installing;
      worker?.addEventListener("statechange", () => { if (worker.state === "installed") announce(worker); });
    });
  }).catch(() => undefined);
}

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;

  const isUnauthorized = error.message === UNAUTHED_ERR_MSG;

  if (!isUnauthorized) return;

  startLogin();
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    reportQueryCacheError(error, "query");
    if (!(error instanceof Error && error.message.includes("Unexpected token '<'"))) console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    reportQueryCacheError(error, "mutation");
    if (!(error instanceof Error && error.message.includes("Unexpected token '<'"))) console.error("[API Mutation Error]", error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers() {
        // AuthKit SDK access token first (JWT verified server-side via JWKS).
        const sdkToken = getGlobalAccessToken();
        if (sdkToken) return { Authorization: `Bearer ${sdkToken}` };
        // Preview auto-login fallback: when the browser blocks iframe cookies
        // (Safari ITP / private browsing / WebView), the runtime mirrors the
        // session into sessionStorage so we can forward it as a Bearer token.
        try {
          const raw = sessionStorage.getItem("manus-cookie");
          if (raw) {
            const prefix = `${COOKIE_NAME}=`;
            const pair = raw.split(";").find(s => s.trim().startsWith(prefix));
            const token = pair?.trim().slice(prefix.length);
            if (token) {
              return { Authorization: `Bearer ${token}` };
            }
          }
        } catch {
          // sessionStorage unavailable
        }
        return {};
      },
      fetch(input, init) {
        const request = () => smokeFetch(input, {
          ...(init ?? {}),
          credentials: "include",
        });
        // PERF-requests-usable / BUG-2665: take the auth.me answer index.html started on /requests once for the
        // matching cookie-authenticated batch, so the page's auth gate does not wait for the entry to download
        // and parse first. Smoke mode and token-authenticated requests always use the ordinary fetch.
        const early = smokeState().active ? null : takePrefetchedAuthMe(input, init);
        return early ? early.then(response => response ?? request()) : request();
      },
    }),
  ],
});

// PERF-phone-budget-2500-next: the install bar, push offer, install prompt and badge are not needed for the
// first paint. Their visit marker is recorded here with the boot, so a quick reload still counts the visit,
// while the UI chunks wait past the route's first paint (DeferredMount) and do not take its bandwidth.

// BOOT-failsafe-visible (owner, 22 Dec 2026): the inline failsafe in index.html shows a real error and reports to
// Sentry when the app has not mounted in eight seconds. This is the flag it reads - set once React has been asked
// to render, before the tree commits, so a slow first paint is never mistaken for a failure to mount.
const markMounted = () => { (window as Window & { __swMounted?: boolean }).__swMounted = true; };
const mount=()=>{ markMounted(); return createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      {/* Auth reads the server session via tRPC (works for both the
          AuthKit and work-email OTP planes), so it must sit INSIDE tRPC. */}
      <AuthProvider>
        <DisplayPrefsSync />
        <SignedInHintSync />
        <App />
        <DeferredMount ms={1800}>
          {/* BUG-stale-chunk: an optional prompt that cannot load must cost the prompt, not the page. */}
          <QuietBoundary name="install-and-push-offers">
            <Suspense fallback={null}>
              <InstallPrompt />
              <InstallBar />
              <WebPushOffer />
              {MOBILE_INSTALL_PROMPT ? <InstalledAppBadge /> : null}
            </Suspense>
          </QuietBoundary>
        </DeferredMount>
      </AuthProvider>
    </trpc.Provider>
  </QueryClientProvider>
);};
const nativeFetch=globalThis.fetch.bind(globalThis);
// Marks that the app bundle parsed and is booting, so index.html's 2.5s reveal
// failsafe does not paint the static snapshot while React is still loading.
(window as unknown as { __swBootAlive?: boolean }).__swBootAlive = true;
// Record the install visit with the boot, before the deferred install bar chunk loads, so a quick reload
// still sees the earlier visit and the bar's second-visit rule is unchanged.
if (MOBILE_INSTALL_BAR) beginInstallVisit();
// Refs #2344: where the inline reveal script runs, ask for the brand font files as soon as the bundle runs so a
// slow phone downloads them while React builds the first page. A page whose CSP blocks the inline scripts never
// shows the boot-hide or waits for fonts, so starting them eagerly would only take the route chunks' bandwidth.
const revealDefinedOnPage = typeof window !== "undefined" && typeof (window as unknown as { __swReveal?: () => void }).__swReveal === "function";
let revealFontsReady: Promise<unknown[]> | null | undefined = revealDefinedOnPage ? loadRevealFonts(document.fonts) : undefined;
// Reveal the app only once the brand font is ready (index.html hides it until then; a 2.5s timer there is the failsafe).
function revealWhenFontsReady() {
  const reveal = (window as unknown as { __swReveal?: () => void }).__swReveal;
  if (!reveal) return;
  if (revealFontsReady === undefined) revealFontsReady = loadRevealFonts(document.fonts);
  const ready = revealFontsReady;
  if (!ready) { reveal(); return; }
  void Promise.race([ready, new Promise(resolve => setTimeout(resolve, 1800))]).then(() => requestAnimationFrame(() => requestAnimationFrame(reveal)));
}
// The prerendered static snapshot lives inside #root for crawlers. Revealing on
// fonts alone would paint that snapshot before React commits, flashing the old
// static page for about a second. Reveal only after React's first commit (which
// replaces the snapshot), still waiting for the brand font; the 2.5s timer in
// index.html stays the failsafe.
function revealAfterFirstCommit() {
  const rootEl = document.getElementById("root");
  if (!rootEl || typeof MutationObserver === "undefined") { revealWhenFontsReady(); return; }
  const observer = new MutationObserver(() => { observer.disconnect(); revealWhenFontsReady(); });
  observer.observe(rootEl, { childList: true });
}
// PERF-hero-static-island: the prerendered hero painted before this bundle parsed, and React never renders
// it, so its interactive pieces (globe art, wordmark rotation, motion control) attach to it in place.
// PERF-phone-budget-2500-next: only the public landing has that hero island. Loading its widgets (and the
// three landing copy decks they read) on demand keeps them out of the entry on every other route, and the
// hero is already painted from the HTML before this chunk arrives.
function mountHeroIslandWidgetsWhenPresent() {
  if (typeof document === "undefined" || !document.getElementById("sw-hero-island")) return;
  void import("./pages/goal/home/heroIslandWidgets")
    .then(module => module.mountHeroIslandWidgets())
    .catch(() => {});
}
void bootstrapSmoke(nativeFetch).finally(()=>{globalThis.fetch=smokeFetch as typeof fetch;mount();revealAfterFirstCommit();setTimeout(drainUnusedPrefetch, 4000);mountHeroIslandWidgetsWhenPresent()});

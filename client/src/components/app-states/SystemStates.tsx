// System states for the app shell: the loading skeleton, the offline / slow-connection
// banner and the root error screen. TaskApp uses them for the real Suspense fallback,
// both error boundaries and the global network notices. With the kit layer gone
// (D-332) they draw on goal tokens only.
import type { ReactNode } from "react";
import { BRAND_LOCKUP_SRC } from "@/lib/brandAssets";

/** Route loading state: title bar, subtitle bar, four card blocks. Pulses only when motion is allowed. */
export function LoadingScreen() {
  return (
    <main data-skipwait-screen="route-loading" className="page-content">
      <div role="status" aria-label="Loading" className="space-y-4">
        <div className="h-8 w-40 rounded-g-keycap bg-g-surface-hover motion-safe:animate-pulse" />
        <div className="h-4 w-56 rounded-g-keycap bg-g-surface-hover motion-safe:animate-pulse" />
        {[0, 1, 2, 3].map(block => <div key={block} className="h-20 rounded-g-sheet bg-g-surface-hover motion-safe:animate-pulse" />)}
      </div>
    </main>
  );
}

/** Inline loading placeholder: grey skeleton bars for sighted users, the message stays for screen readers only. */
export function LoadingNote({ children }: { children: string }) {
  return (
    <div role="status" className="mt-10 space-y-3">
      <span className="sr-only">{children}</span>
      <div aria-hidden="true" className="h-5 w-48 rounded-g-keycap bg-g-surface-hover motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-20 rounded-g-sheet bg-g-surface-hover motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-20 rounded-g-sheet bg-g-surface-hover motion-safe:animate-pulse" />
    </div>
  );
}

/** Inline banner row (offline, slow connection), pinned to the top of the viewport. */
export function StatusBanner({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div role="status" aria-live="polite" className="fixed inset-x-0 top-0 z-50 flex items-center gap-2 bg-g-surface-hover px-6 py-2 text-sm text-g-ink">
      {icon}{children}
    </div>
  );
}


/**
 * A lazy route whose module failed to download keeps that rejection cached, so
 * resetting the boundary would throw again at once. Only a reload recovers it.
 */
// The predicate itself lives in lib/staleChunkError so that lib/lazyWithReload does not pull this module into every
// page's import graph; the definition stays single and this name keeps its existing callers working.
import { needsReload } from "@/lib/staleChunkError";
export { needsReload };

/** Root error screen: wordmark, reassurance, Try again and Go home. Never shows the raw error. */
export function ErrorScreen({ screen, onRetry }: { screen: string; onRetry: () => void }) {
  return (
    <main data-skipwait-screen={screen} className="flex min-h-dvh items-center justify-center bg-g-canvas px-5">
      <div className="max-w-md text-center">
        <p className="wordmark text-2xl"><img src={BRAND_LOCKUP_SRC} alt="skipwait.me" className="wordmark-logo" /></p>
        <h1 className="mt-8 text-3xl font-semibold text-g-ink">Something went wrong on our side.</h1>
        <p className="mt-3 text-g-ink-2">Nothing you did. Your referral requests and messages are safe.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={onRetry} className="inline-flex min-h-11 items-center rounded-full bg-g-primary px-6 font-semibold text-g-on-primary">Try again</button>
          <a href="/" className="inline-flex min-h-11 items-center rounded-full border border-g-hairline px-6 font-semibold text-g-ink">Go home</a>
        </div>
      </div>
    </main>
  );
}

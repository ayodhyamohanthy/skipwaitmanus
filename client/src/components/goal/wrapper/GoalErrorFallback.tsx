// Goal error fallback for both error boundaries (D-048-F-app-wrapper). Same
// actions and screen ids as the legacy ErrorScreen; the raw error is never
// shown. One h1, one black commit (Try again), Go home as a ghost link.
// Copy says only what the boundary knows (PR 877 review): no cause, no blame
// and no promise about the person's data.
import { GoalBrandMark } from "../GoalBrandMark";
import { GoalButton } from "../GoalButton";

export function GoalErrorFallback({ screen, onRetry, diagnostic }: { screen: string; onRetry: () => void; diagnostic?: string }) {
  return (
    // BOUNDARY-diagnostic (owner, 27 Dec 2026): the boundary's own account of what it caught travels in the DOM, so a
    // device run or a screenshot answers "which error was it" without a console attached. Name, truncated message and
    // whether this tab had already spent its stale-chunk reload; never user content and never a URL with a token.
    <main data-skipwait-screen={screen} data-goal-wrapper="error" data-error={diagnostic} className="g-scope flex min-h-dvh flex-col bg-g-canvas text-g-ink">
      <div className="px-6 pt-6 max-gdesk:px-4 max-gdesk:pt-4">
        <GoalBrandMark />
      </div>
      <div className="flex flex-1 items-center px-6 pb-16 max-gdesk:px-4">
        <div className="mx-auto w-full max-w-[480px]">
          <h1 className="text-g-display text-balance text-g-ink">Something went wrong.</h1>
          <p className="mt-2 text-g-body text-pretty text-g-ink-2">Try again, or come back in a moment.</p>
          <div className="mt-6 flex flex-wrap items-center gap-2">
            <GoalButton variant="primary" onClick={onRetry}>Try again</GoalButton>
            <GoalButton variant="ghost" asChild><a href="/">Go home</a></GoalButton>
          </div>
        </div>
      </div>
    </main>
  );
}

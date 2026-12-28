import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureClientError } from "@/lib/sentry";
import { needsReload } from "@/components/app-states/SystemStates";
import { isEmptyNamespaceRead } from "@/lib/staleChunkError";
import { reloadOnceForStaleChunk, staleChunkReloadSnapshot } from "@/lib/lazyWithReload";
// The goal fallback lives with the goal primitives (D-048-F-app-wrapper); with
// the kit layer gone (D-332) every route renders it.
import { GoalErrorFallback } from "./goal/wrapper/GoalErrorFallback";

/**
 * Error fallback for both boundaries. The `legacy` prop is kept for the route
 * boundary caller and ignored: the goal fallback is the one fallback now.
 */
export function ErrorFallbackSwitch({ screen, onRetry, diagnostic }: { screen: string; onRetry: () => void; legacy?: ReactNode; diagnostic?: string }) {
  return <GoalErrorFallback screen={screen} onRetry={onRetry} diagnostic={diagnostic} />;
}

/**
 * BOUNDARY-diagnostic (owner, 27 Dec 2026): what the boundary caught, in one string, so a device run or a screenshot
 * answers "which error was it" without a console attached. Read at the moment the error is caught and carried
 * unchanged to both the log line and the DOM, so the two can never disagree.
 *
 * Three values only: the error's name, its message cut to 200 characters, and whether this tab session had already
 * spent its one stale-chunk reload. The flag is what separates a first stale error (path: reload) from a second one
 * in the same tab (path: screen by design), which is the difference we could not tell apart from a screenshot.
 * Nothing user-authored is added and no URL is carried; the message is truncated with an ellipsis when it is cut.
 */
export function boundaryDiagnostic(error: Error): string {
  const raw = typeof error?.message === "string" ? error.message : "";
  const message = raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
  const reload = staleChunkReloadSnapshot();
  return `name=${typeof error?.name === "string" ? error.name : "Error"};message=${message};reloadSpent=${reload.spent};reloadBy=${reload.by ?? "none"}`;
}

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  /** Taken once, when the error was caught, and never recomputed: a flag re-derived at render would describe what
   *  we wish had happened rather than what did. */
  diagnostic: string;
}

/** App-wide last resort. Renders the goal error screen; Try again resets the boundary. */
class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, diagnostic: "" };

  static getDerivedStateFromError(error: Error): State {
    // The moment the boundary catches it: the reload-spent flag is read here, before any handler below can move it.
    return { error, diagnostic: boundaryDiagnostic(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureClientError(error, { boundary: "ErrorBoundary", componentStack: info.componentStack?.slice(0, 2000) });
    // Same three values the fallback carries, from the same snapshot: a log read and a screenshot cannot disagree.
    console.error("[error-boundary]", this.state.diagnostic, info.componentStack?.slice(0, 400) ?? "");
    // SENTRY-stale-entry (27 Dec 2026, WEBAPP-7B): a module that loaded fine but came back without the export the
    // page reads throws a TypeError at render, so the chunk guard never saw it and a page open across a deploy sat
    // on the error screen. The same predicate the lazy wrapper uses, through the same once-per-session guard: at
    // most one reload per tab session, never while offline, and a genuine bug of this shape costs that one reload
    // and then the screen, which is the trade this guard already makes everywhere else.
    // Only the shape the guard could not see before: a chunk that failed to load already has its own path (the
    // lazy wrapper reloads, and Try again reloads below), so asking again here would reload twice.
    if (!needsReload(error) && isEmptyNamespaceRead(error)) reloadOnceForStaleChunk(undefined, "boundary");
  }

  private retry = () => {
    if (needsReload(this.state.error)) window.location.reload();
    else if (isEmptyNamespaceRead(this.state.error) && reloadOnceForStaleChunk(undefined, "retry")) return;
    else this.setState({ error: null });
  };

  render() {
    if (this.state.error) return <ErrorFallbackSwitch screen="app-error" onRetry={this.retry} diagnostic={this.state.diagnostic} />;
    return this.props.children;
  }
}

export default ErrorBoundary;

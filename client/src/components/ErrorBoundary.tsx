import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureClientError } from "@/lib/sentry";
import { needsReload } from "@/components/app-states/SystemStates";
import { isEmptyNamespaceRead } from "@/lib/staleChunkError";
import { reloadOnceForStaleChunk } from "@/lib/lazyWithReload";
// The goal fallback lives with the goal primitives (D-048-F-app-wrapper); with
// the kit layer gone (D-332) every route renders it.
import { GoalErrorFallback } from "./goal/wrapper/GoalErrorFallback";

/**
 * Error fallback for both boundaries. The `legacy` prop is kept for the route
 * boundary caller and ignored: the goal fallback is the one fallback now.
 */
export function ErrorFallbackSwitch({ screen, onRetry }: { screen: string; onRetry: () => void; legacy?: ReactNode }) {
  return <GoalErrorFallback screen={screen} onRetry={onRetry} />;
}

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/** App-wide last resort. Renders the goal error screen; Try again resets the boundary. */
class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureClientError(error, { boundary: "ErrorBoundary", componentStack: info.componentStack?.slice(0, 2000) });
    // SENTRY-stale-entry (27 Dec 2026, WEBAPP-7B): a module that loaded fine but came back without the export the
    // page reads throws a TypeError at render, so the chunk guard never saw it and a page open across a deploy sat
    // on the error screen. The same predicate the lazy wrapper uses, through the same once-per-session guard: at
    // most one reload per tab session, never while offline, and a genuine bug of this shape costs that one reload
    // and then the screen, which is the trade this guard already makes everywhere else.
    // Only the shape the guard could not see before: a chunk that failed to load already has its own path (the
    // lazy wrapper reloads, and Try again reloads below), so asking again here would reload twice.
    if (!needsReload(error) && isEmptyNamespaceRead(error)) reloadOnceForStaleChunk();
  }

  private retry = () => {
    if (needsReload(this.state.error)) window.location.reload();
    else if (isEmptyNamespaceRead(this.state.error) && reloadOnceForStaleChunk()) return;
    else this.setState({ error: null });
  };

  render() {
    if (this.state.error) return <ErrorFallbackSwitch screen="app-error" onRetry={this.retry} />;
    return this.props.children;
  }
}

export default ErrorBoundary;

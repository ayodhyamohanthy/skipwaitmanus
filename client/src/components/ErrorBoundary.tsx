import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureClientError } from "@/lib/sentry";
import { needsReload } from "@/components/app-states/SystemStates";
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
  }

  private retry = () => {
    if (needsReload(this.state.error)) window.location.reload();
    else this.setState({ error: null });
  };

  render() {
    if (this.state.error) return <ErrorFallbackSwitch screen="app-error" onRetry={this.retry} />;
    return this.props.children;
  }
}

export default ErrorBoundary;

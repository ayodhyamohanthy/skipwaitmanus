import { Component, type ErrorInfo, type ReactNode } from "react";
import { captureClientError } from "@/lib/sentry";

type Props = { children: ReactNode; name: string; fallback?: ReactNode };
type State = { failed: boolean };

/**
 * BUG-stale-chunk (owner, 22 Dec 2026): the install prompt, install bar, push offer and installed-app badge are
 * lazy-loaded out of the entry bundle, and a page opened before a deploy asks for a chunk the deploy replaced. That
 * rejection used to reach React with no boundary above it in main.tsx, which unmounts the tree: a stale install
 * prompt cost the whole page. Optional prompts default to rendering nothing; required steps can supply a recovery
 * action. The one automatic reload for a stale page file lives in lib/lazyWithReload, not here; this boundary is
 * what is left when even that reload does not help, and it never retries on its own.
 */
export class QuietBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // TEMP-DIAG (remove before merge): record what the boundary swallowed.
    (window as unknown as { __boundaryError?: string }).__boundaryError = `${this.props.name}: ${error?.message ?? String(error)}`;
    captureClientError(error, { boundary: this.props.name, componentStack: info.componentStack ?? "" });
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback ?? null : this.props.children;
  }
}

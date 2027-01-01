import { Redirect, useSearch } from "wouter";
import { askRedirectTarget } from "./fastTrackHandoff";

/**
 * D-954: /request → /ask reads the current search when the route renders, never a value captured on
 * an earlier /jobs render, and keeps only the allowed hand-off fields.
 */
export function RequestRedirect() {
  const search = useSearch();
  return <Redirect to={askRedirectTarget(search)} replace />;
}

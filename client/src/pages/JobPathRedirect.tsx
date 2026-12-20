// PERF-phone-budget-2500 (issue 2239): split out of App.tsx so the job-path parser (and zod) is not
// part of the entry bundle; the route loads it only when a /jobs/<id>-<slug> link is opened.
import { Redirect } from "wouter";
import { parseJobPathSegment } from "@shared/jobPath";

/** SEARCH-job-pages-pages (D-545): `/jobs/<id>-<slug>` selects that role on the existing explorer. */
export default function JobPathRedirect() {
  if (typeof window === "undefined") return null;
  const segment = window.location.pathname.replace(/^\/jobs\//, "").replace(/\/+$/, "");
  const parsed = parseJobPathSegment(segment);
  if (!parsed) return <Redirect to="/jobs" replace />;
  const params = new URLSearchParams(window.location.search);
  params.delete("job");
  params.set("job", String(parsed.id));
  return <Redirect to={`/jobs?${params.toString()}`} replace />;
}

// PERF-phone-budget-2500 (issue 2239): split out of App.tsx so the job-path parser (and zod) is not
// part of the entry bundle; the route loads it only when a /jobs/<id>-<slug> link is opened.
//
// SEARCH-job-pages-pages (D-545): `/jobs/<id>-<slug>` is the role's canonical URL and the page the
// worker server-renders for it. This route used to replace the address with /jobs?job=<id>, which the
// worker then 301s straight back to the path - a JS redirect to itself, which is how every job page
// ended up filed as "Page with redirect" in Search Console. It now mounts the explorer on the path;
// useJobsResultsNavigation reads the selected role from the path and keeps the address there.
import { Redirect } from "wouter";
import { parseJobPathSegment } from "@shared/jobPath";
import JobExplorer from "./JobExplorer";

/** SEARCH-job-pages-pages (D-545): `/jobs/<id>-<slug>` selects that role on the explorer, at its own path. */
export default function JobPathRedirect() {
  if (typeof window === "undefined") return null;
  const segment = window.location.pathname.replace(/^\/jobs\//, "").replace(/\/+$/, "");
  const parsed = parseJobPathSegment(segment);
  if (!parsed) return <Redirect to="/jobs" replace />;
  return <JobExplorer />;
}

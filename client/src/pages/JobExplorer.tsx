import { lazy, Suspense } from "react";
import { JOBS_RESULTS_V2 } from "@shared/jobsResults";

const GoalJobs = lazy(() => import("./goal/discovery/GoalJobs"));
// PERF-jobs-lighthouse: the edge's country is adopted after the chunk loads and before the page first renders,
// outside React's render, so that render already reads the ranked address and paints the edge's list.
const JobsResultsPage = lazy(() => import("./jobs/JobsResultsPage").then(module => {
  module.adoptEdgeLocationDefault();
  return module;
}));

export default function JobExplorer() {
  return <Suspense fallback={null}>{JOBS_RESULTS_V2 ? <JobsResultsPage /> : <GoalJobs />}</Suspense>;
}

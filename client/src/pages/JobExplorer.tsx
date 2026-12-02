import { lazy, Suspense } from "react";
import { JOBS_RESULTS_V2 } from "@shared/jobsResults";

const GoalJobs = lazy(() => import("./goal/discovery/GoalJobs"));
const JobsResultsPage = lazy(() => import("./jobs/JobsResultsPage"));

export default function JobExplorer() {
  return <Suspense fallback={null}>{JOBS_RESULTS_V2 ? <JobsResultsPage /> : <GoalJobs />}</Suspense>;
}

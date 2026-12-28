// PERF-job-page-description-lcp (D-1214): the job page's served HTML carries the job and its full
// description as JSON preloads, so the React detail paints them on first commit instead of waiting
// for /api/jobs/results and /api/jobs/:id/description. Browser storage is untrusted: parse and
// validate every preload with the shared schemas before use.
import { jobDescriptionResponseSchema, type JobDescriptionResponse } from "@shared/jobDescription";
import { jobsResultsJobSchema, type JobsResultsJob } from "@shared/jobsResults";

export type JobPagePreload = {
  readonly job: JobsResultsJob | null;
  readonly description: JobDescriptionResponse | null;
};

let cached: JobPagePreload | undefined;

function readJsonScript(attribute: string): unknown {
  if (typeof document === "undefined") return null;
  const node = document.querySelector(`script[type="application/json"][${attribute}]`);
  const text = node?.textContent?.trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/** The job and description the served job page preloaded, validated; nulls when absent or malformed. */
export function readJobPagePreload(): JobPagePreload {
  if (cached) return cached;
  const job = jobsResultsJobSchema.safeParse(readJsonScript("data-skipwait-job-page"));
  const description = jobDescriptionResponseSchema.safeParse(readJsonScript("data-skipwait-job-description"));
  cached = {
    job: job.success ? job.data : null,
    description: description.success ? description.data : null,
  };
  return cached;
}

/** Test-only: clears the parsed preload so a test can install its own script. */
export function resetJobPagePreloadForTest(): void {
  cached = undefined;
}

import { buildJobsResultsSearch, jobsResultsJobSchema, jobsResultsQuerySchema, jobsResultsResponseSchema, readJobsResultsUrl, type JobsResultsJob, type JobsResultsQuery } from "@shared/jobsResults";
import { isValidTargetRoleUrl, normalizeTargetRoleUrl } from "@shared/referralUrl";
import { readApiJson, serverFailureMessage } from "@/lib/apiResponse";
import { reviewReadFailureMessage } from "@/components/referrer-review/reviewReadFailure";
import { saveAskPrefill } from "@/lib/askPrefill";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";

export const JOBS_RESULTS_LOAD_ERROR = "We could not load the job results. Please try again.";
/**
 * JOBS-results-timeout (2 Jan 2027): this fetch had no timeout at all, so a request the server never answered stayed
 * pending for as long as the page lived. React Query then has nothing to report, the page keeps its skeleton rows, and
 * the retry button only exists after an error - so a person was left looking at a page that was neither loading nor
 * broken, with nothing to press. Fifteen seconds and not ten: the server's own pool ladder gives up at ten, so anything
 * shorter would cut off reads it was about to answer. A timeout becomes the ordinary load error and lands in the same
 * alert-and-retry path as a clean failure; the caller's own abort stays a cancellation and is rethrown untouched.
 */
export const JOBS_RESULTS_TIMEOUT_MS = 15_000;

function isAbortError(reason: unknown): boolean {
  return typeof reason === "object" && reason !== null && (reason as { name?: unknown }).name === "AbortError";
}
// URL state is shared with the server-rendered /jobs HTML (JOBS-numbered-pages, D-612).
export { buildJobsResultsSearch, readJobsResultsUrl };

/**
 * One job by id. A shared or crawled link carries an id that is not in the page already loaded, so the page asks for
 * that role directly; a closed, unlisted or unverified role answers 404 and the page keeps its "not in these results"
 * message instead of inventing a job.
 */
export async function fetchJobById(id: number, signal: AbortSignal): Promise<JobsResultsJob | null> {
  const response = await fetch(`/api/jobs/${id}`, { signal, headers: { accept: "application/json" } });
  if (response.status === 404) return null;
  const payload = await readApiJson<{ job?: unknown }>(response, JOBS_RESULTS_LOAD_ERROR);
  const parsed = jobsResultsJobSchema.safeParse(payload.job);
  if (!parsed.success) throw new Error(JOBS_RESULTS_LOAD_ERROR);
  return parsed.data;
}

export async function fetchJobsResultsPage(query: JobsResultsQuery, signal: AbortSignal, locationDefault = false) {
  const parsed = jobsResultsQuerySchema.parse(query);
  const { offset, loc, ...filters } = parsed;
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  if (loc) params.set("loc", loc);
  // D-514/D-1122: a ranked place (loc) that is only the connection's country default is marked locDefault=1,
  // so the server still reads no place as chosen and a typed place in the words splits and wins over it.
  if (locationDefault) params.set("locDefault", "1");
  params.set("offset", String(offset));
  // JOBS-results-timeout: the request carries its own signal so a server that never answers can be given up on,
  // while the caller's abort is wired through to it so a navigation still cancels rather than failing the page.
  const controller = new AbortController();
  const abortFromCaller = () => controller.abort();
  if (signal.aborted) controller.abort();
  else signal.addEventListener("abort", abortFromCaller, { once: true });
  const timer = setTimeout(() => controller.abort(), JOBS_RESULTS_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`/api/jobs/results?${params}`, { signal: controller.signal });
  } catch (reason) {
    // The caller cancelled: React Query has to see its own abort, or a navigation would render as a failed load.
    if (signal.aborted) throw reason;
    // Our own budget ran out: the server did not answer in time, which is an ordinary load failure the page can retry.
    if (controller.signal.aborted) throw new Error(JOBS_RESULTS_LOAD_ERROR, { cause: reason });
    // SEEKER-jobs-results-net: a dropped request rejects with the browser's own "Failed to fetch"/"Load failed"
    // while navigator.onLine stays true; name it in plain words and keep an abort an abort for its caller.
    if (isAbortError(reason)) throw reason;
    throw new Error(reviewReadFailureMessage(reason, JOBS_RESULTS_LOAD_ERROR), { cause: reason });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abortFromCaller);
  }
  const payload = await readApiJson(response, JOBS_RESULTS_LOAD_ERROR);
  if (!response.ok) throw new Error(serverFailureMessage(payload, JOBS_RESULTS_LOAD_ERROR));
  const page = jobsResultsResponseSchema.safeParse(payload);
  if (!page.success || (page.data.nextOffset !== null && page.data.nextOffset !== parsed.offset + page.data.jobs.length)) {
    throw new Error(JOBS_RESULTS_LOAD_ERROR);
  }
  return page.data;
}

/** /jobs → /ask: the selected role opens the ask composer directly with its link carried, never the /jobs query. */
export function jobsResultsAskHref(roleUrl: string): string {
  return `/ask?${new URLSearchParams({ jobUrl: normalizeTargetRoleUrl(roleUrl) }).toString()}`;
}

/** Same existing composer handoff as GoalJobs; catalog IDs never reach savedRoles. */
export function prepareJobsResultsReferral(roleUrl: string): void {
  if (!isValidTargetRoleUrl(roleUrl) || !jobsResultsJobSchema.shape.applyUrl.safeParse(roleUrl).success) {
    throw new Error("We could not use this job link. Open the role on the careers site and paste its link instead.");
  }
  try {
    const targetUrl = normalizeTargetRoleUrl(roleUrl);
    const draft = readReferralDraft();
    if (normalizeTargetRoleUrl(draft?.targetUrl || "") !== targetUrl) {
      localStorage.removeItem("bridge-target-compensation");
      localStorage.removeItem("bridge-company-confirmation");
    }
    const name = draft?.name || "";
    saveReferralDraft({ name, targetUrl });
    // saveReferralDraft is best-effort: prove persistence before leaving this page.
    const saved = readReferralDraft();
    if (saved?.targetUrl !== targetUrl || saved.name !== name) throw new Error("Draft not stored");
    localStorage.setItem("bridge-target-url", targetUrl);
    localStorage.removeItem("skipwait-job-source");
    // The direct /ask target is the same composer handoff a company door saves: replace any older
    // tab-scoped prefill so the job the seeker picked on /jobs is the one that fills the form.
    if (!saveAskPrefill({ companySlug: null, targetRoleUrl: targetUrl, note: "" })) throw new Error("Prefill not stored");
  } catch {
    throw new Error("We could not save this job link on your device. Copy the listing URL and paste it to continue.");
  }
}

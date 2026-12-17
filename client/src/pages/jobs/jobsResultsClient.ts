import { jobsResultsJobSchema, jobsResultsQuerySchema, jobsResultsResponseSchema, type JobsResultsFilters, type JobsResultsJob, type JobsResultsQuery } from "@shared/jobsResults";
import { isValidTargetRoleUrl, normalizeTargetRoleUrl } from "@shared/referralUrl";
import { readApiJson } from "@/lib/apiResponse";
import { readReferralDraft, saveReferralDraft } from "@/lib/pwaContinuity";

export const JOBS_RESULTS_LOAD_ERROR = "We could not load the job results. Please try again.";
const URL_ERROR = "This search link has an invalid filter or job selection. Reset the search to continue.";
const SINGLE_FILTER_KEYS = ["location", "workMode", "level", "function", "posted", "employmentType", "postedSalary", "referrer", "industry", "sort"] as const;

export function readJobsResultsUrl(search: string): { filters: JobsResultsFilters; selectedId: number | null; error: string | null } {
  const params = new URLSearchParams(search);
  const q = params.get("q") ?? params.get("query") ?? "";
  const companies = params.getAll("company");
  const parsed = jobsResultsQuerySchema.safeParse({
    q,
    ...(companies.length > 0 ? { company: companies } : {}),
    ...Object.fromEntries(SINGLE_FILTER_KEYS.filter(key => params.has(key)).map(key => [key, params.get(key)])),
  });
  const rawId = params.get("job");
  const selectedId = rawId === null ? null : Number(rawId);
  const invalidId = rawId !== null && (!/^[1-9]\d*$/.test(rawId) || !Number.isSafeInteger(selectedId));
  const repeated = ["q", "query", "job", ...SINGLE_FILTER_KEYS].some(key => params.getAll(key).length > 1);
  if (!parsed.success || invalidId || repeated) return { filters: { q, location: undefined, industry: undefined }, selectedId: null, error: URL_ERROR };
  const { offset: _offset, ...filters } = parsed.data;
  return { filters, selectedId, error: null };
}

export function buildJobsResultsSearch(filters: JobsResultsFilters, selectedId: number | null = null): string {
  const parsed = jobsResultsQuerySchema.parse(filters);
  const params = new URLSearchParams();
  if (parsed.q) params.set("q", parsed.q);
  for (const slug of parsed.company ?? []) params.append("company", slug);
  for (const key of SINGLE_FILTER_KEYS) {
    const value = parsed[key];
    if (value !== undefined && !(key === "sort" && value === "newest")) params.set(key, String(value));
  }
  if (selectedId !== null) {
    if (!Number.isSafeInteger(selectedId) || selectedId <= 0) throw new Error(URL_ERROR);
    params.set("job", String(selectedId));
  }
  return params.size ? `?${params.toString()}` : "";
}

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

export async function fetchJobsResultsPage(query: JobsResultsQuery, signal: AbortSignal) {
  const parsed = jobsResultsQuerySchema.parse(query);
  const { offset, ...filters } = parsed;
  const params = new URLSearchParams(buildJobsResultsSearch(filters));
  params.set("offset", String(offset));
  const response = await fetch(`/api/jobs/results?${params}`, { signal });
  const payload = await readApiJson(response, JOBS_RESULTS_LOAD_ERROR);
  if (!response.ok) throw new Error(JOBS_RESULTS_LOAD_ERROR);
  const page = jobsResultsResponseSchema.safeParse(payload);
  if (!page.success || (page.data.nextOffset !== null && page.data.nextOffset !== parsed.offset + page.data.jobs.length)) {
    throw new Error(JOBS_RESULTS_LOAD_ERROR);
  }
  return page.data;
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
  } catch {
    throw new Error("We could not save this job link on your device. Copy the listing URL and paste it to continue.");
  }
}

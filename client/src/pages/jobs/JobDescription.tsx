// The full job description under the stored summary on the /jobs detail panel
// (SEARCH-full-description, D-465 (6)). It is read from the job's own posting when the panel
// opens and says where and when it was read. Provider text is drawn as text nodes only. A
// failure says what happened and never replaces the summary or the title's posting link, which
// belong to the panel above. While JOB_FULL_DESCRIPTION_ENABLED is false nothing is requested
// or rendered.
import { useQuery } from "@tanstack/react-query";
import {
  JOB_DESCRIPTION_CACHE_TTL_MS, JOB_FULL_DESCRIPTION_ENABLED, jobDescriptionIdSchema, jobDescriptionResponseSchema,
  type JobDescriptionBlock, type JobDescriptionResponse, type JobDescriptionUnavailableReason,
} from "@shared/jobDescription";
import { GoalButton } from "@/components/goal";
import { readJobPagePreload } from "./jobPagePreload";

/** null: the server does not offer a description for this job (switched off, closed or unknown). */
export async function fetchJobDescription(jobId: number, signal?: AbortSignal): Promise<JobDescriptionResponse | null> {
  const response = await fetch(`/api/jobs/${jobId}/description`, { signal });
  if (response.status === 404 || response.status === 400) return null;
  if (!response.ok) throw new Error("job_description_unavailable");
  const parsed = jobDescriptionResponseSchema.safeParse(await response.json());
  if (!parsed.success || parsed.data.jobId !== jobId) throw new Error("job_description_invalid");
  return parsed.data;
}

const possessive = (companyName: string) => `${companyName}’s careers site`;
/** Plain words for each closed reason, and whether asking again can help. */
function unavailableCopy(reason: JobDescriptionUnavailableReason, companyName: string): { text: string; retry: boolean } {
  const site = possessive(companyName);
  switch (reason) {
    case "posting_removed": return { text: `This posting is no longer on ${site}.`, retry: false };
    case "no_description": return { text: "This posting has no description we can show here.", retry: false };
    case "policy_disallowed": return { text: `We can’t read this posting here. Read it on ${site}.`, retry: false };
    case "invalid_content":
    case "over_cap": return { text: `We couldn’t show this description safely. Read it on ${site}.`, retry: false };
    case "source_unavailable": return { text: `We couldn’t reach ${site} just now.`, retry: true };
    // JOBS-description-no-reader (D-1301): no reader for this provider is permanent; a retry repeats a known failure.
    case "unsupported_source": return { text: `We don’t read ${site} here. Read it on ${site}.`, retry: false };
    case "timeout": return { text: `${site} took too long to answer.`, retry: true };
    case "busy": return { text: `${site} is busy. Try again in a few minutes.`, retry: true };
  }
}

const HEADING = { 2: "h4", 3: "h5", 4: "h6" } as const;
function Block({ block }: { block: JobDescriptionBlock }) {
  if (block.type === "heading") {
    const Tag = HEADING[block.level];
    return <Tag className="mt-5 text-g-label text-g-ink [overflow-wrap:anywhere]">{block.text}</Tag>;
  }
  if (block.type === "paragraph") return <p className="mt-3 whitespace-pre-wrap text-g-body text-g-ink-2 [overflow-wrap:anywhere]">{block.text}</p>;
  const List = block.ordered ? "ol" : "ul";
  return (
    <List className={`mt-3 grid gap-1.5 pl-5 text-g-body text-g-ink-2 ${block.ordered ? "list-decimal" : "list-disc"}`}>
      {block.items.map((item, index) => <li key={index} className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item}</li>)}
    </List>
  );
}

function readTime(readAt: string): string {
  return new Date(readAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** The panel's one description query; JobDescription draws it and the detail panel reads whether it has answered. */
function useJobDescriptionQuery(jobId: number) {
  const enabled = JOB_FULL_DESCRIPTION_ENABLED && jobDescriptionIdSchema.safeParse(jobId).success;
  // PERF-job-page-description-lcp (D-1214): the served job page preloads this job's description, so the
  // first paint shows it instead of a loading line while the client fetch runs.
  const preloaded = readJobPagePreload().description;
  const initial = preloaded && preloaded.jobId === jobId ? preloaded : undefined;
  const query = useQuery({
    queryKey: ["job-description", jobId] as const,
    queryFn: ({ signal }) => fetchJobDescription(jobId, signal),
    enabled,
    retry: false,
    staleTime: JOB_DESCRIPTION_CACHE_TTL_MS,
    refetchOnWindowFocus: false,
    initialData: initial,
    initialDataUpdatedAt: initial ? Date.now() : undefined,
  });
  return { enabled, query };
}

/** JOBS-page-cls (#5275): false while the description region has no answer yet (first read, offline, or a retry
 * after a failure). Its text can be thousands of pixels tall, so anything drawn below it before then is pushed out
 * of view when it arrives; the panel holds that content until this is true. */
export function useJobDescriptionAnswered(jobId: number): boolean {
  const { enabled, query } = useJobDescriptionQuery(jobId);
  if (!enabled || query.data !== undefined) return true;
  return query.status !== "pending" && !query.isFetching;
}

export function JobDescription({ jobId, companyName }: { jobId: number; companyName: string }) {
  const { enabled, query } = useJobDescriptionQuery(jobId);
  if (!enabled) return null;
  // The server offers nothing for this job: the summary above is all there is, with no notice.
  if (query.isSuccess && query.data === null) return null;

  const headingId = `job-description-${jobId}`;
  const frame = (children: React.ReactNode, busy = false) => (
    <section role="region" aria-labelledby={headingId} aria-busy={busy || undefined} className="mt-6 border-t border-g-hairline pt-6">
      <h3 id={headingId} className="text-g-label text-g-ink">Full description</h3>
      {children}
    </section>
  );
  const retry = (
    <GoalButton variant="ghost" size="sm" flush className="mt-1" busy={query.isFetching} busyLabel="Trying again…" onClick={() => { void query.refetch(); }}>
      Try again
    </GoalButton>
  );

  if (query.isError) {
    return frame(<>
      <p role="status" className="mt-2 text-g-meta text-g-ink-2">The full description didn’t load. The summary and the posting link in the title above still work.</p>
      {retry}
    </>);
  }
  if (!query.data) return frame(<p className="mt-2 text-g-meta text-g-ink-2">Loading the full description from {possessive(companyName)}…</p>, true);
  if (query.data.state === "unavailable") {
    const copy = unavailableCopy(query.data.reason, companyName);
    return frame(<>
      <p role="status" className="mt-2 text-g-meta text-g-ink-2">{copy.text}</p>
      {copy.retry ? retry : null}
    </>);
  }
  const description = query.data;
  return frame(<>
    <p data-testid="job-description-source" className="mt-1 text-g-meta text-g-ink-3">
      From {possessive(description.companyName)} · updated <time dateTime={description.readAt}>{readTime(description.readAt)}</time>
    </p>
    <div>{description.blocks.map((block, index) => <Block key={index} block={block} />)}</div>
  </>);
}

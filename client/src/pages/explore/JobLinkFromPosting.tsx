// D-094 item 2 (D-264 (2)): one honest line under the job-link field, shared
// by the ask drawer and /ask. It says only what a preview we actually fetched
// showed; it is text, never an input, and the field stays editable. JOB_LINK_PREFILL_ENABLED
// is true in jobLinkPrefill.ts:14; while it is false it ships silent.
import { GoalFieldError } from "@/components/goal/GoalField";
import { jobLinkLine, jobLinkMismatch, jobLinkPrefillEnabled, useJobLinkPreview, type JobLinkCompany } from "./jobLinkPrefill";

export function JobLinkFromPosting({ url, company, companies }: { url: string; company: JobLinkCompany | null; companies?: readonly JobLinkCompany[] }) {
  const enabled = jobLinkPrefillEnabled();
  const { preview, pending } = useJobLinkPreview(url, { enabled });
  if (!enabled || pending) return null;
  const line = jobLinkLine({ url, preview, company, companies });
  if (!line) return null;
  // Another company's posting blocks Send on a company door: that is an input error, shown in crimson.
  if (company && preview && jobLinkMismatch(preview, company, companies) === line) {
    return <div data-testid="job-link-from-posting" className="-mt-3"><GoalFieldError>{line}</GoalFieldError></div>;
  }
  return <p data-testid="job-link-from-posting" className="-mt-3 text-pretty text-g-meta text-g-ink-2">{line}</p>;
}

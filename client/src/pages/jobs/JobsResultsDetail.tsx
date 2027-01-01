import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft } from "lucide-react";
import { GoalButton, GoalDetailPane, GoalJobTitleLink, GoalNextStep } from "@/components/goal";
import { ReferrerVerifyLink } from "@/components/refer/ReferrerVerifyLink";
import { useCompany } from "@/lib/companyDirectory";
import { CompanyPresence } from "@/pages/explore/CompanyPresence";
import { demandHelpLine } from "@shared/companyDemand";
import { jobPath } from "@shared/jobPath";
import type { JobsResultsJob } from "@shared/jobsResults";
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";
import { REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { JobDescription, useJobDescriptionAnswered } from "./JobDescription";
import { JobsResultsDate, JobsResultsPresence, JobsResultsSalary } from "./JobsResultsFacts";
import { EMPLOYMENT_TYPE_LABELS, WORK_MODE_LABELS } from "./JobsResultsFilters";
import { focusJobResult } from "./useJobsResultsNavigation";

type Props = { job: JobsResultsJob; desktop: boolean; notice: string; onRequest(): void; onClose(): void };
const EMPLOYEE_INVITATION_NOTE = `${REFERRER_MONEY_SENTENCE} You decide whether to refer, following your employer’s process.`;

function Detail({ job }: Pick<Props, "job">) {
  const levelLabel = Object.entries(JOB_LEVEL_LABELS).find(([level]) => Number(level) === job.level)?.[1];
  const descriptionAnswered = useJobDescriptionAnswered(job.id);
  // REFER-job-page-verify-context (D-9994, D-1012): the listed company's primary domain keeps the
  // employee invitation on /verify?company=<domain> and gives a verified employee of that company the queue.
  const company = useCompany(job.companySlug);
  return (
    <GoalDetailPane labelledBy={`jobs-detail-${job.id}`} title={<GoalJobTitleLink title={job.title} companyName={job.companyName} applyUrl={job.applyUrl} />} titleSize="heading" className="min-w-0 pb-6 [overflow-wrap:anywhere]"
      meta={[
        <a href={`/explore/${job.companySlug}`} className="inline-flex min-h-11 items-center text-g-ink underline underline-offset-[3px] max-gdesk:min-w-11">{job.companyName}</a>,
        // Same 44 px centred box as the company link, so the facts line up beside it.
        ...[job.locations.length ? job.locations.join(" · ") : "Location not specified", WORK_MODE_LABELS[job.workMode], job.employmentType ? EMPLOYMENT_TYPE_LABELS[job.employmentType] : undefined, levelLabel, job.jobFunction]
          .filter((fact): fact is string => Boolean(fact))
          .map(fact => <span className="inline-flex min-h-11 items-center">{fact}</span>),
      ]}>
      <div className="flex flex-col items-start gap-2 text-g-meta text-g-ink-2"><JobsResultsDate date={job.publishedAt} /><JobsResultsSalary salary={job.postedSalary} /><JobsResultsPresence presence={job.referrerPresence} companyName={job.companyName} /></div>
      <section className="mt-6">
        <h3 className="text-g-label text-g-ink">Summary</h3>
        <p className="mt-2 whitespace-pre-wrap text-g-body text-g-ink-2 [overflow-wrap:anywhere]">{job.snippet || "The careers site has the full job description."}</p>
        <p className="mt-2 text-g-meta text-g-ink-3">This is a stored summary, not the full job description.</p>
      </section>
      {/* SEARCH-full-description (D-465 (6), on: shared/jobDescription.ts:6, JOB_FULL_DESCRIPTION_ENABLED = true): the posting's own text under the summary; the summary and the title's posting link stay whatever it answers (owner, Dec 17 2026: the title opens the original posting). */}
      <JobDescription jobId={job.id} companyName={job.companyName} />
      {/* JOBS-page-cls (#5275): what follows the description waits for its answer, so the text arriving
          extends the panel instead of pushing this content out of view (live phone CLS 0.147). */}
      {descriptionAnswered ? <>
        {/* D-439/D-064: every company gets the employee work-email invitation; only a company with no
            referrer gets the share prompt, and it never claims a referrer exists or will answer. */}
        <aside aria-label="For employees" className="mt-6 border-t border-g-hairline pt-4">
          <ReferrerVerifyLink companyDomain={company.data?.domains[0]} className="inline-flex min-h-11 items-center text-g-ink underline underline-offset-[3px] hover:decoration-g-ink">
            {demandHelpLine(job.companyName)}
          </ReferrerVerifyLink>
          <p className="mt-1 text-g-meta text-g-ink-3">{EMPLOYEE_INVITATION_NOTE}</p>
        </aside>
        {job.referrerPresence === "none" ? (
          <CompanyPresence part="share" presence={job.referrerPresence} name={job.companyName} path={jobPath(job)} copyLabel="Copy job link" shareLabel="Share job page" copiedText="Job link copied." />
        ) : null}
      </> : null}
    </GoalDetailPane>
  );
}

/** Radix goal-sheet foundation, scoped full viewport (GoalDrawer's 8px inset is not used). */
export function JobsResultsDetail({ job, desktop, notice, onRequest, onClose }: Props) {
  const detail = <Detail job={job} />;
  const decision = <GoalNextStep reason="You’ll see the cost before sending. An employee decides whether to refer.">
    <GoalButton variant="primary" touch="large" className="mt-4 max-w-full" aria-describedby={`jobs-detail-${job.id}`} onClick={onRequest}>Request a referral</GoalButton>
    {notice ? <p role="alert" className="mt-3 text-g-meta text-g-ink [overflow-wrap:anywhere]">{notice}</p> : null}
  </GoalNextStep>;
  // The desktop decision precedes the unbounded reading content and stays in view
  // while it scrolls; neither a long title nor summary can push it below the fold.
  // It sticks flush to the top (top-0, its own p-4 as the gap) so scrolled text
  // never shows through a strip above it (SEARCH-full-description-release).
  if (desktop) return <div className="min-w-0 border-l border-g-hairline">
    <div data-testid="jobs-referral-dock" className="sticky top-0 z-10 bg-g-surface p-4">{decision}</div>
    {detail}
  </div>;
  // MOBILE-sheet-back (D-23500): this phone dialog needs no sheet hook. Opening a job already pushes one
  // history entry (?job=<id>, useJobsResultsNavigation.select), and Back pops it, clears the selection and
  // unmounts this dialog with the results page and its rows intact; a second marked entry would double-push.
  return (
    <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-g-scrim" />
        {/* CLS-jobs-dock (29 Dec 2026): this dialog used to pay the consent sheet's measured band back as bottom
            padding (--sw-consent-height), so the CTA cleared a notice that sat over the viewport's bottom edge. Since
            CONSENT-modal the notice hides while a modal dialog is open, so there is no band to pay - and paying it was
            the shift QA measured: the band is 177px when the sheet mounts, the notice hides, the notice's own
            measurement clears the band a frame later, the padding collapses and the dock drops 177px to the viewport
            bottom (dock 443 -> 620 at 412x823, CLS 0.0993 of the page's 0.137). With no padding the dock is at the
            bottom from the first frame and nothing below it moves. */}
        <Dialog.Content aria-modal="true" className="g-scope fixed inset-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-g-surface font-g-sans text-g-ink motion-reduce:animate-none"
          onCloseAutoFocus={event => { event.preventDefault(); focusJobResult(job.id); }}>
          <Dialog.Title className="sr-only">{job.title}</Dialog.Title>
          <Dialog.Description className="sr-only">Job summary and referral options at {job.companyName}.</Dialog.Description>
          <div className="shrink-0 border-b border-g-hairline px-3 pt-[env(safe-area-inset-top)]">
            <Dialog.Close asChild><GoalButton touch="large" className="h-12" leadingIcon={ArrowLeft} aria-label="Back to results">Back to results</GoalButton></Dialog.Close>
          </div>
          <div data-testid="jobs-detail-scroll" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{detail}</div>
          <div data-testid="jobs-referral-dock" className="shrink-0 border-t border-g-hairline bg-g-surface px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">{decision}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

import { ArrowRight } from "lucide-react";
import { CompanyTile, GoalStatus } from "@/components/goal";
import { RequestFormLink } from "@/components/joblink/RequestFormLink";
import { Button } from "@/components/ui/button";
import type { SearchJob } from "@/lib/apiTypes";
import { copy } from "@/lib/copy";
import { readJobLink } from "@/lib/jobLink/readJobLink";

const text = copy.search;
const initialOf = (name: string) => name.match(/[\p{L}\p{N}]/u)?.[0]?.toUpperCase() ?? null;

/**
 * One open job, in one line: who, what, where, and the one thing to do with
 * it. The title opens the posting; the button hands the posting's own link to
 * the live request form, exactly as pasting it would. Under a company's own
 * heading the company is not repeated on every row.
 */
export function JobRow({ job, showCompany }: { job: SearchJob; showCompany: boolean }) {
  const link = readJobLink(job.applyUrl);
  const where = (showCompany ? [job.companyName, ...job.locations] : job.locations).join(" · ");

  return (
    <li className="flex items-center gap-3.5 py-4" data-testid="job-row">
      {showCompany ? <CompanyTile initial={initialOf(job.companyName)} /> : null}
      <div className="min-w-0 flex-1">
        <h3 className="text-g-body font-semibold text-g-ink">
          <a
            href={job.applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={text.postingFor(job.title) + copy.nav.newTab}
            data-testid="job-posting"
            className="wrap-anywhere rounded-g-keycap underline-offset-4 hover:underline"
          >
            {job.title}
          </a>
        </h3>
        {where ? <p className="truncate text-g-meta font-normal text-g-ink-3">{where}</p> : null}
        {/* Said only when it is true: nothing is claimed about a company no referrer has joined. */}
        {job.referrerPresence === "present" ? <GoalStatus tone="ink" label={text.referrersHere} className="mt-1" /> : null}
      </div>
      {/* Quiet on purpose: twenty of these sit in a column, and the page has one commit, the bar's. */}
      {link.state === "ready" ? (
        <Button asChild variant="ghost" className="-mr-2 shrink-0">
          <RequestFormLink jobUrl={link.url} aria-label={text.requestFor(job.title, job.companyName) + copy.nav.newTab} data-testid="job-request">
            {text.requestShort}
            <ArrowRight aria-hidden="true" className="max-gdesk:hidden" strokeWidth={1.75} />
          </RequestFormLink>
        </Button>
      ) : null}
    </li>
  );
}

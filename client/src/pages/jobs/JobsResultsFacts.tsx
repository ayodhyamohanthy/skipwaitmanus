import { GoalNum } from "@/components/goal";
import type { JobsResultsJob } from "@shared/jobsResults";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";

export function JobsResultsPresence({ presence, companyName }: { presence: JobsResultsJob["referrerPresence"]; companyName?: string }) {
  return <span className="inline-flex items-center gap-2 text-g-meta text-g-ink"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-g-ink" />{referrerPresenceLabel(presence, companyName)}</span>;
}

export function JobsResultsDate({ date }: { date: string | null }) {
  return date ? <span>Posted <GoalNum><time dateTime={date}>{new Date(date).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" })}</time></GoalNum></span> : <span>Posting date unavailable</span>;
}

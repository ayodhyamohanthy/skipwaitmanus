import { GoalNum } from "@/components/goal";
import { jobsResultsPostingAge, type JobsResultsJob } from "@shared/jobsResults";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";

export function JobsResultsPresence({ presence, companyName }: { presence: JobsResultsJob["referrerPresence"]; companyName?: string }) {
  return <span className="inline-flex items-center gap-2 text-g-meta text-g-ink"><span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-g-ink" />{referrerPresenceLabel(presence, companyName)}</span>;
}

export function JobsResultsDate({ date }: { date: string | null }) {
  if (!date) return null;
  const age = jobsResultsPostingAge(date);
  return age ? <span>Posted <GoalNum><time dateTime={date}>{age}</time></GoalNum></span> : null;
}

/** The posting's own salary fields, never converted or estimated (JOBS-filters-more, D-501). */
export function formatPostedSalary(salary: NonNullable<JobsResultsJob["postedSalary"]>): string {
  const amount = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(value);
  let range: string;
  if (salary.min !== null && salary.max !== null) range = salary.min === salary.max ? amount(salary.min) : `${amount(salary.min)}–${amount(salary.max)}`;
  else if (salary.min !== null) range = `from ${amount(salary.min)}`;
  else if (salary.max !== null) range = `up to ${amount(salary.max)}`;
  else range = "";
  return `${salary.currency ? `${salary.currency} ` : ""}${range}${salary.period ? ` per ${salary.period}` : ""}`.trim();
}

export function JobsResultsSalary({ salary }: { salary: JobsResultsJob["postedSalary"] }) {
  return salary ? <span>Posted salary: {formatPostedSalary(salary)}</span> : null;
}

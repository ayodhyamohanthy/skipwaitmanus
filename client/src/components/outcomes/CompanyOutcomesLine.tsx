// OUTCOME-ui (D-426): optional factual line on the company page. It renders only
// for returned, thresholded, self-reported buckets; loading, off, threshold,
// failure, hidden and unlisted companies render nothing and leave the page's
// jobs/search/request actions untouched. No badge, ranking, percent or CTA.
import { useQuery } from "@tanstack/react-query";
import { GoalNum } from "@/components/goal";
import { REFERRAL_OUTCOMES_ENABLED } from "@shared/referralOutcomes";
import { OUTCOME_LABEL, publicCountsFloor, publicCountsQualification } from "./outcomeCopy";
import { useInViewOnce } from "@/lib/useInViewOnce";
import { readCompanyOutcomes } from "./outcomesApi";

export function CompanyOutcomesLine({ slug, companyName }: { slug: string; companyName: string }) {
  if (!REFERRAL_OUTCOMES_ENABLED) return null;
  return <ActiveCompanyOutcomesLine slug={slug} companyName={companyName} />;
}

function ActiveCompanyOutcomesLine({ slug, companyName }: { slug: string; companyName: string }) {
  // PERF-below-fold-reads (29 Dec 2026): this line sits below the hero and above nothing anyone clicks, so its read
  // waits until the reader is near it. The hook answers true when IntersectionObserver is missing, so a browser
  // without it loads the line exactly as before and the section is never permanently empty.
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  const query = useQuery({
    queryKey: ["company-outcomes", slug],
    queryFn: () => readCompanyOutcomes(slug),
    enabled: Boolean(slug) && inView,
    staleTime: 60_000,
    retry: false,
  });
  const data = query.data;
  if (!data || data.counts.length === 0) return <div ref={ref} />;
  return (
    <div ref={ref}>
    <section aria-label={`Reported outcomes at ${companyName}`} data-testid="company-outcomes-line" className="mt-3 space-y-1 text-g-meta text-g-ink-2">
      <p className="text-pretty">
        {`${publicCountsQualification} Reported at ${companyName}: `}
        {data.counts.map((row, index) => (
          <span key={row.value}>
            {index > 0 ? " · " : null}
            {OUTCOME_LABEL[row.value]} <GoalNum>{row.count}</GoalNum>
          </span>
        ))}
        {" · as of "}<GoalNum>{data.asOf}</GoalNum>
      </p>
      <p className="text-pretty">{publicCountsFloor}</p>
    </section>
    </div>
  );
}

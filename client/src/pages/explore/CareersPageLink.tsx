// SEARCH-careers-site-detect (D-432 (1)): once a company's official careers page is found on its own site, its
// company page offers "Open <company>'s careers page", whether or not its jobs could be read. The page comes
// from GET /api/careers-site (server/careersSiteRoutes.ts), parsed with the shared contract, so only an https
// page without credentials is ever linked. Nothing renders while unknown, loading, offline or on error: the
// link is an extra way in, never a placeholder, and the rest of the company page never waits on it.
// Off (CAREERS_SITE_ENABLED false): no request and no link.
import { useQuery } from "@tanstack/react-query";
import { useInViewOnce } from "@/lib/useInViewOnce";
import { CAREERS_SITE_ENABLED, careersSiteResponseSchema, type CareersSiteResponse } from "@shared/careersSite";
import { readApiJson } from "@/lib/apiResponse";
import { trackClarityEvent } from "@/lib/clarity";
import { possessive } from "./jobLinkPrefill";

type Company = { name: string; domain: string };
const CAREERS_ERROR = "We couldn’t check the careers page.";
/** While the server is still checking the site, ask again a few times. */
const STILL_CHECKING_RETRY_MS = 8_000;
const STILL_CHECKING_TRIES = 3;
const LINK_CLASS = "inline-flex min-h-11 items-center text-g-meta text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

export async function fetchCareersSite(company: Company, signal?: AbortSignal): Promise<CareersSiteResponse> {
  const params = new URLSearchParams({ name: company.name, domain: company.domain });
  const response = await fetch(`/api/careers-site?${params.toString()}`, { credentials: "same-origin", signal });
  const payload = await readApiJson(response, CAREERS_ERROR);
  const parsed = careersSiteResponseSchema.safeParse(payload);
  if (!response.ok || !parsed.success) throw new Error(CAREERS_ERROR);
  return parsed.data;
}

/** The company's official careers page; `enabled` lets a page ask after its own jobs lookup has answered. */
export function useCareersSite(company: Company, enabled = true) {
  return useQuery({
    queryKey: ["careers-site", company.domain, company.name],
    queryFn: ({ signal }) => fetchCareersSite(company, signal),
    enabled: CAREERS_SITE_ENABLED && enabled,
    staleTime: 5 * 60_000,
    retry: false,
    refetchInterval: query => (query.state.data?.checkedAt === null && query.state.dataUpdateCount < STILL_CHECKING_TRIES ? STILL_CHECKING_RETRY_MS : false),
  });
}

/** The link itself, rendered only for a known careers page. */
export function CareersPageLinkView({ companyName, careersUrl, className }: { companyName: string; careersUrl: string | null | undefined; className?: string }) {
  if (!careersUrl) return null;
  return (
    <p className={className} data-testid="careers-page-link">
      <a href={careersUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS} onClick={() => trackClarityEvent("journey_careers_page_opened")}>
        Open {possessive(companyName)} careers page<span className="sr-only"> (opens in a new tab)</span>
      </a>
    </p>
  );
}

export function CareersPageLink({ company, enabled = true, className }: { company: Company; enabled?: boolean; className?: string }) {
  // PERF-below-fold-reads (29 Dec 2026): this link is a read for something nobody can click before they reach it, so
  // the lookup waits until the reader is near - 200 px of approach, which is the flicker guard, because the answer is
  // asked for before the section is on screen. The hook answers true when IntersectionObserver is missing, so a
  // browser without it reads exactly as before and the link can never go missing for good.
  const [ref, inView] = useInViewOnce<HTMLDivElement>();
  const query = useCareersSite(company, enabled && inView);
  return (
    <div ref={ref}>
      <CareersPageLinkView companyName={company.name} careersUrl={query.data?.careersUrl} className={className} />
    </div>
  );
}

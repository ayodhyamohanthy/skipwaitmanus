import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import type { PublicCompany } from "@shared/companies";
import { MEANWHILE_ENABLED, similarCompaniesQuerySchema, similarCompaniesResponseSchema } from "@shared/similarCompanies";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { readApiJson } from "@/lib/apiResponse";
import { trackClarityEvent } from "@/lib/clarity";

export interface MeanwhileCompaniesProps {
  company: Pick<PublicCompany, "slug" | "name" | "referrerPresence">;
  title?: string;
  location?: string;
  ready: boolean;
}

const LOAD_ERROR = "We couldn’t load similar companies.";

export function MeanwhileCompanies(props: MeanwhileCompaniesProps) {
  return MEANWHILE_ENABLED ? <EnabledMeanwhileCompanies {...props} /> : null;
}

function EnabledMeanwhileCompanies({ company, title = "", location = "", ready }: MeanwhileCompaniesProps) {
  const online = useOnlineStatus();
  const headingId = useId();
  const instanceId = useId();
  const parsedFilters = similarCompaniesQuerySchema.safeParse({ q: title, loc: location });
  const q = parsedFilters.success ? parsedFilters.data.q : "";
  const loc = parsedFilters.success ? parsedFilters.data.loc : "";
  const canRequest = parsedFilters.success && Boolean(company.slug) && ready && online && company.referrerPresence === "none";
  const requestContext = JSON.stringify([
    company.slug,
    company.name,
    company.referrerPresence,
    title,
    location,
    ready,
    online,
    parsedFilters.success,
  ]);
  const [requestSession, setRequestSession] = useState<{ context: string; id: number } | null>(null);
  const nextSessionId = useRef(0);
  useEffect(() => {
    nextSessionId.current += 1;
    setRequestSession({ context: requestContext, id: nextSessionId.current });
  }, [requestContext]);
  const activeSession = requestSession?.context === requestContext ? requestSession : null;

  const query = useQuery({
    queryKey: ["similar-companies", instanceId, activeSession?.id ?? 0, company.slug, q, loc],
    enabled: canRequest && activeSession !== null,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ q, loc });
      const response = await fetch(`/api/companies/${encodeURIComponent(company.slug)}/similar?${params}`, {
        credentials: "same-origin",
        signal,
      });
      const payload = await readApiJson(response, LOAD_ERROR);
      const parsed = similarCompaniesResponseSchema.safeParse(payload);
      if (!response.ok || !parsed.success) throw new Error(LOAD_ERROR);
      return parsed.data;
    },
    placeholderData: undefined,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: "always",
  });

  const visibleCompanies = canRequest && activeSession !== null && query.isSuccess && query.isFetchedAfterMount && !query.isFetching
    ? query.data.companies
    : [];
  const trackedSession = useRef<number | null>(null);
  useEffect(() => {
    if (!visibleCompanies.length || activeSession === null || trackedSession.current === activeSession.id) return;
    trackedSession.current = activeSession.id;
    trackClarityEvent("journey_meanwhile_shown");
  }, [activeSession, visibleCompanies]);

  if (!visibleCompanies.length) return null;

  return <section aria-labelledby={headingId} className="mt-4 border-t border-g-hairline pt-3">
    <h3 id={headingId} className="text-g-label text-g-ink">Meanwhile</h3>
    <p className="mt-1 text-pretty text-g-meta text-g-ink-2">Verified employees at these companies can review referral requests.</p>
    <ul aria-label="Companies with matching open jobs" className="mt-2 divide-y divide-g-hairline">
      {visibleCompanies.map(recommendation => <li key={recommendation.slug} className="min-w-0 py-3">
        <h4 className="min-w-0 text-g-label text-g-ink">
          <Link
            href={`/explore/${encodeURIComponent(recommendation.slug)}`}
            className="inline-flex min-h-11 min-w-0 max-w-full items-center break-words underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink [overflow-wrap:anywhere]"
            onClick={() => trackClarityEvent("journey_meanwhile_company_opened")}
          >{recommendation.name}</Link>
        </h4>
        <ul aria-label={`Open jobs at ${recommendation.name}`} className="mt-1 divide-y divide-g-hairline">
          {recommendation.jobs.map(job => {
            const locations = job.locations.join(" · ");
            return <li key={job.id} className="min-w-0">
              <a
                href={job.applyUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${job.title}${locations ? `, ${locations}` : ""} (opens in a new tab)`}
                className="flex min-h-11 min-w-0 flex-col justify-center py-2 text-g-ink hover:underline underline-offset-[3px] [overflow-wrap:anywhere]"
              >
                <h5 className="break-words text-g-meta text-g-ink [overflow-wrap:anywhere]">{job.title}</h5>
                {locations ? <p className="break-words text-g-meta text-g-ink-3 [overflow-wrap:anywhere]">{locations}</p> : null}
              </a>
            </li>;
          })}
        </ul>
      </li>)}
    </ul>
  </section>;
}

import { useQuery } from "@tanstack/react-query";
import { withTimeout } from "@/lib/abort";
import { api } from "@/lib/api";
import type { JobLinkDetails } from "@/lib/apiTypes";
import type { ReadyJobLink } from "@/lib/jobLink/readJobLink";
import { useDebouncedValue } from "./useDebouncedValue";
import { useOnlineStatus } from "./useOnlineStatus";

const DEBOUNCE_MS = 450;
const REQUEST_TIMEOUT_MS = 16_000;

export interface JobLinkDetailsState {
  /** What the live site could add, or null while unknown, offline or on any failure. */
  details: JobLinkDetails | null;
  /** True while the first answer for this link is on its way. */
  pending: boolean;
}

/**
 * Optional extra for a link that is already accepted: the company's proper
 * name and the role, when the live site can read them. One request per link,
 * after typing settles. A failure is silence, never an error: the link stands
 * on its address.
 */
export function useJobLinkDetails(link: ReadyJobLink | null): JobLinkDetailsState {
  const online = useOnlineStatus();
  const url = link?.url ?? "";
  const settledUrl = useDebouncedValue(url, DEBOUNCE_MS);

  const query = useQuery({
    queryKey: ["job-link", settledUrl] as const,
    queryFn: ({ signal }) =>
      api.get<JobLinkDetails>(`/api/job-link?${new URLSearchParams({ url: settledUrl }).toString()}`, {
        signal: withTimeout(signal, REQUEST_TIMEOUT_MS),
      }),
    enabled: online && settledUrl.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (!url || !online) return { details: null, pending: false };
  // Typing has not settled, or the answer for the settled link has not arrived.
  if (settledUrl !== url) return { details: null, pending: true };
  if (query.isPending) return { details: null, pending: true };
  return { details: query.data?.url === url ? query.data : null, pending: false };
}

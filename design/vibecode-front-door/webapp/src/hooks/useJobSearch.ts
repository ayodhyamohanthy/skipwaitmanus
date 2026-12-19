import { useQuery } from "@tanstack/react-query";
import { withTimeout } from "@/lib/abort";
import { api, ApiError } from "@/lib/api";
import type { SearchResult } from "@/lib/apiTypes";
import { useOnlineStatus } from "./useOnlineStatus";

/** The live search refuses anything longer; we say so instead of sending or cutting it. */
export const SEARCH_QUERY_MAX = 200;
// The server gives the live search two tries of up to 7 s each before it gives up.
const REQUEST_TIMEOUT_MS = 16_000;

export type JobSearchState =
  | { status: "idle" }
  | { status: "too-long" }
  | { status: "offline" }
  | { status: "loading"; query: string }
  /** Our side failed. `busy` means too many searches at once. */
  | { status: "error"; query: string; busy: boolean; retry: () => void }
  | { status: "ready"; query: string; result: SearchResult; refreshing: boolean };

/**
 * The Beta search for one settled query. A failed request is the error state,
 * never an empty answer: "nothing found" is only ever said when the search
 * really ran and found nothing.
 */
export function useJobSearch(rawQuery: string): JobSearchState {
  const online = useOnlineStatus();
  const query = rawQuery.trim();
  const usable = query.length > 0 && query.length <= SEARCH_QUERY_MAX;

  const result = useQuery({
    queryKey: ["job-search", query.toLowerCase()] as const,
    queryFn: ({ signal }) =>
      api.get<SearchResult>(`/api/search?${new URLSearchParams({ q: query }).toString()}`, {
        signal: withTimeout(signal, REQUEST_TIMEOUT_MS),
      }),
    enabled: usable && online,
    staleTime: 60_000,
    retry: false,
    refetchOnWindowFocus: false,
  });

  if (query.length === 0) return { status: "idle" };
  if (query.length > SEARCH_QUERY_MAX) return { status: "too-long" };
  if (result.data) return { status: "ready", query, result: result.data, refreshing: result.isFetching };
  if (!online) return { status: "offline" };
  if (result.isError) {
    const busy = result.error instanceof ApiError && result.error.status === 429;
    return { status: "error", query, busy, retry: () => void result.refetch() };
  }
  return { status: "loading", query };
}

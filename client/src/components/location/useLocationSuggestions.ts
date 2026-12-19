import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { locationSearchQuerySchema, locationSearchResponseSchema } from "@shared/locationSearch";

const ERROR = "Location suggestions are unavailable. Type a location or try again.";
export function useLocationSuggestions(value: string, enabled: boolean) {
  const typed = value.trim();
  const [settled, setSettled] = useState(typed);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(typed), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const valid = locationSearchQuerySchema.safeParse({ q: settled }).success;
  const result = useQuery({
    queryKey: ["locations", settled],
    enabled: enabled && valid && typed === settled,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/locations?${new URLSearchParams({ q: settled })}`, { signal, credentials: "same-origin" });
      if (!response.ok) throw new Error(ERROR);
      return locationSearchResponseSchema.parse(await response.json());
    },
    staleTime: 60_000, gcTime: 60_000, retry: false,
  });
  const suggestions = enabled && typed === settled && !result.isError ? result.data?.suggestions ?? [] : [];
  return {
    suggestions,
    loading: Boolean(typed) && valid && (typed !== settled || result.isPending),
    error: result.isError,
    empty: result.isSuccess && typed === settled && suggestions.length === 0,
    retry: () => { void result.refetch(); },
  };
}

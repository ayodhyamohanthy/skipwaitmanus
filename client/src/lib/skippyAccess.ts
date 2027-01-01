// SKIPPY-surface (D-540): one availability read for every seeker-screen Skippy entry.
// The server answers GET /api/skippie/access from the switch and allow-list; anything other
// than a clean { available: true } fails closed so a screen never shows a dead link (D-153).
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { earlyOrRequest, takePrefetchedRequests } from "@/lib/requestsPrefetch";
import { skippyAccessSchema } from "@shared/skippyAccess";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";

export const skippyAccessKey = (userId: string | null) => ["skippy-access", userId] as const;

/**
 * PERF-requests-usable (Refs #2665): /requests' Skippy paragraph is its LCP and only rendered after this answer.
 * index.html starts the read at page load on that route; the first check takes that answer once.
 */
export async function fetchSkippyAvailable(getToken: () => Promise<string | null | undefined>): Promise<boolean> {
  const response = await earlyOrRequest(takePrefetchedRequests("skippy"), async () => {
    const token = await getToken();
    return fetch("/api/skippie/access", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : undefined });
  });
  if (!response.ok) return false;
  const payload = await readApiJson<{ available?: unknown }>(response, "Could not check Skippy access", { report: false });
  const parsed = skippyAccessSchema.safeParse(payload);
  return parsed.success && parsed.data.available;
}

export function useSkippyAvailable(): boolean {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  // EXPLORE-first-paint-wave (31 Dec 2026): the entry is a link below the search box, not part of the
  // page's first paint, so its read waits for the first paint instead of competing with it.
  const afterFirstPaint = useAfterFirstPaint();
  const query = useQuery({
    queryKey: skippyAccessKey(userId ?? null),
    enabled: Boolean(isSignedIn) && afterFirstPaint,
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60 * 1000,
    queryFn: () => fetchSkippyAvailable(fetchToken),
  });
  return isSignedIn && query.data === true;
}

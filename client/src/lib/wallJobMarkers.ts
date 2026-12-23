// WALL-job-marker (D-568): which listed jobs have a live verified-employee post.
// One public batch read (GET /api/wall/job-markers?url=...) for the posting links on screen, matched
// by the server by posting link. A failed or malformed answer simply shows no marker: the job list
// itself is never blocked or changed by this enhancement.
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { WALL_JOB_MARKER_MAX_URLS, wallJobMarkersResponseSchema, type WallJobMarkersResponse } from "@shared/wallJobMarker";

export const wallJobMarkerKeys = {
  urls: (urls: readonly string[]) => ["wall-job-markers", [...urls].sort().join("|")] as const,
};

export function markerUrlsOf(urls: readonly string[]): string[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const url of urls) {
    if (typeof url !== "string") continue;
    const value = url.trim();
    if (!value || value.length > 2048 || seen.has(value)) continue;
    seen.add(value);
    unique.push(value);
    if (unique.length >= WALL_JOB_MARKER_MAX_URLS) break;
  }
  return unique;
}

export async function fetchWallJobMarkers(urls: readonly string[]): Promise<WallJobMarkersResponse["markers"]> {
  const unique = markerUrlsOf(urls);
  if (!unique.length) return [];
  const params = new URLSearchParams();
  for (const url of unique) params.append("url", url);
  let response: Response;
  try {
    response = await fetch(`/api/wall/job-markers?${params.toString()}`, { credentials: "same-origin" });
  } catch {
    return [];
  }
  if (!response.ok) return [];
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return [];
  }
  const parsed = wallJobMarkersResponseSchema.safeParse(payload);
  return parsed.success ? parsed.data.markers : [];
}

/** The batch read's own query options, so a caller that must wait for the answer asks the same question. */
export function wallJobMarkerQueryOptions(urls: readonly string[]) {
  const unique = markerUrlsOf(urls);
  return {
    queryKey: wallJobMarkerKeys.urls(unique),
    queryFn: () => fetchWallJobMarkers(unique),
    staleTime: 60_000,
    retry: 0,
  } as const;
}

/** How long the ask path waits for the deferred batch read before routing without a marker. */
export const WALL_JOB_MARKER_WAIT_MS = 1500;

/**
 * Live post id per exact posting link for the given urls; an absent link means no live post.
 *
 * PERF-jobs-marker-after-paint (#5054): the batch read is an enhancement nothing above the fold needs,
 * so a caller passes `enabled: false` until the page has painted and lets the markers fill in after it.
 */
export function useWallJobMarkers(urls: readonly string[], { enabled = true }: { enabled?: boolean } = {}): Map<string, number> {
  const unique = markerUrlsOf(urls);
  const query = useQuery({ ...wallJobMarkerQueryOptions(unique), enabled: enabled && unique.length > 0 });
  const markers = new Map<string, number>();
  for (const entry of query.data ?? []) markers.set(entry.url, entry.opportunityId);
  return markers;
}

/**
 * The live post id for one posting link, awaited on demand. Asking routes through the poster's post
 * (D-220, D-517), so a click that lands before the deferred read finishes waits for that one answer
 * rather than silently taking the plain ask. A failed or slow read answers undefined, which is the same
 * "no marker" the page already falls back to.
 */
export async function wallJobMarkerIdFor(
  queryClient: QueryClient,
  urls: readonly string[],
  applyUrl: string,
  waitMs = WALL_JOB_MARKER_WAIT_MS,
): Promise<number | undefined> {
  const options = wallJobMarkerQueryOptions(urls);
  if (!options.queryKey[1]) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answer = queryClient.ensureQueryData(options).catch((): [] => []);
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), waitMs); });
  try {
    const markers = await Promise.race([answer, timeout]);
    return markers?.find(entry => entry.url === applyUrl)?.opportunityId;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

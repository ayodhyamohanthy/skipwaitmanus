// WALL-job-marker (D-568): which listed jobs have a live verified-employee post.
// One public batch read (GET /api/wall/job-markers?url=...) for the posting links on screen, matched
// by the server by posting link. A failed or malformed answer simply shows no marker: the job list
// itself is never blocked or changed by this enhancement.
import { useQuery } from "@tanstack/react-query";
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

/** Live post id per exact posting link for the given urls; an absent link means no live post. */
export function useWallJobMarkers(urls: readonly string[]): Map<string, number> {
  const unique = markerUrlsOf(urls);
  const query = useQuery({
    queryKey: wallJobMarkerKeys.urls(unique),
    queryFn: () => fetchWallJobMarkers(unique),
    enabled: unique.length > 0,
    staleTime: 60_000,
    retry: 0,
  });
  const markers = new Map<string, number>();
  for (const entry of query.data ?? []) markers.set(entry.url, entry.opportunityId);
  return markers;
}

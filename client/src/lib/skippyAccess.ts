// SKIPPY-surface (D-540): one availability read for every seeker-screen Skippy entry.
// The server answers GET /api/skippie/access from the switch and allow-list; anything other
// than a clean { available: true } fails closed so a screen never shows a dead link (D-153).
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { skippyAccessSchema } from "@shared/skippyAccess";

export const skippyAccessKey = (userId: string | null) => ["skippy-access", userId] as const;

export function useSkippyAvailable(): boolean {
  const { isSignedIn, userId, getToken } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const query = useQuery({
    queryKey: skippyAccessKey(userId ?? null),
    enabled: Boolean(isSignedIn),
    retry: false,
    refetchOnWindowFocus: false,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<boolean> => {
      const token = await fetchToken();
      const response = await fetch("/api/skippie/access", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      });
      if (!response.ok) return false;
      const payload = await readApiJson<{ available?: unknown }>(response, "Could not check Skippy access", { report: false });
      const parsed = skippyAccessSchema.safeParse(payload);
      return parsed.success && parsed.data.available;
    },
  });
  return isSignedIn && query.data === true;
}

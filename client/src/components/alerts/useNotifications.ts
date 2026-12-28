// PERF-notifications-one-read (owner, 28 Dec 2026): the bell and the alerts badge are two readers of one list. Before
// this they fetched it independently - the bell through its own in-flight promise, the badge through react-query - so
// one page load asked /api/notifications twice, and because the two answers arrived at different times the two surfaces
// could show different ages of the same list. That is a correctness smell wearing a performance costume: a reader who
// sees one fetch removed has not seen the reason it mattered. One query now serves both, and a reader that wants a
// slice selects it rather than asking again.
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { notificationListSchema, type NotificationItem } from "./notifications";
import { readApiJson } from "@/lib/apiResponse";

export const notificationsQueryKey = (userId: string | null | undefined) => ["alerts", "notifications", userId ?? "session"] as const;

/**
 * The one read of GET /api/notifications for this page. The count is decoration and the shell is not, so a shell that
 * renders without an AuthProvider (a test harness, or chrome above the session) gets a disabled query instead of a
 * thrown error - the same defensiveness the badge already had.
 */
/** The session this list belongs to, or null when the chrome renders above an AuthProvider. Never throws. */
export function useNotificationsAuth(): ReturnType<typeof useAuth> | null {
  try { return useAuth(); } catch { return null; }
}

export function useNotificationsList({ enabled = true }: { enabled?: boolean } = {}) {
  const auth = useNotificationsAuth();
  const isLoaded = auth?.isLoaded ?? false;
  const isSignedIn = auth?.isSignedIn ?? false;
  const userId = auth?.userId ?? null;
  return useQuery({
    queryKey: notificationsQueryKey(userId),
    enabled: enabled && isLoaded && isSignedIn,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<NotificationItem[]> => {
      const token = await auth?.getToken();
      const response = await fetch("/api/notifications", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await readApiJson<Record<string, unknown>>(response, "Could not load your alerts.");
      if (!response.ok) return [];
      const parsed = notificationListSchema.safeParse(payload);
      return parsed.success ? parsed.data.notifications : [];
    },
  });
}

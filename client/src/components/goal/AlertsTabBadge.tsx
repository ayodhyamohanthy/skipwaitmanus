// DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026): the count on the Alerts tab is
// "things created since you last opened alerts", never the total unread. A total would sit at
// the same number for days and teach people to ignore it, which is worse than no badge.
//
// It reads the same react-query cache entry the alerts screen writes, so opening alerts
// immediately zeroes the badge, and it refetches when the app is brought back to the
// foreground: that refetch is the "something changed since you last looked" signal.
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { notificationListSchema, type NotificationItem } from "@/components/alerts/notifications";
import { countNewSince, readAlertsLastSeen } from "@/components/alerts/lastSeen";
import { readApiJson } from "@/lib/apiResponse";

export function useAlertsNewCount(): number {
  const { isLoaded, isSignedIn, userId, getToken } = useAuth();
  const query = useQuery({
    queryKey: ["alerts", "notifications", userId ?? "session"] as const,
    enabled: isLoaded && isSignedIn,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<NotificationItem[]> => {
      const token = await getToken();
      const response = await fetch("/api/notifications", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await readApiJson<Record<string, unknown>>(response, "Could not load your alerts.");
      if (!response.ok) return [];
      const parsed = notificationListSchema.safeParse(payload);
      return parsed.success ? parsed.data.notifications : [];
    },
  });
  return countNewSince(query.data ?? [], readAlertsLastSeen(userId));
}

/** The numeral beside the Alerts tab. Nothing renders at zero, so a quiet day looks quiet. */
export function AlertsTabBadge() {
  const count = useAlertsNewCount();
  if (count <= 0) return null;
  return <span aria-label={`${count} new`} className="g-num text-g-badge font-semibold text-g-ink">{count > 9 ? "9+" : count}</span>;
}

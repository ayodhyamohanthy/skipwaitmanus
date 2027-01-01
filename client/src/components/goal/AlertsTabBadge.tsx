// DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026): the count on the Alerts tab is
// "things created since you last opened alerts", never the total unread. A total would sit at
// the same number for days and teach people to ignore it, which is worse than no badge.
//
// It reads the same react-query cache entry the alerts screen writes, so opening alerts
// immediately zeroes the badge, and it refetches when the app is brought back to the
// foreground: that refetch is the "something changed since you last looked" signal.
import { useContext } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/_core/auth";
import { notificationListSchema, type NotificationItem } from "@/components/alerts/notifications";
import { countNewSince, readAlertsLastSeen } from "@/components/alerts/lastSeen";
import { readApiJson, serverFailureMessage } from "@/lib/apiResponse";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";

/** The same sentence the alerts page shows when the list could not be read (ALERTS-badge-error-overwrite). */
const LOAD_ERROR = "We could not load your alerts";

export function useAlertsNewCount(): number {
  // The count is decoration; the shell is not. useAuth throws when a shell renders without an
  // AuthProvider (a test harness, or chrome above the session), so the badge reads it defensively
  // and renders nothing rather than taking the page down with it.
  let auth: ReturnType<typeof useAuth> | null = null;
  try { auth = useAuth(); } catch { auth = null; }
  const isLoaded = auth?.isLoaded ?? false;
  const isSignedIn = auth?.isSignedIn ?? false;
  const userId = auth?.userId ?? null;
  // EXPLORE-first-paint-wave (31 Dec 2026): the badge numeral is decoration on the tab, so its read starts
  // after the first paint rather than competing with the page's own first-paint assets.
  const afterFirstPaint = useAfterFirstPaint();
  const query = useQuery({
    queryKey: ["alerts", "notifications", userId ?? "session"] as const,
    enabled: isLoaded && isSignedIn && afterFirstPaint,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async (): Promise<NotificationItem[]> => {
      const token = await auth?.getToken();
      const response = await fetch("/api/notifications", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const payload = await readApiJson<Record<string, unknown>>(response, LOAD_ERROR);
      // ALERTS-badge-error-overwrite (D-2021): this key is shared with /alerts, so a failed or
      // malformed read must stay an error here too; returning [] would overwrite the page's error
      // with a quiet "No notifications yet." state.
      if (!response.ok) throw new Error(serverFailureMessage(payload, LOAD_ERROR));
      const parsed = notificationListSchema.safeParse(payload);
      if (!parsed.success) throw new Error(LOAD_ERROR);
      return parsed.data.notifications;
    },
  });
  return countNewSince(query.data ?? [], readAlertsLastSeen(userId));
}

/** The numeral beside the Alerts tab. Nothing renders at zero, so a quiet day looks quiet. */
export function AlertsTabBadge() {
  // A shell rendered outside a QueryClientProvider (a test harness, or chrome above the app) has
  // no badge rather than an exception: the count is decoration, the shell is not.
  const hasClient = useContext(QueryClientContext) != null;
  return hasClient ? <AlertsTabBadgeInner /> : null;
}

function AlertsTabBadgeInner() {
  const count = useAlertsNewCount();
  if (count <= 0) return null;
  return <span aria-label={`${count} new`} className="g-num text-g-badge font-semibold text-g-ink">{count > 9 ? "9+" : count}</span>;
}

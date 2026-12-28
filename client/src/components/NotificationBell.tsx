import { useNotificationsAuth, useNotificationsList } from "@/components/alerts/useNotifications";
import { Bell } from "lucide-react";
import { useLocation } from "wouter";
import { useAfterFirstPaint } from "@/lib/useAfterFirstPaint";

type NotificationPreview = { id: number; readAt: string | null };
type NotificationResponse = { notifications?: NotificationPreview[]; error?: string };

export function NotificationBell() {
  // A shell can render above the session; the bell hides instead of taking the page down with it.
  const isSignedIn = useNotificationsAuth()?.isSignedIn ?? false;
  const [, go] = useLocation();
  // PERF-jobs-cold: the badge is not what the visitor came for; it reads once the first paint is done.
  const afterFirstPaint = useAfterFirstPaint();
  // The same query the alerts badge reads, so the page asks /api/notifications once and the bell and the badge can
  // never show two ages of the same list.
  const notifications = useNotificationsList({ enabled: afterFirstPaint });
  const unreadCount = notifications.data ? notifications.data.filter(notification => !notification.readAt).length : 0;

  if (!isSignedIn) return null;
  const countLabel = unreadCount > 9 ? "9+" : String(unreadCount);
  // Goal system (D-048-F-shell-parts): the shell's icon-button geometry, and an
  // ink unread badge - the moved goal surfaces mark "needs you" with ink
  // (GoalAlerts), while trust blue and the status hues stay reserved inside the
  // goal primitive tree (rules R2/R3 in scripts/designTokenAuditCore.mjs).
  return (
    <button
      type="button"
      data-skipwait-notification-bell="true"
      onClick={() => go("/notifications")}
      aria-label={unreadCount ? `Notifications, ${countLabel} unread` : "Notifications"}
      title="Notifications"
      className="g-hit relative grid size-9 place-items-center rounded-g-control text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover hover:text-g-ink max-gdesk:size-11"
    >
      <Bell aria-hidden="true" className="size-5" strokeWidth={1.75} />
      {unreadCount ? (
        <span
          data-skipwait-notification-count={String(unreadCount)}
          aria-hidden="true"
          className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-g-ink px-1 font-g-mono text-[10px] font-medium leading-none tracking-normal text-g-on-primary"
        >
          {countLabel}
        </span>
      ) : null}
    </button>
  );
}

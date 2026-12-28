import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const source = (relativePath: string) => readFileSync(path.join(root, relativePath), "utf8");

describe("notification center interface safeguards", () => {
  it("uses a private authenticated notification source, unread badge, fixed mobile screen, and read-before-open flow", () => {
    const bell = source("client/src/components/NotificationBell.tsx");
    const notifications = source("client/src/pages/Notifications.tsx");
    const app = source("client/src/App.tsx");

    expect(bell).toContain('data-skipwait-notification-bell="true"');
    expect(bell).toContain('data-skipwait-notification-count={String(unreadCount)}');
    // PERF-notifications-one-read: the bell and the badge read one list, so the private authenticated read moved into the
    // shared hook. The safeguard is unchanged - the bell still gets its count from /api/notifications and from nothing
    // else - it is asserted where the read now lives, plus the bell's own use of it.
    const notificationsHook = source("client/src/components/alerts/useNotifications.ts");
    expect(bell).toContain('@/components/alerts/useNotifications');
    expect(notificationsHook).toContain('fetch("/api/notifications"');
    expect(bell).not.toContain("demoNotifications");
    expect(notifications).toContain('data-skipwait-screen="notifications"');
    expect(notifications).toContain("h-dvh min-h-dvh overflow-hidden");
    expect(notifications).toContain("/api/notifications/${notification.id}/read");
    expect(notifications).toContain('data-skipwait-notifications-empty="true"');
    expect(notifications).not.toContain("demoNotifications");
    // The center moved to /alerts; /notifications redirects there.
    // The same safeguards hold on the new surface.
    expect(app).toContain('path="/alerts"');
    expect(app).toContain('path="/notifications"><Redirect to="/alerts"');
    const alertsEntry = source("client/src/pages/Alerts.tsx");
    expect(alertsEntry).toContain('import("./goal/alerts/GoalAlerts")');
    expect(alertsEntry).not.toContain("goalSurfaceOn");
    const alerts = source("client/src/pages/goal/alerts/GoalAlerts.tsx");
    expect(alerts).toContain('fetch("/api/notifications"');
    expect(alerts).toContain("/api/notifications/${item.id}/read");
    expect(alerts).toContain("data-skipwait-screen=\"alerts\"");
    expect(alerts).not.toContain("demoNotifications");
    expect(alerts).not.toContain("EXAMPLE");
  });

  it("converts unsafe API parser failures into concise recovery messages instead of exposing raw HTML tokens", () => {
    const helper = source("client/src/lib/apiResponse.ts");
    const main = source("client/src/main.tsx");

    expect(helper).toContain("An HTML gateway, sign-in, or static fallback response");
    expect(main).toContain('error.message.includes("Unexpected token \'<\'")');
    expect(main).toContain('if (!(error instanceof Error && error.message.includes("Unexpected token \'<\'"))) console.error("[API Query Error]", error);');
  });
});

export const INSTALL_SUCCESS_EVENT = "skipwait:install-success";
export function notifyInstallSuccess(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INSTALL_SUCCESS_EVENT));
}

interface BadgeNavigator {
  setAppBadge?(count?: number): Promise<void>;
  clearAppBadge?(): Promise<void>;
}
interface UnreadThread { id: number; unreadMessageCount: number }

/** Use the server's inbox values once per thread, even when it occurs in both lists. */
export function inboxUnreadCount(...lists: readonly (readonly UnreadThread[])[]): number {
  const counts = new Map<number, number>();
  for (const list of lists) for (const row of list) counts.set(row.id, Math.max(counts.get(row.id) ?? 0, row.unreadMessageCount));
  return Array.from(counts.values()).reduce((sum, count) => sum + count, 0);
}

/** Unsupported/denied badging never interrupts a referral or requests permission. */
export async function updateAppBadge(count: number | null, target: BadgeNavigator = navigator): Promise<void> {
  if (count !== null && (!Number.isSafeInteger(count) || count < 0)) return;
  try {
    if (count === null || count === 0) await target.clearAppBadge?.();
    else await target.setAppBadge?.(count);
  } catch { /* The in-app inbox remains the source of truth when OS badging is unavailable. */ }
}

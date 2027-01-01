// DAILY-RETURN-alerts-centre (owner direction, 23 Dec 2026): "what changed since I last
// looked" is a visit marker, not the per-item read flag.
//
// `readAt` on a notification means "this one was opened". It is the wrong signal for a tab
// badge: a person can look at the list, not tap five items, and the badge would sit at five
// forever, which teaches them to ignore it. So the shell counts alerts created after the last
// time this person opened the alerts screen, and the screen draws a divider at that point.
//
// The marker is per account and lives in this browser only. It is a reading position, not
// account state, so it is never sent to the server and nothing is written for a signed-out
// visitor. This is a deliberate first version, not an oversight: the same person on a second
// device gets one badge reset, which is acceptable, and making it account state later needs a
// column and an endpoint rather than a rewrite of this file's callers.

const key = (userId: string) => `skipwait.alerts.lastSeen.${userId}`;

/** The last time this account opened the alerts screen, or null if it never has. */
export function readAlertsLastSeen(userId: string | null | undefined): string | null {
  if (!userId || typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(key(userId));
    if (!value) return null;
    return Number.isFinite(Date.parse(value)) ? value : null;
  } catch { return null; }
}

/** Record that this account has now seen the alerts screen. */
export function writeAlertsLastSeen(userId: string | null | undefined, iso: string): void {
  if (!userId || typeof window === "undefined") return;
  try { window.localStorage.setItem(key(userId), iso); } catch { /* private mode: no marker, no badge */ }
}

/**
 * How many alerts were created after the marker. With no marker this is 0: a first visit has
 * nothing to be "new since", so the tab shows no number rather than the whole history.
 */
export function countNewSince(items: readonly { createdAt: string }[], marker: string | null): number {
  if (!marker) return 0;
  const since = Date.parse(marker);
  if (!Number.isFinite(since)) return 0;
  return items.filter(item => {
    const created = Date.parse(item.createdAt);
    return Number.isFinite(created) && created > since;
  }).length;
}

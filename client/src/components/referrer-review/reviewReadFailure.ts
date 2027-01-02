// REFER-review-evidence-net: one plain-words sentence for a dropped connection on the referrer review's own
// reads — the fit packet, the evidence panel and the colleague hand-off — matching claimedReadFailureMessage
// (GoalReferrer.tsx, D-1345) and the shared referrer read helper. A server-sent message keeps its own text.
const OFFLINE_MESSAGE = "You are currently offline. Check your connection and try again.";
const NETWORK_MESSAGE = "Unable to reach the server. Please check your connection and try again.";

/** The browser's own rejection when a fetch cannot reach the server: Chrome "Failed to fetch", Safari "Load failed". */
export function isDroppedConnection(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false;
  return reason.name === "TypeError" || /failed to fetch|load failed|networkerror/i.test(reason.message);
}

/** Offline and dropped connections say plain words; any other failure keeps its own message or the caller's fallback. */
export function reviewReadFailureMessage(reason: unknown, fallback: string): string {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  if (offline) return OFFLINE_MESSAGE;
  if (isDroppedConnection(reason)) return NETWORK_MESSAGE;
  const message = reason instanceof Error ? reason.message.trim() : "";
  return message || fallback;
}

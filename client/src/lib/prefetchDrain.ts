// PERF-phone-budget-2500-next: a prefetched fetch whose body nobody reads keeps the connection open, so
// Playwright's networkidle (and the browser's connection pool) waits on it forever. After the page has had
// time to take the answers it needs, drain whatever is left: the holder is cleared first, so a consumer
// that takes it later sees no early answer and asks the server normally.
const PREFETCH_HOLDERS = [
  "__swAuthMe", "__swCredits", "__swTrust", "__swQueue", "__swRequests", "__swExplore",
  "__swHomeBundle", "__swInboxBundle", "__swInboxMine", "__swEmployerBilling",
] as const;

function drain(value: unknown): void {
  if (!value) return;
  if (typeof (value as Promise<Response>).then === "function") {
    void (value as Promise<Response>).then(response => response?.body?.cancel?.()).catch(() => {});
    return;
  }
  if (Array.isArray(value)) { value.forEach(drain); return; }
  if (typeof value === "object") { for (const entry of Object.values(value as Record<string, unknown>)) drain(entry); }
}

/** Clears every prefetch holder still waiting and cancels its unread response body. */
export function drainUnusedPrefetch(): void {
  const holder = globalThis as unknown as Record<string, unknown>;
  for (const key of PREFETCH_HOLDERS) {
    const early = holder[key];
    if (!early) continue;
    holder[key] = undefined;
    drain(early);
  }
}
